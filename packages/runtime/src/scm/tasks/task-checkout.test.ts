import { decode, reviewProgressSchema } from '@dovo/protocol'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { writeFile, readFile, mkdir, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { startRuntime } from '../../index'
import { fixture } from '../../testing/fixture'
import { runtimeIntegration } from '../../testing/integration'
import type { AgentRun } from '../../agents/execution/types'
import { responses } from '@dovo/protocol'
import { TaskCheckout } from './task-checkout'
import { PendingCheckouts } from './pending-checkouts'
import { SshMultiplexer } from '../git/ssh-multiplex'
import { lockfileHashes } from '../git/cow-clone'

vi.setConfig(runtimeIntegration)

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

it('creates an isolated worktree for an empty repository without committing or staging source files', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  await rm(join(f.directory, '.git'), { recursive: true, force: true })
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'empty-checkout-test-owner-token-32-characters',
    port: 0,
  })
  cleanups.push(runtime.close)
  const s = runtime.services
  await s.git.command(f.directory, ['-c', 'init.defaultBranch=main', 'init', '-q'])
  s.store.update(() => f.workspace)
  const before = await s.git.command(f.directory, ['status', '--porcelain=v1'])
  for (const include of [false, true]) {
    const task = s.tasks.create({
      title: 'Empty repository',
      agentId: 'agent',
      repositoryId: 'repo',
      execution: 'worktree',
      objective: 'Start here',
      worktreeIncludeChanges: include,
    })
    const cwd = await s.checkouts.directory(task.id)
    cleanups.push(() => rm(cwd, { recursive: true, force: true }))
    expect((await s.git.command(cwd, ['log', '--format=%s', '-1'])).trim()).toBe(
      'Initialize isolated task worktree',
    )
    const copied = await readFile(join(cwd, 'hello.txt'), 'utf8').catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    })
    expect(copied).toBe(include ? 'original\n' : undefined)
    expect(await s.git.command(f.directory, ['status', '--porcelain=v1'])).toBe(before)
    await expect(
      s.git.command(f.directory, ['rev-parse', '--verify', 'HEAD']),
    ).rejects.toMatchObject({ code: 128 })
  }
})

it('copies staged, unstaged, deleted and untracked files once, preserving the source index and ignored files', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'changed-checkout-test-owner-token-32-characters',
    port: 0,
  })
  cleanups.push(runtime.close)
  const s = runtime.services
  s.store.update(() => f.workspace)
  await writeFile(join(f.directory, 'delete.txt'), 'delete me')
  await writeFile(join(f.directory, '.gitignore'), 'ignored.txt\n')
  await s.git.command(f.directory, ['add', '.'])
  await s.git.command(f.directory, ['commit', '-qm', 'Files to change'])
  const head = (await s.git.command(f.directory, ['rev-parse', 'HEAD'])).trim()
  await writeFile(join(f.directory, 'hello.txt'), 'staged\n')
  await s.git.command(f.directory, ['add', 'hello.txt'])
  await writeFile(join(f.directory, 'hello.txt'), 'unstaged\n')
  await rm(join(f.directory, 'delete.txt'))
  await writeFile(join(f.directory, 'untracked.bin'), Buffer.from([0, 1, 2, 255]))
  await writeFile(join(f.directory, 'ignored.txt'), 'private ignored file')
  const before = await s.git.command(f.directory, [
    'status',
    '--porcelain=v1',
    '--untracked-files=all',
  ])
  const task = s.tasks.create({
    title: 'Include changes',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Work',
    worktreeIncludeChanges: true,
  })
  const cwd = await s.checkouts.directory(task.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect((await s.git.command(cwd, ['rev-parse', 'HEAD'])).trim()).toBe(head)
  expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toBe('unstaged\n')
  expect(await readFile(join(cwd, 'untracked.bin'))).toEqual(Buffer.from([0, 1, 2, 255]))
  await expect(readFile(join(cwd, 'delete.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(readFile(join(cwd, 'ignored.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(
    await s.git.command(f.directory, ['status', '--porcelain=v1', '--untracked-files=all']),
  ).toBe(before)
  expect(await s.git.command(f.directory, ['show', ':hello.txt'])).toBe('staged\n')
  expect(s.store.taskSummary(task.id).worktreeInitialSnapshot).toBeUndefined()
  await writeFile(join(cwd, 'hello.txt'), 'agent progress\n')
  const restored = new TaskCheckout(s.store, s.git)
  expect(await restored.directory(task.id)).toBe(await realpath(cwd))
  expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toBe('agent progress\n')
})

it('recovers the original pending snapshot after a copy failure without recapturing changed source files', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'retry-checkout-test-owner-token-32-characters',
    port: 0,
  })
  cleanups.push(runtime.close)
  const s = runtime.services
  s.store.update(() => f.workspace)
  await writeFile(join(f.directory, 'hello.txt'), 'original pending changes\n')
  const task = s.tasks.create({
    title: 'Retry changes',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Work',
    worktreeIncludeChanges: true,
  })
  const restore = vi
    .spyOn(s.git, 'restoreSnapshot')
    .mockRejectedValueOnce(new Error('Interrupted copy'))
  await expect(s.checkouts.directory(task.id)).rejects.toThrow('Interrupted copy')
  expect(s.store.taskSummary(task.id).worktreeInitialSnapshot).toBeTruthy()
  restore.mockRestore()
  await writeFile(join(f.directory, 'hello.txt'), 'later source changes\n')
  const cwd = await new TaskCheckout(s.store, s.git).directory(task.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toBe('original pending changes\n')
  expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('later source changes\n')
})

