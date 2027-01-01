import { mutableStruct, mutableArray } from '@dovo/protocol'
import { refine, urlSchema, decode, minValue } from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import { createHash } from 'node:crypto'
import { pullStatuses } from './pull-statuses.js'
import { actOnGithubPull, createGithubPull } from '../forges/providers/github-actions.js'
import { githubThreads } from '../forges/providers/github-threads.js'
import { githubChecks } from '../forges/providers/github-checks.js'
import { githubLifecycle, requiredChecksForHead } from '../forges/providers/github-lifecycle.js'
import {
  deleteGithubPullArtifact,
  getGithubPullArtifact,
  listGithubPullArtifacts,
  updateGithubPullArtifact,
  upsertGithubPullArtifact,
} from '../forges/providers/github-artifacts.js'
import { Schema } from 'effect'
import type { GitService } from '../git/git.js'
import type { GithubAccessContext, GithubCredentialSource } from '../git/github-access.js'
import {
  pullLineCommentSchema,
  pullBatchReviewResponseSchema,
  pullBatchReviewSchema,
  pullLineCommentResponse,
  pullPageSchema,
  pullStackSchema,
  pullDetailSchema,
  type pullRevisionComparisonInputSchema,
  type PullRevisionComparison,
  type PullArtifactDeleteInput,
  type PullArtifactDetailInput,
  type PullArtifactDetailResponse,
  type PullArtifactMutationResponse,
  type PullArtifactsListInput,
  type PullArtifactsListResponse,
  type PullArtifactUpdateInput,
  type PullArtifactUpsertInput,
  type PullComment,
  type PullDetailSection,
  type PullCreate,
  type PullAction,
  type ForgeCapabilities,
} from '@dovo/protocol'
import { errorMessage } from '../../errors.js'
import { completeForgeDiff } from '../forges/integration/forge-diff.js'
import {
  restPull,
  restStack,
  restDetail,
  restComment,
  restReview,
  restInline,
  restFile,
  checkRollup,
  summary,
} from './pull-schemas.js'
/** A verified login stays valid for minutes; a failed check is never reused. */
const ACCOUNT_TTL = 600_000
export class PullRequests {
  private locations = new Map<
    string,
    {
      expires: number
      value: Promise<{
        nameWithOwner: string
        url: string
        host: string
        repository: string
        path: string
      }>
    }
  >()
  private location(cwd: string) {
    const cached = this.locations.get(cwd)
    if (cached && cached.expires > Date.now()) return cached.value
    const value = this.resolveLocation(cwd)
    const entry = { expires: Date.now() + 300_000, value }
    if (this.locations.size >= 100) this.locations.clear()
    this.locations.set(cwd, entry)
    void value.catch(() => {
      if (this.locations.get(cwd) === entry) this.locations.delete(cwd)
    })
    return value
  }
  private accounts = new Map<
    string,
    {
      expires: number
      value: Promise<string>
    }
  >()
  constructor(
    private git: GitService,
    private target?: {
      host: string
      repository: string
      profile?: string
      viewerLogin?: string
      env?: Record<string, string>
      access?: GithubAccessContext
      credential?: (cwd: string) => Promise<{
        token: string | undefined
        onUnauthorized: () => void
        source?: GithubCredentialSource
      }>
      validate?: () => void
    },
  ) {}
  private async resolveLocation(cwd: string) {
    const repo = decode(
      mutableStruct({
        nameWithOwner: refine(
          Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/))),
          (value) => value.split('/').every((part) => part !== '.' && part !== '..'),
          'Use a GitHub owner/repository name',
        ),
        url: urlSchema({
          protocol: /^https?$/,
        }),
      }),
      this.target
        ? {
            nameWithOwner: this.target.repository,
            url: `https://${decode(Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-zA-Z0-9.-]+(?::[0-9]+)?$/))), this.target.host)}/${this.target.repository}`,
          }
        : await this.json(cwd, ['repo', 'view', '--json', 'nameWithOwner,url']),
    )
    return {
      nameWithOwner: repo.nameWithOwner,
      url: repo.url,
      host: new URL(repo.url).host,
      repository: `${new URL(repo.url).host}/${repo.nameWithOwner}`,
      path: `repos/${repo.nameWithOwner.split('/').map(encodeURIComponent).join('/')}`,
    }
  }
  private async run(cwd: string, args: string[], background = false, input?: string) {
    if (!this.target)
      return input === undefined
        ? this.git.github(cwd, args, background)
        : this.git.github(cwd, args, background, input)
    this.target.validate?.()
    const credential = await this.target.credential?.(cwd)
    const token = credential?.token
    if (this.target.profile && !token)
      throw new HttpError(401, 'The selected GitHub profile is not signed in on this runtime.')
    const account = token
      ? {
          host: this.target.host,
          token,
          onUnauthorized: credential?.onUnauthorized,
          beforeDispatch: this.target.validate,
          access: this.target.access ?? {
            host: this.target.host,
            repository: this.target.repository,
            source: credential?.source,
            login: this.target.viewerLogin,
          },
          ...(this.target.env ? { env: this.target.env } : {}),
        }
      : undefined
    const limits = {
      timeout: 60000,
      maxBuffer: 32 * 1024 * 1024,
    }
    return input === undefined
      ? this.git.githubAccount(args, limits, cwd, account, background)
      : this.git.githubAccount(args, limits, cwd, account, background, input)
  }
  async listArtifacts(
    cwd: string,
    input: PullArtifactsListInput,
  ): Promise<PullArtifactsListResponse> {
    const repo = await this.location(cwd)
    return listGithubPullArtifacts((args, stdin) => this.run(cwd, args, false, stdin), repo, input)
  }
  async getArtifact(
    cwd: string,
    input: PullArtifactDetailInput,
  ): Promise<PullArtifactDetailResponse> {
    const repo = await this.location(cwd)
    return getGithubPullArtifact((args, stdin) => this.run(cwd, args, false, stdin), repo, input)
  }
  async upsertArtifact(
    cwd: string,
    input: PullArtifactUpsertInput,
  ): Promise<PullArtifactMutationResponse> {
    const repo = await this.location(cwd)
    return upsertGithubPullArtifact((args, stdin) => this.run(cwd, args, false, stdin), repo, input)
  }
  async updateArtifact(
    cwd: string,
    input: PullArtifactUpdateInput,
  ): Promise<PullArtifactMutationResponse> {
    const repo = await this.location(cwd)
    return updateGithubPullArtifact((args, stdin) => this.run(cwd, args, false, stdin), repo, input)
  }
  async deleteArtifact(cwd: string, input: PullArtifactDeleteInput): Promise<{ ok: true }> {
    const repo = await this.location(cwd)
    return deleteGithubPullArtifact((args, stdin) => this.run(cwd, args, false, stdin), repo, input)
  }
  private async json(cwd: string, args: string[], background = false): Promise<unknown> {
    return JSON.parse(await this.run(cwd, args, background))
  }
  async compareRevisions(
    cwd: string,
    { number, previousHead, head }: typeof pullRevisionComparisonInputSchema.Type,
  ): Promise<PullRevisionComparison> {
    const repo = await this.location(cwd)
    const api = (path: string) =>
      this.json(cwd, ['api', '--hostname', repo.host, `${repo.path}/${path}`])
    const pull = decode(restDetail, await api(`pulls/${number}`))
    if (pull.head.sha !== head)
      throw new HttpError(409, 'The pull request head changed. Refresh before comparing revisions.')
    const range = `${previousHead}...${head}`
    const result = decode(
      mutableStruct({
        merge_base_commit: mutableStruct({ sha: Schema.String }),
        files: Schema.optional(mutableArray(restFile)),
      }),
      await api(`compare/${range}?per_page=1`),
    )
    if (result.merge_base_commit.sha !== previousHead)
      throw new HttpError(
        409,
        'The previous revision is no longer an ancestor of the current head. Open the full PR diff to review a rewritten branch.',
      )
    if (!result.files) throw new HttpError(502, 'GitHub did not return the comparison files.')
    return {
      files: result.files.map((file) => ({
        path: file.filename,
        previousPath: file.previous_filename,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
        patch: file.patch,
      })),
      url: `${repo.url}/compare/${range}`,
      limited: result.files.length >= 300,
    }
  }
  async identity(cwd: string, refresh = false) {
    if (refresh) this.locations.delete(cwd)
    const repo = await this.location(cwd)
    const selectedToken = (await this.target?.credential?.(cwd))?.token
    // A checkout can select its own CLI account; keep identities per checkout.
    const environment = createHash('sha256')
      .update(
        JSON.stringify([
          selectedToken,
          process.env.GH_TOKEN,
          process.env.GITHUB_TOKEN,
          process.env.GH_ENTERPRISE_TOKEN,
          process.env.GITHUB_ENTERPRISE_TOKEN,
        ]),
      )
      .digest('hex')
    const key = JSON.stringify([repo.host, cwd, this.target?.profile, environment])
    let account = this.accounts.get(key)
    if (refresh || !account || account.expires <= Date.now()) {
      const value =
        this.target?.profile || selectedToken
          ? this.json(cwd, ['api', '--hostname', repo.host, 'user']).then((response) => {
              const account = decode(
                mutableStruct({
                  login: minValue(Schema.String, 1),
                }),
                response,
              )
              if (
                this.target?.profile &&
                account.login.toLowerCase() !== this.target.profile.toLowerCase()
              )
                throw new HttpError(
                  409,
                  'The selected GitHub profile changed. Refresh before continuing.',
                )
              return account.login
            })
          : this.json(cwd, [
              'auth',
              'status',
              '--active',
              '--hostname',
              repo.host,
              '--json',
              'hosts',
            ]).then((response) => {
              const accounts = decode(
                mutableStruct({
                  hosts: Schema.Record(
                    Schema.String,
                    Schema.mutableKey(
                      mutableArray(
                        mutableStruct({
                          login: minValue(Schema.String, 1),
                          active: Schema.Boolean,
                          state: Schema.String,
                        }),
                      ),
                    ),
                  ),
                }),
                response,
              ).hosts[repo.host]
              const current = accounts?.find((entry) => entry.active && entry.state === 'success')
              if (!current)
                throw new Error(
                  `No authenticated GitHub account is active for ${repo.host}. Run gh auth login --hostname ${repo.host} on the runtime host.`,
                )
              return current.login
            })
      account = {
        expires: Date.now() + ACCOUNT_TTL,
        value,
      }
      this.accounts.set(key, account)
      const entry = account
      void value.catch(() => {
        if (this.accounts.get(key) === entry) this.accounts.delete(key)
      })
    }
    return JSON.stringify([
      'github',
      repo.host,
      repo.nameWithOwner.toLowerCase(),
      await account.value,
      environment,
    ])
  }
  async create(cwd: string, input: PullCreate) {
    return createGithubPull((args) => this.json(cwd, args), await this.location(cwd), input)
  }
  async act(cwd: string, input: PullAction) {
    return actOnGithubPull((args) => this.json(cwd, args), await this.location(cwd), input)
  }
  async list(cwd: string, state: 'open' | 'closed' | 'all', page: number, background = false) {
    const repo = await this.location(cwd)
    const pulls = decode(
      mutableArray(restPull),
      await this.json(
        cwd,
        [
          'api',
          '--hostname',
          repo.host,
          `${repo.path}/pulls?state=${state}&sort=updated&direction=desc&per_page=50&page=${page}`,
        ],
        background,
      ),
    )
    const viewer = this.target?.viewerLogin?.toLowerCase()
    return decode(pullPageSchema, {
      pulls: pulls.map((p) => {
        const authored = viewer ? p.user?.login.toLowerCase() === viewer : undefined
        const assigned = viewer
          ? p.assignees?.some((user) => user.login.toLowerCase() === viewer)
          : undefined
        const requested =
          viewer && p.requested_reviewers?.some((user) => user.login.toLowerCase() === viewer)
            ? true
            : viewer && p.requested_reviewers && p.requested_teams?.length === 0
              ? false
              : undefined
        return {
          ...summary(p),
          provider: 'github',
          viewerIsAuthor: authored,
          viewerIsAssigned: assigned,
          viewerReviewRequested: requested,
          // A list cannot disprove participation through a previous review/comment.
          viewerIsInvolved: authored || assigned || requested ? true : undefined,
        }
      }),
      hasMore: pulls.length === 50,
      page,
    })
  }
  async nativeStack(cwd: string, number: number, stackNumber: number) {
    const repo = await this.location(cwd)
    const stack = decode(
      restStack,
      await this.json(cwd, ['api', '--hostname', repo.host, `${repo.path}/stacks/${stackNumber}`]),
    )
    const index = stack.pull_requests.findIndex((pull) => pull.number === number)
    if (index < 0) return undefined // The PR was removed from this stack since the overview read.
    return decode(pullStackSchema, {
      nativeId: stack.id,
      nativeNumber: stack.number,
      baseRef: stack.base.ref,
      rootNumber: stack.pull_requests[0]!.number,
      position: index + 1,
      size: stack.pull_requests.length,
      parentNumber: stack.pull_requests[index - 1]?.number,
      complete: true,
      members: stack.pull_requests.map((pull, index) => ({
        number: pull.number,
        title: pull.title,
        url: pull.html_url,
        head: pull.head.ref,
        base: pull.base.ref,
        draft: pull.draft,
        parentNumber: stack.pull_requests[index - 1]?.number,
        depth: index,
      })),
    })
  }
  async comment(cwd: string, value: unknown) {
    const input = decode(pullLineCommentSchema, value)
    const repo = await this.location(cwd)
    const pull = decode(
      restDetail,
      await this.json(cwd, ['api', '--hostname', repo.host, `${repo.path}/pulls/${input.number}`]),
    )
    if (
      pull.head.sha !== input.headSha ||
      (input.baseSha !== undefined && pull.base.sha !== input.baseSha)
    )
      throw new HttpError(409, 'This PR changed. Refresh before posting your comment.')
    const side = input.side === 'additions' ? 'RIGHT' : 'LEFT'
    const result = decode(
      mutableStruct({
        html_url: urlSchema(),
      }),
      await this.json(cwd, [
        'api',
        '--hostname',
        repo.host,
        `${repo.path}/pulls/${input.number}/comments`,
        '--method',
        'POST',
        '-f',
        `body=${input.body}`,
        '-f',
        `commit_id=${input.headSha}`,
        '-f',
        `path=${input.path}`,
        '-f',
        `side=${side}`,
        '-F',
        `line=${input.end}`,
        ...(input.start === input.end
          ? []
          : ['-F', `start_line=${input.start}`, '-f', `start_side=${side}`]),
      ]),
    )
    return decode(pullLineCommentResponse, {
      url: result.html_url,
    })
  }
  async reviewBatch(cwd: string, value: unknown) {
    const input = decode(pullBatchReviewSchema, value)
    const repo = await this.location(cwd)
    const pull = decode(
      restDetail,
      await this.json(cwd, ['api', '--hostname', repo.host, `${repo.path}/pulls/${input.number}`]),
    )
    if (
      pull.head.sha !== input.headSha ||
      (input.baseSha !== undefined && pull.base.sha !== input.baseSha)
    )
      throw new HttpError(409, 'This PR changed. Refresh before submitting your review.')
    const payload = {
      commit_id: input.headSha,
      event: input.event,
      body: input.body,
      comments: input.comments.map((item) => {
        const side = item.side === 'additions' ? 'RIGHT' : 'LEFT'
        return {
          path: item.path,
          body: item.body,
          side,
          line: item.end,
          ...(item.start === item.end ? {} : { start_line: item.start, start_side: side }),
        }
      }),
    }
    const rawResponse = await this.run(
      cwd,
      [
        'api',
        '--hostname',
        repo.host,
        `${repo.path}/pulls/${input.number}/reviews`,
        '--method',
        'POST',
        '--input',
        '-',
      ],
      false,
      JSON.stringify(payload),
    )
    const parsedResponse = rawResponse.trim() ? JSON.parse(rawResponse) : {}
    const result = decode(
      mutableStruct({
        html_url: Schema.optional(Schema.String),
      }),
      parsedResponse,
    )
    return decode(pullBatchReviewResponseSchema, {
      ...(result.html_url ? { url: result.html_url } : {}),
      submittedCount: input.comments.length,
      batched: true,
    })
  }
  async status(cwd: string, number: number, background = false) {
    return this.detail(cwd, number, true, background)
  }
  section(cwd: string, number: number, section: PullDetailSection) {
    return this.detail(cwd, number, false, false, false, section)
  }
  async feedback(cwd: string, number: number) {
    return this.detail(cwd, number, false, true, true)
  }
  async detail(
    cwd: string,
    number: number,
    monitor = false,
    background = false,
    feedbackOnly = false,
    section?: PullDetailSection,
  ) {
    const repo = await this.location(cwd)
    const json = (args: string[]) => this.json(cwd, args, background)
    const api = (path: string, paginate = false) =>
      json([
        'api',
        '--hostname',
        repo.host,
        `${repo.path}/${path}`,
        ...(paginate ? ['--paginate', '--slurp'] : []),
      ])
    const discussion = !monitor && (!section || section === 'discussion')
    const changes = !monitor && !feedbackOnly && (!section || section === 'changes')
    const checksRequested = !monitor && (!section || section === 'checks')
    const settings = !monitor && !feedbackOnly && (!section || section === 'status')
    const settled = <T>(promise: Promise<T>): Promise<PromiseSettledResult<T>> =>
      promise.then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (reason: unknown) => ({ status: 'rejected' as const, reason }),
      )
    // Start PR-level reads that do not depend on a pre-read head SHA seqlock alongside
    // pulls/${number}. Live head-dependent reads (files, statusCheckRollup, head-pinned checks)
    // still start strictly after pulls/${number} resolves.
    const pullPromise = api(`pulls/${number}`).then((v) => decode(restDetail, v))
    const conversationPromise = discussion
      ? settled(
          api(`issues/${number}/comments?per_page=100`, true).then((v) =>
            decode(mutableArray(mutableArray(restComment)), v).flat(),
          ),
        )
      : Promise.resolve({ status: 'fulfilled' as const, value: [] })
    const reviewsPromise = discussion
      ? settled(
          api(`pulls/${number}/reviews?per_page=100`, true).then((v) =>
            decode(
              mutableArray(
                mutableArray(
                  mutableStruct({
                    ...restReview.fields,
                    ...{
                      commit_id: Schema.optional(Schema.String),
                    },
                  }),
                ),
              ),
              v,
            ).flat(),
          ),
        )
      : Promise.resolve({ status: 'fulfilled' as const, value: [] })
    const inlinePromise = discussion
      ? settled(
          api(`pulls/${number}/comments?per_page=100`, true).then((v) =>
            decode(mutableArray(mutableArray(restInline)), v).flat(),
          ),
        )
      : Promise.resolve({ status: 'fulfilled' as const, value: [] })
    const threadsPromise = discussion
      ? settled(githubThreads(json, repo, number))
      : Promise.resolve({
          status: 'fulfilled' as const,
          value: new Map<
            string,
            Pick<PullComment, 'threadId' | 'resolved' | 'outdated' | 'canResolve'>
          >(),
        })
    const repositoryPromise = settings
      ? settled(
          json(['api', '--hostname', repo.host, repo.path]).then((value) =>
            decode(
              mutableStruct({
                allow_merge_commit: Schema.optional(Schema.Boolean),
                allow_squash_merge: Schema.optional(Schema.Boolean),
                allow_rebase_merge: Schema.optional(Schema.Boolean),
              }),
              value,
            ),
          ),
        )
      : Promise.resolve({
          status: 'fulfilled' as const,
          value: {
            allow_merge_commit: false,
            allow_squash_merge: false,
            allow_rebase_merge: false,
          },
        })
    const lifecycleRawPromise =
      !monitor && (settings || feedbackOnly)
        ? settled(githubLifecycle(json, repo, number))
        : Promise.resolve({ status: 'fulfilled' as const, value: undefined })
    const statusesPromise =
      !monitor && section === 'status'
        ? pullStatuses(this.git, cwd, repo.host, repo.nameWithOwner, [number], (args) =>
            this.run(cwd, args, background),
          ).catch(() => undefined)
        : Promise.resolve(undefined)
    const pull = await pullPromise
    const verifyRevision = async (content: 'files' | 'checks', includeBase = false) => {
      const current = decode(restDetail, await api(`pulls/${number}`))
      if (current.head.sha !== pull.head.sha || (includeBase && current.base.sha !== pull.base.sha))
        throw new HttpError(
          409,
          `The PR changed while ${content} were loading. Refresh to load its current ${content === 'files' ? 'diff' : 'checks'}.`,
        )
    }
    if (monitor) {
      const checks =
        decode(
          checkRollup,
          await json([
            'pr',
            'view',
            String(number),
            '--repo',
            repo.repository,
            '--json',
            'statusCheckRollup',
          ]),
        ).statusCheckRollup ?? []
      await verifyRevision('checks')
      return decode(pullDetailSchema, {
        pull: {
          ...summary(pull),
          provider: 'github',
          repositoryUrl: repo.url,
          headSha: pull.head.sha,
          baseSha: pull.base.sha,
          body: pull.body ?? '',
          additions: pull.additions,
          deletions: pull.deletions,
          changedFiles: pull.changed_files,
          mergeable: pull.mergeable,
          reviewers: pull.requested_reviewers.map((user) => user.login),
          assignees: pull.assignees.map((user) => user.login),
        },
        comments: [],
        files: [],
        warnings: [],
        checks: checks.map((check) => ({
          name: check.name ?? check.context ?? 'Check',
          status: check.conclusion || check.state || check.status || 'Unknown',
        })),
      })
    }
    const filesPromise = changes
      ? settled(
          api(`pulls/${number}/files?per_page=100`, true).then((v) =>
            decode(mutableArray(mutableArray(restFile)), v).flat(),
          ),
        )
      : Promise.resolve({ status: 'fulfilled' as const, value: [] })
    const checksPromise = checksRequested
      ? settled(
          json([
            'pr',
            'view',
            String(number),
            '--repo',
            repo.repository,
            '--json',
            'statusCheckRollup',
          ]).then((v) => decode(checkRollup, v).statusCheckRollup ?? []),
        )
      : Promise.resolve({ status: 'fulfilled' as const, value: [] })
    // statusCheckRollup is the only unpinned read in `checks` (githubChecks is head-SHA pinned).
    // Verify the revision as soon as statusCheckRollup finishes so it overlaps with check annotations.
    const earlyChecksVerify =
      checksRequested && !changes
        ? checksPromise.then(() =>
            verifyRevision('checks').then(
              () => ({ ok: true as const }),
              (error: unknown) => ({ ok: false as const, error }),
            ),
          )
        : undefined
    const checkDetailsPromise = checksRequested
      ? settled(githubChecks(json, repo, pull.head.sha, !feedbackOnly))
      : Promise.resolve({ status: 'fulfilled' as const, value: { checks: [], warnings: [] } })
    const lifecyclePromise = lifecycleRawPromise.then((result) => {
      if (
        result.status === 'fulfilled' &&
        result.value &&
        result.value.headRefOid !== pull.head.sha
      )
        return {
          status: 'rejected' as const,
          reason: new HttpError(409, 'This PR changed while loading merge readiness. Refresh it.'),
        }
      return result
    })
    const [
      conversation,
      reviews,
      inline,
      files,
      checks,
      threads,
      checkDetails,
      repository,
      lifecycle,
      statuses,
    ] = await Promise.all([
      conversationPromise,
      reviewsPromise,
      inlinePromise,
      filesPromise,
      checksPromise,
      threadsPromise,
      checkDetailsPromise,
      repositoryPromise,
      lifecyclePromise,
      statusesPromise,
    ])
    const results = [
      conversation,
      reviews,
      inline,
      files,
      checks,
      threads,
      checkDetails,
      repository,
      lifecycle,
    ]
    const warnings: string[] = [],
      comments: PullComment[] = []
    if (
      changes &&
      files.status === 'fulfilled' &&
      files.value.some((file) => !file.patch && file.additions + file.deletions > 0)
    ) {
      try {
        const raw = await this.run(
          cwd,
          [
            'api',
            '--hostname',
            repo.host,
            `${repo.path}/pulls/${number}`,
            '-H',
            'Accept: application/vnd.github.diff',
          ],
          background,
        )
        const patches = completeForgeDiff(raw)
        for (const file of files.value) {
          if (file.patch || file.additions + file.deletions === 0) continue
          const matches = patches.filter(
            (patch) =>
              patch.path === file.filename && patch.previousPath === file.previous_filename,
          )
          const patch = matches.length === 1 ? matches[0] : undefined
          if (
            patch?.patch &&
            patch.additions === file.additions &&
            patch.deletions === file.deletions
          )
            file.patch = patch.patch
        }
        if (files.value.some((file) => !file.patch && file.additions + file.deletions > 0))
          warnings.push(
            'Some file patches are binary, unavailable, or incomplete. Open the PR on its server.',
          )
      } catch (error) {
        warnings.push(`Raw diff unavailable: ${errorMessage(error)}`)
      }
    }
    // The rollup and paginated files follow the live PR; rich checks are head-pinned.
    // Reject a changed revision instead of combining results from different commits.
    if (earlyChecksVerify) {
      const verified = await earlyChecksVerify
      if (!verified.ok) throw verified.error
    } else if (checksRequested || (changes && files.status === 'fulfilled'))
      await verifyRevision(
        checksRequested ? 'checks' : 'files',
        changes && files.status === 'fulfilled',
      )
    for (const [i, result] of results.entries())
      if (result.status === 'rejected')
        warnings.push(
          `${['Conversation', 'Reviews', 'Inline comments', 'Files', 'Checks', 'Review threads', 'Check details', 'Repository settings', 'Merge readiness'][i]}: ${errorMessage(result.reason)}`,
        )
    if (conversation.status === 'fulfilled')
      comments.push(
        ...conversation.value.map((c) => ({
          id: `comment-${c.id}`,
          author: c.user?.login ?? 'Deleted user',
          body: c.body ?? '',
          date: c.created_at,
          url: c.html_url,
          kind: 'comment' as const,
        })),
      )
    if (reviews.status === 'fulfilled')
      comments.push(
        ...reviews.value.map((c) => ({
          id: `review-${c.id}`,
          author: c.user?.login ?? 'Deleted user',
          body: c.body ?? '',
          date: c.submitted_at ?? '',
          url: c.html_url,
          kind: 'review' as const,
          state: c.state,
          ...(c.commit_id
            ? {
                commitId: c.commit_id,
              }
            : {}),
        })),
      )
    if (inline.status === 'fulfilled')
      comments.push(
        ...inline.value.map((c) => ({
          id: `inline-${c.id}`,
          author: c.user?.login ?? 'Deleted user',
          body: c.body ?? '',
          date: c.created_at,
          url: c.html_url,
          kind: 'inline' as const,
          path: c.path,
          line: c.line ?? c.original_line,
          diff: c.diff_hunk,
          ...(threads.status === 'fulfilled' ? threads.value.get(`inline-${c.id}`) : {}),
          ...(c.in_reply_to_id
            ? {
                replyTo: `inline-${c.in_reply_to_id}`,
              }
            : {}),
        })),
      )
    comments.sort((a, b) => (a.date || '\uffff').localeCompare(b.date || '\uffff'))
    if (changes && files.status === 'fulfilled' && files.value.length < pull.changed_files)
      warnings.push(
        'GitHub returned only part of this PR’s file list. Open GitHub for the remaining files.',
      )
    const mergeMethods: ForgeCapabilities['mergeMethods'] =
      repository.status === 'fulfilled'
        ? [
            ...(repository.value.allow_merge_commit ? ['merge' as const] : []),
            ...(repository.value.allow_squash_merge ? ['squash' as const] : []),
            ...(repository.value.allow_rebase_merge ? ['rebase' as const] : []),
          ]
        : []
    const capabilities: ForgeCapabilities = {
      actions: [
        'create',
        'edit',
        'comment',
        'inline-comment',
        'review',
        'reply',
        'reviewers',
        'close',
        'reopen',
        ...(!feedbackOnly && discussion && threads.status === 'fulfilled'
          ? ['resolve' as const]
          : []),
        ...(mergeMethods.length ? ['merge' as const] : []),
        ...(lifecycle.status === 'fulfilled' &&
        lifecycle.value?.state === 'OPEN' &&
        !lifecycle.value.isInMergeQueue
          ? [
              ...(lifecycle.value.viewerCanUpdate ? ['draft' as const] : []),
              ...(lifecycle.value.viewerCanUpdateBranch &&
              (lifecycle.value.baseRef?.compare?.behindBy ?? 0) > 0
                ? ['update-branch' as const]
                : []),
              ...((
                lifecycle.value.autoMergeRequest
                  ? lifecycle.value.viewerCanDisableAutoMerge
                  : !lifecycle.value.isDraft &&
                    lifecycle.value.viewerCanEnableAutoMerge &&
                    mergeMethods.length
              )
                ? ['auto-merge' as const]
                : []),
            ]
          : []),
      ],
      reviewDecisions: ['comment', 'approve', 'request-changes'],
      mergeMethods,
      inlineRange: true,
      draft: true,
    }
    const expandedChecks = checkDetails.status === 'fulfilled' ? checkDetails.value.checks : []
    if (checkDetails.status === 'fulfilled') warnings.push(...checkDetails.value.warnings)
    const basicChecks =
      checks.status === 'fulfilled'
        ? checks.value.map((c) => ({
            name: c.name ?? c.context ?? 'Check',
            status: c.conclusion || c.state || c.status || 'Unknown',
            ...(c.detailsUrl || c.targetUrl
              ? {
                  url: c.detailsUrl || c.targetUrl,
                }
              : {}),
          }))
        : []
    return decode(pullDetailSchema, {
      capabilities,
      fileBaseUrl: `${repo.url}/blob/${pull.head.sha}/`,
      pull: {
        ...summary(pull),
        ...statuses?.get(number),
        provider: 'github',
        cloneUrl: `${repo.url.replace(/\/$/, '')}.git`,
        headCloneUrl: pull.head.repo?.clone_url,
        headRef: `refs/pull/${number}/head`,
        headSha: pull.head.sha,
        baseSha: pull.base.sha,
        repositoryUrl: repo.url,
        body: pull.body ?? '',
        additions: pull.additions,
        deletions: pull.deletions,
        changedFiles: pull.changed_files,
        mergeable: pull.mergeable,
        ...(lifecycle.status === 'rejected'
          ? { mergeReadinessError: errorMessage(lifecycle.reason) }
          : {}),
        ...(lifecycle.status === 'fulfilled' && lifecycle.value
          ? {
              draft: lifecycle.value.isDraft,
              state: lifecycle.value.state.toLowerCase(),
              behindBy: lifecycle.value.baseRef?.compare?.behindBy,
              mergeStateStatus: lifecycle.value.mergeStateStatus,
              requiredChecks: requiredChecksForHead(lifecycle.value),
              autoMergeEnabled: !!lifecycle.value.autoMergeRequest,
              inMergeQueue: lifecycle.value.isInMergeQueue,
              ...(lifecycle.value.reviewDecision !== undefined
                ? { reviewDecision: lifecycle.value.reviewDecision }
                : {}),
            }
          : {}),
        reviewers: [
          ...pull.requested_reviewers.map((u) => u.login),
          ...(pull.requested_teams ?? []).map((team) => team.slug),
        ],
        assignees: pull.assignees.map((u) => u.login),
      },
      comments,
      warnings,
      files:
        files.status === 'fulfilled'
          ? files.value.map((f) => ({
              path: f.filename,
              previousPath: f.previous_filename,
              status: f.status,
              additions: f.additions,
              deletions: f.deletions,
              patch: f.patch,
            }))
          : [],
      checks: [
        ...expandedChecks,
        ...basicChecks.filter(
          (basic) =>
            !expandedChecks.some((rich) => rich.name === basic.name && rich.url === basic.url),
        ),
      ],
    })
  }
}
