import { shouldUseGitRepoForThread } from '@dovo/protocol'
import { githubRead } from '../../retrieval/request.js'
import { retrievalContext, retrievalLocal, type RetrievalHook } from '../../retrieval/context.js'
import {
  includedWorktreeFiles,
  copyWorktreeFiles,
  parseSparseWorktreePatterns,
} from './worktree-include.js'
import {
  addExcludedPath,
  cloneWorktreeCaches,
  cloneWorktreeTreeCoW,
  copyFileWithReflink,
  parseDiffNameStatus,
  parseStatusExclusions,
  probeCopyOnWrite,
  type LockfileHashes,
} from './cow-clone.js'
import { worktreeRecords } from './worktree-records.js'
import { workingGitStatus } from './working-status.js'
import {
  assertPinnedGitFolders,
  assertSafeGitRef,
  gitAddWithoutGitlinks,
  gitlinkPaths,
  gitSubcommandIndex,
  hardenedGitArguments,
  gitEnvironmentWithoutWatcher,
  hardenedGitEnvironment,
  sweepStaleCheckpointLocks,
  type PinnedGitLayout,
} from './hardened-git.js'
import {
  stopOwnedChild,
  OwnedProcessShutdownError,
} from '../../agents/execution/stop-owned-child.js'
import { createHash, randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { spawn, execFile } from 'node:child_process'
import { createFilePreview } from './file-preview.js'
import { GitBlobReader } from './cat-file-batch.js'
import { detectInstalledOpeners, type InstalledOpener } from './installed-openers.js'
import { folderOpenCommand, launchDesktop } from './open-folder.js'
import type { RepositoryOpenTarget } from '@dovo/protocol'
import type { FilePreview, FilePreviewMetadata } from '@dovo/protocol'
import { GithubBudget } from './github-budget.js'
import type { GithubResponseInfo } from './github-rate-limit.js'
import {
  githubAccessError,
  githubRequestRepository,
  type GithubAccessContext,
} from './github-access.js'
import {
  GithubApiError,
  GithubCredentials,
  GithubTransport,
  parseGithubApiArgs,
} from './github-transport.js'
import { gitRemoteIdentity } from '@dovo/protocol'
import { defaultShell, shellArguments } from '../../terminal/shell.js'
import { mutableStruct, mutableArray } from '@dovo/protocol'
import { decode, urlSchema } from '@dovo/protocol'
import {
  readFile,
  writeFile,
  stat,
  lstat,
  readdir,
  readlink,
  open,
  mkdir,
  rmdir,
  mkdtemp,
  rm,
  utimes,
  realpath,
} from 'node:fs/promises'
import { join, dirname, basename, resolve, isAbsolute } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { Schema } from 'effect'
import { commandsSchema, REPOSITORY_CLONE_TIMEOUT_MS, type CommandSettings } from '@dovo/protocol'
import type { ChangedFile } from '@dovo/protocol'
import type { Task } from '@dovo/protocol'
import { exec, ProcessError, processEnvironment } from '../../process.js'
import { HttpError, errorMessage } from '../../errors.js'
import { repositoryPath, safeFile } from '../repositories/paths.js'
import { replaceFileContents, withFileWrite } from '../repositories/file-writes.js'
/** Recorded fork point of a task branch; see `Task['worktreeBase']`. */
export type BranchBase = { branch?: string; ref?: string; commit?: string }
export type GithubAccount = {
  host: string
  token: string
  env?: Record<string, string>
  onUnauthorized?: () => void
  beforeDispatch?: () => void
  access?: GithubAccessContext
}
// Shared between service instances; linked worktrees write the same config file. Entries
// exist only while Studio owns or is waiting for a write. External Git keeps its own locks.
const sharedConfigWrites = new Map<string, Promise<void>>()
const unconfirmedCheckoutCommands = new Map<string, Set<OwnedProcessShutdownError>>()
const preparationOwnership = new AsyncLocalStorage<ReadonlyMap<string, string>>()
function changesRepositoryIdentity(args: readonly string[]) {
  // Branch switches can change includeIf.onbranch, even without editing config.
  if (args[0] === 'checkout' || args[0] === 'switch') return true
  if (args[0] === 'remote')
    return ['add', 'rename', 'remove', 'rm', 'set-head', 'set-branches', 'set-url'].includes(
      args[1] ?? '',
    )
  return (
    args[0] === 'config' &&
    args[1] !== 'get' &&
    args[1] !== 'list' &&
    !args.some((arg) =>
      ['--get', '--get-all', '--get-regexp', '--get-urlmatch', '--list', '-l'].includes(arg),
    )
  )
}
function parseStatusCheckRollupArgs(args: readonly string[], defaultHost: string) {
  if (args[0] !== 'pr' || args[1] !== 'view' || !args[2] || !/^[1-9]\d*$/.test(args[2]))
    return undefined
  let repo: string | undefined
  let jsonFields: string | undefined
  for (let index = 3; index < args.length; index++) {
    const flag = args[index]
    if (flag === '--repo' && index + 1 < args.length) repo = args[++index]
    else if (flag === '--json' && index + 1 < args.length) jsonFields = args[++index]
    else return undefined
  }
  if (!repo || jsonFields !== 'statusCheckRollup') return undefined
  const parts = repo.split('/')
  const [host, owner, name] =
    parts.length === 3 ? parts : parts.length === 2 ? [defaultHost, parts[0]!, parts[1]!] : []
  if (
    !host ||
    !owner ||
    !name ||
    !/^[a-zA-Z0-9.-]+(?::[0-9]+)?$/.test(host) ||
    !/^[A-Za-z0-9_.-]+$/.test(owner) ||
    !/^[A-Za-z0-9_.-]+$/.test(name) ||
    owner === '.' ||
    owner === '..' ||
    name === '.' ||
    name === '..'
  )
    return undefined
  return { host, owner, name, number: Number(args[2]) }
}
const MAX_WORKING_STAT_FILES = 2000
const WORKING_STAT_CONCURRENCY = 12
const INLINE_PREVIEW_CONCURRENCY = 8
const MAX_CHANGED_FILE_CACHE = 2048
const MAX_BLOB_PREVIEW_CACHE = 64
const MAX_BLOB_PREVIEW_BYTES = 12 * 1024 * 1024
const MAX_BLOB_PREVIEW_ENTRY_BYTES = 3 * 1024 * 1024
const MAX_TREE_ENTRY_CACHE = 512
const IMMUTABLE_HEX_OBJECT = /^[a-f0-9]{40,64}$/i

function estimatePreviewBytes(preview: FilePreview): number {
  return (
    (preview.before?.text?.length ?? 0) +
    (preview.before?.image?.length ?? 0) +
    (preview.after?.text?.length ?? 0) +
    (preview.after?.image?.length ?? 0) +
    (preview.patch?.length ?? 0) +
    256
  )
}

function validateWorkingRelativePath(name: string) {
  if (
    !name ||
    name.includes('\\') ||
    name.includes('\0') ||
    name.split('/').some((part) => part === '.git' || part === '..') ||
    ['.', '..'].includes(name)
  )
    throw new HttpError(400, 'Invalid file path')
}

async function mapConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    for (;;) {
      const index = next++
      if (index >= items.length) return
      results[index] = await fn(items[index]!, index)
    }
  })
  await Promise.all(workers)
  return results
}