it('keeps the captured base commit when worktree creation fails and the source advances before retry', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'base-retry-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(runtime.close)
  const s = runtime.services
  s.store.update(() => f.workspace)
  const head = (await s.git.command(f.directory, ['rev-parse', 'HEAD'])).trim()
  await writeFile(join(f.directory, 'hello.txt'), 'captured edits\n')
  const task = s.tasks.create({
    title: 'Retry captured base',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Work',
    worktreeIncludeChanges: true,
  })
  const add = vi
    .spyOn(s.git, 'addWorktree')
    .mockRejectedValueOnce(new Error('Interrupted before creation'))
  await expect(s.checkouts.directory(task.id)).rejects.toThrow('Interrupted before creation')
  add.mockRestore()
  await writeFile(join(f.directory, 'hello.txt'), 'newer committed version\n')
  await s.git.command(f.directory, ['add', 'hello.txt'])
  await s.git.command(f.directory, ['commit', '-qm', 'Source advanced'])
  const cwd = await new TaskCheckout(s.store, s.git).directory(task.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect((await s.git.command(cwd, ['rev-parse', 'HEAD'])).trim()).toBe(head)
  expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toBe('captured edits\n')
})
it('keeps agents, terminals, review edits, commits and gh inside the selected task checkout', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const ownerToken = 'checkout-test-owner-token-at-least-32-characters'
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken,
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  // Test checkout routing without the developer's interactive login shell/plugins.
  s.commands.save({
    ...s.commands.get(),
    shell: '/bin/sh',
    shellArgs: [],
  })
  s.store.update(() => f.workspace)
  const call = async (path: string, input: unknown) => {
    const response = await fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    })
    const result: unknown = await response.json()
    if (!response.ok) throw new Error(JSON.stringify(result))
    return result
  }
  const main = s.tasks.create({
    title: 'Main',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: 'Work here',
  })
  const isolated = s.tasks.create({
    title: 'Isolated',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Work separately',
  })
  const registered = await s.git.command(f.directory, ['worktree', 'list', '--porcelain', '-z'])
  const revision = s.store.version()
  expect(await s.checkouts.reviewDirectory(isolated.id)).toBeUndefined()
  await expect(s.checkouts.fileDirectory(isolated.id)).rejects.toThrow(
    'checkout is no longer available',
  )
  expect(await s.checkouts.fileDirectory(main.id)).toBe(f.directory)
  expect(await s.git.command(f.directory, ['worktree', 'list', '--porcelain', '-z'])).toBe(
    registered,
  )
  expect(s.store.version()).toBe(revision)
  const [cwd, same] = await Promise.all([
    s.checkouts.directory(isolated.id),
    s.checkouts.directory(isolated.id),
  ])
  cleanups.push(() =>
    rm(cwd, {
      recursive: true,
      force: true,
    }),
  )
  expect((await s.git.command(cwd, ['branch', '--show-current'])).trim()).toMatch(
    /^dovo\/isolated-[a-f0-9]{8}$/,
  )
  // Readable location: <org or user>/<repo>-<branch>; this fixture repo has no remote.
  expect(cwd).toMatch(/\.dovo\/worktrees\/local\/[\w.-]+-isolated-[a-f0-9]{8}$/)
  expect(cwd).toBe(same)
  expect(await s.checkouts.reviewDirectory(isolated.id)).toBe(cwd)
  expect(await s.checkouts.fileDirectory(isolated.id)).toBe(cwd)
  const inspect = vi.spyOn(s.git, 'inspect')
  const command = vi.spyOn(s.git, 'command')
  expect(await s.checkouts.directory(isolated.id)).toBe(cwd)
  expect(inspect).not.toHaveBeenCalled()
  expect(command).not.toHaveBeenCalled()
  inspect.mockRestore()
  command.mockRestore()
  expect(cwd).not.toBe(f.directory)
  expect(await s.checkouts.directory(main.id)).toBe(await realpath(f.directory))
  const runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({
      provider: 'codex',
      available: true,
      detail: '',
    }),
    run: async (run) => {
      runs.push(run)
      await writeFile(join(run.cwd, 'hello.txt'), 'agent change\n')
    },
  })
  await (
    await s.tasks.start(isolated.id)
  ).done
  expect(runs[0].cwd).toBe(cwd)
  expect(runs[0].agent.instructions).toContain(`Project working directory: ${JSON.stringify(cwd)}`)
  expect(runs[0].agent.instructions).toContain('GitHub CLI executable: "gh"')
  expect(s.store.task(isolated.id).files[0].after).toBe('agent change\n')
  const scope = {
    repositoryId: 'repo',
    taskId: isolated.id,
  }
  await call('/api/scm/apply', {
    ...scope,
    path: 'hello.txt',
    expected: 'agent change\n',
    contents: 'review edit\n',
  })
  const files = decode(responses.files, await call('/api/scm/changes', scope)).files
  expect(files[0].after).toBe('review edit\n')
  expect(files[0].gitStatus).toEqual({ index: 'unchanged', workingTree: 'modified' })
  s.store.updateTask(isolated.id, (task) => ({
    ...task,
    files: task.files.map((file) => ({ ...file, viewed: true })),
  }))
  const beforeRefresh = s.store.task(isolated.id).files
  await call('/api/scm/changes', scope)
  expect(s.store.task(isolated.id).files).toBe(beforeRefresh)
  expect(s.store.task(isolated.id).files[0].viewed).toBe(true)
  await call('/api/scm/stage', {
    ...scope,
    paths: ['hello.txt'],
  })
  const stagedFiles = decode(responses.files, await call('/api/scm/changes', scope)).files
  expect(stagedFiles[0].gitStatus).toEqual({ index: 'modified', workingTree: 'unchanged' })
  expect(s.store.task(isolated.id).files).not.toBe(beforeRefresh)
  expect(s.store.task(isolated.id).files[0].viewed).toBe(true)
  await call('/api/scm/unstage', { ...scope, paths: ['hello.txt'] })
  expect(await s.git.command(cwd, ['diff', '--cached'])).toBe('')
  expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toBe('review edit\n')
  await call('/api/scm/stage', { ...scope, paths: ['hello.txt'] })
  await call('/api/scm/commit', {
    ...scope,
    message: 'Task worktree change',
  })
  expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('original\n')
  expect((await s.git.command(f.directory, ['log', '-1', '--format=%s'])).trim()).toBe(
    'Initial fixture',
  )
  expect((await s.git.command(cwd, ['log', '-1', '--format=%s'])).trim()).toBe(
    'Task worktree change',
  )
  const terminal = decode(
    responses.terminal,
    await call('/api/terminals', {
      taskId: isolated.id,
    }),
  )
  s.terminals.input(terminal.id, 'printf \'CHECKOUT:%s:END\\n\' "$PWD"\r')
  await vi.waitFor(() =>
    expect(s.terminals.get(terminal.id).buffer).toContain(`CHECKOUT:${cwd}:END`),
  )
  await s.terminals.close(terminal.id)
  const bin = join(f.directory, '.git', 'fake-bin')
  await mkdir(bin)
  await writeFile(
    join(bin, 'gh'),
    '#!/bin/sh\nif [ -n "$GH_REPO" ]; then exit 9; fi\nprintf \'[{"number":1,"title":"%s","url":"https://github.com/test/project/pull/1","state":"OPEN","headRefName":"task"}]\' "$PWD"\n',
    {
      mode: 0o755,
    },
  )
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`)
  vi.stubEnv('GH_REPO', 'wrong/project')
  vi.stubEnv('GIT_DIR', '/missing/wrong-project')
  expect(decode(responses.pulls, await call('/api/scm/pulls', scope)).pulls[0].title).toBe(cwd)
  expect(await s.checkouts.directory(isolated.id)).toBe(cwd)
})

it('defaults worktrees to the latest origin branch and still supports local branches and opt-outs', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'worktree-base-test-owner-token-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  const git = (...args: string[]) => s.git.command(f.directory, args).then((out) => out.trim())
  const current = await git('branch', '--show-current')
  // origin gets a commit this clone has not fetched yet.
  const origin = join(f.directory, '..', `${f.directory.split('/').pop()}-origin.git`)
  cleanups.push(() => rm(origin, { recursive: true, force: true }))
  await git('clone', '--quiet', '--bare', f.directory, origin)
  const bare = (...args: string[]) =>
    s.git.command(f.directory, ['--git-dir', origin, ...args]).then((out) => out.trim())
  await bare('config', 'user.name', 'Dovo Test')
  await bare('config', 'user.email', 'test@example.invalid')
  const remote = await bare('commit-tree', `${current}^{tree}`, '-p', current, '-m', 'Remote work')
  await bare('update-ref', `refs/heads/${current}`, remote)
  await git('remote', 'add', 'origin', origin)
  await writeFile(join(f.directory, 'hello.txt'), 'local branch only\n')
  await git('commit', '-am', 'Local branch work')
  const local = await git('rev-parse', 'HEAD')
  await git('branch', 'chosen-base')
  const make = async (fromOrigin?: boolean, base?: string) => {
    const task = s.tasks.create({
      title: 'Base test',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Start test',
      execution: 'worktree',
    })
    s.store.update((w) => ({
      ...w,
      tasks: w.tasks.map((t) =>
        t.id === task.id
          ? {
              ...t,
              worktreeBaseBranch: base,
              worktreeFromOrigin: fromOrigin ?? task.worktreeFromOrigin,
            }
          : t,
      ),
    }))
    const cwd = await s.checkouts.directory(task.id)
    cleanups.push(() => rm(cwd, { recursive: true, force: true }))
    return (await s.git.command(cwd, ['rev-parse', 'HEAD'])).trim()
  }
  expect(await make(false)).toBe(local)
  const commands = vi.spyOn(s.git, 'command')
  // Fetched first, so the worktree starts from origin's newest commit.
  expect(await make()).toBe(remote)
  expect(
    commands.mock.calls.filter(
      ([, args]) => args[0] === 'for-each-ref' && args.includes('refs/remotes/'),
    ),
  ).toHaveLength(1)
  // A branch origin does not have falls back to origin's detected default branch.
  await git('checkout', '--quiet', '-b', 'feature-only-here')
  expect(await make(true)).toBe(remote)
  expect(await make(false)).toBe(local)
  commands.mockClear()
  expect(await make(undefined, 'refs/heads/chosen-base')).toBe(local)
  expect(commands.mock.calls.some(([, args]) => args[0] === 'fetch')).toBe(false)
  await expect(make(false, 'refs/heads/missing')).rejects.toThrow('Choose an existing base branch')
  expect(await git('rev-parse', 'HEAD')).toBe(local)
  await git('remote', 'remove', 'origin')
  expect(await make()).toBe(local)
})

it('snapshots project defaults and retries failed worktree setup without rerunning completed setup', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'setup-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.commands.save({ ...s.commands.get(), shell: '/bin/sh', shellArgs: [] })
  s.store.update(() => ({
    ...f.workspace,
    repositories: f.workspace.repositories.map((repo) => ({
      ...repo,
      taskDefaults: {
        execution: 'worktree',
        setupCommand:
          'if [ ! -f setup-attempt ]; then touch setup-attempt; exit 1; fi\nprintf done >> setup-result',
      },
    })),
  }))
  const task = s.tasks.create({
    title: 'Setup',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Start test',
  })
  expect(task.execution).toBe('worktree')
  expect(task.setupCommand).toContain('setup-attempt')
  s.store.update((w) => ({
    ...w,
    repositories: w.repositories.map((repo) => ({
      ...repo,
      taskDefaults: { setupCommand: 'exit 9' },
    })),
  }))
  await expect(s.checkouts.directory(task.id)).rejects.toThrow('Worktree setup failed')
  expect(s.store.task(task.id).worktreeSetupComplete).toBe(false)
  const cwd = await s.checkouts.directory(task.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect(await readFile(join(cwd, 'setup-result'), 'utf8')).toBe('done')
  expect(s.store.task(task.id).worktreeSetupComplete).toBe(true)
  await s.checkouts.directory(task.id)
  expect(await readFile(join(cwd, 'setup-result'), 'utf8')).toBe('done')
  await expect(readFile(join(f.directory, 'setup-result'), 'utf8')).rejects.toThrow('ENOENT')
})
it('publishes worktree setup progress step by step and clears it once the agent starts', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'progress-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.commands.save({ ...s.commands.get(), shell: '/bin/sh', shellArgs: [] })
  s.store.update(() => f.workspace)
  const task = s.tasks.create({
    title: 'Progress',
    repositoryId: 'repo',
    agentId: 'agent',
    execution: 'worktree',
    objective: 'Show progress',
  })
  s.store.updateTask(task.id, (value) => ({ ...value, setupCommand: 'printf ready > setup-ok' }))
  const seen: string[] = []
  const stepLists = new Set<string>()
  const update = s.store.update.bind(s.store)
  vi.spyOn(s.store, 'update').mockImplementation((...args) => {
    const next = update(...args)
    const current = next.tasks.find((item) => item.id === task.id)?.preparation
    if (current) stepLists.add(current.steps.join(','))
    if (current && seen.at(-1) !== current.current) seen.push(current.current)
    return next
  })
  let during: unknown = 'not run'
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    run: async (run) => {
      cleanups.push(() => rm(run.cwd, { recursive: true, force: true }))
      during = s.store.task(task.id).preparation
    },
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(seen).toEqual(['fetch', 'worktree', 'setup', 'agent'])
  expect([...stepLists]).toEqual(['fetch,worktree,setup,agent'])
  expect(during).toBeUndefined()
  expect(s.store.task(task.id).preparation).toBeUndefined()
})
it('keeps a failed setup step visible and clears it when a retry succeeds', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'retry-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.commands.save({ ...s.commands.get(), shell: '/bin/sh', shellArgs: [] })
  s.store.update(() => f.workspace)
  const task = s.tasks.create({
    title: 'Retry',
    repositoryId: 'repo',
    agentId: 'agent',
    execution: 'worktree',
    objective: 'Retry setup',
  })
  // Fails the first time, succeeds once the marker exists.
  s.store.updateTask(task.id, (value) => ({
    ...value,
    setupCommand: 'if [ ! -f attempted ]; then touch attempted; exit 3; fi',
  }))
  const agent = vi.fn<(run: AgentRun) => Promise<void>>(async (run) => {
    cleanups.push(() => rm(run.cwd, { recursive: true, force: true }))
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    run: agent,
  })
  await expect(s.tasks.start(task.id)).rejects.toThrow('Worktree setup failed')
  expect(s.store.task(task.id)).toMatchObject({
    status: 'failed',
    preparation: { current: 'setup', failed: true },
  })
  expect(agent).not.toHaveBeenCalled()
  await (
    await s.tasks.start(task.id)
  ).done
  expect(agent).toHaveBeenCalledOnce()
  expect(s.store.task(task.id).preparation).toBeUndefined()
})

it('invalidates prepared checkouts when a folder project path changes', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const first = join(f.directory, 'first'),
    second = join(f.directory, 'second')
  await Promise.all([mkdir(first), mkdir(second)])
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'checkout-path-test-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => ({
    ...f.workspace,
    repositories: [{ id: 'repo', name: 'Folder', kind: 'folder', path: first, branch: '' }],
  }))
  const task = s.tasks.create({
    title: 'Path change',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: 'Use selected folder',
  })
  expect(await s.checkouts.directory(task.id)).toBe(await realpath(first))
  s.store.patch({
    collection: 'repositories',
    id: 'repo',
    changes: { path: { before: first, after: second } },
  })
  expect(await s.checkouts.selectedDirectory(task.id)).toBe(await realpath(second))
  const directories: string[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    run: async (run) => {
      directories.push(run.cwd)
    },
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(directories).toEqual([await realpath(second)])
})

it('populates worktree submodules before setup and does not repeat initialization', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'submodule-checkout-owner-token-long-enough',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  s.defaults.save(
    {
      ...s.defaults.get(),
      scopedSettings: {
        shared: [],
        environment: { taskDefaults: { submodules: 'recursive', execution: 'worktree' } },
      },
    },
    false,
  )
  const task = s.tasks.create({
    title: 'Submodules',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Work',
  })
  const command = vi.spyOn(s.git, 'checkoutCommand')
  const cwd = await s.checkouts.directory(task.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect(
    command.mock.calls.some(
      ([path, args]) => path === cwd && args.join(' ') === 'submodule update --init --recursive',
    ),
  ).toBe(true)
  expect(s.store.task(task.id).worktreeSubmodulesComplete).toBe(true)
  command.mockClear()
  await s.checkouts.directory(task.id)
  expect(command.mock.calls.some(([, args]) => args[0] === 'submodule')).toBe(false)
})

it('compares stacked task branches with the base recorded before the folder switches or the base is deleted', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const ownerToken = 'stacked-base-owner-token-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  const git = (cwd: string, ...args: string[]) => s.git.command(cwd, args).then((out) => out.trim())
  await git(f.directory, 'branch', '-M', 'main')
  await git(f.directory, 'checkout', '--quiet', '-b', 'feature/base')
  await writeFile(join(f.directory, 'base.txt'), 'stacked base\n')
  await git(f.directory, 'add', 'base.txt')
  await git(f.directory, 'commit', '-qm', 'Base work')
  const baseCommit = await git(f.directory, 'rev-parse', 'HEAD')
  const branchChanges = async (taskId: string, includeWorking = false) => {
    const response = await fetch(`http://127.0.0.1:${runtime.port}/api/scm/branch-changes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ repositoryId: 'repo', taskId, includeWorking }),
    })
    const result = decode(responses.branchDiff, await response.json())
    return { base: result.base, paths: result.files.map((file) => file.path).sort() }
  }
  const start = async (title: string, base?: string) => {
    const task = s.tasks.create({
      title,
      agentId: 'agent',
      repositoryId: 'repo',
      execution: 'worktree',
      objective: 'Work on the stack',
    })
    s.store.updateTask(task.id, (t) => ({
      ...t,
      worktreeBaseBranch: base,
      worktreeFromOrigin: false,
    }))
    const cwd = await s.checkouts.directory(task.id)
    cleanups.push(() => rm(cwd, { recursive: true, force: true }))
    await writeFile(join(cwd, `${title}.txt`), 'task work\n')
    await git(cwd, 'add', '.')
    await git(cwd, 'commit', '-qm', 'Task work')
    return { id: task.id, cwd }
  }

  // An explicit stacked base, and the folder's current branch chosen by default.
  const chosen = await start('chosen', 'refs/heads/feature/base')
  const current = await start('current')
  const post = (path: string, input: object) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  await writeFile(join(chosen.cwd, 'chosen.txt'), 'local work at list time\n')
  const listed = await post('scm/branch-changes', {
    repositoryId: 'repo',
    taskId: chosen.id,
    includeWorking: true,
    metadataOnly: true,
  })
  const metadata = decode(responses.branchDiff, await listed.json())
  expect(metadata.files).toEqual([
    expect.objectContaining({
      path: 'chosen.txt',
      before: '',
      after: '',
      preview: expect.objectContaining({ kind: 'deferred' }),
    }),
  ])
  expect(metadata.comparison).toEqual(expect.any(String))
  const context = { kind: 'task', taskId: chosen.id, source: 'branch' }
  const review = async () =>
    decode(reviewProgressSchema, await (await post('review/read', { context })).json())
  const mark = (await review()).files[0]!
  expect(mark.sourceRevision).toBe(metadata.files[0]?.comparisonRevision)
  expect(
    (
      await post('review/set', {
        context,
        path: mark.path,
        fingerprint: mark.fingerprint,
        version: mark.version,
        viewed: true,
      })
    ).status,
  ).toBe(200)
  expect((await review()).files[0]).toMatchObject({ viewed: true, fingerprint: mark.fingerprint })
  await writeFile(join(chosen.cwd, 'chosen.txt'), 'newer local work\n')
  const savedComparison = { branchComparison: metadata.comparison, path: 'chosen.txt' }
  expect(
    await (await post('tasks/file/preview', { ...savedComparison, id: chosen.id })).json(),
  ).toMatchObject({ after: { text: 'local work at list time\n' } })
  expect((await post('tasks/file/preview', { ...savedComparison, id: current.id })).status).toBe(
    409,
  )
  expect(
    (await post('tasks/file/preview', { ...savedComparison, id: chosen.id, path: 'base.txt' }))
      .status,
  ).toBe(404)
  expect((await review()).files[0]).toMatchObject({ viewed: false, changedSinceViewed: true })
  await writeFile(join(chosen.cwd, 'chosen.txt'), 'task work\n')
  const branch = s.store.taskSummary(current.id).checkoutBranch
  expect(s.store.taskSummary(current.id).worktreeBase).toEqual({
    branch,
    ref: 'refs/heads/feature/base',
    commit: baseCommit,
  })
  // Switching the project folder afterwards must not change either task's base.
  await git(f.directory, 'checkout', '--quiet', 'main')
  for (const task of [chosen, current])
    expect(await branchChanges(task.id)).toEqual({
      base: 'refs/heads/feature/base',
      paths: [`${task === chosen ? 'chosen' : 'current'}.txt`],
    })
  await writeFile(join(current.cwd, 'dirty.txt'), 'uncommitted\n')
  expect((await branchChanges(current.id, true)).paths).toEqual(['current.txt', 'dirty.txt'])
  // Branch file previews use the same base: the stacked file is unchanged, not added.
  const preview = await s.tasks.filePreview(current.id, 'base.txt')
  expect(preview.before?.text).toBe('stacked base\n')

  // A deleted base ref falls back to the commit the task branch started from.
  await git(f.directory, 'branch', '-D', 'feature/base')
  expect(await branchChanges(current.id)).toEqual({ base: baseCommit, paths: ['current.txt'] })

  // Older tasks without a recorded base keep their chosen name, else use the default branch.
  await git(f.directory, 'branch', 'feature/base', baseCommit)
  s.store.updateTask(chosen.id, (t) => ({ ...t, worktreeBase: undefined }))
  expect((await branchChanges(chosen.id)).paths).toEqual(['chosen.txt'])
  s.store.updateTask(current.id, (t) => ({ ...t, worktreeBase: undefined }))
  expect(await branchChanges(current.id)).toEqual({
    base: 'refs/heads/main',
    paths: ['base.txt', 'current.txt'],
  })
})

