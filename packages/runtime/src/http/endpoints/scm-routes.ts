import { dirname } from 'node:path'
import { linearIssueQuerySchema } from '@dovo/protocol'
import { conditionalRead } from '../support/conditional-read.js'
import { conditionalPullRead } from '../../scm/pulls/conditional-read.js'
import {
  forgeSourceIdentityQuerySchema,
  forgeIssueDetailSchema,
  forgeIssuePageSchema,
  forgePipelineDetailSchema,
  forgePipelinePageSchema,
  forgeWorkOptionsSchema,
  jiraBoardsSchema,
  jiraSprintsSchema,
  pipelineFailedLogsQuerySchema,
  pullDetailSectionSchema,
  pullArtifactDeleteInputSchema,
  pullArtifactDetailInputSchema,
  pullArtifactsListInputSchema,
  pullArtifactUpdateInputSchema,
  pullArtifactUpsertInputSchema,
  pullRevisionComparisonInputSchema,
  pullSummarySchema,
  forgeSourceIdentitySchema,
  forgeReadGuardFields,
  forgeDestinationGuardFields,
  stagingFilePreviewQuerySchema,
} from '@dovo/protocol'
import { randomUUID } from 'node:crypto'
import {
  forgePullTarget,
  pullLineCommentSchema,
  initializeScopedSettings,
  mergeSharedSettings,
  sharedProjectIconEntry,
} from '@dovo/protocol'
import {
  linkedPullRequestSchema,
  addTaskPullLinks,
  pullReference,
  verifyPullUrl,
  pullHeadBranch,
} from '@dovo/protocol'
import { inspectActionState, setExistingUpstream } from '../../scm/git/action-state.js'
import { checkGithubConnection } from '../../scm/forges/integration/github-connection-check.js'
import { githubConnectionCheckQuerySchema } from '@dovo/protocol'
import { loadSelectedTaskChange, refreshTaskChanges } from '../../scm/git/task-changes.js'
import {
  repositoryFolderSchema,
  createGithubRepositorySchema,
  openRepositorySchema,
} from '@dovo/protocol'
import { routeProgram, serviceResult } from '../support/effect.js'
import { mutableStruct, withDefault, mutableArray } from '@dovo/protocol'
import { minValue, maxValue, refine, decode } from '@dovo/protocol'
import { listJiraProjects } from '../../scm/forges/providers/jira.js'
import { homedir } from 'node:os'
import {
  saveJiraSourceEffect,
  removeJiraSource,
  linkJiraIssueEffect,
} from '../../scm/forges/providers/jira-sources.js'
import { listBranchesEffect, switchBranchEffect } from '../../scm/git/branches.js'
import { addRepositoryEffect } from '../../scm/repositories/repositories.js'
import { deleteProjectEffect } from '../../scm/repositories/project-deletion.js'
import { createDirectory, listDirectories } from '../../scm/repositories/directories.js'
import {
  listGithubOwners,
  listGithubRepositories,
} from '../../scm/forges/providers/github-repositories.js'
import { createPullTaskEffect } from '../../scm/pulls/pull-task.js'
import { createWorkTaskEffect } from '../../scm/tasks/work-task.js'
import {
  listWorktreesEffect,
  removeWorktreeEffect,
  worktreeChoicesEffect,
} from '../../scm/git/worktrees.js'
import { guardSource } from '../../scm/forges/integration/source-context.js'
import { branchChanges } from '../../scm/work/change-summary.js'
import { ProjectInstructions } from '../../scm/repositories/project-instructions.js'
import { repositoryPath } from '../../scm/repositories/paths.js'
import { discoverLocalRepositories } from '../../scm/repositories/discover-local.js'

