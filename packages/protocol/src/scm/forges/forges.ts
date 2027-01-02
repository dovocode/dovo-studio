import { forgeDestinationGuardFields, forgeIdentityTokenSchema } from './source-identity.js'
import { agentSecretReferenceSchema } from '../../tasks/secret-references.js'
import { mutableStruct, mutableArray } from '../../shared/schema.js'
import { urlSchema, refine, minValue, maxValue, superRefine } from '../../shared/schema.js'
import { Schema, Effect, Struct } from 'effect'
export const forgeProviderSchema = Schema.Literals([
  'github',
  'gitlab',
  'bitbucket',
  'forgejo',
  'gitea',
  'azure-devops',
])
export type ForgeProvider = Schema.Schema.Type<typeof forgeProviderSchema>
export const forgeLabels: Record<ForgeProvider, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  bitbucket: 'Bitbucket',
  forgejo: 'Forgejo',
  gitea: 'Gitea',
  'azure-devops': 'Azure DevOps',
}
const serverURL = refine(
  urlSchema({
    protocol: /^https?$/,
  }),
  (value) => {
    try {
      const url = new URL(value)
      return !url.username && !url.password && !url.search && !url.hash
    } catch {
      return false
    }
  },
  'Use a server URL without credentials, a query or a fragment',
)
const cliEnvironmentSchema = refine(
  Schema.Record(
    maxValue(Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_]*$/))), 100),
    Schema.mutableKey(maxValue(Schema.String, 1024)),
  ),
  (env) =>
    Object.keys(env).length <= 32 &&
    !Object.keys(env).some((key) =>
      [
        'GH_TOKEN',
        'GITHUB_TOKEN',
        'GH_ENTERPRISE_TOKEN',
        'GITHUB_ENTERPRISE_TOKEN',
        'DOVO_OWNER_TOKEN',
        'DOVO_CUA_HOST_TOKEN',
        'DOVO_CUA_HOST_URL',
        'DOVO_CUA_HOST_FILE',
        'DOVO_NOTIFICATION_RELAY_TOKEN',
        'DOVO_DEVICE_TOKEN',
        'ELECTRON_RUN_AS_NODE',
        'GH_HOST',
        'GH_REPO',
        'GIT_DIR',
        'GIT_WORK_TREE',
        'GIT_COMMON_DIR',
        'GIT_INDEX_FILE',
        'GIT_PREFIX',
      ].includes(key),
    ),
  'Use at most 32 non-secret selector variables; tokens and repository overrides are not allowed',
)
export const forgeConnectionSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 200),
  name: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 100),
  provider: forgeProviderSchema,
  baseUrl: serverURL,
  /** Optional deployment mode for Bitbucket (Cloud REST 2.0 vs self-hosted Data Center REST 1.0). */
  deployment: Schema.optional(Schema.Literals(['cloud', 'datacenter'])),
  username: Schema.optional(maxValue(Schema.String, 200)),
  credential: Schema.Literals(['gh', 'gh-wrapper', 'token', 'environment', 'cli', 'reference']),
  // Only the vault kind is public; the reference itself stays in host-private storage.
  secretProvider: Schema.optional(
    Schema.Literals(['environment', 'onepassword', 'bitwarden', 'infisical']),
  ),
  cliEnv: Schema.optional(cliEnvironmentSchema),
  tokenEnv: Schema.optional(Schema.String),
  cliTool: Schema.optional(Schema.Literals(['fj', 'tea'])),
  cliProfile: Schema.optional(
    refine(
      maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 200),
      (value) => !/[\p{Cc}]/u.test(value),
    ),
  ),
  revision: Schema.String,
})
export type ForgeConnection = Schema.Schema.Type<typeof forgeConnectionSchema>
export const DEFAULT_GITHUB_CLI_CONNECTION_ID = 'dovo:github-cli-default'
export const DEFAULT_GITHUB_CLI_CONNECTION_REVISION = 'default'
export function isDefaultGithubCliConnectionId(connectionId?: string | null): boolean {
  return connectionId === DEFAULT_GITHUB_CLI_CONNECTION_ID
}
export function defaultGithubCliConnection(): ForgeConnection {
  return {
    id: DEFAULT_GITHUB_CLI_CONNECTION_ID,
    name: 'Default GitHub CLI',
    provider: 'github',
    baseUrl: 'https://github.com',
    credential: 'gh',
    revision: DEFAULT_GITHUB_CLI_CONNECTION_REVISION,
  }
}
export function selectableForgeConnections(
  connections: readonly ForgeConnection[],
  options?: { includeDefaultGithubCli?: boolean; selectedConnectionId?: string | null },
): ForgeConnection[] {
  const saved = connections.filter((connection) => !isDefaultGithubCliConnectionId(connection.id))
  if (
    options?.includeDefaultGithubCli ||
    isDefaultGithubCliConnectionId(options?.selectedConnectionId)
  )
    return [defaultGithubCliConnection(), ...saved]
  return saved
}
export function defaultGithubRepositoryFromIdentity(identity?: string | null): string {
  if (!identity) return ''
  const match = /^github\.com\/([^/\s]+\/[^/\s]+)$/i.exec(identity.trim())
  return match?.[1] ?? ''
}
export function matchingUrlPullConnections(
  url: string,
  connections: readonly ForgeConnection[],
  options?: {
    provider?: ForgeProvider
    includeDefaultGithubCli?: boolean
    selectedConnectionId?: string | null
  },
): ForgeConnection[] {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return []
  }
  const targetHost = parsed.host.toLowerCase()
  const savedMatching = connections.filter((connection) => {
    if (isDefaultGithubCliConnectionId(connection.id)) return false
    if (options?.provider && connection.provider !== options.provider) return false
    try {
      return new URL(connection.baseUrl).host.toLowerCase() === targetHost
    } catch {
      return false
    }
  })
  const isGithubCom = parsed.origin.toLowerCase() === 'https://github.com'
  const selectedDefault = isDefaultGithubCliConnectionId(options?.selectedConnectionId)
  if (
    isGithubCom &&
    (!options?.provider || options.provider === 'github') &&
    (options?.includeDefaultGithubCli || selectedDefault) &&
    (savedMatching.length > 0 || selectedDefault)
  )
    return [defaultGithubCliConnection(), ...savedMatching]
  return savedMatching
}
export const forgeConnectionsSchema = mutableStruct({
  connections: mutableArray(forgeConnectionSchema),
})
export const githubConnectionCheckQuerySchema = mutableStruct({
  connectionId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  repositoryId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  refresh: Schema.optional(Schema.Boolean),
})
export const githubConnectionCheckSchema = mutableStruct({
  status: Schema.Literals(['verified', 'failed']),
  stage: Schema.Literals(['discovery', 'account', 'repository', 'actions']),
  host: Schema.String,
  login: Schema.optional(Schema.String),
  repository: Schema.optional(Schema.String),
  checkedAt: Schema.String,
  message: Schema.String,
})
export type GithubConnectionCheck = Schema.Schema.Type<typeof githubConnectionCheckSchema>
export const forgeCliProfileQuerySchema = mutableStruct({
  provider: forgeProviderSchema,
  baseUrl: serverURL,
  cliTool: Schema.optional(Schema.Literals(['fj', 'tea'])),
  repositoryId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
})
export type ForgeCliProfileQuery = Schema.Schema.Type<typeof forgeCliProfileQuerySchema>
export const forgeCliProfilesSchema = mutableStruct({
  profiles: mutableArray(
    mutableStruct({
      id: maxValue(minValue(Schema.String, 1), 200),
      name: maxValue(minValue(Schema.String, 1), 300),
      baseUrl: Schema.optional(serverURL),
      username: Schema.optional(maxValue(Schema.String, 200)),
      active: Schema.optional(Schema.Boolean),
    }),
  ),
  message: Schema.optional(Schema.String),
})
export type ForgeCliProfiles = Schema.Schema.Type<typeof forgeCliProfilesSchema>
export const forgeConnectionInputSchema = superRefine(
  mutableStruct({
    ...forgeConnectionSchema.mapFields(Struct.omit(['id', 'revision'])).fields,
    ...{
      id: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
      revision: Schema.optional(Schema.String),
      token: Schema.optional(
        maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 8192),
      ),
      tokenEnv: Schema.optional(
        Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_]*$/))),
      ),
      secret: Schema.optional(agentSecretReferenceSchema),
    },
  }),
  (value, ctx) => {
    if (value.cliTool && !['forgejo', 'gitea'].includes(value.provider))
      ctx.addIssue({
        code: 'custom',
        message: 'fj and tea are only available for Forgejo and Gitea',
        path: ['cliTool'],
      })
    if (
      (value.credential === 'gh' || value.credential === 'gh-wrapper') &&
      value.provider !== 'github'
    )
      ctx.addIssue({
        code: 'custom',
        message: 'GitHub CLI authentication is only available for GitHub',
        path: ['credential'],
      })
    if (value.credential === 'gh-wrapper' && (!value.cliEnv || !Object.keys(value.cliEnv).length))
      ctx.addIssue({
        code: 'custom',
        message: 'Enter the environment selector used by your GitHub CLI wrapper',
        path: ['cliEnv'],
      })
    if (value.cliEnv && value.credential !== 'gh-wrapper')
      ctx.addIssue({
        code: 'custom',
        message: 'Selector variables require GitHub CLI wrapper authentication',
        path: ['cliEnv'],
      })
    if (value.credential === 'gh-wrapper' && value.cliProfile)
      ctx.addIssue({
        code: 'custom',
        message:
          'The wrapper selects the account; use GitHub CLI authentication to choose a stored user',
        path: ['cliProfile'],
      })
    if (value.credential === 'environment' && !value.tokenEnv)
      ctx.addIssue({
        code: 'custom',
        message: 'Enter the runtime environment variable containing the token',
        path: ['tokenEnv'],
      })
    if (value.provider === 'gitlab' && !['token', 'environment'].includes(value.credential))
      ctx.addIssue({
        code: 'custom',
        message: 'GitLab supports API token or runtime environment authentication',
        path: ['credential'],
      })
    if (value.credential === 'cli' && value.provider === 'github')
      ctx.addIssue({
        code: 'custom',
        message: 'Use GitHub CLI authentication for GitHub',
        path: ['credential'],
      })
    if (
      value.credential === 'cli' &&
      value.provider !== 'azure-devops' &&
      value.cliTool !== 'fj' &&
      !value.cliProfile
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Enter the named CLI login/profile',
        path: ['cliProfile'],
      })
    if (value.credential === 'reference' && value.provider !== 'bitbucket')
      ctx.addIssue({
        code: 'custom',
        message: 'Secret manager references are available for Bitbucket connections',
        path: ['credential'],
      })
    if (value.secret && value.credential !== 'reference')
      ctx.addIssue({
        code: 'custom',
        message: 'A secret reference requires secret manager authentication',
        path: ['secret'],
      })
    if (
      value.provider === 'bitbucket' &&
      value.deployment !== 'datacenter' &&
      value.credential !== 'cli' &&
      !value.username
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Enter the Atlassian account email for the API token',
        path: ['username'],
      })
  },
)
export const forgeBindingSchema = mutableStruct({
  connectionId: minValue(Schema.String, 1),
  repository: refine(
    maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 500),
    (value) => {
      const parts = value.split('/')
      return (
        parts.length >= 2 &&
        parts.every(
          (part) => part.trim() && !['.', '..'].includes(part) && !/[\p{Cc}?#\\]/u.test(part),
        )
      )
    },
    'Use owner/repository, group/subgroup/project for GitLab, or project/repository for Azure DevOps',
  ),
  revision: Schema.optional(Schema.String),
})
export const forgeRepositorySchema = mutableStruct({
  id: Schema.String,
  name: Schema.String,
  fullName: Schema.String,
  url: serverURL,
  cloneUrl: serverURL,
  defaultBranch: Schema.optional(Schema.String),
})
export type ForgeRepository = Schema.Schema.Type<typeof forgeRepositorySchema>
export const forgeRepositoryPageSchema = mutableStruct({
  repositories: mutableArray(forgeRepositorySchema),
  page: Schema.Number.pipe(Schema.check(Schema.isFinite()))
    .pipe(
      Schema.check(Schema.isInt()),
      Schema.check(
        Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
      ),
    )
    .pipe(Schema.check(Schema.isGreaterThan(0))),
  hasMore: Schema.Boolean,
})
export type ForgeRepositoryPage = Schema.Schema.Type<typeof forgeRepositoryPageSchema>
export const forgeCapabilitiesSchema = mutableStruct({
  inlineRange: Schema.optional(Schema.Boolean),
  draft: Schema.optional(Schema.Boolean),
  actions: mutableArray(
    Schema.Literals([
      'create',
      'edit',
      'comment',
      'inline-comment',
      'review',
      'reply',
      'resolve',
      'reviewers',
      'merge',
      'draft',
      'auto-merge',
      'update-branch',
      'close',
      'reopen',
    ]),
  ),
  reviewDecisions: mutableArray(Schema.Literals(['comment', 'approve', 'request-changes'])),
  mergeMethods: mutableArray(Schema.Literals(['merge', 'squash', 'rebase'])),
})
export type ForgeCapabilities = Schema.Schema.Type<typeof forgeCapabilitiesSchema>
const text = maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 60000)
const number = Schema.Number.pipe(Schema.check(Schema.isFinite()))
  .pipe(
    Schema.check(Schema.isInt()),
    Schema.check(
      Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
    ),
  )
  .pipe(Schema.check(Schema.isGreaterThan(0)))