it('never uses the checked-out branch as its own base', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'self-base-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  const git = (...args: string[]) => s.git.command(f.directory, args).then((out) => out.trim())
  // Match Git's default (and CI runners) even on workstations with global fetch.prune = true.
  await git('config', 'fetch.prune', 'false')
  await git('branch', '-M', 'main')
  await git('checkout', '--quiet', '-b', 'task')
  await writeFile(join(f.directory, 'task.txt'), 'task\n')
  await git('add', 'task.txt')
  await git('commit', '-qm', 'Task work')
  const result = await s.git.branchChangesFiles(f.directory, {
    branch: 'task',
    ref: 'refs/heads/task',
  })
  expect(result.base).toBe('refs/heads/main')
  expect(result.files.map((file) => file.path)).toEqual(['task.txt'])
  // A recorded base for another branch is ignored once the folder switches away from it.
  const other = await s.git.branchChangesFiles(f.directory, {
    branch: 'elsewhere',
    ref: 'refs/heads/task',
  })
  expect(other.base).toBe('refs/heads/main')
  // On the default branch itself there is nothing else to compare with.
  await git('checkout', '--quiet', 'main')
  expect((await s.git.branchChangesFiles(f.directory)).files).toEqual([])
})

it('compares a fork started at a source commit with that commit, not the project branch', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'fork-base-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  const git = (cwd: string, ...args: string[]) => s.git.command(cwd, args).then((out) => out.trim())
  await git(f.directory, 'branch', '-M', 'main')
  const parent = s.tasks.create({
    title: 'Parent',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Feature work',
  })
  s.store.updateTask(parent.id, (t) => ({ ...t, worktreeFromOrigin: false }))
  const parentCwd = await s.checkouts.directory(parent.id)
  cleanups.push(() => rm(parentCwd, { recursive: true, force: true }))
  await writeFile(join(parentCwd, 'parent.txt'), 'parent feature\n')
  await git(parentCwd, 'add', 'parent.txt')
  await git(parentCwd, 'commit', '-qm', 'Parent feature')
  const head = await git(parentCwd, 'rev-parse', 'HEAD')
  // Shaped like Tasks.startFork: the source commit, with no chosen base branch.
  const fork = s.tasks.create({
    title: 'Fork: Parent',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'New direction',
  })
  s.store.updateTask(fork.id, (t) => ({
    ...t,
    worktreeFromOrigin: false,
    forkedFrom: { taskId: parent.id, title: 'Parent', head },
  }))
  const cwd = await s.checkouts.directory(fork.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect(await git(cwd, 'rev-parse', 'HEAD')).toBe(head)
  const task = s.store.taskSummary(fork.id)
  expect(task.worktreeBase).toEqual({ branch: task.checkoutBranch, commit: head })
  await writeFile(join(cwd, 'child.txt'), 'child work\n')
  await git(cwd, 'add', 'child.txt')
  await git(cwd, 'commit', '-qm', 'Child work')
  const result = await s.git.branchChangesFiles(cwd, s.checkouts.branchBase(fork.id))
  expect(result.base).toBe(head)
  expect(result.files.map((file) => file.path)).toEqual(['child.txt'])
})

