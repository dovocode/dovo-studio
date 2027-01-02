import { runtimePullIdentity } from './forge-url.js'
import type { WatchSource } from '../../tasks/watch-source.js'
import { isDeepStrictEqual } from 'node:util'
import {
  verifySourceContext,
  guardSource,
  opaqueIdentity,
  type SourceContext,
} from './source-context.js'
import { mutableStruct, mutableArray } from '@dovo/protocol'
import { decode } from '@dovo/protocol'
import { dirname } from 'node:path'
import { homedir } from 'node:os'
import { Schema } from 'effect'
import {
  defaultGithubCliConnection,
  forgeRepositorySchema,
  gitRemoteIdentity,
  forgePullTarget,
  forgeLabels,
  pullLineCommentSchema,
  pullBatchReviewSchema,
  pullBatchReviewResponseSchema,
  type ForgeRepositoryPage,
  type PullAction,
  type PullDetailSection,
  type PullCreate,
} from '@dovo/protocol'
import { PullRequests } from '../../pulls/pulls.js'
import { pullAttributes } from '../../pulls/pull-attributes.js'
import { GiteaForge } from '../providers/forge-gitea.js'
import { GitLabForge } from '../providers/forge-gitlab.js'
import { BitbucketDataCenter } from '../providers/forge-bitbucket-datacenter.js'
import { canonicalAzureUrl, forgeRepositoryName, forgeWebBase } from './forge-url.js'
import { BitbucketForge } from '../providers/forge-bitbucket.js'
import { AzureForge } from '../providers/forge-azure.js'
import { connectionHttp } from './forge-connections.js'
import type { ForgeConnections } from './forge-connections.js'
import type { ForgeAdapter } from './forge-types.js'
import type { GitService } from '../../git/git.js'
import type { WorkspaceStore } from '../../../storage/workspace.js'
import { HttpError } from '../../../errors.js'
import { retrievalFresh, retrievalLocal } from '../../../retrieval/context.js'
import {
  pullPeerRequestSchema,
  pullOperationWrites,
  type PullCommunication,
  type PullOperation,
} from '../../../retrieval/pulls.js'
import {
  pullActionResultSchema,
  pullArtifactDetailResponseSchema,
  pullArtifactMutationResponseSchema,
  pullArtifactsListResponseSchema,
  pullDetailSchema,
  pullRevisionComparisonSchema,
  type PullArtifactDeleteInput,
  type PullArtifactDetailInput,
  type PullArtifactsListInput,
  type PullArtifactUpdateInput,
  type PullArtifactUpsertInput,
  type pullRevisionComparisonInputSchema,
  pullPageSchema,
  pullStackSchema,
  responses,
} from '@dovo/protocol'
export class ForgePullRequests {
  communication?: PullCommunication
  private githubTargets = new Map<string, PullRequests>()
  constructor(
    private git: GitService,
    private connections: ForgeConnections,
    private store: WorkspaceStore,
  ) {}
  private communicate<T, I>(
    scope: SourceContext,
    operation: PullOperation,
    schema: Schema.Codec<T, I>,
    load: () => Promise<T>,
  ): Promise<T> {
    scope.validate()
    const execute = this.communication
      ? this.communication.pull(
          {
            provider: scope.provider,
            instance: scope.connection?.baseUrl.replace(/\/$/, '') ?? `https://${scope.host}`,
            repository: scope.repository,
            readerIdentity: scope.readerIdentity,
          },
          operation,
          schema,
          load,
        )
      : load()
    return execute.then((value) => {
      scope.validate()
      return value
    })
  }
  private operation<T, I>(
    cwd: string,
    scope: SourceContext,
    operation: PullOperation,
    schema: Schema.Codec<T, I>,
  ) {
    return this.communicate(scope, operation, schema, async () =>
      decode(schema, await this.executePeer(scope, operation, cwd)),
    )
  }
  /** The paired executor selects its own credentials and checks the account before any operation.
   * No paths, credentials, commands or local task IDs are accepted from the caller. */
  async servePeer(input: unknown, runtimeId: string) {
    const request = decode(pullPeerRequestSchema, input)
    if (request.owner !== runtimeId)
      throw new HttpError(409, 'This is not the selected PR computer. Check its pairing.')
    const { provider, instance, repository, readerIdentity } = request.scope
    const connections = this.connections
      .list()
      .filter(
        (connection) =>
          connection.provider === provider && connection.baseUrl.replace(/\/$/, '') === instance,
      )
    const prepare = async (connection?: (typeof connections)[number]) => {
      const validate = () => {
        if (connection && this.connections.get(connection.id).revision !== connection.revision)
          throw new HttpError(409, 'The PR account changed. Refresh before continuing.')
      }
      return verifySourceContext(
        this.git,
        this.connections,
        homedir(),
        repository,
        new URL(instance).hostname,
        connection,
        ['peer', provider, instance, repository],
        validate,
      )
    }
    let scope: SourceContext | undefined
    let verificationError: unknown
    for (const connection of connections) {
      try {
        const candidate = await prepare(connection)
        if (candidate.readerIdentity === readerIdentity) {
          scope = candidate
          break
        }
      } catch (error) {
        // An unavailable credential cannot authorize an operation or a cached response.
        verificationError = error
      }
    }
    if (!scope && provider === 'github') {
      try {
        const candidate = await prepare()
        if (candidate.readerIdentity === readerIdentity) scope = candidate
      } catch (error) {
        verificationError = error
      }
    }
    if (!scope) {
      if (verificationError !== undefined) throw verificationError
      throw new HttpError(
        409,
        'No matching PR account on the preferred computer. Connect the same account there.',
      )
    }
    const verified = scope
    const load = () =>
      retrievalLocal(() =>
        retrievalFresh(request.fresh === true, () => this.executePeer(verified, request.operation)),
      )
    const value = this.communication
      ? await this.communication.servePull(
          request.scope,
          request.operation,
          Schema.Unknown,
          load,
          request.fresh === true,
        )
      : await load()
    if (!pullOperationWrites(request.operation)) verified.validate()
    return { host: runtimeId, value }
  }
  private async executePeer(scope: SourceContext, operation: PullOperation, cwd = homedir()) {
    const github = () => this.scopedGithub(scope)
    const adapter = () => this.scopedAdapter(scope, cwd)
    switch (operation.kind) {
      case 'list':
        return (
          adapter()?.list(operation.state, operation.page, operation.background) ??
          github().list(cwd, operation.state, operation.page, operation.background)
        )
      case 'detail':
        return adapter()?.detail(operation.number) ?? github().detail(cwd, operation.number)
      case 'compare-revisions':
        if (scope.provider !== 'github')
          throw new HttpError(400, 'Revision comparison is available for GitHub pull requests.')
        return github().compareRevisions(cwd, operation)
      case 'artifacts-list':
        if (scope.provider !== 'github')
          throw new HttpError(
            400,
            'Pull request artifacts are supported only for GitHub pull requests.',
          )
        return github().listArtifacts(cwd, operation)
      case 'artifact-detail':
        if (scope.provider !== 'github')
          throw new HttpError(
            400,
            'Pull request artifacts are supported only for GitHub pull requests.',
          )
        return github().getArtifact(cwd, operation)
      case 'artifact-upsert':
        if (scope.provider !== 'github')
          throw new HttpError(
            400,
            'Pull request artifacts are supported only for GitHub pull requests.',
          )
        return github().upsertArtifact(cwd, operation)
      case 'artifact-update':
        if (scope.provider !== 'github')
          throw new HttpError(
            400,
            'Pull request artifacts are supported only for GitHub pull requests.',
          )
        return github().updateArtifact(cwd, operation)
      case 'artifact-delete':
        if (scope.provider !== 'github')
          throw new HttpError(
            400,
            'Pull request artifacts are supported only for GitHub pull requests.',
          )
        return github().deleteArtifact(cwd, operation)
      case 'file': {
        const source = adapter()
        if (!source?.file)
          throw new HttpError(400, 'Individual patch loading is unavailable for this source.')
        return source.file(operation.number, operation.path, operation.headSha, operation.baseSha)
      }
      case 'section':
        return scope.provider === 'github'
          ? github().section(cwd, operation.number, operation.section)
          : adapter()!.detail(operation.number)
      case 'status':
        return scope.provider === 'github'
          ? github().status(cwd, operation.number, operation.background)
          : adapter()!.detail(operation.number)
      case 'feedback':
        return scope.provider === 'github'
          ? github().feedback(cwd, operation.number)
          : adapter()!.detail(operation.number)
      case 'nativeStack':
        return scope.provider === 'github'
          ? ((await github().nativeStack(cwd, operation.number, operation.stackNumber)) ?? null)
          : null
      case 'act': {
        if (scope.provider !== 'github' && ['draft', 'auto-merge'].includes(operation.input.action))
          throw new HttpError(400, 'This pull request action is supported only for GitHub.')
        const input = {
          ...operation.input,
          expectedDestination: scope.destination,
          expectedReaderIdentity: scope.readerIdentity,
        }
        return adapter()?.act(input) ?? github().act(cwd, input)
      }
      case 'create': {
        const input = {
          ...operation.input,
          expectedDestination: scope.destination,
          expectedReaderIdentity: scope.readerIdentity,
        }
        return adapter()?.create(input) ?? github().create(cwd, input)
      }
      case 'comment': {
        const input = {
          ...operation.input,
          expectedDestination: scope.destination,
          expectedReaderIdentity: scope.readerIdentity,
        }
        return adapter()?.comment(input) ?? github().comment(cwd, input)
      }
    }
  }
  /** Prefer a project binding, or require the caller to choose between unrelated accounts. */
  urlTarget(url: string, connectionId?: string, accountRepositoryId?: string | null) {
    if (!URL.canParse(url)) throw new HttpError(400, 'Enter a supported pull request URL')
    const parsed = canonicalAzureUrl(new URL(url))
    parsed.pathname = parsed.pathname.replace(/(\/pull-requests\/\d+)\/overview\/?$/, '$1')
    url = parsed.toString()
    const repositoryUrl = `${parsed.origin}${parsed.pathname.replace(/\/(?:-\/)?(?:pull|pulls|pull-requests|pullrequest|merge_requests)\/[1-9]\d*(?:\/(?:files|commits|checks|diffs|pipelines))?\/?$/i, '')}`
    const bindings = this.connections
      .list()
      .filter((connection) => new URL(forgeWebBase(connection)).origin === parsed.origin)
      .map((connection) => ({
        provider: connection.provider,
        identity: gitRemoteIdentity(repositoryUrl) ?? undefined,
      }))
    const target = forgePullTarget(url, bindings)
    if (!target)
      throw new HttpError(400, 'Enter a supported pull request URL for a configured host')
    const label = forgeLabels[target.provider]
    const host = new URL(target.url).hostname
    const repositoryPath = new URL(target.url).pathname
      .replace(/\/(?:-\/)?(?:merge_requests|pull|pulls|pull-requests|pullrequest)\/\d+$/i, '')
      .replace(/^\//, '')
    const targetOrigin = new URL(target.url).origin
    const savedCandidates = this.connections
      .list()
      .filter(
        (c) => c.provider === target.provider && new URL(forgeWebBase(c)).origin === targetOrigin,
      )
    const defaultGithubConnection =
      target.provider === 'github' && targetOrigin === 'https://github.com'
        ? defaultGithubCliConnection()
        : undefined
    const selectableCandidates = defaultGithubConnection
      ? [...savedCandidates, defaultGithubConnection]
      : savedCandidates
    const repositoryFor = (connection: (typeof selectableCandidates)[number]) => {
      const base = new URL(forgeWebBase(connection)).pathname.replace(/^\/|\/$/g, '')
      const path =
        base && repositoryPath.startsWith(`${base}/`)
          ? repositoryPath.slice(base.length + 1)
          : repositoryPath
      return forgeRepositoryName(connection, path)
    }
    const projects = this.store
      .get()
      .repositories.filter(
        (repo) =>
          repo.forge &&
          selectableCandidates.some(
            (c) =>
              c.id === repo.forge?.connectionId &&
              repo.forge.repository.toLowerCase() === repositoryFor(c).toLowerCase(),
          ),
      )
    // A linked PR can belong to a different repository. Retain the thread project's
    // account (including its gh environment) rather than falling back to the home directory.
    // Multiple originating projects remain ambiguous and require an explicit account.
    const linkedRepositoryIds = new Set(
      this.store
        .get()
        .tasks.filter((task) =>
          [task.pullRequest, ...(task.linkedPullRequests ?? [])].some(
            (pull) => pull && forgePullTarget(pull.url)?.url === target.url,
          ),
        )
        .map((task) => task.repositoryId),
    )
    const linkedProject =
      target.provider === 'github' && linkedRepositoryIds.size === 1
        ? this.store
            .get()
            .repositories.find((repo) => linkedRepositoryIds.has(repo.id) && !repo.kind)
        : undefined
    const requestedOrigin = accountRepositoryId
      ? this.store.get().repositories.find((repo) => repo.id === accountRepositoryId)
      : undefined
    if (accountRepositoryId && (!requestedOrigin || requestedOrigin.kind))
      throw new HttpError(404, 'The source account project is no longer available')
    if (
      requestedOrigin?.forge &&
      !selectableCandidates.some((c) => c.id === requestedOrigin.forge?.connectionId)
    )
      throw new HttpError(
        409,
        'The thread’s forge account does not match this URL’s provider and host',
      )
    const linkedOrigin =
      requestedOrigin ?? (accountRepositoryId === null ? undefined : linkedProject)
    const origin =
      linkedOrigin &&
      (!linkedOrigin.forge ||
        selectableCandidates.some((candidate) => candidate.id === linkedOrigin.forge?.connectionId))
        ? linkedOrigin
        : undefined
    const bound = origin
      ? [origin.forge?.connectionId]
      : [...new Set(projects.map((repo) => repo.forge!.connectionId))]
    const choices = connectionId
      ? selectableCandidates.filter((c) => c.id === connectionId)
      : bound.length
        ? selectableCandidates.filter((c) => bound.includes(c.id))
        : savedCandidates
    if (connectionId && !choices.length)
      throw new HttpError(400, `Choose a ${label} account configured for this host.`)
    if (requestedOrigin && !requestedOrigin.forge && target.provider !== 'github' && !connectionId)
      throw new HttpError(409, 'Bind a matching forge account to the thread’s project first')
    if (choices.length > 1)
      throw new HttpError(
        409,
        `Multiple ${label} accounts match this PR. Choose a source control connection and refresh.`,
      )
    const selected = choices[0]
    if (!selected && target.provider !== 'github')
      throw new HttpError(
        409,
        `Connect a ${label} account on this runtime to open this pull request.`,
      )
    const repository = selected ? repositoryFor(selected) : repositoryPath
    const project =
      requestedOrigin ||
      (!connectionId && origin) ||
      projects.find((repo) => repo.forge?.connectionId === selected?.id)
    const cwd = project?.path ?? homedir()
    const prepare = async (refresh = false) => {
      const validate = () => {
        if (selected && this.connections.get(selected.id).revision !== selected.revision)
          throw new HttpError(
            409,
            'This source control account changed. Refresh before continuing.',
          )
        if (
          project &&
          !isDeepStrictEqual(
            (() => {
              const current = this.store.get().repositories.find((repo) => repo.id === project.id)
              return current && { path: current.path, forge: current.forge }
            })(),
            { path: project.path, forge: project.forge },
          )
        )
          throw new HttpError(409, 'This project source changed. Refresh before continuing.')
      }
      return verifySourceContext(
        this.git,
        this.connections,
        cwd,
        repository,
        host,
        selected,
        ['url', target.url, project?.id, project?.forge],
        validate,
        refresh,
      )
    }
    return {
      cwd,
      sourceContext: prepare,
      feedback: async (number: number, expectedDestination?: string) => {
        const scope = await prepare()
        guardSource(scope, { expectedDestination })
        return this.tagDetail(
          await this.operation(cwd, scope, { kind: 'feedback', number }, pullDetailSchema),
          scope,
        )
      },
      identity: async (refresh: boolean) => (await prepare(refresh)).destination,
      sourceIdentity: async (refresh = false) => {
        const { readerIdentity, destination } = await prepare(refresh)
        return { readerIdentity, destination }
      },
      guard: async (input: { expectedReaderIdentity?: string; expectedDestination?: string }) =>
        guardSource(await prepare(), input),
      detail: async (number: number, expectedDestination?: string) => {
        const scope = await prepare()
        guardSource(scope, { expectedDestination })
        return this.tagDetail(
          await this.operation(cwd, scope, { kind: 'detail', number }, pullDetailSchema),
          scope,
        )
      },
      file: async (
        number: number,
        path: string,
        headSha: string,
        baseSha: string,
        expectedDestination?: string,
      ) => {
        const scope = await prepare()
        guardSource(scope, { expectedDestination })
        return this.fileInContext(cwd, number, path, headSha, baseSha, scope)
      },
      status: async (number: number, background = false, expectedDestination?: string) => {
        const scope = await prepare()
        guardSource(scope, { expectedDestination })
        return this.tagDetail(
          await this.operation(
            cwd,
            scope,
            { kind: 'status', number, background },
            pullDetailSchema,
          ),
          scope,
        )
      },
      section: async (number: number, section: PullDetailSection, expectedDestination?: string) => {
        const scope = await prepare()
        guardSource(scope, { expectedDestination })
        return this.tagDetail(
          await this.operation(cwd, scope, { kind: 'section', number, section }, pullDetailSchema),
          scope,
        )
      },
      act: async (input: PullAction) => {
        const scope = await prepare()
        guardSource(scope, input)
        return this.operation(cwd, scope, { kind: 'act', input }, pullActionResultSchema)
      },
      comment: async (input: typeof pullLineCommentSchema.Type) => {
        const scope = await prepare()
        guardSource(scope, input)
        return this.operation(
          cwd,
          scope,
          { kind: 'comment', input },
          mutableStruct({ url: Schema.String }),
        )
      },
    }
  }
  /** Resolve URL watches without creating a local project or changing the CLI login. */
  async watchSource(
    url: string,
    accountRepositoryId?: string,
    connectionId?: string,
    checkoutDirectory?: string,
  ): Promise<{ repositoryId: string; source?: WatchSource }> {
    if (checkoutDirectory) {
      const scope = await this.sourceContext(checkoutDirectory)
      const connection = scope.connection ?? {
        provider: scope.provider,
        baseUrl: `https://${scope.host}`,
      }
      const identity = runtimePullIdentity(connection, scope.repository)
      const target = forgePullTarget(url, [{ provider: scope.provider, identity }])
      if (
        !identity ||
        !target ||
        target.provider !== scope.provider ||
        target.identity !== identity
      )
        throw new HttpError(409, 'The checkout’s forge source does not match this PR repository')
      return {
        repositoryId: `external:${opaqueIdentity([scope.provider, connection.baseUrl, scope.repository.toLowerCase()])}`,
        source: {
          url,
          repository: `${scope.host}/${scope.repository}`,
          checkoutDirectory,
          connectionId: scope.connection?.id,
          readerIdentity: scope.readerIdentity,
          destination: scope.destination,
        },
      }
    }
    const origin = accountRepositoryId
      ? this.store.get().repositories.find((repo) => repo.id === accountRepositoryId)
      : undefined
    if (accountRepositoryId && (!origin || origin.kind))
      throw new HttpError(404, 'The source account project is no longer available')
    const originScope = origin ? await this.sourceContext(origin.path) : undefined
    if (connectionId && originScope && connectionId !== originScope.connection?.id)
      throw new HttpError(
        409,
        'Use the thread’s forge account, or register from a General thread without a project',
      )
    const target = this.urlTarget(
      url,
      connectionId ?? originScope?.connection?.id,
      accountRepositoryId ?? null,
    )
    const scope = await target.sourceContext()
    if (
      originScope &&
      (originScope.provider !== scope.provider ||
        originScope.readerIdentity !== scope.readerIdentity)
    )
      throw new HttpError(
        409,
        'The thread’s forge account does not match this URL’s provider and host',
      )
    const local =
      originScope && originScope.repository.toLowerCase() === scope.repository.toLowerCase()
    if (local) return { repositoryId: accountRepositoryId! }
    return {
      repositoryId: `external:${opaqueIdentity([scope.provider, scope.connection?.baseUrl ?? `https://${scope.host}`, scope.repository.toLowerCase()])}`,
      source: {
        url,
        repository: `${scope.host}/${scope.repository}`,
        accountRepositoryId,
        connectionId: scope.connection?.id,
        readerIdentity: scope.readerIdentity,
        destination: scope.destination,
      },
    }
  }
  watchReader(source: WatchSource) {
    if (source.checkoutDirectory) {
      const cwd = source.checkoutDirectory
      const prepare = () =>
        this.guard(cwd, {
          connectionId: source.connectionId,
          expectedReaderIdentity: source.readerIdentity,
          expectedDestination: source.destination,
        })
      return {
        identity: async () => (await prepare()).destination,
        feedback: async (_cwd: string, number: number) => {
          const scope = await prepare()
          return this.tagDetail(
            await this.operation(cwd, scope, { kind: 'feedback', number }, pullDetailSchema),
            scope,
          )
        },
        act: async (input: PullAction) => {
          const scope = await prepare()
          guardSource(scope, input)
          return this.operation(cwd, scope, { kind: 'act', input }, pullActionResultSchema)
        },
        context: async () => ({ cwd, scope: await prepare() }),
      }
    }
    const target = this.urlTarget(
      source.url,
      source.connectionId,
      source.accountRepositoryId ?? null,
    )
    const prepare = async () => {
      const scope = await target.sourceContext()
      guardSource(scope, {
        expectedReaderIdentity: source.readerIdentity,
        expectedDestination: source.destination,
      })
      return scope
    }
    return {
      identity: async () => (await prepare()).destination,
      feedback: async (_cwd: string, number: number) => {
        await prepare()
        return target.feedback(number, source.destination)
      },
      act: async (input: PullAction) => {
        await prepare()
        return target.act({ ...input, expectedDestination: source.destination })
      },
      context: async () => ({ cwd: target.cwd, scope: await prepare() }),
    }
  }
  private async boundRepository(cwd: string) {
    const exact = this.store.get().repositories.find((repo) => repo.path === cwd)
    if (exact) return exact
    const common = (
      await this.git.command(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    ).trim()
    return this.store.get().repositories.find((repo) => repo.path === dirname(common))
  }
  private async binding(cwd: string) {
    return (await this.boundRepository(cwd))?.forge
  }
  async githubEnvironment(cwd: string): Promise<Record<string, string>> {
    if (
      !this.store.get().repositories.some((repo) => repo.path === cwd) &&
      !(await this.git.folderStatus(cwd)).initialized
    )
      return {}
    const binding = await this.binding(cwd)
    if (!binding) return {}
    const connection = this.connections.get(binding.connectionId)
    if (connection.provider !== 'github') return {}
    const token = await this.connections.githubToken(connection.id, cwd)
    return {
      ...connection.cliEnv,
      GH_HOST: new URL(connection.baseUrl).hostname,
      ...(token
        ? {
            GH_TOKEN: token,
            GH_ENTERPRISE_TOKEN: token,
            GITHUB_TOKEN: '',
            GITHUB_ENTERPRISE_TOKEN: '',
          }
        : {}),
    }
  }
  adapter(
    connectionId: string,
    repository: string,
    cwd?: string,
    scope?: SourceContext,
  ): ForgeAdapter {
    const connection = this.connections.get(connectionId)
    repository = forgeRepositoryName(connection, repository)
    const directory =
      cwd ??
      this.store
        .get()
        .repositories.find(
          (repo) =>
            repo.forge?.connectionId === connectionId && repo.forge.repository === repository,
        )?.path ??
      homedir()
    if (
      repository &&
      ((connection.provider === 'gitlab'
        ? repository.split('/').length < 2
        : repository.split('/').length !== 2) ||
        repository
          .split('/')
          .some(
            (part) => !part.trim() || part === '.' || part === '..' || /[\p{Cc}?#\\]/u.test(part),
          ))
    )
      throw new HttpError(400, 'Enter owner/repository, or project/repository for Azure DevOps')
    const http = scope?.http ?? connectionHttp(this.connections, connection, directory)
    if (connection.provider === 'gitlab') return new GitLabForge(http, repository)
    if (connection.provider === 'bitbucket')
      return connection.deployment === 'datacenter'
        ? new BitbucketDataCenter(http, repository)
        : new BitbucketForge(http, repository)
    if (connection.provider === 'azure-devops') return new AzureForge(http, repository)
    if (connection.provider === 'forgejo' || connection.provider === 'gitea')
      return new GiteaForge(http, repository)
    const host = new URL(connection.baseUrl).hostname
    const github = scope
      ? this.scopedGithub(scope)
      : this.githubTarget(
          connection.id,
          connection.revision,
          host,
          repository,
          connection.cliProfile,
        )
    const api = async (path: string) => {
      if (this.connections.get(connection.id).revision !== connection.revision)
        throw new HttpError(409, 'This source control account changed. Refresh before continuing.')
      const credential = await this.connections.githubCredential(connection.id, directory)
      const token = credential.token
      return JSON.parse(
        await this.git.githubAccount(
          ['api', '--hostname', host, path],
          undefined,
          directory,
          token
            ? {
                host,
                token,
                onUnauthorized: credential.onUnauthorized,
                access: { host, repository, source: credential.source },
                ...(connection.cliEnv ? { env: connection.cliEnv } : {}),
              }
            : undefined,
        ),
      ) as unknown
    }
    const repoSchema = mutableStruct({
      id: Schema.Number.pipe(Schema.check(Schema.isFinite())),
      name: Schema.String,
      full_name: Schema.String,
      html_url: Schema.String,
      clone_url: Schema.String,
      default_branch: Schema.String,
    })
    const normalize = (value: unknown) => {
      const repo = decode(repoSchema, value)
      return decode(forgeRepositorySchema, {
        id: String(repo.id),
        name: repo.name,
        fullName: repo.full_name,
        url: repo.html_url,
        cloneUrl: repo.clone_url,
        defaultBranch: repo.default_branch,
      })
    }
    return {
      repository: async () =>
        normalize(await api(`repos/${repository.split('/').map(encodeURIComponent).join('/')}`)),
      repositories: async (page): Promise<ForgeRepositoryPage> => {
        const repos = decode(
          mutableArray(Schema.Unknown),
          await api(`user/repos?sort=updated&per_page=50&page=${page}`),
        )
        return {
          repositories: repos.map(normalize),
          page,
          hasMore: repos.length === 50,
        }
      },
      list: (state, page, background) => github.list(directory, state, page, background),
      detail: (number) => github.detail(directory, number),
      comment: (input) => github.comment(directory, input),
      create: (input) => github.create(directory, input),
      act: (input) => github.act(directory, input),
    }
  }
  private githubTarget(
    id: string,
    revision: string,
    host: string,
    repository: string,
    profile?: string,
  ) {
    const key = JSON.stringify([id, revision, host, repository, profile])
    const existing = this.githubTargets.get(key)
    if (existing) return existing
    const result = new PullRequests(this.git, {
      host,
      repository,
      profile,
      env: this.connections.get(id).cliEnv,
      credential: (cwd) => {
        if (this.connections.get(id).revision !== revision)
          throw new HttpError(
            409,
            'This source control account changed. Refresh before continuing.',
          )
        return this.connections.githubCredential(id, cwd)
      },
    })
    if (this.githubTargets.size >= 100) this.githubTargets.clear()
    this.githubTargets.set(key, result)
    return result
  }
  private scopedGithub(scope: SourceContext) {
    const credential = scope.github
    if (!credential)
      throw new HttpError(409, 'GitHub credentials are unavailable. Refresh before continuing.')
    return new PullRequests(this.git, {
      host: scope.host,
      repository: scope.repository,
      viewerLogin: scope.viewerLogin,
      access: credential.access,
      env: credential.env,
      credential: async () => {
        scope.validate()
        return { token: credential.token, onUnauthorized: credential.onUnauthorized ?? (() => {}) }
      },
      validate: scope.validate,
    })
  }
  async sourceContext(cwd: string, refresh = false): Promise<SourceContext> {
    const repository = await this.boundRepository(cwd)
    let selected = repository?.forge
    const savedBinding = selected
    if (!selected) {
      const remotes = (await this.git.command(cwd, ['remote'])).trim().split('\n').filter(Boolean)
      if (!remotes.length) throw new HttpError(404, 'no git remotes found')
      const name = remotes.includes('origin')
        ? 'origin'
        : remotes.length === 1
          ? remotes[0]
          : undefined
      if (!name)
        throw new HttpError(
          409,
          'Multiple source control remotes are configured. Select a provider account in project settings.',
        )
      const remote = (await this.git.command(cwd, ['remote', 'get-url', name])).trim()
      const identity = gitRemoteIdentity(remote)
      if (!identity)
        throw new HttpError(
          409,
          'Configure a source control remote and select its provider account in project settings.',
        )
      const candidates = this.connections.list().flatMap((connection) => {
        const base = new URL(forgeWebBase(connection))
        const prefix = `${base.host}${base.pathname}`.replace(/\/$/, '') + '/'
        return (
          connection.provider === 'azure-devops'
            ? identity.startsWith(prefix.toLowerCase())
            : identity.startsWith(prefix)
        )
          ? [
              {
                connectionId: connection.id,
                repository: forgeRepositoryName(connection, identity.slice(prefix.length)),
              },
            ]
          : []
      })
      if (candidates.length > 1)
        throw new HttpError(
          409,
          'Multiple source control accounts match this remote. Select an account in project settings.',
        )
      if (candidates[0]) selected = candidates[0]
      else if (!identity.startsWith('github.com/'))
        throw new HttpError(
          409,
          'Connect this remote’s source control provider and select its account in project settings.',
        )
    }
    let connection = selected ? this.connections.get(selected.connectionId) : undefined
    if (selected && connection?.credential === 'cli') {
      this.connections.forgetCredentials(selected.connectionId)
      connection = await this.connections.reconcileCli(selected.connectionId, cwd)
    }
    const currentConnection = connection
    const validate = () => {
      // Exact project bindings are checked synchronously before each provider request.
      const exact = repository
        ? this.store.get().repositories.find((repo) => repo.id === repository.id)
        : undefined
      if (
        repository &&
        (!exact || exact.path !== repository.path || !isDeepStrictEqual(exact.forge, savedBinding))
      )
        throw new HttpError(409, 'This project source changed. Refresh before continuing.')
      if (
        currentConnection &&
        this.connections.get(currentConnection.id).revision !== currentConnection.revision
      )
        throw new HttpError(409, 'This source control account changed. Refresh before continuing.')
    }
    const remote = selected
      ? { nameWithOwner: selected.repository, url: connection!.baseUrl }
      : decode(
          mutableStruct({ nameWithOwner: Schema.String, url: Schema.String }),
          JSON.parse(await this.git.github(cwd, ['repo', 'view', '--json', 'nameWithOwner,url'])),
        )
    return verifySourceContext(
      this.git,
      this.connections,
      cwd,
      remote.nameWithOwner,
      new URL(remote.url).hostname,
      connection,
      [cwd, selected],
      validate,
      refresh,
    )
  }
  private scopedAdapter(scope: SourceContext, cwd: string) {
    return scope.connection
      ? this.adapter(scope.connection.id, scope.repository, cwd, scope)
      : undefined
  }
  private tagDetail(detail: Awaited<ReturnType<PullRequests['detail']>>, scope: SourceContext) {
    scope.validate()
    return {
      ...detail,
      destination: scope.destination,
      pull: {
        ...detail.pull,
        destination: scope.destination,
        ...(scope.connection ? { connectionId: scope.connection.id } : {}),
      },
    }
  }
  /** Cache discovery and its later load must agree before the load issues provider reads. */
  forDestination(destination: string) {
    return {
      list: (cwd: string, state: 'open' | 'closed' | 'all', page: number, background = false) =>
        this.list(cwd, state, page, background, destination),
      detail: (cwd: string, number: number) => this.detail(cwd, number, destination),
      nativeStack: (cwd: string, number: number, stackNumber: number) =>
        this.nativeStack(cwd, number, stackNumber, destination),
      section: (cwd: string, number: number, section: PullDetailSection) =>
        this.section(cwd, number, section, destination),
      status: (cwd: string, number: number, background = false) =>
        this.status(cwd, number, background, destination),
      feedback: (cwd: string, number: number) => this.feedback(cwd, number, destination),
    }
  }
  async identity(cwd: string, refresh = false) {
    if (forgePullTarget(cwd)) return this.urlTarget(cwd).identity(refresh)
    return (await this.sourceContext(cwd, refresh)).destination
  }
  async sourceIdentity(cwd: string, refresh = false, connectionId?: string) {
    const { readerIdentity, destination } = await this.guard(cwd, { refresh, connectionId })
    return { readerIdentity, destination }
  }
  async guard(
    cwd: string,
    input: {
      expectedDestination?: string
      expectedReaderIdentity?: string
      refresh?: boolean
      connectionId?: string
    },
  ) {
    const scope = await this.sourceContext(cwd, input.refresh === true)
    if (input.connectionId && input.connectionId !== scope.connection?.id)
      throw new HttpError(
        409,
        'This PR account does not match the project source. Choose its configured account or open the PR URL with another account.',
      )
    guardSource(scope, input)
    return scope
  }
  async list(
    cwd: string,
    state: 'open' | 'closed' | 'all',
    page: number,
    background = false,
    expectedDestination?: string,
  ) {
    const scope = await this.sourceContext(cwd)
    guardSource(scope, { expectedDestination })
    return this.listInContext(cwd, state, page, background, scope)
  }
  async listInContext(
    cwd: string,
    state: 'open' | 'closed' | 'all',
    page: number,
    background: boolean,
    scope: SourceContext,
  ) {
    scope.validate()
    const result = await this.operation(
      cwd,
      scope,
      { kind: 'list', state, page, background },
      pullPageSchema,
    )
    scope.validate()
    return {
      ...result,
      destination: scope.destination,
      pulls: result.pulls.map((pull) => ({ ...pull, destination: scope.destination })),
    }
  }
  async nativeStack(
    cwd: string,
    number: number,
    stackNumber: number,
    expectedDestination?: string,
  ) {
    const scope = await this.sourceContext(cwd)
    guardSource(scope, { expectedDestination })
    if (scope.provider !== 'github') return undefined
    const stack =
      (await this.operation(
        cwd,
        scope,
        { kind: 'nativeStack', number, stackNumber },
        Schema.NullOr(pullStackSchema),
      )) ?? undefined
    scope.validate()
    return stack
  }
  async status(cwd: string, number: number, background = false, expectedDestination?: string) {
    if (forgePullTarget(cwd))
      return this.urlTarget(cwd).status(number, background, expectedDestination)
    const scope = await this.sourceContext(cwd)
    guardSource(scope, { expectedDestination })
    return this.tagDetail(
      await this.operation(cwd, scope, { kind: 'status', number, background }, pullDetailSchema),
      scope,
    )
  }
  async detail(cwd: string, number: number, expectedDestination?: string) {
    if (forgePullTarget(cwd)) return this.urlTarget(cwd).detail(number, expectedDestination)
    const scope = await this.sourceContext(cwd)
    guardSource(scope, { expectedDestination })
    const detail = await this.operation(cwd, scope, { kind: 'detail', number }, pullDetailSchema)
    return this.tagDetail(await pullAttributes(this.git, cwd, detail), scope)
  }
  async section(
    cwd: string,
    number: number,
    section: PullDetailSection,
    expectedDestination?: string,
  ) {
    if (forgePullTarget(cwd))
      return this.urlTarget(cwd).section(number, section, expectedDestination)
    const scope = await this.sourceContext(cwd)
    guardSource(scope, { expectedDestination })
    return this.sectionInContext(cwd, number, section, scope)
  }
  async compareRevisionsInContext(
    cwd: string,
    input: typeof pullRevisionComparisonInputSchema.Type,
    scope: SourceContext,
  ) {
    scope.validate()
    const result = await this.operation(
      cwd,
      scope,
      { kind: 'compare-revisions', ...input },
      pullRevisionComparisonSchema,
    )
    scope.validate()
    return result
  }
  async listArtifactsInContext(cwd: string, input: PullArtifactsListInput, scope: SourceContext) {
    scope.validate()
    const result = await this.operation(
      cwd,
      scope,
      { kind: 'artifacts-list', ...input },
      pullArtifactsListResponseSchema,
    )
    scope.validate()
    return {
      ...result,
      destination: scope.destination,
      readerIdentity: scope.readerIdentity,
    }
  }
  async getArtifactInContext(cwd: string, input: PullArtifactDetailInput, scope: SourceContext) {
    scope.validate()
    const result = await this.operation(
      cwd,
      scope,
      { kind: 'artifact-detail', ...input },
      pullArtifactDetailResponseSchema,
    )
    scope.validate()
    return {
      ...result,
      destination: scope.destination,
      readerIdentity: scope.readerIdentity,
    }
  }
  async upsertArtifactInContext(cwd: string, input: PullArtifactUpsertInput, scope: SourceContext) {
    scope.validate()
    const result = await this.operation(
      cwd,
      scope,
      { kind: 'artifact-upsert', ...input },
      pullArtifactMutationResponseSchema,
    )
    scope.validate()
    return {
      ...result,
      destination: scope.destination,
      readerIdentity: scope.readerIdentity,
    }
  }
  async updateArtifactInContext(cwd: string, input: PullArtifactUpdateInput, scope: SourceContext) {
    scope.validate()
    const result = await this.operation(
      cwd,
      scope,
      { kind: 'artifact-update', ...input },
      pullArtifactMutationResponseSchema,
    )
    scope.validate()
    return {
      ...result,
      destination: scope.destination,
      readerIdentity: scope.readerIdentity,
    }
  }
  async deleteArtifactInContext(cwd: string, input: PullArtifactDeleteInput, scope: SourceContext) {
    scope.validate()
    const result = await this.operation(
      cwd,
      scope,
      { kind: 'artifact-delete', ...input },
      responses.ok,
    )
    scope.validate()
    return result
  }
  /** The request already verified this credential; still validate the binding before dispatch. */
  async fileInContext(
    cwd: string,
    number: number,
    path: string,
    headSha: string,
    baseSha: string,
    scope: SourceContext,
  ) {
    scope.validate()
    return this.tagDetail(
      await this.operation(
        cwd,
        scope,
        { kind: 'file', number, path, headSha, baseSha },
        pullDetailSchema,
      ),
      scope,
    )
  }
  async sectionInContext(
    cwd: string,
    number: number,
    section: PullDetailSection,
    scope: SourceContext,
  ) {
    scope.validate()
    const detail = await this.operation(
      cwd,
      scope,
      { kind: 'section', number, section },
      pullDetailSchema,
    )
    return this.tagDetail(
      section === 'changes' ? await pullAttributes(this.git, cwd, detail) : detail,
      scope,
    )
  }
  async feedback(cwd: string, number: number, expectedDestination?: string) {
    const scope = await this.sourceContext(cwd)
    guardSource(scope, { expectedDestination })
    return this.tagDetail(
      await this.operation(cwd, scope, { kind: 'feedback', number }, pullDetailSchema),
      scope,
    )
  }
  async reviewBatch(cwd: string, value: unknown) {
    const input = decode(pullBatchReviewSchema, value)
    const scope = await this.guard(cwd, input)
    scope.validate()
    if (scope.provider === 'github') {
      return this.scopedGithub(scope).reviewBatch(cwd, input)
    }
    const adapter = this.scopedAdapter(scope, cwd)
    if (!adapter) {
      throw new HttpError(400, 'Batched pull request reviews are not supported for this source.')
    }
    let lastUrl: string | undefined
    for (const comment of input.comments) {
      const posted = await adapter.comment({
        number: input.number,
        path: comment.path,
        side: comment.side,
        start: comment.start,
        end: comment.end,
        headSha: input.headSha,
        baseSha: input.baseSha,
        body: comment.body,
      })
      if (posted?.url) lastUrl = posted.url
    }
    if (input.event === 'APPROVE') {
      await adapter.act({
        number: input.number,
        headSha: input.headSha,
        action: 'review',
        event: 'approve',
        body: input.body,
      })
    } else if (input.event === 'REQUEST_CHANGES') {
      await adapter.act({
        number: input.number,
        headSha: input.headSha,
        action: 'review',
        event: 'request-changes',
        body: input.body || 'Requested changes',
      })
    } else if (input.body.trim()) {
      await adapter.act({
        number: input.number,
        headSha: input.headSha,
        action: 'comment',
        body: input.body,
      })
    }
    return decode(pullBatchReviewResponseSchema, {
      ...(lastUrl ? { url: lastUrl } : {}),
      submittedCount: input.comments.length,
      batched: false,
    })
  }
  async comment(cwd: string, value: unknown) {
    const input = decode(pullLineCommentSchema, value)
    const scope = await this.guard(cwd, input)
    return this.operation(
      cwd,
      scope,
      { kind: 'comment', input },
      mutableStruct({ url: Schema.String }),
    )
  }
  async create(cwd: string, input: PullCreate) {
    const scope = await this.guard(cwd, input)
    return this.operation(cwd, scope, { kind: 'create', input }, pullActionResultSchema)
  }
  async createOptions(cwd: string) {
    const scope = await this.sourceContext(cwd)
    return {
      provider: scope.provider,
      destination: scope.destination,
      draft: ['github', 'gitlab', 'bitbucket', 'azure-devops'].includes(scope.provider),
    }
  }
  async act(cwd: string, input: PullAction) {
    const scope = await this.guard(cwd, input)
    return this.operation(cwd, scope, { kind: 'act', input }, pullActionResultSchema)
  }
}
