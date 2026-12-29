import { forgeRepositoryName } from '../forges/integration/forge-url.js'
import { Effect } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import {
  decode,
  addRepositorySchema,
  initializeScopedSettings,
  mergeSharedSettings,
  projectFolderSlug,
  settingsAtScope,
  sharedProjectEntry,
  type Repository,
} from '@dovo/protocol'
import { repositoryPath } from './paths.js'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Services } from '../../services.js'
import { HttpError, errorMessage, runtimeOperation, runtimeProgram } from '../../errors.js'
export function addRepositoryEffect(s: Services, value: unknown) {
  return runtimeProgram(
    Effect.gen(function* () {
      const input = decode(addRepositorySchema, value)
      const checkout = yield* Effect.gen(function* () {
        if (input.source === 'dovo')
          return yield* runtimeOperation(async () => {
            const root = join(process.env.DOVO_DATA_ROOT ?? join(homedir(), '.dovo'), 'projects')
            await mkdir(root, { recursive: true })
            const parent = await realpath(root)
            if (await s.git.isRepository(parent))
              throw new HttpError(409, 'The Dovo projects folder must be outside a Git repository')
            const slug = projectFolderSlug(input.name)
            const path = await mkdtemp(join(parent, `${slug}-`))
            return { path, branch: '', kind: 'folder' as const }
          })
        if (input.source === 'new')
          return yield* runtimeOperation(async () => {
            let parent: string
            if (input.directory) {
              parent = await repositoryPath(input.directory).catch((error: unknown) => {
                throw new HttpError(
                  400,
                  `Choose an existing parent folder on the runtime host. ${errorMessage(error)}`,
                )
              })
            } else {
              const root = join(process.env.DOVO_DATA_ROOT ?? join(homedir(), '.dovo'), 'projects')
              await mkdir(root, { recursive: true })
              parent = await realpath(root)
              if (await s.git.isRepository(parent))
                throw new HttpError(
                  409,
                  'The Dovo projects folder must be outside a Git repository',
                )
            }
            // Validate GitHub CLI auth before creating a local directory on disk.
            if (input.github) {
              await s.git.assertGithubAuth(parent).catch((error: unknown) => {
                throw new HttpError(
                  400,
                  `Check GitHub CLI authentication on the runtime host (gh auth login --hostname github.com) before creating a GitHub repository. ${errorMessage(error)}`,
                )
              })
            }
            const folderName = input.folderName || projectFolderSlug(input.name)
            const destination = join(parent, folderName)
            try {
              await mkdir(destination)
            } catch (error) {
              if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
                throw new HttpError(
                  409,
                  `Folder already exists: ${destination}. Choose a different name or add it using Local path.`,
                )
              throw error
            }
            const realDestination = await realpath(destination)
            const shouldInitGit = Boolean(input.initGit || input.github)
            const shouldCreateReadme = Boolean(input.createReadme)
            const shouldInitialCommit = Boolean(
              shouldInitGit && (input.initialCommit || input.github?.push),
            )
            if (shouldInitGit) {
              await s.git.command(realDestination, ['init', '-b', 'main'])
            }
            if (shouldCreateReadme) {
              const lines = [`# ${input.name}`]
              if (input.github?.description?.trim()) lines.push('', input.github.description.trim())
              await writeFile(join(realDestination, 'README.md'), `${lines.join('\n')}\n`, {
                flag: 'wx',
              })
            }
            if (shouldInitialCommit) {
              try {
                const gitConfigValue = async (key: string) =>
                  (
                    await s.git.command(realDestination, ['config', '--get', key]).catch(() => '')
                  ).trim()
                const [authorName, authorEmail] = await Promise.all([
                  gitConfigValue('user.name'),
                  gitConfigValue('user.email'),
                ])
                const identityArgs = [
                  ...(authorName ? [] : ['-c', 'user.name=Dovo']),
                  ...(authorEmail ? [] : ['-c', 'user.email=studio@dovo.local']),
                ]
                if (shouldCreateReadme) {
                  await s.git.command(realDestination, ['add', 'README.md'])
                  await s.git.command(realDestination, [
                    ...identityArgs,
                    'commit',
                    '-m',
                    'Initial commit',
                  ])
                } else {
                  await s.git.command(realDestination, [
                    ...identityArgs,
                    'commit',
                    '--allow-empty',
                    '-m',
                    'Initial commit',
                  ])
                }
              } catch (error) {
                throw new HttpError(
                  400,
                  `Created folder at ${realDestination}, but the initial Git commit failed (check git user.name and user.email on the runtime host). ${errorMessage(error)}`,
                )
              }
            }
            if (input.github) {
              try {
                return await s.git.createGithub(
                  realDestination,
                  input.github.name,
                  input.github.visibility,
                  {
                    description: input.github.description,
                    push: Boolean(input.github.push && shouldInitialCommit),
                  },
                )
              } catch (error) {
                throw new HttpError(
                  error instanceof HttpError ? error.status : 400,
                  `Created local folder at ${realDestination}, but GitHub repository creation failed: ${errorMessage(error)}`,
                )
              }
            }
            if (!shouldInitGit)
              return { path: realDestination, branch: '', kind: 'folder' as const }
            return s.git.inspect(realDestination)
          })
        if (input.source === 'forge') {
          const parent = yield* runtimeOperation(() => repositoryPath(input.directory)).pipe(
            Effect.mapError(
              (error) =>
                new HttpError(
                  400,
                  `Choose an existing clone parent folder on the runtime host. ${errorMessage(error)}`,
                ),
            ),
          )
          const repo = yield* runtimeOperation(() =>
            s.pulls.adapter(input.forge.connectionId, input.forge.repository, parent).repository(),
          )
          const connection = s.forges.get(input.forge.connectionId)
          const defaultGithub = connection.provider === 'github' && !connection.cliProfile
          const authorization = defaultGithub
            ? undefined
            : yield* runtimeOperation(() =>
                s.forges.gitAuthorization(connection.id, repo.cloneUrl, parent),
              )
          return yield* runtimeOperation(() =>
            s.git.cloneRemote(repo, parent, authorization, defaultGithub),
          )
        }
        if (input.source === 'github')
          return yield* runtimeOperation(() => s.git.cloneGithub(input.repository, input.directory))
        return yield* runtimeOperation(async () => {
          const path = await repositoryPath(input.path)
          if (!(await s.git.isRepository(path)))
            return { path, branch: '', kind: 'folder' as const }
          return s.git.inspect(path)
        }).pipe(
          Effect.mapError(
            (error) =>
              new HttpError(
                400,
                `Choose an existing project folder on the runtime host. ${errorMessage(error)}`,
              ),
          ),
        )
      })
      // Deduplicate only after inspection, including concurrent registration of the same checkout.
      const existing = s.store.get().repositories.find((repo) => repo.path === checkout.path)
      if (existing) {
        unarchiveProject(s, existing)
        return s.store.get().repositories.find((repo) => repo.id === existing.id) ?? existing
      }
      const repository = {
        id: randomUUID(),
        name: input.name,
        ...checkout,
        ...(input.source === 'forge'
          ? {
              forge: {
                ...input.forge,
                repository: forgeRepositoryName(
                  s.forges.get(input.forge.connectionId),
                  input.forge.repository,
                ),
                revision: s.forges.get(input.forge.connectionId).revision,
              },
            }
          : {}),
      }
      s.store.update((workspace) => ({
        ...workspace,
        repositories: [...workspace.repositories, repository],
      }))
      return repository
    }),
  ).pipe(Effect.uninterruptible)
}
export function addRepository(s: Services, value: unknown) {
  return runClientEffect(addRepositoryEffect(s, value))
}
/** Adding an archived folder again brings it back; threads and settings were never removed. */
function unarchiveProject(s: Services, repository: Repository) {
  if (repository.archived)
    s.store.update((workspace) => ({
      ...workspace,
      repositories: workspace.repositories.map((repo) =>
        repo.id === repository.id ? { ...repo, archived: false } : repo,
      ),
    }))
  const current = s.defaults.get()
  const scoped = initializeScopedSettings(current)
  const runtime = { ...current, scopedSettings: scoped }
  if (!settingsAtScope(runtime, repository, 'project').projectArchived) return
  const entry = sharedProjectEntry(
    runtime,
    repository,
    { projectArchived: false },
    {
      updatedAt: Math.max(Date.now(), ...scoped.shared.map((item) => item.updatedAt + 1)),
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
}