it('shares simultaneous origin fetches and fetches again for a later checkout', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'shared-fetch-test-owner-token-32-characters',
    port: 0,
  })
  cleanups.push(runtime.close)
  const s = runtime.services
  s.store.update(() => f.workspace)
  await s.git.command(f.directory, ['remote', 'add', 'origin', f.directory])
  let fetching!: () => void, resume!: () => void
  const started = new Promise<void>((resolve) => {
    fetching = resolve
  })
  const waiting = new Promise<void>((resolve) => {
    resume = resolve
  })
  const checkout = s.git.checkoutCommand.bind(s.git)
  const calls = vi
    .spyOn(s.git, 'checkoutCommand')
    .mockImplementation(async (cwd, args, ...rest) => {
      if (args[0] === 'fetch') {
        fetching()
        await waiting
      }
      return checkout(cwd, args, ...rest)
    })
  const make = () => {
    const task = s.tasks.create({
      title: 'Parallel checkout',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Work',
      execution: 'worktree',
    })
    return s.checkouts.directory(task.id).then((cwd) => {
      cleanups.push(() => rm(cwd, { recursive: true, force: true }))
      return cwd
    })
  }
  const coordination = vi.spyOn(PendingCheckouts.prototype, 'run')
  const common = await realpath(join(f.directory, '.git'))
  const first = make()
  await started
  const second = make()
  // Both requests must enter fetch coordination before releasing the shared operation.
  await vi.waitFor(() =>
    expect(coordination.mock.calls.filter(([key]) => key === common)).toHaveLength(2),
  )
  resume()
  await Promise.all([first, second])
  expect(calls.mock.calls.filter(([, args]) => args[0] === 'fetch')).toHaveLength(1)
  await make()
  expect(calls.mock.calls.filter(([, args]) => args[0] === 'fetch')).toHaveLength(2)
})

