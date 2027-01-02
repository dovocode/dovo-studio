import { mutableStruct, mutableArray } from '@dovo/protocol'
import { decode, decodeResult } from '@dovo/protocol'
import type Database from 'better-sqlite3'
import { createHash, randomUUID } from 'node:crypto'
import { Schema } from 'effect'
import {
  agentSecretReferenceSchema,
  defaultGithubCliConnection,
  forgeConnectionSchema,
  forgeConnectionInputSchema,
  isDefaultGithubCliConnectionId,
  secretReferenceProviders,
  type ForgeConnection,
} from '@dovo/protocol'
import { HttpError } from '../../../errors.js'
import { ForgeHttp } from './forge-http.js'
import type { ForgeCliAccounts } from './forge-cli-accounts.js'
import { withinForgeServer, canonicalAzureUrl, forgeWebBase } from './forge-url.js'
import type { GithubCredentialSource } from '../../git/github-access.js'
import { SecretReferences } from '../../../agents/configuration/secret-references.js'
import { OwnedProcessShutdownError } from '../../../agents/execution/stop-owned-child.js'
const storedSchema = mutableStruct({
  ...forgeConnectionSchema.fields,
  ...{
    token: Schema.optional(Schema.String),
    secret: Schema.optional(agentSecretReferenceSchema),
    environmentFingerprint: Schema.optional(Schema.String),
    cliFingerprint: Schema.optional(Schema.String),
  },
})
function environmentFingerprint(tokenEnv: string | undefined) {
  return createHash('sha256')
    .update(JSON.stringify([tokenEnv, process.env[tokenEnv ?? ''] || null]))
    .digest('hex')
}
function safeJsonParse(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}
// Host-private storage, deliberately outside workspace snapshots and client read caches.
// CLI tools (az, bb, tea, gh) take seconds to start. Reuse a derived credential for a few
// minutes instead of starting one per HTTP request; a rejected credential is forgotten at once.
const CLI_CREDENTIAL_TTL = 300_000
export class ForgeConnections {
  private reported = new Set<string>()
  private cliCredentials = new Map<string, { value: Promise<string>; expires: number }>()
  // Bumped whenever a connection's vault value must be read again, including during a lookup.
  private secretGenerations = new Map<string, number>()
  private cachedCli(key: string, load: () => Promise<string>) {
    const now = Date.now()
    for (const [entry, cached] of this.cliCredentials)
      if (cached.expires <= now) this.cliCredentials.delete(entry)
    const cached = this.cliCredentials.get(key)
    if (cached) return cached.value
    const value = load()
    this.cliCredentials.set(key, { value, expires: now + CLI_CREDENTIAL_TTL })
    // A failed lookup is not cached; the next request asks the CLI again.
    value.catch(() => {
      if (this.cliCredentials.get(key)?.value === value) this.cliCredentials.delete(key)
    })
    return value
  }
  /** Drop cached CLI credentials, for example after the server rejected one. */
  forgetCredentials(id: string) {
    for (const key of this.cliCredentials.keys())
      if (key.startsWith(`${id}\0`)) this.cliCredentials.delete(key)
    // Vault values have no fingerprint to compare; reading again is the only way to see rotation.
    this.secretGenerations.set(id, (this.secretGenerations.get(id) ?? 0) + 1)
    this.secrets.refresh()
  }
  constructor(
    private db: Database.Database,
    private onRevision?: (id: string, revision: string) => void,
    private cli?: ForgeCliAccounts,
    private transaction: <T>(fn: () => T) => T = (fn) => db.transaction(fn)(),
    private secrets = new SecretReferences(),
  ) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS forge_connections (id TEXT PRIMARY KEY, value TEXT NOT NULL)',
    )
    // Reconcile before clients can receive a workspace snapshot after restarting.
    this.rows()
  }
  private refreshEnvironment(row: Schema.Schema.Type<typeof storedSchema>) {
    if (row.credential !== 'environment') return row
    const fingerprint = environmentFingerprint(row.tokenEnv)
    if (row.environmentFingerprint === fingerprint) return row
    const next = {
      ...row,
      environmentFingerprint: fingerprint,
      revision: randomUUID(),
    }
    this.transaction(() => {
      this.db
        .prepare('UPDATE forge_connections SET value=? WHERE id=?')
        .run(JSON.stringify(next), row.id)
      this.onRevision?.(row.id, next.revision)
    })
    return next
  }
  private rows() {
    return decode(
      mutableArray(
        mutableStruct({
          id: Schema.String,
          value: Schema.String,
        }),
      ),
      this.db.prepare('SELECT id, value FROM forge_connections ORDER BY id').all(),
    ).flatMap((row) => {
      if (isDefaultGithubCliConnectionId(row.id)) return []
      // One unreadable row must not keep the runtime from starting or hide the other
      // connections. It stays in the table so a later version can still repair it.
      const parsed = decodeResult(storedSchema, safeJsonParse(row.value))
      if (!parsed.success) {
        if (!this.reported.has(row.id)) {
          this.reported.add(row.id)
          console.error(`Skipping unreadable source control connection ${row.id}`)
        }
        return []
      }
      return [this.refreshEnvironment(parsed.data)]
    })
  }
  list(): ForgeConnection[] {
    return this.rows().map((row) => decode(forgeConnectionSchema, row))
  }
  get(id: string): ForgeConnection {
    if (isDefaultGithubCliConnectionId(id)) return defaultGithubCliConnection()
    const found = this.list().find((connection) => connection.id === id)
    if (!found) throw new HttpError(404, 'Source control connection not found')
    return found
  }
  save(value: unknown): ForgeConnection {
    const input = decode(forgeConnectionInputSchema, value)
    if (isDefaultGithubCliConnectionId(input.id))
      throw new HttpError(400, 'Default GitHub CLI is built in and cannot be edited')
    const old = input.id ? this.rows().find((row) => row.id === input.id) : undefined
    if (input.id && !old) throw new HttpError(404, 'Source control connection not found')
    if (old && input.revision && old.revision !== input.revision)
      throw new HttpError(
        409,
        'Source control connection changed on another device. Reload before saving.',
      )
    if (
      input.provider === 'github' &&
      !['gh', 'gh-wrapper', 'token', 'environment'].includes(input.credential)
    )
      throw new HttpError(
        400,
        'Use GitHub CLI authentication on the runtime for GitHub connections',
      )
    const url =
      input.provider === 'azure-devops'
        ? canonicalAzureUrl(new URL(input.baseUrl))
        : new URL(input.baseUrl)
    url.pathname = url.pathname.replace(/\/+$/, '')
    const baseUrl = url.toString().replace(/\/$/, '')
    if (
      input.provider === 'github' &&
      (url.protocol !== 'https:' || url.port !== '' || url.pathname !== '/')
    )
      throw new HttpError(400, 'Use an HTTPS GitHub hostname without a port or path')
    if (
      input.deployment === 'datacenter' &&
      (input.provider !== 'bitbucket' ||
        ['bitbucket.org', 'api.bitbucket.org'].includes(url.hostname) ||
        url.search ||
        url.hash ||
        url.username ||
        url.password)
    )
      throw new HttpError(400, 'Enter the address of your Bitbucket Data Center server.')
    if (
      input.deployment === 'datacenter' &&
      !['token', 'environment', 'reference'].includes(input.credential)
    )
      throw new HttpError(400, 'Use a personal access token for Bitbucket Data Center.')
    if (
      input.provider === 'bitbucket' &&
      input.deployment !== 'datacenter' &&
      baseUrl !== 'https://api.bitbucket.org/2.0'
    )
      throw new HttpError(
        400,
        'Bitbucket Cloud uses https://api.bitbucket.org/2.0. Select Data Center for a self-hosted server.',
      )
    if (
      input.provider === 'azure-devops' &&
      (url.protocol !== 'https:' ||
        url.port !== '' ||
        url.hostname !== 'dev.azure.com' ||
        !/^\/[^/]+$/.test(url.pathname))
    )
      throw new HttpError(
        400,
        'Use https://dev.azure.com/your-organization for Azure DevOps Services',
      )
    // Changing the server/provider must never silently reuse a credential for another host.
    const reusable =
      old?.baseUrl === baseUrl && old.provider === input.provider && old.username === input.username
    const token =
      input.credential === 'token'
        ? (input.token ?? (reusable ? old?.token : undefined))
        : undefined
    if (input.credential === 'token' && !token)
      throw new HttpError(400, 'Enter an API token for this connection')
    const secret =
      input.credential === 'reference'
        ? (input.secret ?? (reusable ? old?.secret : undefined))
        : undefined
    if (input.credential === 'reference' && !secret)
      throw new HttpError(400, 'Enter a secret manager reference for this connection')
    const record = decode(storedSchema, {
      ...input,
      baseUrl,
      token,
      secret,
      secretProvider: secret?.provider,
      environmentFingerprint:
        input.credential === 'environment' ? environmentFingerprint(input.tokenEnv) : undefined,
      id: input.id ?? randomUUID(),
      revision: randomUUID(),
    })
    this.db
      .prepare('INSERT OR REPLACE INTO forge_connections(id,value) VALUES(?,?)')
      .run(record.id, JSON.stringify(record))
    if (old) this.forgetCredentials(old.id)
    return decode(forgeConnectionSchema, record)
  }
  remove(id: string, revision?: string) {
    if (isDefaultGithubCliConnectionId(id))
      throw new HttpError(400, 'Default GitHub CLI is built in and cannot be removed')
    const current = this.get(id)
    if (revision && current.revision !== revision)
      throw new HttpError(
        409,
        'This source control connection changed on another device. Reload before removing it.',
      )
    this.db.prepare('DELETE FROM forge_connections WHERE id=?').run(id)
    this.forgetCredentials(id)
    this.secretGenerations.delete(id)
  }
  /** Stops vault CLIs still reading a connection credential when the runtime shuts down. */
  dispose() {
    return this.secrets.close()
  }
  /**
   * Resolves the host-private reference for this exact connection revision. The value is
   * returned only to the request using it; it is never stored, logged or included in errors.
   */
  private async referenceSecret(connection: ForgeConnection, signal?: AbortSignal) {
    const changed = () =>
      new HttpError(409, 'This source control account changed. Refresh before continuing.')
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = this.rows().find((item) => item.id === connection.id)
      if (!row?.secret || row.revision !== connection.revision) throw changed()
      const reference = row.secret
      const generation = this.secretGenerations.get(row.id) ?? 0
      let value: string
      try {
        value = await this.secrets.value(reference, signal)
      } catch (cause) {
        if (signal?.aborted || cause instanceof OwnedProcessShutdownError) throw cause
        const label =
          secretReferenceProviders.find((item) => item.id === reference.provider)?.name ??
          'secret manager'
        throw new HttpError(
          400,
          `Could not read this connection’s ${label} reference. Check the provider login on the runtime host, then refresh.`,
        )
      }
      // A refresh or rejection during the lookup must not hide the rotated value behind this read.
      if ((this.secretGenerations.get(row.id) ?? 0) !== generation) continue
      if (this.rows().find((item) => item.id === connection.id)?.revision !== connection.revision)
        throw changed()
      return value
    }
    throw new HttpError(409, 'This connection’s secret reference keeps changing. Try again.')
  }
  secret(id: string) {
    const row = this.rows().find((item) => item.id === id)
    if (!row) throw new HttpError(404, 'Source control connection not found')
    const token = row.credential === 'environment' ? process.env[row.tokenEnv ?? ''] : row.token
    if (!token)
      throw new HttpError(
        400,
        row.credential === 'environment'
          ? `Set ${row.tokenEnv} on the runtime host, then restart the runtime`
          : 'Configure this connection’s API token',
      )
    return token
  }
  async reconcileCli(id: string, cwd?: string) {
    const row = this.rows().find((item) => item.id === id)
    if (!row || row.credential !== 'cli') return this.get(id)
    const cli = this.cli
    if (!cli) throw new HttpError(400, 'CLI accounts are not configured')
    // Reconciling runs before every read; reuse the account lookup like other CLI credentials.
    // The key follows the account configuration, not the revision a reconciled fingerprint bumps.
    const identity = await this.cachedCli(
      [
        row.id,
        'identity',
        row.provider,
        row.baseUrl,
        row.cliTool ?? '',
        row.cliProfile ?? '',
        cwd ?? '',
      ].join('\0'),
      () => cli.identity(row, cwd),
    )
    const cliFingerprint = createHash('sha256').update(identity).digest('hex')
    const current = this.rows().find((item) => item.id === id)
    if (
      !current ||
      (current.revision !== row.revision && current.cliFingerprint !== cliFingerprint)
    )
      throw new HttpError(409, 'This source control account changed. Refresh before continuing.')
    if (current.cliFingerprint !== cliFingerprint) {
      const next = {
        ...row,
        cliFingerprint,
        revision: randomUUID(),
      }
      this.transaction(() => {
        this.db
          .prepare('UPDATE forge_connections SET value=? WHERE id=?')
          .run(JSON.stringify(next), id)
        this.onRevision?.(id, next.revision)
      })
    }
    return this.get(id)
  }
  async githubToken(id: string, cwd?: string): Promise<string | undefined> {
    return (await this.githubCredential(id, cwd)).token
  }
  /** A rejection belongs to this selected source and lookup generation, not a later login. */
  async githubCredential(
    id: string,
    cwd?: string,
  ): Promise<{
    token: string | undefined
    onUnauthorized: () => void
    source?: GithubCredentialSource
  }> {
    const connection = this.get(id)
    if (
      connection.provider !== 'github' ||
      (connection.credential === 'gh' && !connection.cliProfile)
    )
      return { token: undefined, onUnauthorized: () => {} }
    if (connection.credential === 'token' || connection.credential === 'environment')
      return {
        token: this.secret(id),
        onUnauthorized: () => {},
        source: connection.credential === 'token' ? 'settings' : 'environment',
      }
    const cli = this.cli
    if (!cli) throw new HttpError(400, 'CLI accounts are not configured')
    const key = [
      connection.id,
      connection.revision,
      'github-token',
      cwd ?? '',
      cli.githubCredentialSource(),
    ].join('\0')
    const value = this.cachedCli(key, async () => (await cli.githubToken(connection, cwd)) ?? '')
    return {
      token: (await value) || undefined,
      source: connection.credential === 'gh-wrapper' ? 'gh-wrapper' : 'gh',
      onUnauthorized: () => {
        if (this.cliCredentials.get(key)?.value === value) this.cliCredentials.delete(key)
      },
    }
  }
  authorization(
    id: string,
    git = false,
    cwd?: string,
    signal?: AbortSignal,
  ): string | Promise<string> {
    const connection = this.get(id)
    if (connection.credential === 'cli') {
      const cli = this.cli
      if (!cli) throw new HttpError(400, 'CLI accounts are not configured')
      if (['gitea', 'forgejo'].includes(connection.provider) && git) return ''
      return this.cachedCli(
        [connection.id, connection.revision, git ? 'git' : 'api', cwd ?? ''].join('\0'),
        () => cli.authorization(connection, git, cwd),
      )
    }
    if (connection.credential === 'reference')
      return this.referenceSecret(connection, signal).then((token) =>
        bitbucketAuthorization(connection, git, token),
      )
    const token = this.secret(id)
    if (connection.provider === 'bitbucket') return bitbucketAuthorization(connection, git, token)
    if (connection.provider === 'azure-devops')
      return `Basic ${Buffer.from(`:${token}`).toString('base64')}`
    if (connection.provider === 'gitlab' && !git) return `Bearer ${token}`
    if (git)
      return `Basic ${Buffer.from(`${connection.username || 'oauth2'}:${token}`).toString('base64')}`
    return `token ${token}`
  }
  gitAuthorization(id: string, remote: string, cwd?: string, signal?: AbortSignal) {
    const connection = this.get(id),
      url = new URL(remote)
    const base = new URL(forgeWebBase(connection) + '/')
    if (!withinForgeServer(url, base) || url.search || url.hash)
      throw new HttpError(
        400,
        'The Git remote is outside this source control connection. Check its clone URL before continuing.',
      )
    if (connection.provider === 'github')
      return this.githubToken(id, cwd).then((token) =>
        token ? `Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` : '',
      )
    return this.authorization(id, true, cwd, signal)
  }
}
function bitbucketAuthorization(connection: ForgeConnection, git: boolean, token: string) {
  if (connection.deployment === 'datacenter') return 'Bearer ' + token
  return `Basic ${Buffer.from(`${git ? 'x-bitbucket-api-token-auth' : connection.username}:${token}`).toString('base64')}`
}
export function connectionHttp(
  connections: ForgeConnections,
  connection: ForgeConnection,
  cwd?: string,
) {
  return new ForgeHttp(
    connection,
    () => {
      if (connections.get(connection.id).revision !== connection.revision)
        throw new HttpError(409, 'This source control account changed. Refresh before continuing.')
      return connections.authorization(connection.id, false, cwd)
    },
    fetch,
    () => connections.forgetCredentials(connection.id),
  )
}