let sharpLoader: Promise<typeof import('sharp')> | undefined
const loadSharp = () => (sharpLoader ??= import('sharp')).then((mod) => mod.default)
import type { IncomingMessage } from 'node:http'
import { Schema, Effect } from 'effect'
import {
  forgeBindingSchema,
  forgeCliProfileQuerySchema,
  forgeCliProfilesSchema,
  pullActionSchema,
  pullCreateSchema,
} from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError, runtimeOperation } from '../../errors.js'
import { body } from '../support/body.js'
const idSchema = maxValue(minValue(Schema.String, 1), 200)
export function scmRoute(request: IncomingMessage, path: string) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      const method = request.method
      if (method === 'POST' && path === '/api/scm/linear/issues/read') {
        const input = decode(linearIssueQuerySchema, yield* serviceResult(body(request, 4096)))
        return yield* runtimeOperation(() =>
          s.linearSettings.issues(input, (id) =>
            s.store
              .get()
              .repositories.some((project) => project.id === id && project.kind !== 'scratch'),
          ),
        )
      }
      if (method === 'POST' && path === '/api/scm/repositories/delete') {
        return yield* deleteProjectEffect(s, yield* serviceResult(body(request)))
      }
      if (method === 'POST' && path === '/api/scm/pulls/link-thread') {
        const input = decode(
          mutableStruct({
            id: idSchema,
            pulls: minValue(maxValue(mutableArray(linkedPullRequestSchema), 20), 1),
          }),
          yield* serviceResult(body(request)),
        )
        try {
          for (const pull of input.pulls) {
            const reference = pullReference(pull.url)
            if (reference.number !== pull.number)
              throw new Error('PR number does not match its URL')
            verifyPullUrl(reference.url, pull.url)
          }
        } catch (error) {
          throw new HttpError(400, error instanceof Error ? error.message : String(error))
        }
        const task = s.store.taskSummary(input.id)
        if (task.archivedAt)
          throw new HttpError(409, 'Reopen this archived thread before linking PRs.')
        try {
          addTaskPullLinks(task, input.pulls)
        } catch (error) {
          throw new HttpError(400, error instanceof Error ? error.message : String(error))
        }
        s.store.update((workspace) => ({
          ...workspace,
          tasks: workspace.tasks.map((current) =>
            current.id === input.id ? addTaskPullLinks(current, input.pulls) : current,
          ),
        }))
        return { ok: true }
      }
      if (method === 'POST' && path === '/api/scm/repositories/icon') {
        const input = decode(
          mutableStruct({
            repositoryId: idSchema,
            expectedGitIdentity: Schema.optional(Schema.String),
            data: Schema.optional(
              maxValue(
                Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9+/=]+$/))),
                3 * 1024 * 1024,
              ),
            ),
          }),
          yield* serviceResult(body(request, 4 * 1024 * 1024)),
        )
        let repository = s.store.get().repositories.find((repo) => repo.id === input.repositoryId)
        if (!repository) throw new HttpError(404, 'Project not found')
        // Resolve the current remote rather than sharing under a stale cached identity.
        const isGitProject =
          !repository.kind && (yield* serviceResult(s.git.isRepository(repository.path)))
        const gitIdentity = isGitProject
          ? yield* serviceResult(s.git.repositoryIdentity(repository.path, true))
          : undefined
        if (
          (input.expectedGitIdentity !== undefined && input.expectedGitIdentity !== gitIdentity) ||
          ((repository.presentationIdentity ?? repository.gitIdentity) !== undefined &&
            (repository.presentationIdentity ?? repository.gitIdentity) !== gitIdentity)
        )
          throw new HttpError(409, 'The project remote changed. Refresh before choosing its icon.')
        repository = { ...repository, gitIdentity }
        let iconOverride: string | undefined
        if (input.data) {
          const source = Buffer.from(input.data, 'base64')
          if (source.length > 2 * 1024 * 1024)
            throw new HttpError(413, 'Choose an image smaller than 2 MB')
          try {
            const sharp = yield* serviceResult(loadSharp())
            const image = yield* serviceResult(
              sharp(source, { limitInputPixels: 4 * 1024 * 1024 })
                .resize(48, 48, { fit: 'contain', background: '#00000000' })
                .png({ palette: true })
                .toBuffer(),
            )
            iconOverride = `data:image/png;base64,${image.toString('base64')}`
          } catch {
            throw new HttpError(400, 'Choose a valid PNG, JPEG, or WebP image')
          }
          if (iconOverride.length > 50000)
            throw new HttpError(413, 'This image is too detailed for a task icon')
        }
        const current = s.defaults.get()
        const scoped = initializeScopedSettings(current)
        const entry = sharedProjectIconEntry(
          { ...current, scopedSettings: scoped },
          repository,
          iconOverride,
          {
            updatedAt: Math.max(Date.now(), ...scoped.shared.map((entry) => entry.updatedAt + 1)),
            changeId: randomUUID(),
          },
        )
        if (entry)
          s.defaults.save(
            {
              ...current,
              scopedSettings: { ...scoped, shared: mergeSharedSettings(scoped.shared, [entry]) },
            },
            false,
          )
        s.store.update((workspace) => ({
          ...workspace,
          repositories: workspace.repositories.map((repo) =>
            repo.id === input.repositoryId
              ? {
                  ...repo,
                  gitIdentity,
                  presentationIdentity: gitIdentity,
                  iconOverride: entry ? undefined : iconOverride,
                }
              : repo,
          ),
        }))
        return yield* serviceResult({ ok: true })
      }
      if (method === 'POST' && path.startsWith('/api/scm/instructions/')) {
        const input = decode(
          mutableStruct({
            repositoryId: idSchema,
            name: Schema.Literals(['AGENTS.md', 'CLAUDE.md']),
            text: Schema.optional(maxValue(Schema.String, 200_000)),
            version: Schema.optional(Schema.String),
          }),
          yield* serviceResult(body(request)),
        )
        const editor = new ProjectInstructions(
          s.store,
          s.db.memory ? undefined : dirname(s.db.name),
        )
        if (path === '/api/scm/instructions/read')
          return yield* serviceResult(editor.read(input.repositoryId, input.name))
        if (input.text === undefined || !input.version)
          throw new HttpError(400, 'Instruction text and version are required')
        if (path === '/api/scm/instructions/preview')
          return yield* serviceResult(
            editor.preview(input.repositoryId, input.name, input.text, input.version),
          )
        if (path === '/api/scm/instructions/save') {
          const repo = s.store.get().repositories.find((repo) => repo.id === input.repositoryId)
          if (!repo) throw new HttpError(404, 'Project not found')
          const cwd = yield* serviceResult(repositoryPath(repo.path))
          const { text, version } = input
          return yield* s.tasks.withCheckoutEditEffect(
            cwd,
            runtimeOperation(() => editor.save(input.repositoryId, input.name, text, version)),
          )
        }
      }
      if (method === 'POST' && path === '/api/scm/worktrees/read')
        return yield* listWorktreesEffect(s)
      if (method === 'POST' && path === '/api/scm/worktrees/choices') {
        const { repositoryId } = decode(
          mutableStruct({ repositoryId: idSchema }),
          yield* serviceResult(body(request)),
        )
        return yield* worktreeChoicesEffect(s, repositoryId)
      }
      if (method === 'POST' && path === '/api/scm/worktrees/remove') {
        const { path: worktree, orphanOnly } = decode(
          mutableStruct({
            path: maxValue(minValue(Schema.String, 1), 4096),
            orphanOnly: Schema.optional(Schema.Boolean),
          }),
          yield* serviceResult(body(request)),
        )
        return yield* removeWorktreeEffect(s, worktree, orphanOnly)
      }
      if (method === 'POST' && path === '/api/scm/source/identity') {
        const input = decode(forgeSourceIdentityQuerySchema, yield* serviceResult(body(request)))
        const repo = input.repositoryId
          ? s.store.get().repositories.find((repo) => repo.id === input.repositoryId)
          : undefined
        if (input.repositoryId && !repo && forgePullTarget(input.repositoryId))
          return decode(
            forgeSourceIdentitySchema,
            yield* serviceResult(
              s.pulls
                .urlTarget(input.repositoryId, input.connectionId)
                .sourceIdentity(input.refresh),
            ),
          )
        if (input.repositoryId && !repo) throw new HttpError(404, 'Repository not found')
        if (repo?.forge && input.connectionId && input.connectionId !== repo.forge.connectionId)
          throw new HttpError(
            409,
            'This PR account does not match the project source. Choose its configured account or open the PR URL with another account.',
          )
        return decode(
          forgeSourceIdentitySchema,
          yield* serviceResult(
            input.jiraSourceId
              ? s.forgeWork.sourceIdentityJira(input.jiraSourceId)
              : s.pulls.sourceIdentity(repo!.path, input.refresh, input.connectionId),
          ),
        )
      }
      if (method === 'POST' && path === '/api/scm/jira/projects/read')
        return yield* serviceResult(listJiraProjects(s.commands.get().acli, homedir()))
      if (method === 'POST' && path === '/api/scm/jira/sources/save')
        return yield* saveJiraSourceEffect(s, yield* serviceResult(body(request)))
      if (method === 'POST' && path === '/api/scm/jira/sources/remove')
        return yield* serviceResult(removeJiraSource(s, yield* serviceResult(body(request))))
      if (method === 'POST' && path === '/api/scm/jira/issues/link')
        return yield* linkJiraIssueEffect(s, yield* serviceResult(body(request)))
      if (method === 'POST' && path === '/api/scm/jira/bind')
        throw new HttpError(
          409,
          'Jira is now an independent issue source. Update the app and connect it from Issues → Sources.',
        )
      if (method === 'POST' && path === '/api/scm/work/task')
        return yield* createWorkTaskEffect(s, yield* serviceResult(body(request)))
      if (method === 'POST' && path === '/api/scm/work/pipelines/failed-logs') {
        const query = decode(pipelineFailedLogsQuerySchema, yield* serviceResult(body(request)))
        return yield* serviceResult(
          s.forgeWork.pipelineFailedLogs(query.repositoryId, query.runId, query.jobId),
        )
      }
      if (method === 'POST' && path.startsWith('/api/scm/work/')) {
        const input = decode(
          refine(
            Schema.StructWithRest(
              Schema.Struct(
                mutableStruct({
                  repositoryId: Schema.optional(idSchema),
                  jiraSourceId: Schema.optional(idSchema),
                }).fields,
              ),
              [Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown))],
            ),
            (input) => !!input.repositoryId !== !!input.jiraSourceId,
            'Choose one issue source',
          ),
          yield* serviceResult(body(request)),
        )
        const operation = path.slice('/api/scm/work/'.length)
        const result = yield* serviceResult(
          input.jiraSourceId
            ? s.forgeWork.requestJira(input.jiraSourceId, operation, input)
            : s.forgeWork.request(input.repositoryId!, operation, input),
        )
        const readSchemas = new Map<string, Schema.Codec<unknown, unknown>>([
          ['issues/list', forgeIssuePageSchema],
          ['issues/detail', forgeIssueDetailSchema],
          ['pipelines/list', forgePipelinePageSchema],
          ['pipelines/detail', forgePipelineDetailSchema],
          ['options', forgeWorkOptionsSchema],
          ['jira/boards', jiraBoardsSchema],
          ['jira/sprints', jiraSprintsSchema],
        ])
        const readSchema = readSchemas.get(operation)
        return readSchema ? conditionalRead(input, result, readSchema) : result
      }
      if (method === 'POST' && path === '/api/scm/cli-profiles/read') {
        const input = decode(forgeCliProfileQuerySchema, yield* serviceResult(body(request)))
        const repository = input.repositoryId
          ? s.store.get().repositories.find((repo) => repo.id === input.repositoryId)
          : undefined
        if (input.repositoryId && !repository) throw new HttpError(404, 'Repository not found')
        return yield* serviceResult(
          decode(
            forgeCliProfilesSchema,
            yield* serviceResult(s.forgeCli.profiles(input, repository?.path)),
          ),
        )
      }
      if (method === 'POST' && path === '/api/scm/connections/github/read')
        return yield* serviceResult(
          checkGithubConnection(
            s,
            decode(githubConnectionCheckQuerySchema, yield* serviceResult(body(request))),
          ),
        )
      if (method === 'POST' && path === '/api/scm/connections/read')
        return yield* serviceResult({
          connections: s.forges.list(),
        })
      if (method === 'POST' && path === '/api/scm/connections/save') {
        const result = s.forges.save(yield* serviceResult(body(request)))
        for (const repo of s.store.get().repositories)
          if (repo.forge?.connectionId === result.id) s.pullCache.invalidate(repo.path)
        // Publish a workspace revision so clients discard cached results from the old account.
        s.store.update((workspace) => ({
          ...workspace,
          repositories: workspace.repositories.map((repo) =>
            repo.forge?.connectionId === result.id
              ? {
                  ...repo,
                  forge: {
                    ...repo.forge,
                    revision: result.revision,
                  },
                }
              : repo,
          ),
        }))
        return yield* serviceResult(result)
      }
      if (method === 'POST' && path === '/api/scm/connections/remove') {
        const { id, revision } = decode(
          mutableStruct({
            id: idSchema,
            revision: Schema.optional(Schema.String),
          }),
          yield* serviceResult(body(request)),
        )
        if (s.store.get().repositories.some((repo) => repo.forge?.connectionId === id))
          throw new HttpError(409, 'Disconnect this account from its projects before removing it')
        s.forges.remove(id, revision)
        return yield* serviceResult({
          ok: true,
        })
      }
      if (
        method === 'POST' &&
        (path === '/api/scm/repositories/forge/read' ||
          path === '/api/scm/repositories/forge/inspect')
      ) {
        const input = decode(
          mutableStruct({
            connectionId: idSchema,
            repository: maxValue(Schema.String, 500).pipe(
              Schema.withDecodingDefaultType(Effect.sync(() => '')),
            ),
            page: maxValue(
              minValue(
                Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
                  Schema.check(Schema.isInt()),
                  Schema.check(
                    Schema.isBetween({
                      minimum: Number.MIN_SAFE_INTEGER,
                      maximum: Number.MAX_SAFE_INTEGER,
                    }),
                  ),
                ),
                1,
              ),
              1000,
            ).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 1))),
            repositoryId: Schema.optional(idSchema),
          }),
          yield* serviceResult(body(request)),
        )
        const repository = input.repositoryId
          ? s.store.get().repositories.find((repo) => repo.id === input.repositoryId)
          : undefined
        if (input.repositoryId && !repository) throw new HttpError(404, 'Repository not found')
        const adapter = s.pulls.adapter(input.connectionId, input.repository, repository?.path)
        return yield* serviceResult(
          path.endsWith('/inspect') ? adapter.repository() : adapter.repositories(input.page),
        )
      }
      if (method === 'POST' && path === '/api/scm/open-targets')
        return yield* serviceResult(s.git.openTargets())
      if (method === 'POST' && path === '/api/scm/directories/read')
        return yield* serviceResult(listDirectories(yield* serviceResult(body(request))))
      if (method === 'POST' && path === '/api/scm/directories/create')
        return yield* serviceResult(createDirectory(yield* serviceResult(body(request))))
      if (method === 'POST' && path === '/api/scm/repositories/github/read')
        return yield* serviceResult(
          listGithubRepositories(s.git, yield* serviceResult(body(request))),
        )
      if (method === 'POST' && path === '/api/scm/repositories/github/owners')
        return yield* serviceResult(listGithubOwners(s.git))
      if (method === 'POST' && path === '/api/scm/repositories/git-status') {
        const input = decode(repositoryFolderSchema, yield* serviceResult(body(request)))
        return yield* serviceResult(s.git.folderStatus(input.path))
      }
      if (method === 'POST' && path === '/api/scm/repositories/github/create') {
        const input = decode(createGithubRepositorySchema, yield* serviceResult(body(request)))
        const inspected = yield* serviceResult(
          s.git.createGithub(input.path, input.name, input.visibility, {
            description: input.description,
            push: input.push,
          }),
        )
        // Upgrade any matching plain folder / Dovo Project in the workspace to a full Git project.
        if (
          s.store
            .get()
            .repositories.some(
              (repo) =>
                repo.path === inspected.path &&
                (repo.kind === 'folder' || repo.branch !== inspected.branch),
            )
        ) {
          s.store.update((workspace) => ({
            ...workspace,
            repositories: workspace.repositories.map((repo) =>
              repo.path === inspected.path
                ? {
                    ...repo,
                    branch: inspected.branch,
                    kind: repo.kind === 'folder' ? undefined : repo.kind,
                  }
                : repo,
            ),
          }))
        }
        return inspected
      }
      if (method === 'POST' && path === '/api/scm/repositories/discover') {
        const existingPaths = s.store
          .get()
          .repositories.filter((repo) => !repo.kind && repo.path)
          .map((repo) => repo.path)
        const candidates = yield* serviceResult(discoverLocalRepositories({ existingPaths }))
        return { candidates }
      }
      if (method === 'POST' && path === '/api/scm/repositories/add')
        return yield* addRepositoryEffect(s, yield* serviceResult(body(request)))
      if (method === 'POST' && path.startsWith('/api/scm/')) {
        const input = decode(
          Schema.StructWithRest(
            Schema.Struct(
              mutableStruct({
                repositoryId: maxValue(minValue(Schema.String, 1), 4096),
                ...forgeReadGuardFields,
                ...forgeDestinationGuardFields,
                connectionId: Schema.optional(idSchema),
                taskId: Schema.optional(idSchema),
              }).fields,
            ),
            [Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown))],
          ),
          yield* serviceResult(body(request)),
        )
        const repo = s.store.get().repositories.find((r) => r.id === input.repositoryId)
        if (
          path.startsWith('/api/scm/pulls/') &&
          repo?.forge &&
          input.connectionId &&
          input.connectionId !== repo.forge.connectionId
        )
          throw new HttpError(
            409,
            'This PR account does not match the project source. Choose its configured account or open the PR URL with another account.',
          )
        if (!repo && forgePullTarget(input.repositoryId)) {
          const target = forgePullTarget(input.repositoryId)
          if (!target) throw new HttpError(400, 'Invalid PR target')
          const pulls = s.pulls.urlTarget(target.url, input.connectionId)
          const urlScope =
            input.expectedReaderIdentity !== undefined ||
            input.expectedDestination !== undefined ||
            input.refresh === true
              ? yield* serviceResult(pulls.sourceIdentity(input.refresh === true))
              : undefined
          if (
            urlScope &&
            input.expectedReaderIdentity !== undefined &&
            input.expectedReaderIdentity !== urlScope.readerIdentity
          )
            throw new HttpError(
              409,
              'This integration reader account changed. Refresh before continuing.',
            )
          if (
            urlScope &&
            input.expectedDestination !== undefined &&
            input.expectedDestination !== urlScope.destination
          )
            throw new HttpError(
              409,
              'This integration destination or account changed. Refresh before continuing.',
            )
          if (input.taskId || input.number !== target.number)
            throw new HttpError(400, 'PR target does not match its URL')
          if (path === '/api/scm/pulls/compare-revisions') {
            const scope = yield* serviceResult(pulls.sourceContext())
            guardSource(scope, input)
            return yield* serviceResult(
              s.pulls.compareRevisionsInContext(
                pulls.cwd,
                decode(pullRevisionComparisonInputSchema, input),
                scope,
              ),
            )
          }
          if (path === '/api/scm/pulls/artifacts/list') {
            const scope = yield* serviceResult(pulls.sourceContext())
            guardSource(scope, input)
            return yield* serviceResult(
              s.pulls.listArtifactsInContext(
                pulls.cwd,
                decode(pullArtifactsListInputSchema, input),
                scope,
              ),
            )
          }
          if (path === '/api/scm/pulls/artifacts/detail') {
            const scope = yield* serviceResult(pulls.sourceContext())
            guardSource(scope, input)
            return yield* serviceResult(
              s.pulls.getArtifactInContext(
                pulls.cwd,
                decode(pullArtifactDetailInputSchema, input),
                scope,
              ),
            )
          }
          if (path === '/api/scm/pulls/artifacts/upsert') {
            const scope = yield* serviceResult(pulls.sourceContext())
            guardSource(scope, input)
            return yield* serviceResult(
              s.pulls.upsertArtifactInContext(
                pulls.cwd,
                decode(pullArtifactUpsertInputSchema, input),
                scope,
              ),
            )
          }
          if (path === '/api/scm/pulls/artifacts/update') {
            const scope = yield* serviceResult(pulls.sourceContext())
            guardSource(scope, input)
            return yield* serviceResult(
              s.pulls.updateArtifactInContext(
                pulls.cwd,
                decode(pullArtifactUpdateInputSchema, input),
                scope,
              ),
            )
          }
          if (path === '/api/scm/pulls/artifacts/delete') {
            const scope = yield* serviceResult(pulls.sourceContext())
            guardSource(scope, input)
            return yield* serviceResult(
              s.pulls.deleteArtifactInContext(
                pulls.cwd,
                decode(pullArtifactDeleteInputSchema, input),
                scope,
              ),
            )
          }
          if (path === '/api/scm/pulls/detail' && input.filePath !== undefined)
            return yield* serviceResult(
              pulls.file(
                target.number,
                decode(maxValue(minValue(Schema.String, 1), 4096), input.filePath),
                decode(Schema.String, input.headSha),
                decode(Schema.String, input.baseSha),
                urlScope?.destination,
              ),
            )
          const section =
            path === '/api/scm/pulls/detail'
              ? decode(Schema.UndefinedOr(pullDetailSectionSchema), input.section)
              : undefined
          if (section === 'stack')
            throw new HttpError(400, 'Connect this project to discover stacks.')
          if (path === '/api/scm/pulls/detail' && section)
            return yield* s.pullCache
              .sectionEffect(
                target.url,
                target.number,
                section,
                decode(
                  withDefault(Schema.Boolean, () => false),
                  input.refresh,
                ),
                urlScope?.destination,
                decode(Schema.UndefinedOr(maxValue(Schema.String, 200)), input.revision),
                {
                  identity: () => pulls.identity(false),
                  reader: {
                    list: async () => {
                      throw new HttpError(400, 'Connect this project to discover stacks.')
                    },
                    detail: (_cwd, number) => pulls.detail(number, urlScope?.destination),
                    section: (_cwd, number, resource) =>
                      pulls.section(number, resource, urlScope?.destination),
                  },
                },
              )
              .pipe(Effect.map((value) => conditionalPullRead(input, value)))
          if (path === '/api/scm/pulls/detail' && input.connectionId)
            return yield* serviceResult(pulls.detail(target.number, urlScope?.destination))
          if (path === '/api/scm/pulls/detail')
            return yield* s.pullCache.detailEffect(
              target.url,
              target.number,
              decode(
                withDefault(Schema.Boolean, () => false),
                input.refresh,
              ),
              urlScope?.destination,
            )
          if (path === '/api/scm/pulls/action') {
            const result = yield* serviceResult(pulls.act(decode(pullActionSchema, input)))
            s.pullCache.invalidate(target.url, target.number)
            return result
          }
          if (path === '/api/scm/pulls/comment') {
            const result = yield* serviceResult(pulls.comment(decode(pullLineCommentSchema, input)))
            s.pullCache.invalidate(target.url, target.number)
            return result
          }
          throw new HttpError(400, 'Connect this project to use local Git actions')
        }
        if (!repo) throw new HttpError(404, 'Repository not found')
        if (input.taskId && s.store.taskSummary(input.taskId).repositoryId !== repo.id)
          throw new HttpError(400, 'Task repository does not match')
        const cwd = input.taskId
          ? yield* serviceResult(s.checkouts.directory(input.taskId))
          : repo.path
        const readScope =
          input.expectedReaderIdentity !== undefined ||
          input.expectedDestination !== undefined ||
          input.connectionId !== undefined ||
          input.refresh === true
            ? yield* serviceResult(s.pulls.guard(cwd, input))
            : undefined
        if (path === '/api/scm/pulls/compare-revisions') {
          const scope = readScope ?? (yield* serviceResult(s.pulls.sourceContext(cwd)))
          return yield* serviceResult(
            s.pulls.compareRevisionsInContext(
              cwd,
              decode(pullRevisionComparisonInputSchema, input),
              scope,
            ),
          )
        }
        if (path === '/api/scm/pulls/artifacts/list') {
          const scope = readScope ?? (yield* serviceResult(s.pulls.sourceContext(cwd)))
          return yield* serviceResult(
            s.pulls.listArtifactsInContext(cwd, decode(pullArtifactsListInputSchema, input), scope),
          )
        }
        if (path === '/api/scm/pulls/artifacts/detail') {
          const scope = readScope ?? (yield* serviceResult(s.pulls.sourceContext(cwd)))
          return yield* serviceResult(
            s.pulls.getArtifactInContext(cwd, decode(pullArtifactDetailInputSchema, input), scope),
          )
        }
        if (path === '/api/scm/pulls/artifacts/upsert') {
          const scope = readScope ?? (yield* serviceResult(s.pulls.sourceContext(cwd)))
          return yield* serviceResult(
            s.pulls.upsertArtifactInContext(
              cwd,
              decode(pullArtifactUpsertInputSchema, input),
              scope,
            ),
          )
        }
        if (path === '/api/scm/pulls/artifacts/update') {
          const scope = readScope ?? (yield* serviceResult(s.pulls.sourceContext(cwd)))
          return yield* serviceResult(
            s.pulls.updateArtifactInContext(
              cwd,
              decode(pullArtifactUpdateInputSchema, input),
              scope,
            ),
          )
        }
        if (path === '/api/scm/pulls/artifacts/delete') {
          const scope = readScope ?? (yield* serviceResult(s.pulls.sourceContext(cwd)))
          return yield* serviceResult(
            s.pulls.deleteArtifactInContext(
              cwd,
              decode(pullArtifactDeleteInputSchema, input),
              scope,
            ),
          )
        }
        if (path === '/api/scm/pulls/detail' && input.filePath !== undefined) {
          const scope = readScope ?? (yield* serviceResult(s.pulls.sourceContext(cwd)))
          return yield* serviceResult(
            s.pulls.fileInContext(
              cwd,
              decode(pullSummarySchema.fields.number, input.number),
              decode(maxValue(minValue(Schema.String, 1), 4096), input.filePath),
              decode(Schema.String, input.headSha),
              decode(Schema.String, input.baseSha),
              scope,
            ),
          )
        }
        if (path === '/api/scm/open-location')
          return {
            path: cwd,
            runtimeId: s.runtimeId,
            sshAddress: s.preferences.get().sshAddress,
            kind: 'folder',
          }
        if (path === '/api/scm/action-state')
          return yield* serviceResult(inspectActionState(s.git, cwd))
        if (path === '/api/scm/set-upstream') {
          const ref = maxValue(minValue(Schema.String, 1), 4096)
          const target = decode(
            mutableStruct({ branch: ref, missing: ref, replacement: ref }),
            input,
          )
          return yield* serviceResult(
            s.tasks.withCheckoutMutation(cwd, () => setExistingUpstream(s.git, cwd, target)),
          )
        }
        if (path === '/api/scm/push') {
          yield* serviceResult(
            s.git.push(
              cwd,
              input.taskId ? s.store.taskSummary(input.taskId).pullRequest : undefined,
            ),
          )
          yield* serviceResult(s.checkouts.invalidateOriginFreshness(cwd))
          return { ok: true }
        }
        if (path === '/api/scm/push/cancel') {
          const result = yield* serviceResult(s.git.cancelPush(cwd))
          return { ok: true, canceled: result.canceled }
        }
        if (path === '/api/scm/open-folder') {
          const { target } = decode(openRepositorySchema, input)
          yield* serviceResult(s.git.openFolder(cwd, target))
          return { ok: true }
        }
        if (repo.kind) throw new HttpError(400, 'This project does not use Git')
        if (path === '/api/scm/pulls/options/read')
          return yield* serviceResult(s.pulls.createOptions(cwd))
        if (path === '/api/scm/repositories/forge/bind') {
          const binding = input.forge === null ? undefined : decode(forgeBindingSchema, input.forge)
          if (binding) {
            yield* serviceResult(
              s.pulls.adapter(binding.connectionId, binding.repository, cwd).repository(),
            )
            binding.revision = s.forges.get(binding.connectionId).revision
          }
          s.store.update((workspace) => ({
            ...workspace,
            repositories: workspace.repositories.map((item) =>
              item.id === repo.id
                ? {
                    ...item,
                    forge: binding,
                  }
                : item,
            ),
          }))
          s.pullCache.invalidate(repo.path)
          return yield* serviceResult({
            ok: true,
          })
        }
        if (path === '/api/scm/pulls/describe') {
          const { head, base } = decode(
            mutableStruct({
              head: maxValue(minValue(Schema.String, 1), 400),
              base: maxValue(minValue(Schema.String, 1), 400),
            }),
            input,
          )
          // Conversation context from the given task, or the newest task on the head branch.
          const task =
            input.taskId ??
            [...s.store.get().tasks]
              .reverse()
              .find((item) => item.repositoryId === repo.id && item.checkoutBranch === head)?.id
          const changes = yield* serviceResult(branchChanges(s.git, cwd, base, head))
          return yield* s.titles.pullDescriptionEffect({ taskId: task, ...changes })
        }
        if (path === '/api/scm/pulls/create') {
          const create = decode(pullCreateSchema, input)
          if (create.parentNumber !== undefined) {
            if (!create.parentHeadSha)
              throw new HttpError(400, 'Refresh the parent PR before creating a stacked PR.')
            const { pull: parent } = yield* serviceResult(s.pulls.detail(cwd, create.parentNumber))
            if (
              parent.state !== 'open' ||
              parent.headSha !== create.parentHeadSha ||
              pullHeadBranch(parent) !== create.base
            )
              throw new HttpError(
                409,
                'The parent PR changed. Refresh it before creating a stacked PR.',
              )
            if (create.head === create.base)
              throw new HttpError(400, 'Choose a different source branch for the next PR.')
            create.body =
              `${create.body.trimEnd()}\n\nStack parent: [#${parent.number}](${parent.url})`.trim()
            decode(pullCreateSchema, create)
          }
          const result = yield* serviceResult(s.pulls.create(cwd, create))
          s.pullCache.invalidate(cwd)
          return yield* serviceResult(result)
        }
        if (path === '/api/scm/pulls/action') {
          const action = decode(pullActionSchema, input)
          const result = yield* serviceResult(s.pulls.act(cwd, action))
          s.pullCache.invalidate(cwd, action.number)
          if (action.action === 'merge')
            yield* serviceResult(s.checkouts.invalidateOriginFreshness(cwd))
          return yield* serviceResult(result)
        }
        if (path === '/api/scm/branches') return yield* listBranchesEffect(s, cwd)
        if (path === '/api/scm/branch')
          return yield* switchBranchEffect(
            s,
            (yield* serviceResult(s.git.inspect(cwd))).path,
            input.taskId,
            input,
          )
        if (path === '/api/scm/pulls/review-batch') {
          const result = yield* serviceResult(s.pulls.reviewBatch(cwd, input))
          s.pullCache.invalidate(
            cwd,
            decode(
              Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
                Schema.check(Schema.isInt()),
                Schema.check(Schema.isGreaterThan(0)),
              ),
              input.number,
            ),
          )
          return yield* serviceResult(result)
        }
        if (path === '/api/scm/pulls/comment') {
          const result = yield* serviceResult(s.pulls.comment(cwd, input))
          s.pullCache.invalidate(
            cwd,
            decode(
              Schema.Number.pipe(Schema.check(Schema.isFinite()))
                .pipe(
                  Schema.check(Schema.isInt()),
                  Schema.check(
                    Schema.isBetween({
                      minimum: Number.MIN_SAFE_INTEGER,
                      maximum: Number.MAX_SAFE_INTEGER,
                    }),
                  ),
                )
                .pipe(Schema.check(Schema.isGreaterThan(0))),
              input.number,
            ),
          )
          return yield* serviceResult(result)
        }
        if (path === '/api/scm/pulls/task')
          return yield* createPullTaskEffect(s, repo.id, cwd, input)
        if (path === '/api/scm/pulls/overview') {
          const scope =
            readScope ?? (yield* serviceResult(s.pulls.sourceContext(cwd, input.refresh === true)))
          return yield* s.pullCache
            .overviewEffect(
              cwd,
              decode(
                withDefault(Schema.Literals(['open', 'closed', 'all']), () => 'open' as const),
                input.state,
              ),
              decode(
                withDefault(
                  maxValue(
                    minValue(
                      Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
                        Schema.check(Schema.isInt()),
                        Schema.check(
                          Schema.isBetween({
                            minimum: Number.MIN_SAFE_INTEGER,
                            maximum: Number.MAX_SAFE_INTEGER,
                          }),
                        ),
                      ),
                      1,
                    ),
                    10000,
                  ),
                  () => 1,
                ),
                input.page,
              ),
              decode(
                withDefault(Schema.Boolean, () => false),
                input.refresh,
              ),
              scope.destination,
              {
                identity: async () => {
                  scope.validate()
                  return scope.destination
                },
                reader: {
                  ...s.pulls.forDestination(scope.destination),
                  list: (_cwd, state, page, background = false) =>
                    s.pulls.listInContext(cwd, state, page, background, scope),
                },
              },
            )
            .pipe(Effect.map((value) => conditionalPullRead(input, value)))
        }
        if (path === '/api/scm/pulls/detail' && input.section !== undefined) {
          const scope = readScope ?? (yield* serviceResult(s.pulls.sourceContext(cwd)))
          return yield* s.pullCache
            .sectionEffect(
              cwd,
              decode(pullSummarySchema.fields.number, input.number),
              decode(pullDetailSectionSchema, input.section),
              decode(
                withDefault(Schema.Boolean, () => false),
                input.refresh,
              ),
              scope.destination,
              decode(Schema.UndefinedOr(maxValue(Schema.String, 200)), input.revision),
              {
                identity: async () => {
                  scope.validate()
                  return scope.destination
                },
                reader: {
                  ...s.pulls.forDestination(scope.destination),
                  section: (_cwd, number, section) =>
                    s.pulls.sectionInContext(cwd, number, section, scope),
                },
              },
            )
            .pipe(Effect.map((value) => conditionalPullRead(input, value)))
        }
        if (path === '/api/scm/pulls/detail')
          return yield* s.pullCache.detailWithStackEffect(
            cwd,
            decode(
              Schema.Number.pipe(Schema.check(Schema.isFinite()))
                .pipe(
                  Schema.check(Schema.isInt()),
                  Schema.check(
                    Schema.isBetween({
                      minimum: Number.MIN_SAFE_INTEGER,
                      maximum: Number.MAX_SAFE_INTEGER,
                    }),
                  ),
                )
                .pipe(Schema.check(Schema.isGreaterThan(0))),
              input.number,
            ),
            decode(
              withDefault(Schema.Boolean, () => false),
              input.refresh,
            ),
            readScope?.destination,
          )
        if (path === '/api/scm/inspect') {
          const result = yield* serviceResult(s.git.inspect(cwd))
          if (!input.taskId)
            s.store.update((w) => ({
              ...w,
              repositories: w.repositories.map((r) =>
                r.id === repo.id
                  ? {
                      ...r,
                      ...result,
                    }
                  : r,
              ),
            }))
          return yield* serviceResult(result)
        }
        if (path === '/api/scm/file-preview') {
          if (input.comparison === 'working') {
            const name = decode(maxValue(minValue(Schema.String, 1), 4000), input.path)
            const full = decode(Schema.UndefinedOr(Schema.Boolean), input.full)
            const patch = decode(Schema.UndefinedOr(Schema.Boolean), input.patch)
            const patchOnly = decode(Schema.UndefinedOr(Schema.Boolean), input.patchOnly)
            return yield* serviceResult(
              s.git.workingFilePreview(cwd, name, undefined, full, patch, undefined, patchOnly),
            )
          }
          const {
            path: name,
            comparison,
            full,
            patchOnly,
          } = decode(stagingFilePreviewQuerySchema, input)
          return yield* serviceResult(
            s.git.stagingFilePreview(cwd, name, comparison, full, patchOnly),
          )
        }
        if (path === '/api/scm/changes') {
          if (input.revisionOnly === true)
            return { revision: yield* serviceResult(s.git.checkoutChangesRevision(cwd)) }
          const includeFiles = decode(Schema.UndefinedOr(Schema.Boolean), input.includeFiles)
          const metadataOnly = decode(Schema.UndefinedOr(Schema.Boolean), input.metadataOnly)
          if (input.previewPath !== undefined) {
            if (typeof input.taskId !== 'string' || includeFiles !== false)
              throw new HttpError(400, 'A thread is required for a selected file preview')
            const name = decode(maxValue(minValue(Schema.String, 1), 4096), input.previewPath)
            yield* serviceResult(loadSelectedTaskChange(s.store, s.git, input.taskId, cwd, name))
            return { ok: true }
          }
          if (includeFiles === false && typeof input.taskId !== 'string')
            throw new HttpError(400, 'A thread is required for a Changes refresh')
          const files = yield* serviceResult(
            typeof input.taskId === 'string'
              ? refreshTaskChanges(s.store, s.git, input.taskId, cwd, !metadataOnly)
              : s.git.changes(cwd, !metadataOnly),
          )
          // Live sync already delivers the authoritative files to thread clients.
          if (includeFiles === false) return yield* serviceResult({ ok: true })
          return yield* serviceResult({
            files,
          })
        }
        if (path === '/api/scm/branch-changes') {
          const base = input.taskId ? s.checkouts.branchBase(input.taskId) : undefined
          const metadataOnly = !!input.taskId && input.metadataOnly === true
          const result = yield* serviceResult(
            input.includeWorking === true
              ? s.git.reviewBranchChangesFiles(cwd, base, metadataOnly)
              : s.git.branchChangesFiles(cwd, base, metadataOnly),
          )
          return metadataOnly && input.taskId
            ? { ...result, comparison: s.git.rememberBranchComparison(cwd, input.taskId, result) }
            : result
        }
        if (path === '/api/scm/apply') {
          const data = decode(
            mutableStruct({
              path: Schema.String,
              expected: Schema.String,
              contents: Schema.String,
            }),
            input,
          )
          yield* s.tasks.withCheckoutEditEffect(
            cwd,
            runtimeOperation(() => s.git.save(cwd, data.path, data.expected, data.contents)),
          )
          return yield* serviceResult({
            ok: true,
          })
        }
        if (path === '/api/scm/stage' || path === '/api/scm/unstage') {
          const paths = decode(maxValue(mutableArray(Schema.String), 200), input.paths)
          yield* s.tasks.withCheckoutEditEffect(
            cwd,
            runtimeOperation(() =>
              path === '/api/scm/stage' ? s.git.stage(cwd, paths) : s.git.unstage(cwd, paths),
            ),
          )
          return yield* serviceResult({
            ok: true,
          })
        }
        if (path === '/api/scm/commit') {
          const message = decode(
            maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 4000),
            input.message,
          )
          const amend = Boolean(input.amend)
          const commit = yield* s.tasks.withCheckoutEditEffect(
            cwd,
            runtimeOperation(() => s.git.commit(cwd, message, { amend })),
          )
          return { commit }
        }
        if (path === '/api/scm/pulls')
          return yield* serviceResult({
            pulls: yield* serviceResult(s.git.pullRequests(cwd)),
          })
      }
      throw new HttpError(404, 'Endpoint not found')
    }),
  )
}