it('uses local refs after a failed fetch without making a second remote default-branch request', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'offline-fetch-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(runtime.close)
  const s = runtime.services
  s.store.update(() => f.workspace)
  await s.git.command(f.directory, ['remote', 'add', 'origin', f.directory])
  const checkout = s.git.checkoutCommand.bind(s.git)
  const calls = vi.spyOn(s.git, 'checkoutCommand').mockImplementation((cwd, args, ...rest) => {
    if (args[0] === 'fetch') return Promise.reject(new Error('Origin is offline'))
    return checkout(cwd, args, ...rest)
  })
  const task = s.tasks.create({
    title: 'Offline origin',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Work',
    execution: 'worktree',
  })
  const cwd = await s.checkouts.directory(task.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toBe('original\n')
  expect(calls.mock.calls.filter(([, args]) => args[0] === 'fetch')).toHaveLength(1)
  expect(calls.mock.calls.some(([, args]) => args[0] === 'remote' && args[1] === 'set-head')).toBe(
    false,
  )
})

it('fetches only the known default branch on origin and falls back if origin renames it', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'targeted-fetch-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(runtime.close)
  const s = runtime.services
  s.store.update(() => f.workspace)
  const git = (...args: string[]) => s.git.command(f.directory, args).then((out) => out.trim())
  // Match Git's default (and CI runners) even on workstations with global fetch.prune = true.
  await git('config', 'fetch.prune', 'false')
  await git('branch', '-M', 'main')

  const origin = join(f.directory, '..', `${f.directory.split('/').pop()}-targeted-origin.git`)
  cleanups.push(() => rm(origin, { recursive: true, force: true }))
  await git('clone', '--quiet', '--bare', f.directory, origin)
  const bare = (...args: string[]) =>
    s.git.command(f.directory, ['--git-dir', origin, ...args]).then((out) => out.trim())
  await bare('config', 'user.name', 'Dovo Test')
  await bare('config', 'user.email', 'test@example.invalid')
  await bare('branch', 'other-branch', 'main')
  await git('remote', 'add', 'origin', origin)

  const createAndResolve = async () => {
    const task = s.tasks.create({
      title: 'Targeted fetch',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Work',
      execution: 'worktree',
    })
    const cwd = await s.checkouts.directory(task.id)
    cleanups.push(() => rm(cwd, { recursive: true, force: true }))
    return (await s.git.command(cwd, ['rev-parse', 'HEAD'])).trim()
  }

  // First checkout discovers refs/remotes/origin/HEAD -> refs/remotes/origin/main.
  await createAndResolve()
  expect(await git('symbolic-ref', 'refs/remotes/origin/HEAD')).toBe('refs/remotes/origin/main')
  expect(await git('for-each-ref', 'refs/remotes/origin/other-branch')).toBe('')

  // Both main and an unrelated branch advance on origin.
  const nextMain = await bare('commit-tree', 'main^{tree}', '-p', 'main', '-m', 'Advance main')
  await bare('update-ref', 'refs/heads/main', nextMain)
  const nextOther = await bare(
    'commit-tree',
    'other-branch^{tree}',
    '-p',
    'other-branch',
    '-m',
    'Advance unrelated branch',
  )
  await bare('update-ref', 'refs/heads/other-branch', nextOther)

  const calls = vi.spyOn(s.git, 'checkoutCommand')
  expect(await createAndResolve()).toBe(nextMain)
  const targetedFetches = calls.mock.calls.filter(([, args]) => args[0] === 'fetch')
  expect(targetedFetches).toHaveLength(1)
  expect(targetedFetches[0]![1]).toEqual([
    'fetch',
    '--quiet',
    '--no-tags',
    'origin',
    '+refs/heads/main:refs/remotes/origin/main',
  ])
  // Unrelated remote branches were not fetched on the critical path.
  expect(await git('for-each-ref', 'refs/remotes/origin/other-branch')).toBe('')

  // Now origin renames its default branch from main -> trunk.
  const trunkCommit = await bare('commit-tree', `${nextMain}^{tree}`, '-p', nextMain, '-m', 'Trunk')
  await bare('update-ref', 'refs/heads/trunk', trunkCommit)
  await bare('symbolic-ref', 'HEAD', 'refs/heads/trunk')
  await bare('update-ref', '-d', 'refs/heads/main')

  calls.mockClear()
  expect(await createAndResolve()).toBe(trunkCommit)
  const renameFetches = calls.mock.calls.filter(([, args]) => args[0] === 'fetch')
  expect(renameFetches).toHaveLength(2)
  expect(renameFetches[0]![1]).toContain('+refs/heads/main:refs/remotes/origin/main')
  expect(renameFetches[1]![1]).toEqual([
    'fetch',
    '--quiet',
    '--no-tags',
    'origin',
    '+refs/heads/trunk:refs/remotes/origin/trunk',
  ])
  expect(
    calls.mock.calls.some(([, args]) => args.join(' ') === 'ls-remote --symref origin HEAD'),
  ).toBe(true)
  expect(await git('for-each-ref', 'refs/remotes/origin/other-branch')).toBe('')
  expect(await git('symbolic-ref', 'refs/remotes/origin/HEAD')).toBe('refs/remotes/origin/trunk')

  // Subsequent checkout targets the newly learned default branch directly.
  calls.mockClear()
  expect(await createAndResolve()).toBe(trunkCommit)
  const afterRenameFetches = calls.mock.calls.filter(([, args]) => args[0] === 'fetch')
  expect(afterRenameFetches).toHaveLength(1)
  expect(afterRenameFetches[0]![1]).toEqual([
    'fetch',
    '--quiet',
    '--no-tags',
    'origin',
    '+refs/heads/trunk:refs/remotes/origin/trunk',
  ])
})

