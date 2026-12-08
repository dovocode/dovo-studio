import { decode } from '@dovo/protocol'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { mkdir, readFile, realpath, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { repositorySchema } from '@dovo/protocol'
import { fixture } from '../../testing/fixture.js'
import { GitService } from '../git/git.js'
import { startRuntime } from '../../index.js'
import { addRepository } from './repositories.js'
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})
it('registers the exact Git folder selected when its name ends in whitespace', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const path = join(await realpath(f.directory), 'Project ')
  await mkdir(path)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: randomBytes(32).toString('base64url'),
    port: 0,
  })
  cleanups.push(() => runtime.close())
  await runtime.services.git.command(path, ['init', '-q'])
  const repository = await addRepository(runtime.services, {
    source: 'local',
    name: 'Project',
    path,
  })
  expect(repository.path).toBe(path)
  expect(runtime.services.store.get().repositories[0]?.path).toBe(path)
})
it.each([undefined, 'work-account'])(
  'uses the clone parent and the selected GitHub profile (%s) for forge clones',
  async (cliProfile) => {
    const f = await fixture()
    cleanups.push(f.cleanup)
    const parent = await realpath(f.directory)
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: randomBytes(32).toString('base64url'),
      port: 0,
    })
    cleanups.push(() => runtime.close())
    const s = runtime.services
    const connection = s.forges.save({
      name: 'GitHub',
      provider: 'github',
      baseUrl: 'https://github.com',
      credential: 'gh',
      cliProfile,
    })
    const adapter = s.pulls.adapter(connection.id, 'owner/project', parent)
    const remote = {
      id: 'project',
      name: 'project',
      fullName: 'owner/project',
      url: 'https://github.com/owner/project',
      cloneUrl: 'https://github.com/owner/project.git',
    }
    vi.spyOn(adapter, 'repository').mockResolvedValue(remote)
    const metadata = vi.spyOn(s.pulls, 'adapter').mockReturnValue(adapter)
    const auth = vi.spyOn(s.forges, 'gitAuthorization').mockResolvedValue('Basic fixture-token')
    const clone = vi.spyOn(s.git, 'cloneRemote').mockResolvedValue({
      path: join(parent, 'project'),
      branch: 'main',
    })
    const input = {
      source: 'forge',
      name: 'Project',
      directory: f.directory,
      forge: {
        connectionId: connection.id,
        repository: 'owner/project',
      },
    }
    await expect(
      addRepository(s, {
        ...input,
        directory: join(parent, 'missing'),
      }),
    ).rejects.toThrow('existing clone parent')
    expect(metadata).not.toHaveBeenCalled()
    expect(auth).not.toHaveBeenCalled()
    await addRepository(s, input)
    expect(metadata).toHaveBeenCalledWith(connection.id, 'owner/project', parent)
    expect(auth.mock.calls).toEqual(cliProfile ? [[connection.id, remote.cloneUrl, parent]] : [])
    expect(clone).toHaveBeenCalledWith(
      remote,
      parent,
      cliProfile ? 'Basic fixture-token' : undefined,
      !cliProfile,
    )
  },
)
it('clones a real repository, detects its branch, and never overwrites a destination', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  const repository = {
    name: 'download',
    url: f.directory,
  }
  const result = await git.cloneGithub(repository, f.directory)
  expect(result).toEqual({
    path: join(await realpath(f.directory), 'download'),
    branch: (await git.inspect(f.directory)).branch,
  })
  expect(await readFile(join(result.path, 'hello.txt'), 'utf8')).toBe('original\n')
  await expect(git.cloneGithub(repository, f.directory)).rejects.toThrow(
    'Destination already exists',
  )
  expect(await readFile(join(result.path, 'hello.txt'), 'utf8')).toBe('original\n')
  await symlink(f.directory, join(f.directory, 'linked'))
  await expect(
    git.cloneGithub(
      {
        ...repository,
        name: 'linked',
      },
      f.directory,
    ),
  ).rejects.toThrow('Destination already exists')
})
it('reports failed clones with a recovery path and keeps existing files intact', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  await expect(
    git.cloneGithub(
      {
        name: 'failed',
        url: join(f.directory, 'missing'),
      },
      f.directory,
    ),
  ).rejects.toThrow('downloaded files may remain')
  expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('original\n')
})
it('authenticates and validates repository additions, deduplicates local paths, and persists clones', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const token = randomBytes(32).toString('base64url')
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: token,
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const call = (input: unknown, credential = token) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/scm/repositories/add`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${credential}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    })
  const input = {
    source: 'local',
    name: 'Local',
    path: f.directory,
  }
  expect((await call(input, 'invalid')).status).toBe(401)
  expect(runtime.services.store.get().repositories).toHaveLength(0)
  const response = await call(input)
  expect(response.status).toBe(200)
  const local = decode(repositorySchema, await response.json())
  expect(local.path).toBe(await realpath(f.directory))
  expect(local.branch).toBe((await runtime.services.git.inspect(f.directory)).branch)
  expect(decode(repositorySchema, await (await call(input)).json()).id).toBe(local.id)
  expect(runtime.services.store.get().repositories).toHaveLength(1)
  const empty = join(f.directory, 'empty')
  await mkdir(empty)
  expect(
    (
      await call({
        ...input,
        path: join(f.directory, 'missing'),
      })
    ).status,
  ).toBe(400)
  const clone = runtime.services.git.cloneGithub.bind(runtime.services.git)
  const spy = vi
    .spyOn(runtime.services.git, 'cloneGithub')
    .mockImplementation((repository, directory) =>
      clone(
        {
          ...repository,
          url: f.directory,
        },
        directory,
      ),
    )
  const github = {
    source: 'github',
    name: 'Downloaded',
    repository: 'https://github.com/owner/project.git',
    directory: empty,
  }
  expect(
    (
      await call({
        ...github,
        repository: 'https://evil.test/owner/project',
      })
    ).status,
  ).toBe(400)
  expect(spy).not.toHaveBeenCalled()
  const downloaded = await call(github)
  expect(downloaded.status).toBe(200)
  const added = decode(repositorySchema, await downloaded.json())
  expect(spy).toHaveBeenCalledWith(
    {
      name: 'project',
      url: 'https://github.com/owner/project.git',
    },
    empty,
  )
  expect(await readFile(join(added.path, 'hello.txt'), 'utf8')).toBe('original\n')
  expect(runtime.services.store.get().repositories).toEqual([local, added])
  expect((await call(github)).status).toBe(409)
  expect(runtime.services.store.get().repositories).toHaveLength(2)
})

it('creates a new project with Git, starter README, optional GitHub repo, and upgrades plain folders on GitHub create', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const parent = join(await realpath(f.directory), 'workspace-projects')
  await mkdir(parent)
  const token = randomBytes(32).toString('base64url')
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: token,
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  const post = (endpoint: string, payload: unknown) =>
    fetch(`http://127.0.0.1:${runtime.port}${endpoint}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })

  // 1. Create a brand-new local Git project with README + initial commit in a custom parent folder.
  const localNew = await post('/api/scm/repositories/add', {
    source: 'new',
    name: 'Starter Kit',
    directory: parent,
    initGit: true,
    createReadme: true,
    initialCommit: true,
  })
  expect(localNew.status).toBe(200)
  const starter = decode(repositorySchema, await localNew.json())
  expect(starter.name).toBe('Starter Kit')
  expect(starter.path).toBe(join(parent, 'starter-kit'))
  expect(starter.branch).toBe('main')
  expect(starter.kind).toBeUndefined()
  expect(await readFile(join(starter.path, 'README.md'), 'utf8')).toBe('# Starter Kit\n')
  expect((await s.git.command(starter.path, ['log', '-1', '--format=%s'])).trim()).toBe(
    'Initial commit',
  )
  // Refuses to overwrite an existing destination folder.
  expect(
    (
      await post('/api/scm/repositories/add', {
        source: 'new',
        name: 'Starter Kit',
        directory: parent,
      })
    ).status,
  ).toBe(409)

  // 2. If GitHub auth preflight fails, no local folder is created on disk.
  const authSpy = vi
    .spyOn(s.git, 'assertGithubAuth')
    .mockRejectedValueOnce(new Error('not logged in'))
  const failedGh = await post('/api/scm/repositories/add', {
    source: 'new',
    name: 'Auth Fail',
    directory: parent,
    github: { name: 'acme/auth-fail', visibility: 'private' },
  })
  expect(failedGh.status).toBe(400)
  await expect(stat(join(parent, 'auth-fail'))).rejects.toThrow('ENOENT')
  authSpy.mockRestore()

  // 3. One-step new project + GitHub repo creation with description & push.
  vi.spyOn(s.git, 'assertGithubAuth').mockResolvedValue({})
  const createGithubSpy = vi
    .spyOn(s.git, 'createGithub')
    .mockImplementation(async (cwd) => s.git.inspect(cwd))
  const ghNew = await post('/api/scm/repositories/add', {
    source: 'new',
    name: 'Cloud App',
    directory: parent,
    createReadme: true,
    github: {
      name: 'acme/cloud-app',
      visibility: 'private',
      description: 'My cloud app',
      push: true,
    },
  })
  expect(ghNew.status).toBe(200)
  const cloud = decode(repositorySchema, await ghNew.json())
  expect(cloud.path).toBe(join(parent, 'cloud-app'))
  expect(cloud.branch).toBe('main')
  expect(await readFile(join(cloud.path, 'README.md'), 'utf8')).toBe(
    '# Cloud App\n\nMy cloud app\n',
  )
  expect(createGithubSpy).toHaveBeenCalledWith(cloud.path, 'acme/cloud-app', 'private', {
    description: 'My cloud app',
    push: true,
  })
  createGithubSpy.mockRestore()

  // 4. Publishing a plain folder project via /api/scm/repositories/github/create upgrades it in the store.
  const plainRes = await post('/api/scm/repositories/add', {
    source: 'new',
    name: 'Plain Notes',
    directory: parent,
    initGit: false,
  })
  expect(plainRes.status).toBe(200)
  const plain = decode(repositorySchema, await plainRes.json())
  expect(plain.kind).toBe('folder')
  expect(plain.branch).toBe('')
  await writeFile(join(plain.path, 'notes.md'), 'hi\n')
  vi.spyOn(s.git, 'createGithub').mockImplementation(async (cwd) => {
    await s.git.command(cwd, ['init', '-b', 'main'])
    return s.git.inspect(cwd)
  })
  const upgradeRes = await post('/api/scm/repositories/github/create', {
    path: plain.path,
    name: 'acme/plain-notes',
    visibility: 'private',
    description: 'Notes repo',
  })
  expect(upgradeRes.status).toBe(200)
  const upgraded = s.store.get().repositories.find((repo) => repo.id === plain.id)
  expect(upgraded?.kind).toBeUndefined()
  expect(upgraded?.branch).toBe('main')
})