const revision = Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-f0-9]{40}$/)))
const action = mutableStruct({
  ...forgeDestinationGuardFields,
  connectionId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  number,
  headSha: revision,
})
export const pullActionSchema = Schema.Union([
  mutableStruct({ ...action.fields, action: Schema.Literal('update-branch') }),
  mutableStruct({
    ...action.fields,
    action: Schema.Literal('draft'),
    draft: Schema.Boolean,
  }),
  mutableStruct({
    ...action.fields,
    action: Schema.Literal('auto-merge'),
    enabled: Schema.Boolean,
    method: Schema.Literals(['merge', 'squash', 'rebase']),
  }),
  mutableStruct({
    ...action.fields,
    ...{
      action: Schema.Literal('comment'),
      body: text,
    },
  }),
  mutableStruct({
    ...action.fields,
    ...{
      action: Schema.Literal('review'),
      body: maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 60000).pipe(
        Schema.withDecodingDefaultType(Effect.sync(() => '')),
      ),
      event: Schema.Literals(['comment', 'approve', 'request-changes']),
    },
  }),
  mutableStruct({
    ...action.fields,
    ...{
      action: Schema.Literal('reply'),
      body: text,
      commentId: minValue(Schema.String, 1),
      threadId: Schema.optional(Schema.String),
    },
  }),
  mutableStruct({
    ...action.fields,
    ...{
      action: Schema.Literal('resolve'),
      threadId: minValue(Schema.String, 1),
      resolved: Schema.Boolean,
    },
  }),
  mutableStruct({
    ...action.fields,
    ...{
      action: Schema.Literal('edit'),
      title: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 300),
      body: maxValue(Schema.String, 60000),
      base: Schema.optional(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1)),
    },
  }),
  mutableStruct({
    ...action.fields,
    ...{
      action: Schema.Literal('reviewers'),
      operation: Schema.Literals(['add', 'remove']).pipe(
        Schema.withDecodingDefaultType(Effect.sync(() => 'add')),
      ),
      reviewers: maxValue(
        mutableArray(maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 200)),
        30,
      ),
      teams: maxValue(
        mutableArray(maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 200)),
        30,
      ).pipe(Schema.withDecodingDefaultType(Effect.sync(() => []))),
    },
  }),
  mutableStruct({
    ...action.fields,
    ...{
      action: Schema.Literal('merge'),
      method: Schema.Literals(['merge', 'squash', 'rebase']),
      message: Schema.optional(maxValue(Schema.String, 60000)),
    },
  }),
  mutableStruct({
    ...action.fields,
    ...{
      action: Schema.Literal('close'),
    },
  }),
  mutableStruct({
    ...action.fields,
    ...{
      action: Schema.Literal('reopen'),
    },
  }),
])
export type PullAction = Schema.Schema.Type<typeof pullActionSchema>
export const pullCreateSchema = mutableStruct({
  ...forgeDestinationGuardFields,
  parentNumber: Schema.optional(
    Schema.Number.pipe(Schema.check(Schema.isInt()), Schema.check(Schema.isGreaterThan(0))),
  ),
  parentHeadSha: Schema.optional(
    Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-f0-9]{40}$/))),
  ),
  title: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 300),
  body: maxValue(Schema.String, 60000).pipe(Schema.withDecodingDefaultType(Effect.sync(() => ''))),
  head: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 500),
  base: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 500),
  draft: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
})
export type PullCreate = Schema.Schema.Type<typeof pullCreateSchema>
export const pullCreateOptionsSchema = mutableStruct({
  destination: Schema.optional(forgeIdentityTokenSchema),
  provider: forgeProviderSchema,
  draft: Schema.Boolean,
})
export const pullActionResultSchema = mutableStruct({
  number,
  url: refine(
    urlSchema({
      protocol: /^https?$/,
    }),
    (value) => {
      try {
        const url = new URL(value)
        return !url.username && !url.password
      } catch {
        return false
      }
    },
    'URLs must not contain credentials',
  ),
  status: Schema.Literals(['created', 'updated', 'submitted', 'merged', 'queued']),
  message: Schema.optional(Schema.String),
  pendingReviewDecision: Schema.optional(Schema.Literals(['approve', 'request-changes'])),
})
export type PullActionResult = Schema.Schema.Type<typeof pullActionResultSchema>