it('skips repeat network origin fetches within freshness TTL, refetches on expiry or invalidation, and never caches failures', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'ttl-fetch-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(runtime.close)
  const s = runtime.services
  s.store.update(() => f.workspace)
  const git = (...args: string[]) => s.git.command(f.directory, args).then((out) => out.trim())
  // Match Git's default (and CI runners) even on workstations with global fetch.prune = true.
  await git('config', 'fetch.prune', 'false')
  await git('branch', '-M', 'main')
  const head = await git('rev-parse', 'HEAD')
  await git('remote', 'add', 'origin', 'git@github.com:example/dovo-studio.git')
  await git('update-ref', 'refs/remotes/origin/main', head)
  await git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')

  let now = 1_000_000
  const checkouts = new TaskCheckout(
    s.store,
    s.git,
    () => 'dovo/',
    undefined,
    () => join(f.directory, 'ttl-worktrees'),
    () => false,
    undefined,
    {
      originFetchFreshnessMs: 20_000,
      now: () => now,
      sshMultiplex: new SshMultiplexer({ platform: 'linux' }),
    },
  )
  cleanups.push(() => checkouts.dispose())
  cleanups.push(() => rm(join(f.directory, 'ttl-worktrees'), { recursive: true, force: true }))

  let failNextFetch = true
  const seenFetchEnvs: Array<NodeJS.ProcessEnv | undefined> = []
  const origCheckout = s.git.checkoutCommand.bind(s.git)
  const calls = vi
    .spyOn(s.git, 'checkoutCommand')
    .mockImplementation(async (cwd, args, signal, env, timeoutMs) => {
      if (args[0] === 'fetch') {
        seenFetchEnvs.push(env)
        if (failNextFetch) throw new Error('Origin is offline')
        return ''
      }
      return origCheckout(cwd, args, signal, env, timeoutMs)
    })

  const runCheckout = async () => {
    const task = s.tasks.create({
      title: 'TTL task',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Work',
      execution: 'worktree',
    })
    const cwd = await checkouts.directory(task.id)
    cleanups.push(() => rm(cwd, { recursive: true, force: true }))
    return cwd
  }

  // 1. Offline fetch fails gracefully and must NOT poison freshness cache.
  await runCheckout()
  expect(calls.mock.calls.filter(([, args]) => args[0] === 'fetch')).toHaveLength(1)

  // 2. Immediate retry succeeds (still same timestamp) and configures POSIX SSH multiplexing.
  failNextFetch = false
  await runCheckout()
  expect(calls.mock.calls.filter(([, args]) => args[0] === 'fetch')).toHaveLength(2)
  expect(seenFetchEnvs[1]?.GIT_SSH_COMMAND).toContain('ControlMaster=auto')
  expect(seenFetchEnvs[1]?.GIT_SSH_COMMAND).toContain('ControlPath=')

  // 3. Within the 20s freshness TTL -> 0 network fetches.
  now += 10_000
  await runCheckout()
  expect(calls.mock.calls.filter(([, args]) => args[0] === 'fetch')).toHaveLength(2)

  // 4. Explicit invalidation (e.g. after push or PR merge) forces the next checkout to fetch.
  await checkouts.invalidateOriginFreshness(f.directory)
  await runCheckout()
  expect(calls.mock.calls.filter(([, args]) => args[0] === 'fetch')).toHaveLength(3)

  // 5. Advancing past the 20s TTL expires freshness and triggers a new fetch.
  now += 25_000
  await runCheckout()
  expect(calls.mock.calls.filter(([, args]) => args[0] === 'fetch')).toHaveLength(4)
})