export class GitService {
  retrieval?: RetrievalHook
  private pendingChanges = new Map<string, Promise<ChangedFile[]>>()
  private changedFileCache = new Map<string, ChangedFile>()
  private getCachedChange(key: string) {
    const cached = this.changedFileCache.get(key)
    if (!cached) return undefined
    this.changedFileCache.delete(key)
    this.changedFileCache.set(key, cached)
    return cached
  }
  private rememberCachedChange(key: string, file: ChangedFile) {
    this.changedFileCache.delete(key)
    this.changedFileCache.set(key, file)
    if (this.changedFileCache.size > MAX_CHANGED_FILE_CACHE) {
      const oldest = this.changedFileCache.keys().next().value
      if (oldest !== undefined) this.changedFileCache.delete(oldest)
    }
  }
  private pendingBranchSnapshots = new Map<
    string,
    Promise<{ before: string; after: string; base: string }>
  >()
  private branchComparisons = new Map<
    string,
    {
      paths: Set<string>
      sides: Map<string, Pick<FilePreviewMetadata, 'before' | 'after'>>
      before: string
      after: string
    }
  >()
  private blobPreviewCache = new Map<string, { preview: FilePreview; bytes: number }>()
  private blobPreviewCacheBytes = 0
  private pendingBlobPreviews = new Map<string, Promise<FilePreview>>()
  private treeEntryCache = new Map<string, NonNullable<FilePreviewMetadata['before']> | null>()
  private getCachedBlobPreview(key: string): FilePreview | undefined {
    const cached = this.blobPreviewCache.get(key)
    if (!cached) return undefined
    this.blobPreviewCache.delete(key)
    this.blobPreviewCache.set(key, cached)
    return cached.preview
  }
  private rememberBlobPreview(key: string, preview: FilePreview) {
    const bytes = estimatePreviewBytes(preview)
    if (bytes > MAX_BLOB_PREVIEW_ENTRY_BYTES) return
    const existing = this.blobPreviewCache.get(key)
    if (existing) {
      this.blobPreviewCacheBytes -= existing.bytes
      this.blobPreviewCache.delete(key)
    }
    this.blobPreviewCache.set(key, { preview, bytes })
    this.blobPreviewCacheBytes += bytes
    while (
      this.blobPreviewCache.size > MAX_BLOB_PREVIEW_CACHE ||
      this.blobPreviewCacheBytes > MAX_BLOB_PREVIEW_BYTES
    ) {
      const oldest = this.blobPreviewCache.entries().next().value
      if (!oldest) break
      this.blobPreviewCache.delete(oldest[0])
      this.blobPreviewCacheBytes -= oldest[1].bytes
    }
  }
  private async cachedTreeFile(
    cwd: string,
    tree: string,
    path: string,
  ): Promise<NonNullable<FilePreviewMetadata['before']> | undefined> {
    if (!IMMUTABLE_HEX_OBJECT.test(tree)) {
      return (await this.treeFiles(cwd, tree, [path])).get(path)
    }
    const key = `${cwd}\0${tree}\0${path}`
    const cached = this.treeEntryCache.get(key)
    if (cached !== undefined) {
      this.treeEntryCache.delete(key)
      this.treeEntryCache.set(key, cached)
      return cached ?? undefined
    }
    const found = (await this.treeFiles(cwd, tree, [path])).get(path)
    this.treeEntryCache.set(key, found ?? null)
    if (this.treeEntryCache.size > MAX_TREE_ENTRY_CACHE) {
      const oldest = this.treeEntryCache.keys().next().value
      if (oldest !== undefined) this.treeEntryCache.delete(oldest)
    }
    return found
  }
  private sharedReaders = new Map<string, { until: number; value: Promise<string> }>()
  async retrievalReader(account: GithubAccount) {
    const key = createHash('sha256')
      .update(account.host + account.token)
      .digest('hex')
    let reader = this.sharedReaders.get(key)
    if (!reader || reader.until < Date.now()) {
      const value = retrievalLocal(async () => {
        const user = decode(
          mutableStruct({
            id: Schema.Number.pipe(
              Schema.check(Schema.isInt()),
              Schema.check(Schema.isGreaterThan(0)),
            ),
          }),
          JSON.parse(
            await this.githubAccount(
              ['api', '--hostname', account.host, 'user'],
              undefined,
              undefined,
              account,
            ),
          ),
        )
        return createHash('sha256')
          .update(JSON.stringify(['github', account.host.toLowerCase(), String(user.id)]))
          .digest('hex')
      })
      reader = { until: Date.now() + 600000, value }
      this.sharedReaders.set(key, reader)
      if (this.sharedReaders.size > 100)
        this.sharedReaders.delete(this.sharedReaders.keys().next().value!)
      void value.catch(() => {
        if (this.sharedReaders.get(key)?.value === value) this.sharedReaders.delete(key)
      })
    }
    return reader.value
  }
  private githubBudget = new GithubBudget()
  private activePushes = new Map<string, AbortController>()
  private githubCredentials = new GithubCredentials(() => this.settings().gh)
  private githubTransport = new GithubTransport()
  private githubInFlight = new Map<
    string,
    {
      background: boolean
      maxBytes?: number
      promise: Promise<string>
      responses: GithubResponseInfo[]
      unauthorized: boolean
    }
  >()
  /** `gh api` requests go to GitHub's API with a token gh mints per host and checkout; the
   * other gh commands (repo view, auth status, repo create) still run the CLI. */
  private async githubApiRequest(
    cwd: string,
    args: string[],
    env: NodeJS.ProcessEnv,
    background: boolean,
    input?: string,
    maxBytes?: number,
    onUnauthorized?: () => void,
    beforeDispatch?: () => void,
    access?: GithubAccessContext,
  ) {
    const request = parseGithubApiArgs(args, input)
    const audited = [this.settings().gh, ...args]
    this.audit?.(cwd, audited)
    const responses: GithubResponseInfo[] = []
    const diagnostics = {
      host: request.host,
      method: request.method,
      endpoint: request.path,
      background,
      responses,
    }
    const accessContext = {
      ...access,
      host: request.host,
      repository: access?.repository ?? githubRequestRepository(request),
      source: access
        ? access.source
        : GithubCredentials.environmentToken(request.host, env)
          ? 'environment'
          : 'gh',
    } satisfies GithubAccessContext
    try {
      const credential = await this.githubCredentials.capture(request.host, cwd, env)
      const token = credential.token
      const key = createHash('sha256')
        .update(JSON.stringify([request.host, token]))
        .digest('hex')
      const useRetrieval =
        Boolean(this.retrieval?.active()) &&
        !retrievalContext()?.local &&
        request.path !== 'user' &&
        request.path !== 'rate_limit'
      const coalesceKey =
        !useRetrieval &&
        request.method === 'GET' &&
        !request.graphql &&
        request.path !== 'user' &&
        request.path !== 'rate_limit'
          ? `${key} ${request.host} ${request.path} ${JSON.stringify(request.query)} ${request.accept ?? ''} ${request.paginate ? '1' : '0'} ${request.slurp ? '1' : '0'}`
          : undefined
      if (coalesceKey) {
        const existing = this.githubInFlight.get(coalesceKey)
        if (
          existing &&
          (!existing.background || background) &&
          (existing.maxBytes === undefined ||
            (maxBytes !== undefined && existing.maxBytes >= maxBytes))
        ) {
          beforeDispatch?.()
          let joined: string
          try {
            joined = await existing.promise
          } catch (error) {
            responses.push(...existing.responses)
            if (existing.unauthorized) {
              credential.onUnauthorized()
              onUnauthorized?.()
            }
            throw error
          }
          responses.push(...existing.responses)
          beforeDispatch?.()
          if (maxBytes !== undefined && Buffer.byteLength(joined) > maxBytes)
            throw new GithubApiError(502, 'GitHub response exceeded its byte limit')
          this.audit?.(cwd, audited, { github: diagnostics })
          return joined
        }
      }
      const flight = coalesceKey
        ? {
            background,
            maxBytes,
            responses: [] as GithubResponseInfo[],
            unauthorized: false,
            promise: Promise.resolve(''),
          }
        : undefined
      const load = () =>
        this.githubBudget.run(
          key,
          async () => {
            beforeDispatch?.()
            const text = await this.githubTransport.send(request, token, {
              maxBytes,
              onResponse: (info) => {
                responses.push(info)
                flight?.responses.push(info)
                if (info.quota) this.githubBudget.observe(key, info.quota, info.resource)
              },
              onUnauthorized: () => {
                if (flight) flight.unauthorized = true
                credential.onUnauthorized()
                onUnauthorized?.()
              },
            })
            return text
          },
          () =>
            this.githubTransport.send(
              parseGithubApiArgs(['api', '--hostname', request.host, 'rate_limit']),
              token,
            ),
          { background, resource: request.graphql ? 'graphql' : 'core' },
        )
      let result: string
      if (useRetrieval && this.retrieval) {
        const reader = await this.retrievalReader({ host: request.host, token })
        beforeDispatch?.()
        if (githubRead(args, input)) {
          result = await this.retrieval.read(
            { provider: 'github', instance: request.host, reader, args, input, watch: background },
            load,
          )
        } else {
          await this.retrieval.invalidate('github', request.host, reader)
          try {
            result = await load()
          } finally {
            await this.retrieval.invalidate('github', request.host, reader)
          }
        }
        beforeDispatch?.()
      } else if (coalesceKey && flight) {
        const promise = load()
        flight.promise = promise
        this.githubInFlight.set(coalesceKey, flight)
        try {
          result = await promise
        } finally {
          if (this.githubInFlight.get(coalesceKey) === flight)
            this.githubInFlight.delete(coalesceKey)
        }
      } else result = await load()
      if (maxBytes !== undefined && Buffer.byteLength(result) > maxBytes)
        throw new GithubApiError(502, 'GitHub response exceeded its byte limit')
      this.audit?.(cwd, audited, { github: diagnostics })
      return result
    } catch (error) {
      const failure = githubAccessError(error, accessContext)
      this.audit?.(cwd, audited, { error: errorMessage(failure), github: diagnostics })
      throw failure
    }
  }
  private async githubStatusCheckRollup(
    cwd: string,
    target: { host: string; owner: string; name: string; number: number },
    env: NodeJS.ProcessEnv,
    background: boolean,
    maxBuffer: number,
    onUnauthorized?: () => void,
    beforeDispatch?: () => void,
    access?: GithubAccessContext,
  ) {
    const query =
      'query($owner:String!,$name:String!,$number:Int!,$after:String){rateLimit{cost limit remaining resetAt} repository(owner:$owner,name:$name){pullRequest(number:$number){commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{__typename ... on CheckRun{name status conclusion detailsUrl} ... on StatusContext{context state targetUrl}}}}}}}}}}'
    const schema = mutableStruct({
      data: Schema.optional(
        Schema.NullOr(
          mutableStruct({
            repository: Schema.optional(
              Schema.NullOr(
                mutableStruct({
                  pullRequest: Schema.optional(
                    Schema.NullOr(
                      mutableStruct({
                        commits: mutableStruct({
                          nodes: mutableArray(
                            Schema.NullOr(
                              mutableStruct({
                                commit: mutableStruct({
                                  statusCheckRollup: Schema.optional(
                                    Schema.NullOr(
                                      mutableStruct({
                                        contexts: mutableStruct({
                                          pageInfo: Schema.optional(
                                            mutableStruct({
                                              hasNextPage: Schema.Boolean,
                                              endCursor: Schema.NullOr(Schema.String),
                                            }),
                                          ),
                                          nodes: mutableArray(
                                            Schema.NullOr(
                                              mutableStruct({
                                                __typename: Schema.optional(Schema.String),
                                                name: Schema.optional(Schema.String),
                                                context: Schema.optional(Schema.String),
                                                status: Schema.optional(Schema.String),
                                                conclusion: Schema.optional(
                                                  Schema.NullOr(Schema.String),
                                                ),
                                                state: Schema.optional(Schema.String),
                                                detailsUrl: Schema.optional(
                                                  Schema.NullOr(Schema.String),
                                                ),
                                                targetUrl: Schema.optional(
                                                  Schema.NullOr(Schema.String),
                                                ),
                                              }),
                                            ),
                                          ),
                                        }),
                                      }),
                                    ),
                                  ),
                                }),
                              }),
                            ),
                          ),
                        }),
                      }),
                    ),
                  ),
                }),
              ),
            ),
          }),
        ),
      ),
    })
    const repository = `${target.owner}/${target.name}`
    const accessContext: GithubAccessContext = {
      ...access,
      host: target.host,
      repository,
      source: access
        ? access.source
        : GithubCredentials.environmentToken(target.host, env)
          ? 'environment'
          : 'gh',
    }
    const items: Array<{
      name?: string
      context?: string
      status?: string
      conclusion?: string | null
      state?: string
      detailsUrl?: string | null
      targetUrl?: string | null
    }> = []
    let after: string | null = null
    for (let page = 0; page < 10; page++) {
      const graphqlArgs = [
        'api',
        '--hostname',
        target.host,
        'graphql',
        '-f',
        `query=${query}`,
        '-f',
        `owner=${target.owner}`,
        '-f',
        `name=${target.name}`,
        '-F',
        `number=${target.number}`,
        ...(after ? ['-f', `after=${after}`] : []),
      ]
      const raw = await this.githubApiRequest(
        cwd,
        graphqlArgs,
        env,
        background,
        undefined,
        maxBuffer,
        onUnauthorized,
        beforeDispatch,
        accessContext,
      )
      const parsed = decode(schema, JSON.parse(raw))
      const pullRequest = parsed.data?.repository?.pullRequest
      if (!pullRequest)
        throw githubAccessError(new GithubApiError(404, 'GitHub API HTTP 404'), accessContext)
      const contexts = pullRequest.commits.nodes[0]?.commit.statusCheckRollup?.contexts
      if (!contexts) break
      for (const node of contexts.nodes) {
        if (!node) continue
        items.push({
          ...(node.name !== undefined ? { name: node.name } : {}),
          ...(node.context !== undefined ? { context: node.context } : {}),
          ...(node.status !== undefined ? { status: node.status } : {}),
          ...(node.conclusion !== undefined ? { conclusion: node.conclusion } : {}),
          ...(node.state !== undefined ? { state: node.state } : {}),
          ...(node.detailsUrl !== undefined ? { detailsUrl: node.detailsUrl } : {}),
          ...(node.targetUrl !== undefined ? { targetUrl: node.targetUrl } : {}),
        })
      }
      if (!contexts.pageInfo?.hasNextPage || !contexts.pageInfo.endCursor) break
      after = contexts.pageInfo.endCursor
    }
    return JSON.stringify({ statusCheckRollup: items })
  }
  private async githubRequest(
    cwd: string,
    args: string[],
    timeout: number,
    maxBuffer: number,
    env: NodeJS.ProcessEnv,
    background = false,
    input?: string,
    onUnauthorized?: () => void,
    beforeDispatch?: () => void,
    discoveredHost?: string,
    access?: GithubAccessContext,
  ) {
    if (args[0] === 'api')
      return this.githubApiRequest(
        cwd,
        args,
        env,
        background,
        input,
        maxBuffer,
        onUnauthorized,
        beforeDispatch,
        access,
      )
    if (input !== undefined) throw new HttpError(400, 'Only gh api requests accept a body')
    const hostIndex = args.indexOf('--hostname')
    const repoIndex = args.indexOf('--repo')
    const repositoryHost =
      repoIndex >= 0 && args[repoIndex + 1]?.split('/').length === 3
        ? args[repoIndex + 1]?.split('/')[0]
        : undefined
    const host =
      (hostIndex >= 0 ? args[hostIndex + 1] : repositoryHost) ??
      discoveredHost ??
      env.GH_HOST ??
      'github.com'
    const rollup = parseStatusCheckRollupArgs(args, host)
    if (rollup)
      return this.githubStatusCheckRollup(
        cwd,
        rollup,
        env,
        background,
        maxBuffer,
        onUnauthorized,
        beforeDispatch,
        access,
      )
    // Local authentication commands must remain usable even while an API bucket is exhausted.
    if (args[0] === 'auth') {
      beforeDispatch?.()
      return this.run(cwd, this.settings().gh, args, timeout, maxBuffer, env)
    }
    const token = await this.githubCredentials.token(host, cwd, env)
    const key = createHash('sha256')
      .update(JSON.stringify([host, token]))
      .digest('hex')
    return this.githubBudget.run(
      key,
      async () => {
        beforeDispatch?.()
        const result = await this.run(cwd, this.settings().gh, args, timeout, maxBuffer, {
          ...env,
          GH_TOKEN: token,
          GH_ENTERPRISE_TOKEN: token,
        })
        if (args.includes('graphql')) this.githubBudget.observeGraphql(key, result)
        return result
      },
      () =>
        this.githubTransport.send(
          parseGithubApiArgs(['api', '--hostname', host, 'rate_limit']),
          token,
        ),
      { background, resource: 'graphql' },
    )
  }
  constructor(
    private settings: () => CommandSettings = () => decode(commandsSchema, {}),
    private audit?: (
      cwd: string,
      args: string[],
      result?: {
        error?: string
        durationMs?: number
        github?: {
          host: string
          method: string
          endpoint: string
          background: boolean
          responses: GithubResponseInfo[]
        }
      },
    ) => void,
    private forgeAuthorization?: (
      connectionId: string,
      remote: string,
      cwd: string,
    ) => string | Promise<string>,
    private repositoryGithubEnvironment?: (cwd: string) => Promise<Record<string, string>>,
    private worktreeCreated?: (common: string, directory: string) => void,
    private repositoryProvider?: (identity: string) => 'github' | undefined,
    private dataDir?: string,
    private worktreeCopyOnWriteEnabled: () => boolean = () => true,
  ) {}
  isWorktreeCopyOnWriteEnabled() {
    return this.worktreeCopyOnWriteEnabled()
  }
  async githubEnvironment(cwd: string) {
    return this.repositoryGithubEnvironment?.(cwd) ?? {}
  }
  private sandboxedCheckouts?: (
    realPath: string,
  ) => PinnedGitLayout | undefined | Promise<PinnedGitLayout | undefined>
  private readonly verifiedGitVersions = new Map<string, Promise<void>>()
  private readonly clonedWorktreeCaches = new Map<
    string,
    { cloned: string[]; lockfiles: LockfileHashes }
  >()
  private readonly lastDirtySnapshots = new Map<
    string,
    {
      tree: string
      head: string
      statusZ: string
      indexSig: string
      fileSigs: Array<{ path: string; sig: string }>
      recordedAtMs: number
    }
  >()
  takeClonedWorktreeCaches(checkout: string) {
    const key = resolve(checkout)
    const entry = this.clonedWorktreeCaches.get(key)
    if (entry) this.clonedWorktreeCaches.delete(key)
    return entry
  }
  moveClonedWorktreeCaches(from: string, to: string) {
    const entry = this.takeClonedWorktreeCaches(from)
    if (entry) this.clonedWorktreeCaches.set(resolve(to), entry)
  }
  /** Enable parallel Git checkout workers (`checkout.workers=0`) without mutating Git argv. */
  parallelCheckoutEnv(base: NodeJS.ProcessEnv = this.nonInteractive()): NodeJS.ProcessEnv {
    const rawCount = Number(base.GIT_CONFIG_COUNT ?? '0')
    const count = Number.isInteger(rawCount) && rawCount >= 0 ? rawCount : 0
    return {
      ...base,
      GIT_CONFIG_COUNT: String(count + 1),
      [`GIT_CONFIG_KEY_${count}`]: 'checkout.workers',
      [`GIT_CONFIG_VALUE_${count}`]: '0',
    }
  }
  /** Checkouts whose Git folders a container sandbox can write. Every Git call in them runs
   * hardened. */
  setSandboxedCheckouts(
    lookup: (
      realPath: string,
    ) => PinnedGitLayout | undefined | Promise<PinnedGitLayout | undefined>,
  ) {
    this.sandboxedCheckouts = lookup
  }
  /** The recorded Git layout when a sandbox can write this folder's checkout. */
  async sandboxLayout(cwd: string) {
    const lookup = this.sandboxedCheckouts
    if (!lookup) return undefined
    return lookup(await realpath(cwd).catch(() => resolve(cwd)))
  }
  /** The hardened environment for a Git process outside `run`, or undefined. */
  private async sandboxEnvironment(cwd: string) {
    const layout = await this.sandboxLayout(cwd)
    if (!layout) return undefined
    await assertPinnedGitFolders(layout)
    return hardenedGitEnvironment(layout, processEnvironment())
  }
  /**
   * Git in a checkout that a sandboxed agent can write must not run code that the agent
   * planted. Uses the recorded Git folders, turns off hooks and the file system monitor, skips
   * nested repositories in status and diff, and keeps `git add` away from gitlinks. Other
   * checkouts keep Git's normal behavior, without starting a file system monitor.
   */
  private async hardenedCall(cwd: string, args: string[], env: NodeJS.ProcessEnv) {
    const subcommand = args[gitSubcommandIndex(args)]
    // A clone creates a new repository and reads nothing from the folder it runs in.
    const layout = subcommand === 'clone' ? undefined : await this.sandboxLayout(cwd)
    if (!layout) return { args, env: gitEnvironmentWithoutWatcher(env), dispose: async () => {} }
    await assertPinnedGitFolders(layout)
    const hardenedEnv = hardenedGitEnvironment(layout, env)
    // The same index as the call itself, which may be a temporary one (GIT_INDEX_FILE).
    const add =
      subcommand === 'add'
        ? await gitAddWithoutGitlinks(
            args,
            gitlinkPaths(
              (
                await exec(this.settings().git, ['ls-files', '--stage', '-z'], {
                  cwd,
                  env: hardenedEnv,
                  timeout: 30000,
                  maxBuffer: 256 * 1024 * 1024,
                })
              ).stdout,
            ),
          )
        : undefined
    return {
      args: add?.args ?? hardenedGitArguments(args),
      env: hardenedEnv,
      dispose: add?.dispose ?? (async () => {}),
    }
  }
  private async run(
    cwd: string,
    executable: string,
    args: string[],
    timeout: number,
    maxBuffer: number,
    env = processEnvironment(),
    signal?: AbortSignal,
  ) {
    this.audit?.(cwd, [executable, ...args])
    try {
      const call =
        executable === this.settings().git
          ? await this.hardenedCall(cwd, args, env)
          : { args, env, dispose: async () => {} }
      try {
        const result = await exec(executable, call.args, {
          cwd,
          env: call.env,
          timeout,
          maxBuffer,
          signal,
        })
        this.audit?.(cwd, [executable, ...args], {})
        return result.stdout
      } finally {
        await call.dispose()
      }
    } catch (error) {
      this.audit?.(cwd, [executable, ...args], {
        error: errorMessage(error),
      })
      throw error
    }
  }
  async setupWorktree(cwd: string, script: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const settings = this.settings()
    const command = settings.shell || defaultShell()
    const args =
      process.platform === 'win32' && !settings.shell
        ? [
            ...shellArguments(settings),
            '-Command',
            `$ErrorActionPreference = 'Stop';\n${script}\nif ($LASTEXITCODE) { exit $LASTEXITCODE }`,
          ]
        : [...shellArguments(settings), '-c', `set -e\n${script}`]
    return this.runOwnedCommand(cwd, command, args, 'Worktree setup', 2 * 1024 * 1024, signal)
  }
  /** A crashed runtime cannot prove that its detached setup commands have stopped. */
  async withWorktreePreparation<T>(
    directory: string,
    operation: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted()
    const canonical = await realpath(directory)
    await this.assertCheckoutAvailable(canonical)
    const reason = `dovo-preparing ${randomUUID()}`
    const records = worktreeRecords(
      await this.command(canonical, ['worktree', 'list', '--porcelain', '-z']),
    )
    const record = records.find((item) => item.path && resolve(item.path) === resolve(canonical))
    if (!record || record.main)
      throw new HttpError(409, 'Worktree preparation requires a registered linked worktree.')
    await this.command(canonical, ['worktree', 'lock', '--reason', reason, canonical])
    const unlock = async () => {
      const output = await this.command(canonical, ['worktree', 'list', '--porcelain', '-z'])
      const own = output.split('\0\0').some((block) => {
        const lines = block.split('\0')
        const path = lines.find((line) => line.startsWith('worktree '))?.slice(9)
        return path && resolve(path) === resolve(canonical) && lines.includes(`locked ${reason}`)
      })
      if (!own)
        throw new HttpError(
          409,
          `Worktree preparation ownership changed at ${canonical}; its lock was preserved.`,
        )
      await this.command(canonical, ['worktree', 'unlock', canonical])
    }
    let outcome: { ok: true; value: T } | { ok: false; error: unknown }
    try {
      signal?.throwIfAborted()
      const ownership = new Map(preparationOwnership.getStore())
      ownership.set(canonical, reason)
      outcome = { ok: true, value: await preparationOwnership.run(ownership, operation) }
    } catch (error) {
      if (error instanceof OwnedProcessShutdownError) {
        // Keep the durable lock as well as the live quarantine until exit is positively confirmed.
        void error.confirmed?.then(unlock).catch((cause: unknown) => {
          this.audit?.(canonical, ['worktree', 'unlock', canonical], { error: errorMessage(cause) })
        })
        throw error
      }
      outcome = { ok: false, error }
    }
    try {
      await unlock()
    } catch (error) {
      if (!outcome.ok)
        throw new AggregateError(
          [outcome.error, error],
          `Worktree preparation failed at ${canonical}; inspect its Git lock before retrying.`,
        )
      throw error
    }
    if (!outcome.ok) throw outcome.error
    return outcome.value
  }
  /** Preparation commands may run hooks or checkout descendants; Stop owns the entire tree. */
  async checkoutCommand(
    cwd: string,
    args: string[],
    signal?: AbortSignal,
    env: NodeJS.ProcessEnv = this.nonInteractive(),
    timeoutMs = 300000,
    input?: string,
  ) {
    const changesIdentity = changesRepositoryIdentity(args)
    if (changesIdentity) this.identities.clear()
    const call = await this.hardenedCall(cwd, args, env)
    try {
      return await this.runOwnedCommand(
        cwd,
        this.settings().git,
        call.args,
        'Git checkout',
        12 * 1024 * 1024,
        signal,
        call.env,
        timeoutMs,
        input,
      )
    } finally {
      await call.dispose()
      if (changesIdentity) this.identities.clear()
    }
  }
  private async runOwnedCommand(
    cwd: string,
    command: string,
    args: string[],
    label: string,
    maxBuffer: number,
    signal?: AbortSignal,
    env = processEnvironment(),
    timeoutMs = 300000,
    input?: string,
  ) {
    signal?.throwIfAborted()
    const ownedPath = await realpath(cwd)
    await this.assertCheckoutAvailable(ownedPath)
    this.audit?.(cwd, [command, ...args])
    const spawnBase = {
      windowsHide: true,
      cwd,
      env,
      detached: process.platform !== 'win32',
    }
    const child =
      input !== undefined
        ? spawn(command, args, { ...spawnBase, stdio: ['pipe', 'pipe', 'pipe'] })
        : spawn(command, args, { ...spawnBase, stdio: ['ignore', 'pipe', 'pipe'] })
    if (input !== undefined && child.stdin) {
      child.stdin.on('error', () => undefined)
      child.stdin.end(input)
    }
    let failure: Error | undefined
    let cleanup: Promise<void> | undefined
    let bytes = 0
    let stdout = ''
    let stderr = ''
    let pipeDeadline: ReturnType<typeof setTimeout> | undefined
    let confirmPipes!: () => void
    const pipesClosed = new Promise<void>((resolve) => {
      confirmPipes = resolve
    })
    child.once('close', confirmPipes)
    let rejectShutdown!: (error: unknown) => void
    const shutdownFailed = new Promise<never>((_resolve, reject) => {
      rejectShutdown = reject
    })
    const stop = (error: Error) => {
      failure ??= error
      if (!cleanup) {
        cleanup = stopOwnedChild(child)
        // A failed kill must report the shutdown error even if close never arrives.
        void cleanup.catch(rejectShutdown)
      }
    }
    const aborted = () => stop(new Error(`${label} cancelled`, { cause: signal?.reason }))
    child.once('exit', () => {
      // Start draining descendants on launcher exit, even when they inherited its pipes.
      // An escaped group retaining those pipes cannot prove shutdown: report a bounded
      // failure and retain ownership until genuine EOF, rather than destroying the evidence.
      cleanup ??= stopOwnedChild(child)
      void cleanup.then(() => {
        if (child.stdout.readableEnded && child.stderr.readableEnded) return
        pipeDeadline = setTimeout(
          () =>
            rejectShutdown(
              new OwnedProcessShutdownError(`${label} output did not drain after launcher exit`, {
                confirmed: pipesClosed,
              }),
            ),
          1000,
        )
      }, rejectShutdown)
    })
    const closed = new Promise<void>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', (code) => {
        if (code === 0 || failure) resolve()
        else reject(new Error(`${label} exited ${code}: ${stderr}`))
      })
      const output = (data: string, error: boolean) => {
        bytes += Buffer.byteLength(data)
        if (bytes > maxBuffer) {
          stop(new Error(`${label} output exceeded ${maxBuffer} bytes`))
          return
        }
        if (error) stderr += data
        else stdout += data
      }
      child.stdout.setEncoding('utf8').on('data', (data: string) => output(data, false))
      child.stderr.setEncoding('utf8').on('data', (data: string) => output(data, true))
    })
    signal?.addEventListener('abort', aborted, { once: true })
    if (signal?.aborted) aborted()
    const timeout = setTimeout(() => stop(new Error(`${label} timed out`)), timeoutMs)
    let outcome: { error: unknown } | undefined
    try {
      await Promise.race([closed, shutdownFailed])
      if (cleanup) await cleanup
      if (failure) throw failure
    } catch (error) {
      outcome = { error }
    } finally {
      clearTimeout(timeout)
      clearTimeout(pipeDeadline)
      signal?.removeEventListener('abort', aborted)
    }
    // Even an exited hook can leave descendants with redirected stdio writing this checkout.
    cleanup ??= stopOwnedChild(child)
    try {
      await cleanup
    } catch (error) {
      if (error instanceof OwnedProcessShutdownError) this.quarantineCheckout(ownedPath, error)
      this.audit?.(cwd, [command, ...args], { error: errorMessage(error) })
      throw error
    }
    if (outcome) {
      if (outcome.error instanceof OwnedProcessShutdownError) {
        this.quarantineCheckout(ownedPath, outcome.error)
      }
      this.audit?.(cwd, [command, ...args], { error: errorMessage(outcome.error) })
      throw outcome.error
    }
    this.audit?.(cwd, [command, ...args], {})
    return stdout
  }
  private quarantineCheckout(path: string, error: OwnedProcessShutdownError) {
    const pending = unconfirmedCheckoutCommands.get(path) ?? new Set<OwnedProcessShutdownError>()
    pending.add(error)
    unconfirmedCheckoutCommands.set(path, pending)
    void error.confirmed?.then(() => {
      pending.delete(error)
      if (!pending.size && unconfirmedCheckoutCommands.get(path) === pending)
        unconfirmedCheckoutCommands.delete(path)
    })
  }
  /** Preparation may fail before Tasks has admitted a provider and recorded its directories. */
  async assertCheckoutAvailable(path: string) {
    const canonical = await realpath(path)
    const error = unconfirmedCheckoutCommands.get(canonical)?.values().next().value
    if (error)
      throw new HttpError(
        409,
        `The checkout at ${canonical} is waiting for a previous command to confirm shutdown; its files were preserved.`,
      )
    // A linked checkout's Git lock survives runtime death. Only the preparation that owns
    // this exact reason may inspect/write it while its detached commands are still alive.
    const gitFile = join(canonical, '.git')
    const entry = await stat(gitFile).catch((cause: unknown) => {
      if (cause instanceof Error && 'code' in cause && cause.code === 'ENOENT') return undefined
      throw cause
    })
    if (!entry?.isFile()) return
    const gitDirectory = (await readFile(gitFile, 'utf8')).replace(/\r?\n$/, '')
    if (!gitDirectory.startsWith('gitdir: ')) return
    const lock = await readFile(
      join(resolve(canonical, gitDirectory.slice(8)), 'locked'),
      'utf8',
    ).catch((cause: unknown) => {
      if (cause instanceof Error && 'code' in cause && cause.code === 'ENOENT') return undefined
      throw cause
    })
    const reason = lock?.replace(/\r?\n$/, '')
    if (
      reason &&
      /^(?:dovo-creating|dovo-preparing) /.test(reason) &&
      preparationOwnership.getStore()?.get(canonical) !== reason
    )
      throw new HttpError(
        409,
        `The checkout at ${canonical} has unfinished preparation (${reason}). Confirm its commands have stopped before unlocking its Git registration; files were preserved.`,
      )
  }
  async command(cwd: string, args: string[], env?: NodeJS.ProcessEnv, signal?: AbortSignal) {
    const changesIdentity = changesRepositoryIdentity(args)
    // Config can be global or shared by linked worktrees. Fence reads on both sides
    // of a write, including partially failed writes; explicit refresh remains available.
    if (changesIdentity) this.identities.clear()
    try {
      return await this.run(cwd, this.settings().git, args, 30000, 12 * 1024 * 1024, env, signal)
    } finally {
      if (changesIdentity) this.identities.clear()
    }
  }
  /** Bounded, interruptible reads for interactive project browsing and search. */
  readCommand(
    cwd: string,
    args: string[],
    limits: { signal?: AbortSignal; timeout?: number; maxBuffer?: number; input?: string } = {},
  ) {
    if (limits.input === undefined)
      return this.run(
        cwd,
        this.settings().git,
        args,
        limits.timeout ?? 5_000,
        limits.maxBuffer ?? 2 * 1024 * 1024,
        undefined,
        limits.signal,
      )
    const executable = this.settings().git
    this.audit?.(cwd, [executable, ...args])
    return this.hardenedCall(cwd, args, processEnvironment()).then(
      (call) => this.readWithInput(cwd, executable, args, call, limits).finally(call.dispose),
      (error: unknown) => {
        this.audit?.(cwd, [executable, ...args], { error: errorMessage(error) })
        throw error
      },
    )
  }
  private readWithInput(
    cwd: string,
    executable: string,
    /** The call as Dovo made it, for the audit. `call` holds the hardened form. */
    args: string[],
    call: { args: string[]; env: NodeJS.ProcessEnv },
    limits: { signal?: AbortSignal; timeout?: number; maxBuffer?: number; input?: string },
  ) {
    return new Promise<string>((resolve, reject) => {
      const child = execFile(
        executable,
        call.args,
        {
          cwd,
          env: call.env,
          windowsHide: true,
          signal: limits.signal,
          timeout: limits.timeout ?? 5_000,
          maxBuffer: limits.maxBuffer ?? 2 * 1024 * 1024,
        },
        (cause, stdout, stderr) => {
          if (cause) {
            this.audit?.(cwd, [executable, ...args], { error: cause.message })
            reject(
              new ProcessError({
                message: cause.message,
                cause,
                code: cause.code,
                signal: cause.signal,
                stdout,
                stderr,
              }),
            )
          } else {
            this.audit?.(cwd, [executable, ...args], {})
            resolve(stdout)
          }
        },
      )
      child.stdin?.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EPIPE') reject(error)
      })
      child.stdin?.end(limits.input)
    })
  }
  /**
   * Reads NUL-delimited Git output one record at a time and keeps distinct records. Git stops
   * after `limit` records, so a large listing never has to fit in one output buffer.
   */
  async nulRecords(cwd: string, args: string[], limit: number, timeout = 30_000) {
    const executable = this.settings().git
    this.audit?.(cwd, [executable, ...args])
    try {
      const call = await this.hardenedCall(cwd, args, processEnvironment())
      try {
        const result = await new Promise<{ records: string[]; truncated: boolean }>(
          (resolve, reject) => {
            const child = spawn(executable, call.args, {
              cwd,
              env: call.env,
              windowsHide: true,
              stdio: ['ignore', 'pipe', 'pipe'],
            })
            const records = new Set<string>()
            let rest: Buffer = Buffer.alloc(0)
            let stderr = ''
            let truncated = false
            let failure: Error | undefined
            const timer = setTimeout(() => {
              failure = new Error(`git ${args.join(' ')} timed out`)
              child.kill()
            }, timeout)
            child.stdout.on('data', (chunk: Buffer) => {
              if (truncated) return
              const data = rest.length ? Buffer.concat([rest, chunk]) : chunk
              let start = 0
              for (let end = data.indexOf(0); end !== -1; end = data.indexOf(0, start)) {
                if (end > start) records.add(data.toString('utf8', start, end))
                start = end + 1
                if (records.size > limit) {
                  truncated = true
                  child.kill()
                  return
                }
              }
              rest = Buffer.from(data.subarray(start))
            })
            child.stderr.setEncoding('utf8').on('data', (data: string) => {
              if (stderr.length < 64 * 1024) stderr += data
            })
            child.once('error', (error) => {
              clearTimeout(timer)
              reject(error)
            })
            child.once('close', (code, signal) => {
              clearTimeout(timer)
              if (failure) return reject(failure)
              if (truncated) return resolve({ records: [...records].slice(0, limit), truncated })
              if (code !== 0) {
                const message = `git ${args.join(' ')} exited ${code ?? signal}: ${stderr}`
                return reject(
                  new ProcessError({
                    message,
                    cause: new Error(message),
                    code: code ?? undefined,
                    signal,
                    stdout: '',
                    stderr,
                  }),
                )
              }
              if (rest.length) records.add(rest.toString('utf8'))
              resolve({ records: [...records], truncated: false })
            })
          },
        )
        this.audit?.(cwd, [executable, ...args], {})
        return result
      } finally {
        await call.dispose()
      }
    } catch (error) {
      this.audit?.(cwd, [executable, ...args], { error: errorMessage(error) })
      throw error
    }
  }
  /** Preparation timings are retained with command activity for startup diagnostics. */
  async measureCheckout<T>(cwd: string, stage: string, operation: () => Promise<T>): Promise<T> {
    const started = performance.now()
    let failure: string | undefined
    try {
      return await operation()
    } catch (error) {
      failure = errorMessage(error)
      throw error
    } finally {
      this.audit?.(cwd, ['worktree-prepare', stage], {
        durationMs: Math.round((performance.now() - started) * 100) / 100,
        ...(failure ? { error: failure } : {}),
      })
    }
  }
  /** Git operations that write repository configuration shared by every linked worktree. */
  sharedConfigCommand(cwd: string, args: string[], env?: NodeJS.ProcessEnv, signal?: AbortSignal) {
    return this.withSharedConfig(cwd, () => this.command(cwd, args, env, signal), signal)
  }
  async withSharedConfig<T>(
    cwd: string,
    operation: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted()
    const common = (
      await this.command(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    ).replace(/\r?\n$/, '')
    const key = await realpath(common)
    const previous = sharedConfigWrites.get(key) ?? Promise.resolve()
    let release!: () => void
    const own = new Promise<void>((resolve) => {
      release = resolve
    })
    // A cancelled waiter must not let its successors pass the still-active earlier writer.
    const pending = previous.then(() => own)
    sharedConfigWrites.set(key, pending)
    void pending.then(() => {
      if (sharedConfigWrites.get(key) === pending) sharedConfigWrites.delete(key)
    })
    let held = false
    try {
      await this.measureCheckout(cwd, 'config-wait', async () => {
        if (signal)
          await new Promise<void>((resolve, reject) => {
            const aborted = () => {
              signal.removeEventListener('abort', aborted)
              reject(signal.reason)
            }
            signal.addEventListener('abort', aborted, { once: true })
            if (signal.aborted) aborted()
            void previous.then(() => {
              signal.removeEventListener('abort', aborted)
              resolve()
            })
          })
        else await previous
      })
      signal?.throwIfAborted()
      this.identities.clear()
      return await operation()
    } catch (error) {
      if (error instanceof OwnedProcessShutdownError) {
        // A rejected Stop is not proof that Git stopped writing shared config.
        held = true
        void error.confirmed?.then(release)
      }
      throw error
    } finally {
      this.identities.clear()
      if (!held) release()
    }
  }
  /** Copy project-local files only into freshly created checkouts, before setup runs. */
  async addWorktree(root: string, directory: string, args: string[], signal?: AbortSignal) {
    signal?.throwIfAborted()
    const executable = this.settings().git
    const canCacheVersion = this.command === GitService.prototype.command
    let verified = canCacheVersion ? this.verifiedGitVersions.get(executable) : undefined
    if (!verified) {
      verified = this.command(root, ['--version']).then((version) => {
        const parts = /git version (\d+)\.(\d+)/.exec(version)
        if (!parts || Number(parts[1]) < 2 || (Number(parts[1]) === 2 && Number(parts[2]) < 36))
          throw new HttpError(
            409,
            'Git 2.36 or newer is required for safely owned worktree creation.',
          )
      })
      if (canCacheVersion) {
        this.verifiedGitVersions.set(executable, verified)
        verified.catch(() => {
          if (this.verifiedGitVersions.get(executable) === verified)
            this.verifiedGitVersions.delete(executable)
        })
      }
    }
    await verified
    const cowEnabled = this.worktreeCopyOnWriteEnabled()
    const files = await this.measureCheckout(root, 'include-files', () =>
      includedWorktreeFiles(root, signal),
    )
    const reason = `dovo-creating ${randomUUID()}`
    let identity: Awaited<ReturnType<typeof lstat>> | undefined
    let canonical: string | undefined
    const registration = async () => {
      const records = (await this.command(root, ['worktree', 'list', '--porcelain', '-z']))
        .split('\0\0')
        .map((block) => block.split('\0'))
      return records.find((record) => {
        const path = record.find((line) => line.startsWith('worktree '))?.slice(9)
        return path && canonical && resolve(path) === resolve(canonical)
      })
    }
    const owns = async () => (await registration())?.includes(`locked ${reason}`) ?? false
    try {
      await this.withSharedConfig(
        root,
        async () => {
          const target = args.at(-1)
          const ref = target && target !== directory ? target : 'HEAD'
          const [, commitRaw] = await Promise.all([
            this.assertCheckoutAvailable(root),
            this.readCommand(
              root,
              ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`],
              {
                signal,
              },
            ),
          ])
          const commit = commitRaw.trim()
          const entry = (
            await this.readCommand(root, ['ls-tree', '-l', commit, '--', '.worktreesparse'], {
              signal,
            })
          ).trim()
          let sparse: string[] = []
          if (entry) {
            const patternFile =
              /^100(?:644|755) blob ([a-f0-9]+) +([0-9]+)\t\.worktreesparse$/.exec(entry)
            if (!patternFile || Number(patternFile[2]) > 32768)
              throw new HttpError(400, '.worktreesparse must be a regular file of at most 32 KiB.')
            sparse = parseSparseWorktreePatterns(
              await this.readCommand(root, ['cat-file', 'blob', patternFile[1]], {
                signal,
                maxBuffer: 32768,
              }),
            )
          }
          // Prefer Copy-on-Write reflinks (macOS APFS clonefile or Linux Btrfs/XFS FICLONE)
          // by default across all CoW-capable filesystems, including small repos, dirty sources,
          // and target commits that differ from the source checkout's HEAD (cloned via CoW + Git delta).
          let cowPlan:
            | {
                excludedPaths: Set<string>
                excludedAncestors: Set<string>
                sourceGitDir: string
                exactMatch: boolean
                deltaCheckoutPaths: string[]
                dirtyTrackedPaths: Set<string>
              }
            | undefined
          const resolvedRoot = resolve(root)
          const resolvedDir = resolve(directory)
          const targetInsideRoot =
            resolvedDir === resolvedRoot || resolvedDir.startsWith(`${resolvedRoot}/`)
          if (cowEnabled && !sparse.length && !targetInsideRoot) {
            const cowCap = await probeCopyOnWrite(root, dirname(directory))
            if (cowCap.supported) {
              const [sourceHead, sourceGitDir, hookPath, customHooksPath, sparseCheckoutConfig] =
                await Promise.all([
                  this.readCommand(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], {
                    signal,
                  }).catch(() => ''),
                  this.readCommand(root, ['rev-parse', '--path-format=absolute', '--git-dir'], {
                    signal,
                  }).catch(() => ''),
                  this.readCommand(
                    root,
                    ['rev-parse', '--path-format=absolute', '--git-path', 'hooks/post-checkout'],
                    { signal },
                  ).catch(() => ''),
                  this.readCommand(root, ['config', '--get', 'core.hooksPath'], { signal }).catch(
                    () => '',
                  ),
                  this.readCommand(root, ['config', '--bool', '--get', 'core.sparseCheckout'], {
                    signal,
                  }).catch(() => ''),
                ])
              const sourceHeadTrimmed = sourceHead.trim()
              const gitDirTrimmed = sourceGitDir.trim()
              const hookPathTrimmed = hookPath.trim()
              const [indexStat, hookStat] = await Promise.all([
                gitDirTrimmed ? stat(join(gitDirTrimmed, 'index')).catch(() => null) : null,
                hookPathTrimmed ? stat(hookPathTrimmed).catch(() => null) : null,
              ])
              const hasPostCheckoutHook =
                !!customHooksPath.trim() || !!(hookStat?.isFile() && (hookStat.mode & 0o111) !== 0)
              const sourceIsSparse = sparseCheckoutConfig.trim() === 'true'
              if (
                sourceHeadTrimmed &&
                gitDirTrimmed &&
                indexStat &&
                !hasPostCheckoutHook &&
                !sourceIsSparse
              ) {
                const sameCommit = sourceHeadTrimmed === commit
                const [submodulesEntry, statusZ, diffZ] = await Promise.all([
                  this.readCommand(root, ['ls-tree', '-rz', commit], {
                    signal,
                    timeout: 15_000,
                    maxBuffer: 16 * 1024 * 1024,
                  })
                    .then((tree) => (/(?:^|\0)160000 |\t\.gitmodules\0/.test(tree) ? 'skip' : ''))
                    .catch(() => 'skip'),
                  this.readCommand(
                    root,
                    ['--no-optional-locks', 'status', '--porcelain=v1', '--ignored=matching', '-z'],
                    { signal, timeout: 15_000, maxBuffer: 16 * 1024 * 1024 },
                  ).catch(() => null),
                  sameCommit
                    ? Promise.resolve('')
                    : this.readCommand(
                        root,
                        ['diff', '--name-status', '-z', '--no-renames', sourceHeadTrimmed, commit],
                        { signal, timeout: 15_000, maxBuffer: 16 * 1024 * 1024 },
                      ).catch(() => null),
                ])
                if (!submodulesEntry.trim() && statusZ !== null && diffZ !== null) {
                  const parsed = parseStatusExclusions(statusZ)
                  const diff = sameCommit
                    ? { changedPaths: new Set<string>(), checkoutPaths: [] as string[] }
                    : parseDiffNameStatus(diffZ)
                  for (const changed of diff.changedPaths) {
                    addExcludedPath(changed, parsed.excludedPaths, parsed.excludedAncestors)
                  }
                  cowPlan = {
                    excludedPaths: parsed.excludedPaths,
                    excludedAncestors: parsed.excludedAncestors,
                    sourceGitDir: gitDirTrimmed,
                    exactMatch: sameCommit && parsed.cleanTracked,
                    deltaCheckoutPaths: diff.checkoutPaths,
                    dirtyTrackedPaths: parsed.dirtyTrackedPaths,
                  }
                }
              }
            }
          }
          // Git accepts an empty folder. Creating it exclusively gives us an identity before
          // checkout hooks run, so a confirmed cancellation can clean only this attempt.
          try {
            await mkdir(directory)
          } catch (error) {
            if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
              throw new HttpError(
                409,
                `The checkout path ${directory} already exists; its files were preserved.`,
              )
            throw error
          }
          canonical = await realpath(directory)
          identity = await lstat(canonical)
          const deferCheckout = sparse.length > 0 || !!cowPlan
          await this.measureCheckout(root, 'checkout', () =>
            this.checkoutCommand(
              root,
              [
                'worktree',
                'add',
                '--lock',
                '--reason',
                reason,
                ...(deferCheckout ? ['--no-checkout'] : []),
                ...args,
              ],
              signal,
              this.parallelCheckoutEnv(),
            ),
          )
          signal?.throwIfAborted()
          const created = await lstat(canonical)
          if (created.dev !== identity.dev || created.ino !== identity.ino || !(await owns()))
            throw new HttpError(
              409,
              'The worktree registration changed during creation; its files were preserved.',
            )
          if (sparse.length) {
            const checkedOutCommit = (await this.command(canonical, ['rev-parse', 'HEAD'])).trim()
            if (checkedOutCommit !== commit)
              throw new HttpError(
                409,
                'The target ref changed during worktree creation. Try again.',
              )
            const checkout = canonical
            const ownership = new Map(preparationOwnership.getStore())
            ownership.set(checkout, reason)
            await preparationOwnership.run(ownership, async () => {
              await this.checkoutCommand(
                checkout,
                ['sparse-checkout', 'set', '--no-cone', '--', ...sparse],
                signal,
              )
              await this.checkoutCommand(
                checkout,
                ['read-tree', '-mu', 'HEAD'],
                signal,
                this.parallelCheckoutEnv(),
              )
            })
          } else if (cowPlan) {
            const checkout = canonical
            const ownership = new Map(preparationOwnership.getStore())
            ownership.set(checkout, reason)
            await preparationOwnership.run(ownership, async () => {
              let cowVerified = false
              try {
                await this.measureCheckout(root, 'cow-tree', () =>
                  cloneWorktreeTreeCoW(root, checkout, {
                    excludedPaths: cowPlan.excludedPaths,
                    excludedAncestors: cowPlan.excludedAncestors,
                    sourceGitDir: cowPlan.sourceGitDir,
                    seedIndex: cowPlan.exactMatch,
                    signal,
                  }),
                )
                if (!cowPlan.exactMatch) {
                  await this.checkoutCommand(checkout, ['read-tree', 'HEAD'], signal)
                  let pathsToCheckout = cowPlan.deltaCheckoutPaths
                  if (cowPlan.dirtyTrackedPaths.size > 0) {
                    const indexFiles = new Set(
                      (await this.checkoutCommand(checkout, ['ls-files', '-z'], signal))
                        .split('\0')
                        .filter(Boolean),
                    )
                    const combined = new Set(pathsToCheckout)
                    for (const dirtyPath of cowPlan.dirtyTrackedPaths) {
                      if (indexFiles.has(dirtyPath)) combined.add(dirtyPath)
                    }
                    pathsToCheckout = [...combined]
                  }
                  if (pathsToCheckout.length > 0) {
                    await this.checkoutCommand(
                      checkout,
                      ['checkout-index', '-f', '-q', '-z', '--stdin'],
                      signal,
                      this.parallelCheckoutEnv(),
                      300_000,
                      `${pathsToCheckout.join('\0')}\0`,
                    )
                  }
                }
                const postStatus = await this.checkoutCommand(
                  checkout,
                  ['status', '--porcelain=v1', '--untracked-files=normal', '-z'],
                  signal,
                )
                cowVerified = postStatus.length === 0
              } catch (error) {
                if (signal?.aborted) throw error
                cowVerified = false
              }
              if (!cowVerified) {
                // Clean any partial CoW files (preserving `.git`) and fall back to standard Git checkout.
                const entries = await readdir(checkout)
                await Promise.all(
                  entries
                    .filter((entry) => entry !== '.git')
                    .map((entry) => rm(join(checkout, entry), { recursive: true, force: true })),
                )
                await this.checkoutCommand(
                  checkout,
                  ['read-tree', '--reset', '-u', 'HEAD'],
                  signal,
                  this.parallelCheckoutEnv(),
                )
              }
            })
          }
        },
        signal,
      )
      // The durable dovo-creating registration fences this checkout while independent
      // worktrees can acquire the shared config lock and start their own checkout.
      if (!canonical) throw new Error('Missing newly created worktree path')
      const checkout = canonical
      await this.measureCheckout(root, 'copy', () =>
        copyWorktreeFiles(root, checkout, files, signal, cowEnabled),
      )
      if (cowEnabled) {
        const cacheResult = await this.measureCheckout(root, 'cow-caches', () =>
          cloneWorktreeCaches(root, checkout, signal),
        )
        if (cacheResult.cloned.length) {
          this.clonedWorktreeCaches.set(resolve(checkout), {
            cloned: cacheResult.cloned,
            lockfiles: cacheResult.lockfiles,
          })
        }
      }
      await this.withSharedConfig(
        root,
        async () => {
          signal?.throwIfAborted()
          if (!canonical || !identity) throw new Error('Missing worktree ownership')
          const current = await lstat(canonical)
          if (current.dev !== identity.dev || current.ino !== identity.ino || !(await owns()))
            throw new HttpError(
              409,
              'The worktree changed during preparation; its files were preserved.',
            )
          if (this.worktreeCreated) {
            const common = (
              await this.command(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
            ).trim()
            this.worktreeCreated(common, canonical)
          }
          await this.command(root, ['worktree', 'unlock', canonical])
        },
        signal,
      )
    } catch (error) {
      // Never clean while a process may still be writing or before identity was captured.
      if (error instanceof OwnedProcessShutdownError) throw error
      await this.withSharedConfig(root, async () => {
        let cleaned = false
        if (canonical && identity) {
          const current = await lstat(canonical).catch(() => undefined)
          if (current?.dev === identity.dev && current.ino === identity.ino) {
            try {
              const record = await registration()
              // Keep the owned registration fenced if deleting the directory fails. Git's
              // own remove can erase the registration even when files could not be removed.
              if (record?.includes(`locked ${reason}`)) {
                await rm(canonical, { recursive: true, maxRetries: 3, retryDelay: 100 })
                await this.checkoutCommand(root, [
                  'worktree',
                  'remove',
                  '--force',
                  '--force',
                  canonical,
                ])
                cleaned = true
              } else {
                // A failure before registration may leave our empty directory. Never recurse
                // here: nonempty unregistered folders require explicit inspection.
                await rmdir(canonical)
                cleaned = true
              }
            } catch (cleanupError) {
              if (cleanupError instanceof OwnedProcessShutdownError) throw cleanupError
              throw new AggregateError(
                [error, cleanupError],
                `Worktree preparation failed; inspect ${directory} (${reason}).`,
              )
            }
          }
        }
        if (cleaned || signal?.aborted) throw error
        throw new HttpError(
          409,
          `${errorMessage(error)} Worktree preparation did not complete. Inspect ${directory} and its Git registration (${reason}) before retrying; existing files were preserved.`,
        )
      })
    }
  }
  /** Non-interactive Git environment (disables terminal/GCM credential prompts) with optional overrides. */
  nonInteractiveEnv(extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return extra ? { ...this.nonInteractive(), ...extra } : this.nonInteractive()
  }
  // Credential helpers answer or fail; git must never wait on a terminal prompt.
  private nonInteractive() {
    return { ...processEnvironment(), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }
  }
  private publishing = new Set<string>()
  async folderStatus(path: string) {
    const cwd = await repositoryPath(path)
    try {
      await stat(join(cwd, '.git'))
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
        return { initialized: false, remotes: [] }
      throw error
    }
    return {
      initialized: true,
      remotes: (await this.command(cwd, ['remote'])).trim().split('\n').filter(Boolean),
    }
  }
  async assertGithubAuth(cwd: string) {
    const env = { ...processEnvironment(), ...(await this.githubEnvironment(cwd)) }
    await this.run(cwd, this.settings().gh, ['auth', 'status'], 30000, 1024 * 1024, env)
    return env
  }
  async createGithub(
    path: string,
    name: string,
    visibility: 'private' | 'public',
    options: { description?: string; push?: boolean } = {},
  ) {
    const cwd = await repositoryPath(path)
    if (this.publishing.has(cwd))
      throw new HttpError(409, 'Repository creation is already in progress')
    this.publishing.add(cwd)
    try {
      const status = await this.folderStatus(cwd)
      if (status.remotes.length)
        throw new HttpError(
          409,
          'This folder already has a Git remote. Existing remotes will not be replaced.',
        )
      // Validate the selected GitHub account before initializing a local repository.
      const env = await this.assertGithubAuth(cwd)
      if (!status.initialized) await this.command(cwd, ['init', '-b', 'main'])
      const hasHead =
        options.push === true
          ? await this.command(cwd, ['rev-parse', '--verify', 'HEAD'])
              .then(() => true)
              .catch(() => false)
          : false
      const description = options.description?.trim()
      const args = [
        'repo',
        'create',
        name,
        `--${visibility}`,
        '--source',
        cwd,
        '--remote',
        'origin',
        ...(description ? ['--description', description] : []),
        ...(hasHead ? ['--push'] : []),
      ]
      await this.withSharedConfig(cwd, () =>
        this.run(cwd, this.settings().gh, args, 60000, 1024 * 1024, env),
      )
      return this.inspect(cwd)
    } finally {
      this.publishing.delete(cwd)
    }
  }
  async push(path: string, source?: NonNullable<Task['pullRequest']>) {
    const { path: cwd, branch } = await this.inspect(path)
    if (branch === 'detached HEAD') throw new HttpError(409, 'Check out a branch before pushing')
    const [remote, upstreamRef] = (
      await this.command(cwd, [
        'for-each-ref',
        '--format=%(upstream:remotename)%09%(upstream:remoteref)',
        `refs/heads/${branch}`,
      ])
    )
      .trim()
      .split('\t')
    const configuration = (await this.command(cwd, ['config', '--null', '--list']))
      .split('\0')
      .reverse()
    const configured = (key: string) =>
      configuration.find((value) => value.startsWith(`${key}\n`))?.slice(key.length + 1)
    const pushRemote = configured(`branch.${branch}.pushremote`) || configured('remote.pushdefault')
    if (remote === '.' && !pushRemote)
      throw new HttpError(
        409,
        'This branch tracks a local branch. Configure a remote push destination first.',
      )
    const remotes = remote || pushRemote ? [] : (await this.folderStatus(cwd)).remotes
    const destination =
      pushRemote ||
      remote ||
      (remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : undefined)
    if (!destination)
      throw new HttpError(409, 'Choose a Git remote or create a GitHub repository before pushing')
    if (destination === '.')
      throw new HttpError(409, 'Choose a remote push destination, not the local repository')
    const ref = remote && destination === remote ? upstreamRef : `refs/heads/${branch}`
    const sourceUrl = source?.checkoutMode === 'pr-branch' ? source.headCloneUrl : undefined
    const authorization =
      sourceUrl && source?.connectionId
        ? await this.forgeAuthorization?.(source.connectionId, sourceUrl, cwd)
        : undefined
    const env: NodeJS.ProcessEnv = {
      ...this.nonInteractive(),
      ...(await this.githubEnvironment(cwd)),
      ...(sourceUrl ? this.remoteEnvironment(sourceUrl, authorization) : {}),
    }
    const host = env.GH_HOST || 'github.com'
    const gh = "'" + this.settings().gh.replaceAll("'", "'\"'\"'") + "'"
    const pushKey = await realpath(cwd).catch(() => cwd)
    const controller = new AbortController()
    this.activePushes.set(pushKey, controller)
    try {
      await this.sharedConfigCommand(
        cwd,
        [
          '-c',
          `credential.https://${host}.helper=`,
          '-c',
          `credential.https://${host}.helper=!${gh} auth git-credential`,
          'push',
          ...(!remote ? ['--set-upstream'] : []),
          '--',
          destination,
          `HEAD:${ref}`,
        ],
        env,
        controller.signal,
      )
    } catch (error) {
      if (controller.signal.aborted)
        throw new HttpError(499, 'Push canceled. Completed local commits were kept.')
      throw error
    } finally {
      if (this.activePushes.get(pushKey) === controller) this.activePushes.delete(pushKey)
    }
  }
  async cancelPush(path: string): Promise<{ canceled: boolean }> {
    const cwd = await repositoryPath(path).catch(() => path)
    const pushKey = await realpath(cwd).catch(() => cwd)
    const controller = this.activePushes.get(pushKey)
    if (!controller) return { canceled: false }
    controller.abort()
    return { canceled: true }
  }
  private installedOpeners: Promise<InstalledOpener[]> | undefined
  async openTargets() {
    const installed = detectInstalledOpeners()
    this.installedOpeners = installed
    // Registered first, so a failed scan is uncached before any waiting open resumes.
    installed.catch(() => {
      if (this.installedOpeners === installed) this.installedOpeners = undefined
    })
    return { targets: (await installed).map((opener) => opener.target) }
  }
  async openFolder(path: string, target: RepositoryOpenTarget) {
    const cwd = await repositoryPath(path)
    return this.openDesktopPath(cwd, cwd, target)
  }
  async openFile(path: string, target: RepositoryOpenTarget) {
    return this.openDesktopPath(path, dirname(path), target)
  }
  private async openDesktopPath(path: string, cwd: string, target: RepositoryOpenTarget) {
    // A pending listing that fails must not fail this open; it rescans and reports its own error.
    const cached = await this.installedOpeners?.catch(() => undefined)
    const { executable, args, detached } = await folderOpenCommand(path, target, cached)
    if (!detached) {
      await this.run(cwd, executable, args, 10000, 1024 * 1024)
      return
    }
    this.audit?.(cwd, [executable, ...args])
    try {
      await launchDesktop(executable, args, cwd)
      this.audit?.(cwd, [executable, ...args], {})
    } catch (error) {
      this.audit?.(cwd, [executable, ...args], { error: errorMessage(error) })
      throw error
    }
  }
  private identities = new Map<
    string,
    { expires: number; pending: boolean; result: Promise<string | undefined> }
  >()
  private githubIdentityHosts = new Set<string>()
  /** Called only after the selected provider credential successfully verifies with GitHub. */
  confirmGithubHost(host: string) {
    if (this.githubIdentityHosts.has(host.toLowerCase())) return
    this.githubIdentityHosts.add(host.toLowerCase())
    this.identities.clear()
  }
  canonicalRepositoryIdentity(identity: string) {
    return this.githubIdentityHosts.has(identity.split('/')[0].toLowerCase()) ||
      this.repositoryProvider?.(identity) === 'github'
      ? identity.toLowerCase()
      : identity
  }
  repositoryIdentity(path: string, refresh = false) {
    const now = Date.now()
    const cached = this.identities.get(path)
    for (const [key, entry] of this.identities)
      if (key !== path && !entry.pending && entry.expires <= now) this.identities.delete(key)
    if (cached && !refresh && (cached.pending || cached.expires > now)) {
      this.identities.delete(path)
      this.identities.set(path, cached)
      return cached.result
    }
    const result = this.readRepositoryIdentity(path)
    const entry = { expires: now + 300000, pending: true, result }
    if (this.identities.size >= 256 && !this.identities.has(path))
      for (const [key, old] of this.identities) {
        if (old.pending) continue
        this.identities.delete(key)
        break
      }
    if (this.identities.size < 256 || this.identities.has(path)) this.identities.set(path, entry)
    result.then(
      () => {
        entry.pending = false
        // External Git/config/includeIf changes still converge without a watcher per
        // checkout; identity-sensitive writes explicitly refresh before proceeding.
        entry.expires = Date.now() + 300000
      },
      () => {
        // Keep a bounded unavailable state instead of alternating error/pending every snapshot.
        entry.pending = false
        entry.expires = Date.now() + 15000
      },
    )
    return result
  }
  // Non-blocking read for hot paths (e.g. the snapshot route): never spawns git inline.
  // Returns the last known identity, refreshing it in the background so the next poll sees it.
  cachedRepositoryIdentity(path: string) {
    const cached = this.identities.get(path)
    if (!cached || cached.expires <= Date.now()) this.repositoryIdentity(path).catch(() => {})
    return cached?.result
  }
  private async readRepositoryIdentity(path: string) {
    const identity = (remote: string) => {
      const raw = gitRemoteIdentity(remote)
      return raw ? this.canonicalRepositoryIdentity(raw) : undefined
    }
    const remotes = (await this.command(path, ['remote'])).trim().split('\n').filter(Boolean)
    // Prefer the clone's origin: merging every remote would incorrectly merge forks.
    if (remotes.includes('origin'))
      return identity(await this.command(path, ['remote', 'get-url', 'origin']))
    const identities = await Promise.all(
      remotes.map(async (name) => identity(await this.command(path, ['remote', 'get-url', name]))),
    )
    const unique = new Set(identities)
    if (unique.size === 1) return identities[0]
    // Ambiguous remotes remain separate rather than changing identity with the branch.
    return undefined
  }
  private nonGit = new Map<string, number>()
  private rememberNonGit(path: string) {
    if (this.nonGit.size >= 256) this.nonGit.delete(this.nonGit.keys().next().value!)
    this.nonGit.set(resolve(path), Date.now() + 1500)
  }
  async isRepository(cwd: string) {
    if ((this.nonGit.get(resolve(cwd)) ?? 0) > Date.now()) return false
    try {
      return (
        (
          await this.command(cwd, ['rev-parse', '--is-inside-work-tree'], {
            ...processEnvironment(),
            LC_ALL: 'C',
          })
        ).trim() === 'true'
      )
    } catch (error) {
      if (/not a git repository/i.test(errorMessage(error))) {
        this.rememberNonGit(cwd)
        return false
      }
      throw error
    }
  }
  /** Inspect a directory's Git root while preventing General ("No project") threads from binding to a repo at or above `$HOME`. */
  async inspectForThread(path: string, hasProject: boolean) {
    const inspected = await this.inspect(path)
    if (
      !shouldUseGitRepoForThread({
        hasProject,
        repoRoot: inspected.path,
        homeDir: homedir(),
      })
    ) {
      return undefined
    }
    return inspected
  }
  async inspect(path: string) {
    const cwd = await repositoryPath(path)
    if ((this.nonGit.get(cwd) ?? 0) > Date.now()) throw new HttpError(400, 'Not a Git repository')
    const [rootRaw, branchRaw] = await Promise.all([
      this.command(cwd, ['rev-parse', '--show-toplevel']).catch((error) => {
        if (/not a git repository/i.test(errorMessage(error))) this.rememberNonGit(cwd)
        throw error
      }),
      this.command(cwd, ['branch', '--show-current']).catch(() => ''),
    ])
    const root = rootRaw.replace(/\r?\n$/, '')
    await this.assertCheckoutAvailable(root)
    const branch = branchRaw.trim() || 'detached HEAD'
    return {
      path: root,
      branch,
    }
  }
  async cloneGithub(
    repository: {
      name: string
      url: string
    },
    directory: string,
  ) {
    const parent = await repositoryPath(directory).catch((error: unknown) => {
      throw new HttpError(
        400,
        `Choose an existing clone parent folder on the runtime host. ${errorMessage(error)}`,
      )
    })
    const destination = join(parent, repository.name)
    try {
      // Reserve a new directory atomically. Never clone over an existing folder or symlink.
      await mkdir(destination)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
        throw new HttpError(
          409,
          `Destination already exists: ${destination}. Choose another parent folder or add it using Local path.`,
        )
      throw error
    }
    try {
      const gh = "'" + this.settings().gh.replaceAll("'", "'\"'\"'") + "'"
      await this.run(
        parent,
        this.settings().git,
        [
          '-c',
          `credential.https://github.com.helper=!${gh} auth git-credential`,
          'clone',
          '--',
          repository.url,
          destination,
        ],
        REPOSITORY_CLONE_TIMEOUT_MS,
        12 * 1024 * 1024,
        {
          ...processEnvironment(),
          GIT_TERMINAL_PROMPT: '0',
          GCM_INTERACTIVE: 'never',
        },
      )
      return await this.inspect(destination)
    } catch (error) {
      // Keep any downloaded files available for recovery; never recursively remove a checkout.
      throw new HttpError(
        400,
        `Could not clone GitHub repository. Check the repository URL and Git credentials on the runtime host. Inspect ${destination} before retrying; downloaded files may remain. ${errorMessage(error)}`,
      )
    }
  }
  private remoteEnvironment(url: string, authorization?: string) {
    const parsed = new URL(url)
    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    )
      throw new HttpError(400, 'Invalid Git clone URL')
    return {
      ...processEnvironment(),
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'never',
      GIT_TRACE: '0',
      GIT_TRACE_CURL: '0',
      GIT_CURL_VERBOSE: '0',
      GIT_TRACE_PACKET: '0',
      ...(authorization
        ? {
            GIT_CONFIG_COUNT: '3',
            GIT_CONFIG_KEY_0: `http.${url}.extraHeader`,
            GIT_CONFIG_VALUE_0: `Authorization: ${authorization}`,
            GIT_CONFIG_KEY_1: 'credential.helper',
            GIT_CONFIG_VALUE_1: '',
            GIT_CONFIG_KEY_2: 'http.followRedirects',
            GIT_CONFIG_VALUE_2: 'false',
          }
        : {}),
    }
  }
  async cloneRemote(
    repository: {
      name: string
      cloneUrl: string
    },
    directory: string,
    authorization?: string,
    github = false,
  ) {
    const parent = await repositoryPath(directory)
    // Repository names returned by a remote are not trusted filesystem paths.
    if (
      !repository.name ||
      repository.name.includes('/') ||
      repository.name.includes('\\') ||
      repository.name.includes('\0') ||
      ['.', '..'].includes(repository.name)
    )
      throw new HttpError(400, 'Invalid repository directory name')
    const destination = join(parent, repository.name)
    try {
      await mkdir(destination)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
        throw new HttpError(
          409,
          'This destination already exists. Add the existing local checkout or choose another folder.',
        )
      throw error
    }
    const gh = "'" + this.settings().gh.replaceAll("'", "'\"'\"'") + "'"
    try {
      await this.run(
        parent,
        this.settings().git,
        [
          ...(github
            ? ['-c', 'credential.helper=', '-c', `credential.helper=!${gh} auth git-credential`]
            : []),
          'clone',
          '--',
          repository.cloneUrl,
          destination,
        ],
        REPOSITORY_CLONE_TIMEOUT_MS,
        12 * 1024 * 1024,
        this.remoteEnvironment(repository.cloneUrl, authorization),
      )
      return await this.inspect(destination)
    } catch {
      throw new HttpError(
        400,
        `Could not clone this repository. Check its Git access and credentials. Downloaded files may remain in ${destination}; inspect that directory before retrying.`,
      )
    }
  }
  changes(path: string, loadPreviews = true, inlineFileLimit?: number): Promise<ChangedFile[]> {
    const key = `${path}\0${loadPreviews ? 1 : 0}\0${inlineFileLimit ?? 'inf'}`
    const pending = this.pendingChanges.get(key)
    if (pending) return pending
    const scan = this.scanChanges(path, loadPreviews, inlineFileLimit).finally(() => {
      if (this.pendingChanges.get(key) === scan) this.pendingChanges.delete(key)
    })
    this.pendingChanges.set(key, scan)
    return scan
  }
  private async checkoutHead(root: string) {
    try {
      return (await this.command(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])).trim()
    } catch (error) {
      if (!(error instanceof ProcessError) || error.code !== 1) throw error
      const ref = (await this.command(root, ['symbolic-ref', '-q', 'HEAD'])).trim()
      // Only an absent branch is unborn. Do not hide corrupt refs or Git read errors.
      if ((await this.command(root, ['for-each-ref', '--format=%(refname)', ref])).trim())
        throw error
      return undefined
    }
  }
  private async scanChanges(
    path: string,
    loadPreviews: boolean,
    inlineFileLimit = Infinity,
  ): Promise<ChangedFile[]> {
    const { path: root } = await this.inspect(path)
    // Status and HEAD are independent reads; neither takes a repository lock.
    const [status, head] = await Promise.all([
      this.command(
        root,
        ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'],
        { ...processEnvironment(), GIT_OPTIONAL_LOCKS: '0' },
      ),
      this.checkoutHead(root),
    ])
    const changed = new Map(
      status
        .split('\0')
        .filter(Boolean)
        .map((line) => [line.slice(3), workingGitStatus(line.slice(0, 2))] as const),
    )
    const allEntries = [...changed.entries()]
    if (!allEntries.length) return []
    const statCount = Math.min(allEntries.length, MAX_WORKING_STAT_FILES)
    const statEntries = allEntries.slice(0, statCount)
    const names = statEntries.map(([name]) => name)
    const old = head
      ? await this.treeFiles(root, 'HEAD', names)
      : new Map<string, NonNullable<FilePreviewMetadata['before']>>()
    const parentRealpaths = new Map<string, Promise<string>>()
    const scanned = await mapConcurrent(
      statEntries,
      WORKING_STAT_CONCURRENCY,
      async ([name, gitStatus], index) => {
        const before = old.get(name)
        let unreadable = false
        const working = await this.workingFile(root, name, parentRealpaths).catch(() => {
          unreadable = true
          return undefined
        })
        const after = working && { hash: working.hash, size: working.size, mode: working.mode }
        const sides = { before, after }
        const workingRevision = this.workingChangeRevision(before, working?.revision, unreadable)
        const entries = [before, after].filter((side) => side !== undefined)
        const kind: FilePreviewMetadata['kind'] = entries.some((side) => side.mode === '160000')
          ? 'submodule'
          : entries.some((side) => side.mode === '120000')
            ? 'symlink'
            : entries.some((side) => side.size > 64 * 1024)
              ? 'large'
              : 'deferred'
        const totalSize = entries.reduce((sum, side) => sum + side.size, 0)
        const canInline =
          !unreadable &&
          entries.length > 0 &&
          entries.every(
            (side) => side.mode !== '160000' && side.mode !== '120000' && side.size <= 64 * 1024,
          )
        return {
          index,
          name,
          gitStatus,
          before,
          sides,
          workingRevision,
          kind,
          totalSize,
          canInline,
        }
      },
    )
    const deferredEntry = (item: (typeof scanned)[number]): ChangedFile => ({
      path: item.name,
      before: '',
      after: '',
      viewed: false,
      gitStatus: item.gitStatus,
      workingRevision: item.workingRevision,
      preview: { kind: item.kind, ...item.sides },
    })
    const results: ChangedFile[] = new Array<ChangedFile>(allEntries.length)
    for (let i = statCount; i < allEntries.length; i++) {
      const [name, gitStatus] = allEntries[i]!
      results[i] = {
        path: name,
        before: '',
        after: '',
        viewed: false,
        gitStatus,
        preview: { kind: 'deferred' },
      }
    }
    const inlineAllowed =
      loadPreviews &&
      allEntries.length <= inlineFileLimit &&
      allEntries.length <= MAX_WORKING_STAT_FILES
    const inlineCandidates = inlineAllowed
      ? scanned.filter((item) => item.index < 200 && item.canInline)
      : []
    if (inlineCandidates.length) {
      let remaining = 1024 * 1024
      // One batch process serves every embedded old side; it starts only for the first cache-miss read.
      await this.withBlobs(root, async (blobs) => {
        let cursor = 0
        while (cursor < inlineCandidates.length) {
          const batch: typeof inlineCandidates = []
          let batchBudget = remaining
          while (cursor < inlineCandidates.length && batch.length < INLINE_PREVIEW_CONCURRENCY) {
            const item = inlineCandidates[cursor]!
            if (item.totalSize > batchBudget) {
              // Flush the in-flight batch first in case binary/unreadable files refund budget.
              if (batch.length > 0) break
              cursor++
              continue
            }
            const cacheKey = `${root}\0${item.name}\0${item.workingRevision}\0inline`
            const cached = this.getCachedChange(cacheKey)
            if (cached) {
              results[item.index] = { ...cached, gitStatus: item.gitStatus }
              if (!cached.preview) {
                remaining -= item.totalSize
                batchBudget -= item.totalSize
              }
              cursor++
              continue
            }
            batchBudget -= item.totalSize
            batch.push(item)
            cursor++
          }
          if (!batch.length) continue
          const loaded = await Promise.all(
            batch.map(async (item): Promise<ChangedFile> => {
              let kind: FilePreviewMetadata['kind'] = item.kind
              try {
                // Eligible sides are at most 64 KiB, so each blob is read whole and then bounded.
                const preview = await this.workingFilePreview(
                  root,
                  item.name,
                  item.sides,
                  false,
                  false,
                  async (hash, limit) => {
                    if (hash !== item.before?.hash) return this.blobPrefix(root, hash, limit)
                    try {
                      return (await blobs.bytes(hash, item.before.size)).subarray(0, limit)
                    } catch {
                      // A failed batch must not hide the other files; read this blob on its own.
                      return this.blobPrefix(root, hash, limit)
                    }
                  },
                  false,
                  parentRealpaths,
                )
                if (
                  [preview.before, preview.after].every(
                    (side) => !side || (side.kind === 'text' && !side.truncated),
                  )
                ) {
                  const text = preview.after?.text ?? ''
                  return {
                    path: item.name,
                    before: preview.before?.text ?? '',
                    after: text,
                    diskContents: text,
                    viewed: false,
                    gitStatus: item.gitStatus,
                    workingRevision: item.workingRevision,
                  }
                }
                kind = /\.(png|jpe?g|webp|gif|avif|tiff?|heic|ico)$/i.test(item.name)
                  ? 'image'
                  : 'binary'
              } catch {
                // Keep an unreadable or concurrently removed path visible; opening it reports the error.
              }
              return {
                path: item.name,
                before: '',
                after: '',
                viewed: false,
                gitStatus: item.gitStatus,
                workingRevision: item.workingRevision,
                preview: { kind, ...item.sides },
              }
            }),
          )
          for (let i = 0; i < batch.length; i++) {
            const item = batch[i]!
            const file = loaded[i]!
            const cacheKey = `${root}\0${item.name}\0${item.workingRevision}\0inline`
            this.rememberCachedChange(cacheKey, file)
            results[item.index] = { ...file, gitStatus: item.gitStatus }
            if (!file.preview) remaining -= item.totalSize
          }
        }
      })
    }
    for (const item of scanned) {
      if (!results[item.index]) results[item.index] = deferredEntry(item)
    }
    return results
  }
  private workingChangeRevision(
    before: FilePreviewMetadata['before'],
    revision: unknown,
    unreadable = false,
  ) {
    return createHash('sha256')
      .update(JSON.stringify([before?.hash, before?.mode, revision, unreadable]))
      .digest('hex')
  }
  async selectedWorkingChange(path: string, file: ChangedFile): Promise<ChangedFile | undefined> {
    if (file.preview?.kind !== 'deferred' || !file.workingRevision) return undefined
    const { path: root } = await this.inspect(path)
    const matches = async () => {
      const working = await this.workingFile(root, file.path)
      return (
        this.workingChangeRevision(file.preview?.before, working?.revision) === file.workingRevision
      )
    }
    if (!(await matches())) return undefined
    const preview = await this.workingFilePreview(root, file.path, file.preview)
    if (!(await matches())) return undefined
    const sides = [preview.before, preview.after]
    if (sides.some((side) => side && (side.kind !== 'text' || side.truncated))) {
      const kind = sides.some((side) => side?.kind === 'image')
        ? 'image'
        : sides.some((side) => side?.truncated)
          ? 'large'
          : 'binary'
      return { ...file, preview: { ...file.preview, kind } }
    }
    const after = preview.after?.text ?? ''
    return {
      ...file,
      before: preview.before?.text ?? '',
      after,
      diskContents: after,
      preview: undefined,
    }
  }
  private async workingFile(
    root: string,
    name: string,
    parentRealpaths?: Map<string, Promise<string>>,
  ) {
    // Validate the parent without following the leaf: symlink targets are previewed as text.
    validateWorkingRelativePath(name)
    const parent = dirname(name)
    const resolveParent = () => {
      if (!parentRealpaths) return safeFile(root, parent)
      let cached = parentRealpaths.get(parent)
      if (!cached) {
        cached = safeFile(root, parent)
        parentRealpaths.set(parent, cached)
      }
      return cached
    }
    const file =
      parent === '.' ? join(root, basename(name)) : join(await resolveParent(), basename(name))
    const info = await lstat(file).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    })
    if (!info) return undefined
    if (!info.isFile() && !info.isSymbolicLink() && !info.isDirectory())
      throw new HttpError(400, 'This file type cannot be previewed.')
    if (info.isDirectory() && (await this.command(file, ['rev-parse', '--show-prefix'])).trim())
      throw new HttpError(400, 'This path is now a directory; select a file inside it.')
    const mode = info.isSymbolicLink()
      ? '120000'
      : info.isDirectory()
        ? '160000'
        : info.mode & 0o111
          ? '100755'
          : '100644'
    const hash = info.isDirectory()
      ? (await this.command(file, ['rev-parse', 'HEAD'])).trim()
      : 'working'
    return {
      hash,
      size: info.size,
      mode,
      revision: [hash, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs, mode],
    }
  }
  async workingFilePreview(
    root: string,
    name: string,
    metadata?: Pick<FilePreviewMetadata, 'before' | 'after'>,
    full = false,
    includePatch = false,
    readBlob: (hash: string, limit: number) => Promise<Buffer> = (hash, limit) =>
      this.blobPrefix(root, hash, limit),
    patchOnly = false,
    parentRealpaths?: Map<string, Promise<string>>,
    workingBaseline?: 'HEAD' | 'index',
  ) {
    // Validate the requested working path before passing it to any Git command.
    if (!metadata) validateWorkingRelativePath(name)
    let sides: Pick<FilePreviewMetadata, 'before' | 'after'>
    if (metadata) {
      sides = metadata
    } else {
      const [headFiles, after] = await Promise.all([
        this.treeFiles(root, 'HEAD', [name]).catch(async (error) => {
          if ((await this.command(root, ['rev-list', '--all', '--count'])).trim() === '0')
            return new Map<string, NonNullable<FilePreviewMetadata['before']>>()
          throw error
        }),
        this.workingFile(root, name, parentRealpaths),
      ])
      sides = { before: headFiles.get(name), after }
    }
    if (!sides.before && !sides.after)
      throw new HttpError(404, 'File is unavailable in the working checkout.')
    const baseline = workingBaseline ?? (metadata ? undefined : 'HEAD')
    let validatedWorking: { file: string; size: number; mtimeMs: number } | undefined
    const canNativeWorking =
      Boolean(baseline) &&
      sides.before !== undefined &&
      sides.after?.hash === 'working' &&
      sides.after.mode !== '120000' &&
      sides.after.mode !== '160000' &&
      sides.before.size + sides.after.size > 128 * 1024
    return createFilePreview(
      name,
      sides,
      async (hash, limit) => {
        if (hash !== 'working') return readBlob(hash, limit)
        // Revalidate before reading and never follow the final symlink as a regular file.
        const parent = dirname(name)
        const resolveParent = () => {
          if (!parentRealpaths) return safeFile(root, parent)
          let cached = parentRealpaths.get(parent)
          if (!cached) {
            cached = safeFile(root, parent)
            parentRealpaths.set(parent, cached)
          }
          return cached
        }
        const file =
          parent === '.' ? join(root, basename(name)) : join(await resolveParent(), basename(name))
        const info = await lstat(file)
        if (info.size !== sides.after?.size)
          throw new HttpError(409, 'The file changed while loading its diff. Reload and try again.')
        if (info.isSymbolicLink()) return Buffer.from(await readlink(file)).subarray(0, limit)
        const handle = await open(await safeFile(root, name), 'r')
        try {
          const bytes = Buffer.alloc(Math.min(limit, info.size))
          let offset = 0
          while (offset < bytes.length) {
            const result = await handle.read(bytes, offset, bytes.length - offset, offset)
            if (!result.bytesRead) break
            offset += result.bytesRead
          }
          const current = await handle.stat()
          if (current.size !== info.size || current.mtimeMs !== info.mtimeMs)
            throw new HttpError(
              409,
              'The file changed while loading its diff. Reload and try again.',
            )
          validatedWorking = { file, size: info.size, mtimeMs: info.mtimeMs }
          return bytes.subarray(0, offset)
        } finally {
          await handle.close()
        }
      },
      full,
      includePatch,
      {
        patchOnly,
        nativePatch: (beforeHash, afterHash) => this.nativeBlobPatch(root, beforeHash, afterHash),
        ...(canNativeWorking
          ? {
              nativeWorkingPatch: async () => {
                if (!validatedWorking) return undefined
                const args = [
                  '--literal-pathspecs',
                  'diff',
                  '--no-color',
                  '--no-ext-diff',
                  '--no-textconv',
                  '--text',
                  '--histogram',
                  '-U4',
                  ...(baseline === 'HEAD' ? ['HEAD'] : []),
                  '--',
                  name,
                ]
                const raw = await this.readCommand(root, args, {
                  timeout: 5_000,
                  maxBuffer: 12 * 1024 * 1024,
                }).catch(() => undefined)
                if (raw === undefined) return undefined
                const afterStat = await lstat(validatedWorking.file).catch(() => undefined)
                if (
                  !afterStat ||
                  afterStat.isSymbolicLink() ||
                  afterStat.size !== validatedWorking.size ||
                  afterStat.mtimeMs !== validatedWorking.mtimeMs
                )
                  return undefined
                return raw
              },
            }
          : {}),
      },
    )
  }

  /** Read commit-dialog comparisons without writing an index, tree, or working file. */
  async stagingFilePreview(
    cwd: string,
    name: string,
    comparison: 'staged' | 'unstaged',
    full = false,
    patchOnly = false,
  ) {
    const { path: root } = await this.inspect(cwd)
    await safeFile(root, name, { followFinalSymlink: false })
    if (name.includes('\\') || name.split('/').some((part) => part === '..' || part === '.'))
      throw new HttpError(400, 'Invalid file path')
    const indexEntries = () =>
      this.readCommand(root, ['--literal-pathspecs', 'ls-files', '--stage', '-z', '--', name], {
        maxBuffer: 64 * 1024,
      })
    const [entries, revision] = await Promise.all([indexEntries(), this.checkoutHead(root)])
    let indexed: FilePreviewMetadata['before']
    for (const entry of entries.split('\0').filter(Boolean)) {
      const tab = entry.indexOf('\t')
      if (entry.slice(tab + 1) !== name) continue
      const [mode, hash, stage] = entry.slice(0, tab).split(' ')
      if (stage !== '0')
        throw new HttpError(
          409,
          'This file has unresolved conflicts. Resolve them before reviewing its staged comparison.',
        )
      const size =
        mode === '160000' ? 0 : Number((await this.command(root, ['cat-file', '-s', hash])).trim())
      indexed = { mode, hash, size }
    }
    const preview =
      comparison === 'staged'
        ? await this.workingFilePreview(
            root,
            name,
            {
              before: revision
                ? (await this.treeFiles(root, revision, [name])).get(name)
                : undefined,
              after: indexed,
            },
            full,
            true,
            undefined,
            patchOnly,
          )
        : await this.workingFilePreview(
            root,
            name,
            {
              before: indexed,
              after: await this.workingFile(root, name),
            },
            full,
            true,
            undefined,
            patchOnly,
            undefined,
            'index',
          )
    const [currentEntries, currentHead] = await Promise.all([
      indexEntries(),
      this.checkoutHead(root),
    ])
    if (entries !== currentEntries || revision !== currentHead)
      throw new HttpError(
        409,
        'Git changed while loading this comparison. Return to staging, refresh Git, and try again.',
      )
    return preview
  }

  /** A private root commit for an isolated checkout; the source's unborn branch stays untouched. */
  async initialWorktreeCommit(cwd: string) {
    const directory = await mkdtemp(join(tmpdir(), 'dovo-empty-tree-'))
    try {
      const file = join(directory, 'empty')
      await writeFile(file, '')
      const tree = (await this.command(cwd, ['hash-object', '-t', 'tree', '-w', '--', file])).trim()
      return (
        await this.command(cwd, [
          '-c',
          'user.name=Dovo',
          '-c',
          'user.email=studio@dovo.local',
          '-c',
          'commit.gpgSign=false',
          'commit-tree',
          tree,
          '-m',
          'Initialize isolated task worktree',
        ])
      ).trim()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
  async turnAfterSnapshot(cwd: string, turnId: string, linkedCheckoutId?: string) {
    const scope = linkedCheckoutId === undefined ? '' : `/linked/${linkedCheckoutId}`
    const ref = `refs/dovo/checkpoints/${turnId}${scope}/after`
    const publishedTree = async () => {
      try {
        return (
          await this.command(cwd, [
            'rev-parse',
            '--verify',
            '--quiet',
            '--end-of-options',
            `${ref}^{tree}`,
          ])
        ).trim()
      } catch (error) {
        if (error instanceof ProcessError && error.code === 1) return undefined
        throw error
      }
    }
    const saved = await publishedTree()
    if (saved) return saved
    try {
      return await this.snapshot(cwd, ref, undefined, 'create')
    } catch (error) {
      const published = await publishedTree()
      if (published) return published
      throw error
    }
  }
  /** Capture staged and unstaged contents using a private index. */
  async snapshot(
    cwd: string,
    ref: string,
    signal?: AbortSignal,
    publication: 'create' | 'replace' = 'replace',
  ) {
    assertSafeGitRef(ref)
    const tree = await this.workingTreeId(cwd, signal)
    signal?.throwIfAborted()
    // An empty expected value makes Git create the ref only if it is still absent.
    await this.command(cwd, ['update-ref', ref, tree, ...(publication === 'create' ? [''] : [])])
    return tree
  }
  /** Compute the tree for verification without publishing a checkpoint. */
  async workingTreeId(cwd: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    // Run toplevel/index/HEAD discovery and porcelain status concurrently in one wave.
    const [parsedRaw, statusZ] = await Promise.all([
      this.command(cwd, [
        'rev-parse',
        '--show-toplevel',
        '--path-format=absolute',
        '--git-path',
        'index',
        'HEAD',
        'HEAD^{tree}',
      ]).catch(async () => {
        // Unborn repositories have no HEAD/HEAD^{tree}; fall back to toplevel + index only.
        return this.command(cwd, [
          'rev-parse',
          '--show-toplevel',
          '--path-format=absolute',
          '--git-path',
          'index',
        ])
      }),
      this.command(cwd, [
        '--no-optional-locks',
        'status',
        '--porcelain=v1',
        '--ignore-submodules=none',
        '--untracked-files=normal',
        '-z',
      ]).catch(() => null),
    ])
    const parsed = parsedRaw.split(/\r?\n/)
    cwd = (parsed[0] ?? cwd).trim()
    const sourceIndex = (parsed[1] ?? '').trim()
    if (sourceIndex) {
      await sweepStaleCheckpointLocks(dirname(sourceIndex)).catch(() => [])
    }
    const headSha = (parsed[2] ?? '').trim()
    const headTreeSha = (parsed[3] ?? '').trim()
    // Clean-tree fast path: when working tree and index match HEAD with no untracked files,
    // `git add -A && write-tree` produces `HEAD^{tree}` directly without copying/scanning the index.
    if (statusZ === '' && headTreeSha) {
      signal?.throwIfAborted()
      this.lastDirtySnapshots.delete(resolve(cwd))
      return headTreeSha
    }
    const statSignature = async (filePath: string): Promise<{ sig: string; mtimeMs: number }> => {
      try {
        const info = await lstat(filePath, { bigint: true })
        return {
          sig: `${info.mode}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`,
          mtimeMs: info.isDirectory() ? Infinity : Number(info.mtimeNs / 1_000_000n),
        }
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
          return { sig: 'ENOENT', mtimeMs: 0 }
        throw error
      }
    }
    const parseDirtyPaths = (porcelainZ: string | null) => {
      if (!porcelainZ) return { paths: [] as string[], exact: false }
      const paths: string[] = []
      const seen = new Set<string>()
      const tokens = porcelainZ.split('\0')
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]
        if (!token) continue
        const code = token.slice(0, 2)
        const rel = token.slice(3)
        if (rel.endsWith('/')) return { paths: [], exact: false }
        if (rel && !seen.has(rel)) {
          seen.add(rel)
          paths.push(rel)
        }
        if (code.includes('R') || code.includes('C')) {
          const orig = tokens[++i]
          if (orig && !seen.has(orig)) {
            seen.add(orig)
            paths.push(orig)
          }
        }
      }
      return { paths, exact: paths.length > 0 && paths.length <= 128 }
    }
    const dirty = parseDirtyPaths(statusZ)
    const cacheKey = resolve(cwd)
    const cachedDirty = this.lastDirtySnapshots.get(cacheKey)
    if (
      dirty.exact &&
      statusZ &&
      headSha &&
      sourceIndex &&
      cachedDirty &&
      cachedDirty.head === headSha &&
      cachedDirty.statusZ === statusZ &&
      cachedDirty.fileSigs.length === dirty.paths.length
    ) {
      const [indexInfo, fileInfos] = await Promise.all([
        statSignature(sourceIndex).catch(() => null),
        Promise.all(dirty.paths.map((rel) => statSignature(join(cwd, rel)).catch(() => null))),
      ])
      const racyWindowMs = 1500
      const allMatch =
        !!indexInfo &&
        indexInfo.sig === cachedDirty.indexSig &&
        fileInfos.every((info, idx) => {
          const prev = cachedDirty.fileSigs[idx]
          if (!info || !prev || info.sig !== prev.sig) return false
          // Racy-clean guard: if a file's mtime was within 1.5s of the cached snapshot, re-hash via Git.
          return info.sig === 'ENOENT' || cachedDirty.recordedAtMs - info.mtimeMs >= racyWindowMs
        })
      if (allMatch) {
        signal?.throwIfAborted()
        return cachedDirty.tree
      }
    }
    const directory = await mkdtemp(join(tmpdir(), 'dovo-checkpoint-'))
    const index = join(directory, 'index')
    try {
      const source =
        sourceIndex ||
        (
          await this.command(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'index'])
        ).trim()
      // Capture pre-staging stat signatures so we only cache `tree` if no dirty file or index
      // mutated concurrently between staging and `write-tree`.
      const preStats =
        dirty.exact && statusZ && headSha && source
          ? await Promise.all([
              statSignature(source).catch(() => null),
              Promise.all(
                dirty.paths.map((rel) => statSignature(join(cwd, rel)).catch(() => null)),
              ),
            ])
          : undefined
      try {
        const sourceStat = await stat(source)
        await copyFileWithReflink(source, index, false)
        // Git uses the index mtime to rehash racily clean entries. A fresh copy's
        // timestamp can hide same-size edits made within the filesystem's clock tick.
        await utimes(index, sourceStat.atime, sourceStat.mtime)
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      }
      const run = (args: string[]) =>
        this.checkoutCommand(cwd, args, signal, {
          ...processEnvironment(),
          GIT_INDEX_FILE: index,
        })
      // When `status -z` reported a small set of concrete dirty paths (no untracked directory
      // summaries and no `.gitignore` edits), stage only those paths instead of rescanning the
      // entire working tree; fall back to `git add -A -- .` if Git flags an explicit ignored path.
      const canScopeAdd =
        dirty.exact &&
        !dirty.paths.some((rel) => rel === '.gitignore' || rel.endsWith('/.gitignore'))
      if (canScopeAdd) {
        await run(['--literal-pathspecs', 'add', '-A', '--', ...dirty.paths]).catch(
          async (error) => {
            if (signal?.aborted || error instanceof OwnedProcessShutdownError) throw error
            await run(['add', '-A', '--', '.'])
          },
        )
      } else {
        await run(['add', '-A', '--', '.'])
      }
      const tree = (await run(['write-tree'])).trim()
      signal?.throwIfAborted()
      if (dirty.exact && statusZ && headSha && source && preStats) {
        const [preIndexInfo, preFileInfos] = preStats
        const [postIndexInfo, postFileInfos] = await Promise.all([
          statSignature(source).catch(() => null),
          Promise.all(dirty.paths.map((rel) => statSignature(join(cwd, rel)).catch(() => null))),
        ])
        const unchangedDuringCapture =
          !!preIndexInfo &&
          !!postIndexInfo &&
          preIndexInfo.sig === postIndexInfo.sig &&
          preFileInfos.length === postFileInfos.length &&
          preFileInfos.every(
            (pre, idx) => !!pre && !!postFileInfos[idx] && pre.sig === postFileInfos[idx]!.sig,
          )
        if (unchangedDuringCapture) {
          if (this.lastDirtySnapshots.size >= 64) {
            const oldest = this.lastDirtySnapshots.keys().next().value
            if (oldest) this.lastDirtySnapshots.delete(oldest)
          }
          this.lastDirtySnapshots.set(cacheKey, {
            tree,
            head: headSha,
            statusZ,
            indexSig: postIndexInfo.sig,
            fileSigs: dirty.paths.map((path, idx) => ({ path, sig: postFileInfos[idx]!.sig })),
            recordedAtMs: Date.now(),
          })
        } else {
          this.lastDirtySnapshots.delete(cacheKey)
        }
      }
      return tree
    } finally {
      await rm(directory, {
        recursive: true,
        force: true,
      })
    }
  }
  /** Makes the working tree match a snapshot tree, without touching HEAD, the branch or the
   * index. The current state is saved to `backupRef` first and returned, so it can be restored.
   * Only paths that differ are written or removed. */
  async restoreSnapshot(
    cwd: string,
    target: string,
    backupRef: string,
    only?: string[],
    signal?: AbortSignal,
  ) {
    // Snapshot paths belong to the repository tree, even for a thread started in a subfolder.
    cwd = (await this.command(cwd, ['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, '')
    signal?.throwIfAborted()
    const indexPath = (
      await this.command(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'index'])
    ).replace(/\r?\n$/, '')
    const checkIndex = async () => {
      const lock = await lstat(indexPath + '.lock').catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
        throw error
      })
      if (lock)
        throw new HttpError(
          409,
          'The Git index is locked. Finish the other Git operation before restoring.',
        )
    }
    await checkIndex()
    const tree = await this.command(cwd, [
      'rev-parse',
      '--verify',
      '--end-of-options',
      target + '^{tree}',
    ]).catch(() => '')
    if (!tree.trim())
      throw new HttpError(
        409,
        'The selected checkpoint is unavailable in this checkout. No files were restored.',
      )
    target = tree.trim()
    const current = await this.snapshot(cwd, backupRef, signal)
    if (only?.length === 0 || (!only && current === target)) return current
    const entries = (
      await this.command(cwd, [
        '--literal-pathspecs',
        '-c',
        'diff.relative=false',
        'diff',
        '--raw',
        '--no-abbrev',
        '--no-renames',
        '--ignore-submodules=none',
        '-z',
        current,
        target,
        '--',
        ...(only ?? []),
      ])
    ).split('\0')
    const names: string[] = []
    const submodules = new Map<string, string>()
    for (let i = 0; i + 1 < entries.length; i += 2) {
      const name = entries[i + 1]!
      const [from, to, , sha] = entries[i]!.slice(1).split(' ')
      if (from !== '160000' && to !== '160000') {
        names.push(name)
        continue
      }
      if (from !== to || !sha || !/^[a-f0-9]{40,64}$/.test(sha) || (only && !only.includes(name)))
        throw new HttpError(409, 'Restore the submodule layout before restoring this checkpoint.')
      const sub = await safeFile(cwd, name, { dataDir: this.dataDir })
      if (
        (await lstat(sub)).isSymbolicLink() ||
        (await this.command(sub, ['rev-parse', '--show-toplevel'])).trimEnd() !== sub ||
        (await this.command(sub, ['status', '--porcelain=v1', '-z', '--ignore-submodules=none']))
      )
        throw new HttpError(409, 'Save pending submodule changes before restoring this checkpoint.')
      await this.command(sub, ['cat-file', '-e', sha + '^{commit}'])
      submodules.set(name, sha)
    }
    if (only) {
      const root = resolve(cwd)
      const conflict = () =>
        new HttpError(409, 'Cannot restore a single file across a directory change.')

      const backedUp = new Set(
        (
          await this.command(cwd, [
            '--literal-pathspecs',
            'ls-tree',
            '--name-only',
            '-z',
            current,
            '--',
            ...only,
          ])
        ).split('\0'),
      )
      // Git does not list ignored files in a snapshot. Forced checkout can still remove
      // their directory, or replace a parent symlink to create the selected path.
      for (const name of only) {
        const path = await safeFile(root, name, { followFinalSymlink: false })
        for (let entry = path; entry !== root; entry = dirname(entry)) {
          try {
            const info = await lstat(entry)
            if (entry === path ? info.isDirectory() && !submodules.has(name) : !info.isDirectory())
              throw conflict()
            if (entry === path && !backedUp.has(name))
              throw new HttpError(
                409,
                'This file is missing from the backup. Move it to a safe location before restoring.',
              )
          } catch (error) {
            if (error instanceof Error && 'code' in error && error.code === 'ENOTDIR')
              throw conflict()
            if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
          }
        }
      }
    }

    if (only && names.some((name) => !only.includes(name)))
      throw new HttpError(409, 'Cannot restore a single file across a directory change.')
    const directory = await mkdtemp(join(tmpdir(), 'dovo-restore-'))
    const index = join(directory, 'index')
    try {
      const run = (args: string[]) =>
        this.checkoutCommand(cwd, args, signal, {
          ...processEnvironment(),
          GIT_INDEX_FILE: index,
          GIT_ATTR_SOURCE: target,
        })
      await run(['read-tree', target])
      const chunks = <T>(items: T[]) =>
        Array.from({ length: Math.ceil(items.length / 200) }, (_, at) =>
          items.slice(at * 200, at * 200 + 200),
        )
      // Changing .gitattributes can change the checkout bytes without changing a blob ID.
      const endings = async (paths: string[]) => {
        const files = new Map<string, string>()
        for (const row of (
          await run(['--literal-pathspecs', 'ls-files', '--eol', '-z', '--', ...paths])
        ).split('\0')) {
          const tab = row.indexOf('\t')
          if (tab < 0) continue
          const match = /^i\/lf\s+w\/(lf|crlf|mixed)\s/.exec(row.slice(0, tab))
          if (match) files.set(row.slice(tab + 1), match[1]!)
        }
        return files
      }
      const changed = new Set(names)
      const attrChange =
        !only && names.some((path) => path === '.gitattributes' || path.endsWith('/.gitattributes'))
      const candidates = attrChange ? await endings([]) : new Map<string, string>()
      const eolRules = async (paths: string[]) => {
        const rules = new Map<string, string>()
        for (const chunk of chunks(paths)) {
          const fields = (
            await run([
              '--literal-pathspecs',
              'check-attr',
              '--cached',
              '-z',
              'eol',
              'text',
              '--',
              ...chunk,
            ])
          ).split('\0')
          for (let i = 0; i + 5 < fields.length; i += 6) {
            const eol = fields[i + 2]
            if (fields[i + 5] !== 'unset' && (eol === 'lf' || eol === 'crlf'))
              rules.set(fields[i]!, eol)
          }
        }
        return rules
      }
      const expected = await eolRules([
        ...new Set([...names, ...(only ?? []), ...candidates.keys()]),
      ])
      if (only) {
        for (const chunk of chunks(only))
          for (const [path, eol] of await endings(chunk))
            if (
              !changed.has(path) &&
              only.includes(path) &&
              expected.has(path) &&
              expected.get(path) !== eol
            )
              names.push(path)
      } else if (attrChange) {
        // Compare both trees before touching a file whose content did not change.
        // When an explicit rule disappears Git chooses the platform default.
        await run(['read-tree', current])
        const previous = await eolRules([...candidates.keys()])
        await run(['read-tree', target])
        for (const [path, eol] of candidates) {
          const rule = expected.get(path)
          if (!changed.has(path) && rule !== previous.get(path) && rule !== eol) names.push(path)
        }
      }
      const present = new Set<string>()
      for (const chunk of chunks(names))
        for (const name of (
          await run(['--literal-pathspecs', 'ls-files', '-z', '--', ...chunk])
        ).split('\0'))
          if (name) present.add(name)
      await checkIndex()
      for (const path of names)
        await safeFile(cwd, path, { followFinalSymlink: false, dataDir: this.dataDir })
      for (const [name, sha] of submodules) {
        signal?.throwIfAborted()
        await this.command(join(cwd, name), ['switch', '--detach', '--no-overwrite-ignore', sha])
      }
      // Remove first, so a file replaced by a folder (or the reverse) can be written after.
      for (const name of names) {
        signal?.throwIfAborted()
        if (!present.has(name))
          await rm(
            await safeFile(cwd, name, { followFinalSymlink: false, dataDir: this.dataDir }),
            { force: true },
          )
      }
      const write = names.filter((name) => present.has(name))
      for (const chunk of chunks(write))
        await run(['--literal-pathspecs', 'checkout-index', '-f', '--', ...chunk])
      for (const chunk of chunks(write.filter((path) => expected.has(path)))) {
        for (const [path, actual] of await endings(chunk)) {
          if (expected.get(path) !== actual)
            throw new HttpError(
              409,
              `Restored ${path}, but its line endings are ${actual} instead of ${expected.get(path)}. Check the file before continuing. Git saved the previous files in ${backupRef}.`,
            )
        }
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
    return current
  }
  /** The tree of HEAD, or the empty tree in a repository without commits. */
  async headTree(cwd: string) {
    try {
      return (await this.command(cwd, ['rev-parse', 'HEAD^{tree}'])).trim()
    } catch {
      return '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
    }
  }
  async checkpointChanges(
    cwd: string,
    before: string | undefined,
    after: string,
    metadataOnly = false,
    includeComparisonRevision = false,
  ): Promise<{ files: ChangedFile[]; omitted: string[] }> {
    if (before && before === after) return { files: [], omitted: [] }
    const names = (
      await this.command(
        cwd,
        before
          ? [
              '-c',
              'diff.relative=false',
              'diff',
              '--name-only',
              '--no-renames',
              '-z',
              before,
              after,
              '--',
            ]
          : ['ls-tree', '--full-tree', '-r', '--name-only', '-z', after, '--'],
      )
    )
      .split('\0')
      .filter(Boolean)
    const files: ChangedFile[] = []
    const trees = await Promise.all(
      [before, after].map(async (tree) =>
        tree
          ? this.treeFiles(cwd, tree, names)
          : new Map<string, NonNullable<FilePreviewMetadata['before']>>(),
      ),
    )
    // These limits bound embedded previews, never the list of saved files.
    let remaining = 1024 * 1024
    let previews = 0
    const collect = async (blobs?: GitBlobReader) => {
      for (const name of names) {
        const sides = { before: trees[0].get(name), after: trees[1].get(name) }
        const entries = [sides.before, sides.after].filter((side) => side !== undefined)
        const comparisonRevision = includeComparisonRevision
          ? createHash('sha256').update(JSON.stringify(sides)).digest('hex')
          : undefined
        let kind: FilePreviewMetadata['kind'] | undefined = entries.some(
          (side) => side.mode === '160000',
        )
          ? 'submodule'
          : entries.some((side) => side.mode === '120000')
            ? 'symlink'
            : entries.some((side) => side.size > 256 * 1024)
              ? 'large'
              : !blobs ||
                  previews >= 200 ||
                  entries.reduce((sum, side) => sum + side.size, 0) > remaining
                ? 'deferred'
                : undefined
        const contents: string[] = []
        if (!kind && blobs) {
          for (const side of [sides.before, sides.after]) {
            const content = side ? await blobs.text(side.hash, side.size) : ''
            if (content.includes('\0') || content.includes('\ufffd')) {
              kind = /\.(png|jpe?g|webp|gif|avif|tiff?|heic|ico)$/i.test(name) ? 'image' : 'binary'
              break
            }
            contents.push(content)
          }
        }
        if (kind) {
          if (kind === 'large' && /\.(png|jpe?g|webp|gif|avif|tiff?|heic|ico)$/i.test(name))
            kind = 'image'
          files.push({
            path: name,
            before: '',
            after: '',
            viewed: false,
            ...(comparisonRevision && { comparisonRevision }),
            preview: { kind, ...sides },
          })
        } else {
          remaining -= entries.reduce((sum, side) => sum + side.size, 0)
          previews++
          files.push({
            path: name,
            before: contents[0],
            after: contents[1],
            viewed: false,
            ...(comparisonRevision && { comparisonRevision }),
          })
        }
      }
      return { files, omitted: [] }
    }
    return metadataOnly ? collect() : this.withBlobs(cwd, collect)
  }
  private async withBlobs<T>(cwd: string, read: (blobs: GitBlobReader) => Promise<T>): Promise<T> {
    const args = [this.settings().git, 'cat-file', '--batch']
    let started = false
    const blobs = new GitBlobReader(
      args[0],
      cwd,
      undefined,
      () => {
        started = true
        this.audit?.(cwd, args)
      },
      await this.sandboxEnvironment(cwd),
    )
    try {
      const result = await read(blobs)
      if (started) this.audit?.(cwd, args, {})
      return result
    } catch (error) {
      if (started) this.audit?.(cwd, args, { error: errorMessage(error) })
      throw error
    } finally {
      await blobs.close()
    }
  }
  private async treeFiles(cwd: string, tree: string, names: string[]) {
    const files = new Map<string, NonNullable<FilePreviewMetadata['before']>>()
    for (let index = 0; index < names.length; index += 200) {
      const output = await this.command(cwd, [
        '--literal-pathspecs',
        'ls-tree',
        '--full-tree',
        '-z',
        '-l',
        tree,
        '--',
        ...names.slice(index, index + 200),
      ])
      for (const entry of output.split('\0').filter(Boolean)) {
        const tab = entry.indexOf('\t')
        const [mode, , hash, size] = entry.slice(0, tab).trim().split(/\s+/)
        files.set(entry.slice(tab + 1), { mode, hash, size: size === '-' ? 0 : Number(size) })
      }
    }
    return files
  }
  async checkpointFilePreview(
    cwd: string,
    before: string | undefined,
    after: string,
    path: string,
    full = false,
    includePatch = false,
    patchOnly = false,
    knownSides?: Pick<FilePreviewMetadata, 'before' | 'after'>,
  ) {
    let old: NonNullable<FilePreviewMetadata['before']> | undefined
    let next: NonNullable<FilePreviewMetadata['after']> | undefined
    if (knownSides) {
      old = knownSides.before
      next = knownSides.after
    } else {
      ;[old, next] = await Promise.all([
        before ? this.cachedTreeFile(cwd, before, path) : Promise.resolve(undefined),
        this.cachedTreeFile(cwd, after, path),
      ])
    }
    if (!old && !next) throw new HttpError(404, 'This file is not in the saved snapshots.')
    const cacheKey = JSON.stringify([
      cwd,
      path,
      old?.hash ?? '',
      old?.mode ?? '',
      old?.size ?? -1,
      next?.hash ?? '',
      next?.mode ?? '',
      next?.size ?? -1,
      full,
      includePatch,
      patchOnly,
    ])
    const cached = this.getCachedBlobPreview(cacheKey)
    if (cached) return cached
    let pending = this.pendingBlobPreviews.get(cacheKey)
    if (!pending) {
      pending = createFilePreview(
        path,
        { before: old, after: next },
        (hash, limit) => this.blobPrefix(cwd, hash, limit),
        full,
        includePatch,
        {
          patchOnly,
          nativePatch: (beforeHash, afterHash) => this.nativeBlobPatch(cwd, beforeHash, afterHash),
        },
      )
        .then((preview) => {
          this.rememberBlobPreview(cacheKey, preview)
          return preview
        })
        .finally(() => {
          if (this.pendingBlobPreviews.get(cacheKey) === pending)
            this.pendingBlobPreviews.delete(cacheKey)
        })
      this.pendingBlobPreviews.set(cacheKey, pending)
    }
    return pending
  }
  private async nativeBlobPatch(
    cwd: string,
    beforeHash: string,
    afterHash: string,
  ): Promise<string | undefined> {
    if (beforeHash === afterHash) return ''
    return this.readCommand(
      cwd,
      [
        'diff',
        '--no-color',
        '--no-ext-diff',
        '--no-textconv',
        '--text',
        '--histogram',
        '-U4',
        beforeHash,
        afterHash,
      ],
      { timeout: 5_000, maxBuffer: 12 * 1024 * 1024 },
    ).catch(() => undefined)
  }
  /** Read a bounded prefix without buffering the rest of a potentially huge saved blob. */
  private async blobPrefix(cwd: string, hash: string, limit: number): Promise<Buffer> {
    const env = (await this.sandboxEnvironment(cwd)) ?? processEnvironment()
    return new Promise((resolve, reject) => {
      const child = spawn(this.settings().git, ['cat-file', 'blob', hash], {
        windowsHide: true,
        cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const chunks: Buffer[] = []
      let size = 0,
        stopped = false,
        stderr = ''
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new HttpError(504, 'File preview timed out.'))
      }, 30000)
      timer.unref()
      child.stdout.on('data', (chunk: Buffer) => {
        if (stopped) return
        const prefix = chunk.subarray(0, limit - size)
        chunks.push(prefix)
        size += prefix.length
        if (size >= limit) {
          stopped = true
          child.stdout.destroy()
          child.kill('SIGKILL')
        }
      })
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(0, 4000)
      })
      child.on('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code !== 0 && !stopped)
          reject(new HttpError(500, stderr || 'Could not load the saved file.'))
        else resolve(Buffer.concat(chunks, size))
      })
    })
  }

  /** Committed changes on this branch since its merge base with its recorded or default base. */
  async branchChangesFiles(cwd: string, recorded?: BranchBase, metadataOnly = false) {
    const { before, after, base } = await this.branchTrees(cwd, recorded)
    return {
      ...(await this.checkpointChanges(cwd, before, after, metadataOnly, metadataOnly)),
      base,
      before,
      after,
    }
  }
  /** Whole branch against the merge base, including staged, unstaged and untracked files. */
  async reviewBranchChangesFiles(
    cwd: string,
    recorded?: BranchBase,
    metadataOnly = false,
    includeComparisonRevision = metadataOnly,
  ) {
    const key = JSON.stringify([cwd, recorded])
    let pending = this.pendingBranchSnapshots.get(key)
    if (!pending) {
      pending = Promise.all([this.branchTrees(cwd, recorded), this.workingTreeId(cwd)])
        .then(async ([{ before, base }, tree]) => {
          const ref = 'refs/dovo/reviews/branch-preview'
          assertSafeGitRef(ref)
          await this.command(cwd, ['update-ref', ref, tree])
          return { before, base, after: tree }
        })
        .finally(() => this.pendingBranchSnapshots.delete(key))
      this.pendingBranchSnapshots.set(key, pending)
    }
    const { before, after, base } = await pending
    return {
      ...(await this.checkpointChanges(
        cwd,
        before,
        after,
        metadataOnly,
        includeComparisonRevision,
      )),
      base,
      before,
      after,
    }
  }
  rememberBranchComparison(
    cwd: string,
    taskId: string,
    result: { files: ChangedFile[]; before: string; after: string },
  ) {
    const comparison = createHash('sha256')
      .update(JSON.stringify([cwd, taskId, result.before, result.after]))
      .digest('hex')
    const sides = new Map<string, Pick<FilePreviewMetadata, 'before' | 'after'>>()
    for (const file of result.files) {
      if (file.preview && (file.preview.before || file.preview.after)) {
        sides.set(file.path, { before: file.preview.before, after: file.preview.after })
      }
    }
    this.branchComparisons.delete(comparison)
    this.branchComparisons.set(comparison, {
      paths: new Set(result.files.map((file) => file.path)),
      sides,
      before: result.before,
      after: result.after,
    })
    if (this.branchComparisons.size > 32) {
      const oldest = this.branchComparisons.keys().next().value
      if (oldest !== undefined) this.branchComparisons.delete(oldest)
    }
    return comparison
  }
  branchComparisonPreview(
    cwd: string,
    taskId: string,
    comparison: string,
    path: string,
    full: boolean,
    patch: boolean,
    patchOnly = false,
  ) {
    const saved = this.branchComparisons.get(comparison)
    const expected =
      saved &&
      createHash('sha256')
        .update(JSON.stringify([cwd, taskId, saved.before, saved.after]))
        .digest('hex')
    if (!saved || expected !== comparison)
      throw new HttpError(409, 'This branch comparison expired. Reload its changes.')
    if (!saved.paths.has(path))
      throw new HttpError(404, 'This file is not in the branch comparison.')
    return this.checkpointFilePreview(
      cwd,
      saved.before,
      saved.after,
      path,
      full,
      patch,
      patchOnly,
      saved.sides.get(path),
    )
  }
  /** A recorded base applies only while its branch is checked out: its ref first, then the
   * commit the branch started from once that ref is deleted. Otherwise the default branch is
   * used. The checked-out branch is never its own base: comparing it finds no changes. */
  async originDefault(cwd: string, signal?: AbortSignal, env = this.nonInteractiveEnv()) {
    const output = await this.checkoutCommand(
      cwd,
      ['ls-remote', '--symref', 'origin', 'HEAD'],
      signal,
      env,
      10000,
    ).catch((error) => {
      if (signal?.aborted || error instanceof OwnedProcessShutdownError) throw error
      return ''
    })
    return /^ref: refs\/heads\/([^\s]+)\s+HEAD$/m.exec(output)?.[1]
  }
  async branchTrees(cwd: string, recorded?: BranchBase) {
    const [headRaw, currentRaw, originHeadRaw] = await Promise.all([
      this.command(cwd, ['rev-parse', '--verify', 'HEAD']),
      this.command(cwd, ['symbolic-ref', '-q', 'HEAD']).catch(() => ''),
      this.command(cwd, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD']).catch(() => ''),
    ])
    const head = headRaw.trim()
    const current = currentRaw.trim()
    const commit = async (ref: string) =>
      (
        await this.command(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).catch(
          () => '',
        )
      ).trim()
    const ancestor = (base: string) =>
      this.command(cwd, ['merge-base', base, head]).then(
        (value) => value.trim(),
        () => '',
      )
    if (recorded && (!recorded.branch || current === `refs/heads/${recorded.branch}`)) {
      for (const base of [recorded.ref, recorded.commit]) {
        if (!base || base === current || `refs/heads/${base}` === current) continue
        const before = (await commit(base)) && (await ancestor(base))
        if (before) return { before, after: head, base }
      }
    }
    const remoteDefault = originHeadRaw.trim() || (await this.originDefault(cwd))
    const candidates = [
      remoteDefault
        ? 'refs/remotes/origin/' + remoteDefault.replace(/^refs\/remotes\/origin\//, '')
        : '',
      'refs/remotes/origin/main',
      'refs/remotes/origin/master',
      'refs/heads/main',
      'refs/heads/master',
    ]
      .filter(Boolean)
      // Prefer another branch; comparing a default branch with itself just finds no changes.
      .sort((a, b) => Number(a === current) - Number(b === current))
    let base: string | undefined
    for (const candidate of candidates) {
      if (await commit(candidate)) {
        base = candidate
        break
      }
    }
    if (!base)
      throw new HttpError(
        409,
        'No default branch was found. Set origin/HEAD or create a main or master branch.',
      )
    const before = (await this.command(cwd, ['merge-base', base, head])).trim()
    return { before, after: head, base }
  }
  async save(path: string, name: string, expected: string, contents: string) {
    const { path: root } = await this.inspect(path)
    const full = await safeFile(root, name, { dataDir: this.dataDir })
    return withFileWrite(full, async () => {
      // Compare after admission: another Studio client may have applied a draft while
      // this operation waited. External editors continue to own their own writes.
      const target = await safeFile(root, name, { dataDir: this.dataDir })
      let current = ''
      try {
        current = await readFile(target, 'utf8')
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      }
      if (current !== expected)
        throw new HttpError(409, 'File changed on disk. Refresh before applying your draft.')
      await replaceFileContents(target, contents)
    })
  }
  private indexQueues = new Map<string, Promise<void>>()
  private async withIndexLock<T>(root: string, operation: () => Promise<T>): Promise<T> {
    const gitDir =
      (
        await this.readCommand(root, ['rev-parse', '--path-format=absolute', '--git-dir']).catch(
          () => '',
        )
      ).trim() || root
    const previous = this.indexQueues.get(gitDir) ?? Promise.resolve()
    let release!: () => void
    const next = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.then(() => next)
    this.indexQueues.set(gitDir, tail)
    await previous
    try {
      const delays = [75, 150, 300]
      for (let attempt = 0; ; attempt++) {
        try {
          return await operation()
        } catch (error) {
          const msg =
            error instanceof ProcessError
              ? `${error.stderr || ''} ${error.message}`
              : error instanceof Error
                ? error.message
                : String(error)
          const isIndexLock = /index\.lock/i.test(msg)
          if (!isIndexLock || attempt >= delays.length) throw error
          await new Promise((resolve) => setTimeout(resolve, delays[attempt]))
        }
      }
    } finally {
      release()
      if (this.indexQueues.get(gitDir) === tail) this.indexQueues.delete(gitDir)
    }
  }
  async stage(path: string, names: string[]) {
    const { path: root } = await this.inspect(path)
    for (const name of names) await safeFile(root, name)
    // Literal names: a path such as a[1].txt must not stage every glob match.
    if (names.length)
      await this.withIndexLock(root, () =>
        this.command(root, ['--literal-pathspecs', 'add', '--', ...names]),
      )
  }
  async unstage(path: string, names: string[]) {
    const { path: root } = await this.inspect(path)
    for (const name of names) await safeFile(root, name)
    // A path-scoped reset changes only the index. Git also uses the empty tree for
    // an unborn HEAD, so newly added files remain on disk as untracked files.
    if (names.length)
      await this.withIndexLock(root, () =>
        this.command(root, ['--literal-pathspecs', 'reset', '-q', '--', ...names]),
      )
  }
  /** Stage or unstage a single unified diff hunk directly against the Git index. */
  async applyIndexHunk(
    path: string,
    fileName: string,
    patch: string,
    mode: 'stage' | 'unstage',
  ): Promise<{ stagedFiles: number; unstagedFiles: number }> {
    const { path: root } = await this.inspect(path)
    await safeFile(root, fileName)
    const args =
      mode === 'stage'
        ? ['apply', '--cached', '--unidiff-zero', '--recount', '-']
        : ['apply', '--cached', '--reverse', '--unidiff-zero', '--recount', '-']
    const executable = this.settings().git
    return this.withIndexLock(root, async () => {
      const call = await this.hardenedCall(root, args, processEnvironment())
      try {
        await this.readWithInput(root, executable, args, call, {
          input: patch.endsWith('\n') ? patch : `${patch}\n`,
          timeout: 15_000,
        })
      } catch (error) {
        const detail =
          error instanceof ProcessError ? String(error.stderr || error.message) : String(error)
        throw new HttpError(
          409,
          `Could not ${mode} hunk for ${fileName}: ${detail.trim() || 'patch did not apply cleanly.'}`,
        )
      }
      return this.stagedStatusCounts(root)
    })
  }
  /** Apply a unified diff patch to a working tree after checking cleanly with `--check`. */
  async applyWorkingPatch(path: string, patch: string): Promise<{ ok: boolean; error?: string }> {
    const { path: root } = await this.inspect(path)
    const executable = this.settings().git
    const normalized = patch.endsWith('\n') ? patch : `${patch}\n`
    const checkArgs = ['apply', '--check', '--unidiff-zero', '-']
    const checkCall = await this.hardenedCall(root, checkArgs, processEnvironment())
    try {
      await this.readWithInput(root, executable, checkArgs, checkCall, {
        input: normalized,
        timeout: 15_000,
      })
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof ProcessError ? String(error.stderr || error.message) : String(error),
      }
    }
    const applyArgs = ['apply', '--unidiff-zero', '-']
    const applyCall = await this.hardenedCall(root, applyArgs, processEnvironment())
    await this.readWithInput(root, executable, applyArgs, applyCall, {
      input: normalized,
      timeout: 15_000,
    })
    return { ok: true }
  }
  /** Count files with staged vs unstaged index changes. */
  async stagedStatusCounts(path: string): Promise<{ stagedFiles: number; unstagedFiles: number }> {
    const { path: root } = await this.inspect(path)
    const out = await this.readCommand(root, ['status', '--porcelain=v1', '-z'], {
      maxBuffer: 2 * 1024 * 1024,
    })
    let stagedFiles = 0
    let unstagedFiles = 0
    for (const entry of out.split('\0')) {
      if (entry.length < 3) continue
      const x = entry[0] ?? ' '
      const y = entry[1] ?? ' '
      if (x !== ' ' && x !== '?') stagedFiles += 1
      if (y !== ' ' || x === '?') unstagedFiles += 1
    }
    return { stagedFiles, unstagedFiles }
  }
  /** Sweep stale temporary Dovo checkpoint index lock files left behind after crashes (Orca #64218). */
  async sweepStaleCheckpointLocks(path: string, maxAgeMs = 10 * 60 * 1000): Promise<string[]> {
    const { path: root } = await this.inspect(path)
    const gitDir = (await this.readCommand(root, ['rev-parse', '--absolute-git-dir'])).trim()
    if (!gitDir) return []
    const removed: string[] = []
    const cutoff = Date.now() - Math.max(60_000, maxAgeMs)
    const entries = await readdir(gitDir).catch(() => [] as string[])
    for (const name of entries) {
      if (!/^(?:dovo-checkpoint|index\.dovo).*\.lock$/.test(name)) continue
      const full = join(gitDir, name)
      const info = await stat(full).catch(() => undefined)
      if (!info || !info.isFile() || info.mtimeMs > cutoff) continue
      await rm(full, { force: true }).catch(() => undefined)
      removed.push(name)
    }
    return removed
  }
  async commit(path: string, message: string, options?: { amend?: boolean }) {
    const { path: root } = await this.inspect(path)
    return this.withIndexLock(root, async () => {
      if (options?.amend) {
        const ahead = await this.readCommand(root, ['rev-list', '--count', '@{u}..HEAD']).catch(
          () => undefined,
        )
        if (ahead !== undefined && Number.parseInt(ahead.trim(), 10) === 0) {
          throw new HttpError(
            409,
            'HEAD is already pushed to upstream. Create a new commit instead of amending a published commit.',
          )
        }
        await this.command(root, ['commit', '--amend', '-m', message])
      } else {
        await this.command(root, ['commit', '-m', message])
      }
      return (await this.command(root, ['rev-parse', 'HEAD'])).trim()
    })
  }
  async checkoutChangesRevision(cwd: string) {
    const output = await this.readCommand(
      cwd,
      ['rev-parse', '--path-format=absolute', '--git-path', 'index', '--revs-only', 'HEAD'],
      { maxBuffer: 16384 },
    )
    const [index, head] = output.trimEnd().split(/\r?\n/)
    if (!index || !isAbsolute(index))
      throw new HttpError(409, 'Could not resolve the checkout index.')
    const current = await stat(index, { bigint: true }).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    })
    return createHash('sha256')
      .update(
        JSON.stringify([
          index,
          head,
          current?.ino.toString(),
          current?.size.toString(),
          current?.mtimeNs.toString(),
        ]),
      )
      .digest('hex')
  }
  async fetchPull(
    cwd: string,
    repositoryUrl: string,
    number: number,
    ref: string,
    source?: NonNullable<Task['pullRequest']>,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted()
    const fetch = (args: string[], env: NodeJS.ProcessEnv, timeout = 60000) =>
      signal
        ? this.checkoutCommand(cwd, args, signal, env, timeout)
        : this.run(cwd, this.settings().git, args, timeout, 12 * 1024 * 1024, env)
    // Only disposable Studio attribute refs may move backwards after a force-push.
    const refspec = (head: string) =>
      `${ref.startsWith('refs/dovo/pull-attributes/') ? '+' : ''}${head}:${ref}`
    if (source?.provider && source.provider !== 'github') {
      if (!source.cloneUrl || !source.headRef)
        throw new HttpError(
          400,
          'Refresh this PR and create a new task to capture its checkout reference',
        )
      if (!/^(refs\/[^\s:]+|[a-f0-9]{40})$/.test(source.headRef))
        throw new HttpError(400, 'Invalid pull request Git reference')
      const authorization = source.connectionId
        ? await this.forgeAuthorization?.(source.connectionId, source.cloneUrl, cwd)
        : undefined
      await fetch(
        [
          'fetch',
          '--no-tags',
          '--no-write-fetch-head',
          '--',
          source.cloneUrl,
          refspec(source.headRef),
        ],
        this.remoteEnvironment(source.cloneUrl, authorization),
      )
      return
    }
    const remote = `${repositoryUrl.replace(/\/$/, '')}.git`
    const authorization = source?.connectionId
      ? await this.forgeAuthorization?.(source.connectionId, remote, cwd)
      : undefined
    if (authorization) {
      await fetch(
        [
          'fetch',
          '--no-tags',
          '--no-write-fetch-head',
          '--',
          remote,
          refspec(`refs/pull/${number}/head`),
        ],
        this.remoteEnvironment(remote, authorization),
      )
      return
    }
    const gh = "'" + this.settings().gh.replaceAll("'", "'\"'\"'") + "'"
    await fetch(
      [
        '-c',
        'credential.helper=',
        '-c',
        `credential.helper=!${gh} auth git-credential`,
        'fetch',
        '--no-tags',
        '--no-write-fetch-head',
        '--',
        remote,
        refspec(`refs/pull/${number}/head`),
      ],
      this.nonInteractive(),
      30000,
    )
  }
  private githubRepositories = new Map<
    string,
    { expires: number; pending: boolean; result: Promise<string> }
  >()
  async github(path: string, args: string[], background = false, input?: string) {
    const { path: cwd, branch } = await this.inspect(path)
    const env: NodeJS.ProcessEnv = {
      ...processEnvironment(),
      ...(await this.githubEnvironment(cwd)),
    }
    const load = (host?: string) =>
      this.githubRequest(
        cwd,
        args,
        60000,
        32 * 1024 * 1024,
        env,
        background,
        input,
        undefined,
        undefined,
        host,
      )
    if (args[0] === 'api' || args[0] === 'auth') return load()
    // Resolve CLI credentials on the checkout's host, including non-origin and resolved remotes.
    // Discovery keys include effective Git config, environment, executable and credential;
    // none of their values enter diagnostics.
    const config = await this.command(cwd, ['config', '--null', '--list'])
    const configured = config.split('\0')
    const remotes = configured.filter((value) => /^remote\..+\.url\n/.test(value))
    const resolved = configured
      .find((value) => /^remote\..+\.gh-resolved\nbase$/.test(value))
      ?.split('\n')[0]
      ?.replace(/\.gh-resolved$/, '.url')
    const preferred =
      remotes.find((value) => value.startsWith(`${resolved}\n`)) ??
      remotes.find((value) => value.startsWith('remote.origin.url\n'))
    const hosts = [
      ...new Set(
        remotes
          .map((value) => gitRemoteIdentity(value.split('\n')[1] ?? '')?.split('/')[0])
          .filter((host) => host !== undefined),
      ),
    ]
    const selectedRemote = preferred ?? (hosts.length === 1 ? remotes[0] : undefined)
    // Ask Git to apply url.*.insteadOf rewrites before choosing a credential host.
    const remoteName = selectedRemote?.split('\n')[0]?.slice('remote.'.length, -'.url'.length)
    const effectiveRemote = remoteName
      ? await this.command(cwd, ['remote', 'get-url', remoteName])
      : undefined
    const override = env.GH_REPO
    const host =
      (override
        ? (gitRemoteIdentity(override)?.split('/')[0] ??
          (override.split('/').length === 3 ? override.split('/')[0] : undefined))
        : undefined) ??
      env.GH_HOST ??
      (effectiveRemote ? gitRemoteIdentity(effectiveRemote)?.split('/')[0] : undefined) ??
      (preferred ? gitRemoteIdentity(preferred.split('\n')[1] ?? '')?.split('/')[0] : undefined) ??
      (hosts.length === 1 ? hosts[0] : undefined) ??
      'github.com'
    if (args.join(' ') !== 'repo view --json nameWithOwner,url') return load(host)
    const token = await this.githubCredentials.token(host, cwd, env)
    const key = createHash('sha256')
      .update(JSON.stringify([cwd, branch, config, env, token, this.settings().gh]))
      .digest('hex')
    const cached = this.githubRepositories.get(key)
    if (cached && (cached.pending || cached.expires > Date.now())) return cached.result
    const result = load(host)
      .then((text) => {
        decode(
          mutableStruct({ nameWithOwner: Schema.String, url: Schema.String }),
          JSON.parse(text),
        )
        return text
      })
      .catch((error: unknown) => {
        // Unchanged local configuration and credentials still identify the same checkout.
        // Retain that metadata during throttling so REST pipeline reads can continue.
        if (cached && error instanceof HttpError && error.status === 429) return cached.result
        throw error
      })
    const entry = { expires: Date.now() + 600_000, pending: true, result }
    this.githubRepositories.set(key, entry)
    if (this.githubRepositories.size > 256)
      for (const [oldKey, old] of this.githubRepositories) {
        if (!old.pending) this.githubRepositories.delete(oldKey)
        if (this.githubRepositories.size <= 256) break
      }
    result.then(
      () => {
        entry.pending = false
        entry.expires = Date.now() + 600_000
      },
      () => {
        if (this.githubRepositories.get(key) === entry) this.githubRepositories.delete(key)
      },
    )
    return result
  }

  /** Capture the actual credential once so identity verification and dispatch use the same login. */
  async githubCredential(
    cwd: string,
    host: string,
    env?: Record<string, string>,
    refresh = false,
  ): Promise<GithubAccount> {
    const context = { ...processEnvironment(), ...(env ?? (await this.githubEnvironment(cwd))) }
    if (refresh) this.githubCredentials.invalidate(host, cwd, context)
    const credential = await this.githubCredentials.capture(host, cwd, context)
    return {
      host,
      ...credential,
      access: { host, source: credential.source },
      ...(env ? { env } : {}),
    }
  }
  async githubAccount(
    args: string[],
    limits?: {
      timeout: number
      maxBuffer: number
    },
    cwd?: string,
    account?: GithubAccount,
    background = false,
    input?: string,
  ) {
    // Account discovery must work before any local checkout has been registered.
    return this.githubRequest(
      cwd ?? homedir(),
      args,
      limits?.timeout ?? 20000,
      limits?.maxBuffer ?? 4 * 1024 * 1024,
      {
        ...processEnvironment(),
        GH_PROMPT_DISABLED: '1',
        ...(account ? account.env : cwd ? await this.githubEnvironment(cwd) : {}),
        ...(account
          ? {
              GH_HOST: account.host,
              GH_TOKEN: account.token,
              GH_ENTERPRISE_TOKEN: account.token,
              GITHUB_TOKEN: undefined,
              GITHUB_ENTERPRISE_TOKEN: undefined,
            }
          : {}),
      },
      background,
      input,
      account?.onUnauthorized,
      account?.beforeDispatch,
      undefined,
      account?.access,
    )
  }
  async pullRequests(path: string) {
    const result = await this.github(path, [
      'pr',
      'list',
      '--json',
      'number,title,url,state,headRefName',
    ])
    return decode(
      mutableArray(
        mutableStruct({
          number: Schema.Number.pipe(Schema.check(Schema.isFinite())),
          title: Schema.String,
          url: Schema.String.pipe(Schema.decodeTo(urlSchema())),
          state: Schema.String,
          headRefName: Schema.String,
        }),
      ),
      JSON.parse(result),
    )
  }
}