it('pre-fetches origin during draft warm so worktree creation hits O(1) standby claim at origin HEAD', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const ownerToken = 'draft-warm-origin-owner-token-at-least-32-characters'
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken,
    port: 0,
  })
  cleanups.push(runtime.close)
  const s = runtime.services
  s.store.update(() => f.workspace)
  s.preferences.save({ worktreesRoot: join(f.directory, 'warm-worktrees') })
  cleanups.push(() => rm(join(f.directory, 'warm-worktrees'), { recursive: true, force: true }))

  const git = (...args: string[]) => s.git.command(f.directory, args).then((out) => out.trim())
  // Match Git's default (and CI runners) even on workstations with global fetch.prune = true.
  await git('config', 'fetch.prune', 'false')
  await git('branch', '-M', 'main')
  const origin = join(f.directory, '..', `${f.directory.split('/').pop()}-warm-origin.git`)
  cleanups.push(() => rm(origin, { recursive: true, force: true }))
  await git('clone', '--quiet', '--bare', f.directory, origin)
  const bare = (...args: string[]) =>
    s.git.command(f.directory, ['--git-dir', origin, ...args]).then((out) => out.trim())
  await bare('config', 'user.name', 'Dovo Test')
  await bare('config', 'user.email', 'test@example.invalid')
  const remoteCommit = await bare(
    'commit-tree',
    'main^{tree}',
    '-p',
    'main',
    '-m',
    'Newer commit on origin',
  )
  await bare('update-ref', 'refs/heads/main', remoteCommit)
  await git('remote', 'add', 'origin', origin)

  const common = (await git('rev-parse', '--path-format=absolute', '--git-common-dir')).trim()
  const draftId = 'draft-warm-task-1'
  const draftTask = {
    id: draftId,
    title: 'New thread',
    repositoryId: 'repo',
    agentId: 'agent',
    execution: 'worktree' as const,
    worktreeFromOrigin: true,
    status: 'draft' as const,
    createdAt: new Date().toISOString(),
    messages: [],
    files: [],
    draft: 'Help me optimize fetch',
    example: false,
  }
  const patchResponse = await fetch(`http://127.0.0.1:${runtime.port}/api/workspace`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      collection: 'tasks',
      id: draftId,
      create: draftTask,
      changes: {},
    }),
  })
  expect(patchResponse.status).toBe(200)

  // Background pre-warm fetches origin and creates the standby worktree at origin's newest commit.
  await vi.waitFor(() => expect(s.checkouts.standby.has(common)).toBe(true), { timeout: 10000 })

  const calls = vi.spyOn(s.git, 'checkoutCommand')
  // Transition draft to sent (simulating Send) and resolve its worktree.
  const fullDraft = s.store.task(draftId)
  s.store.update((w) => ({
    ...w,
    tasks: w.tasks.map((item) =>
      item.id === draftId
        ? {
            ...fullDraft,
            messages: [{ id: 'msg-1', role: 'user', text: 'Help me optimize fetch' }],
          }
        : item,
    ),
  }))
  const cwd = await s.checkouts.directory(draftId)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect((await s.git.command(cwd, ['rev-parse', 'HEAD'])).trim()).toBe(remoteCommit)
  // Standby was warmed at the exact fetched origin commit -> O(1) branch + symbolic-ref attach (no full checkout).
  expect(
    calls.mock.calls.some(([, args]) => args[0] === 'branch' && args[1] === '--no-track'),
  ).toBe(true)
  expect(calls.mock.calls.some(([, args]) => args[0] === 'checkout')).toBe(false)
})

it('joins an in-flight draft pre-fetch when a worktree checkout starts before pre-fetch completes', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'join-prefetch-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(runtime.close)
  const s = runtime.services
  s.store.update(() => f.workspace)
  await s.git.command(f.directory, ['remote', 'add', 'origin', f.directory])

  let fetchStarted!: () => void
  let releaseFetch!: () => void
  const started = new Promise<void>((resolve) => {
    fetchStarted = resolve
  })
  const waiting = new Promise<void>((resolve) => {
    releaseFetch = resolve
  })
  cleanups.push(async () => releaseFetch())
  const origCheckout = s.git.checkoutCommand.bind(s.git)
  const calls = vi
    .spyOn(s.git, 'checkoutCommand')
    .mockImplementation(async (cwd, args, ...rest) => {
      if (args[0] === 'fetch') {
        fetchStarted()
        await waiting
      }
      return origCheckout(cwd, args, ...rest)
    })

  // Creating an empty draft kicks off background origin pre-fetch.
  const draft = s.tasks.create({
    title: 'Draft join test',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
    execution: 'worktree',
  })
  await started

  // User hits Send while background pre-fetch is still in flight -> joins the same fetch.
  const fullDraft = s.store.task(draft.id)
  s.store.update((w) => ({
    ...w,
    tasks: w.tasks.map((item) =>
      item.id === draft.id
        ? {
            ...fullDraft,
            messages: [{ id: 'msg-1', role: 'user', text: 'Go' }],
          }
        : item,
    ),
  }))
  const common = await realpath(join(f.directory, '.git'))
  const coordination = vi.spyOn(PendingCheckouts.prototype, 'run')
  const resolving = s.checkouts.directory(draft.id)
  await vi.waitFor(() =>
    expect(coordination.mock.calls.filter(([key]) => key === common)).toHaveLength(1),
  )
  releaseFetch()
  const cwd = await resolving
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect(calls.mock.calls.filter(([, args]) => args[0] === 'fetch')).toHaveLength(1)
})

it.each([
  { name: 'reuses cloned dependencies for the same lockfile', installedFrom: 'same', runs: false },
  { name: 'installs when the clone predates the lockfile', installedFrom: 'older', runs: true },
])('$name', async ({ installedFrom, runs }) => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'lockfile-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  // The project already moved to the new lockfile, so comparing with it now would hide the drift.
  await writeFile(join(f.directory, 'pnpm-lock.yaml'), 'new lockfile\n')
  await s.git.command(f.directory, ['add', 'pnpm-lock.yaml'])
  await s.git.command(f.directory, ['commit', '-m', 'Update dependencies'])
  const current = await lockfileHashes(f.directory)
  vi.spyOn(s.git, 'takeClonedWorktreeCaches').mockReturnValue({
    cloned: ['node_modules'],
    lockfiles: installedFrom === 'same' ? current : { 'pnpm-lock.yaml': 'hash at clone time' },
  })
  const setup = vi.spyOn(s.git, 'setupWorktree').mockResolvedValue('')
  const task = s.tasks.create({
    title: 'Claimed standby',
    repositoryId: 'repo',
    agentId: 'agent',
    execution: 'worktree',
    objective: 'Start',
  })
  s.store.updateTask(task.id, (value) => ({ ...value, setupCommand: 'pnpm install' }))
  const cwd = await s.checkouts.directory(task.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  expect(setup).toHaveBeenCalledTimes(runs ? 1 : 0)
  expect(s.store.task(task.id).worktreeSetupComplete).toBe(true)
})
