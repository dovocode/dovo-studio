import { afterEach, expect, it, vi } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { defaultTaskHarness } from '@dovo/protocol'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { startRuntime } from '../../index'
import { fixture } from '../../testing/fixture'
import { deferred } from '../../testing/integration'
import { listWorktreesEffect, removeWorktreeEffect, worktreeChoicesEffect } from './worktrees'
import { Housekeeping } from '../../agents/tasks/housekeeping'
import { runClientEffect } from '@dovo/client-runtime'
import { handoffTask } from '../tasks/task-handoff'
import { GitService } from './git'
import { TaskCheckout } from '../tasks/task-checkout'
import { patchWorkspace } from '../../http/endpoints/workspace-patch'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

it('uses configured locations for new tasks while retaining and protecting old checkouts across restarts', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const roots = await mkdtemp(join(tmpdir(), 'dovo-root-test-'))
  cleanups.push(() => rm(roots, { recursive: true, force: true }))
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'root-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  s.preferences.save({ worktreesRoot: join(roots, 'first') })
  const first = s.tasks.create({
    title: 'First',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Work',
  })
  const directory = await s.checkouts.directory(first.id)
  expect(directory.startsWith(join(roots, 'first'))).toBe(true)
  s.preferences.save({ worktreesRoot: join(roots, 'second') })
  const restarted = new TaskCheckout(
    s.store,
    s.git,
    () => 'dovo/',
    undefined,
    () => s.preferences.worktreesRoot(),
  )
  expect(await restarted.directory(first.id)).toBe(directory)
  expect((await runClientEffect(listWorktreesEffect(s))).worktrees).toContainEqual(
    expect.objectContaining({ path: directory, state: 'active' }),
  )
  await expect(runClientEffect(removeWorktreeEffect(s, directory))).rejects.toThrow('active task')
  const second = s.tasks.create({
    title: 'Second',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Work',
  })
  expect((await restarted.directory(second.id)).startsWith(join(roots, 'second'))).toBe(true)
  const sibling = join(roots, 'second-external', 'checkout')
  await s.git.command(f.directory, ['worktree', 'add', '-b', 'unrelated', sibling])
  expect(
    (await runClientEffect(listWorktreesEffect(s))).worktrees.some(
      (entry) => entry.path === sibling,
    ),
  ).toBe(false)
  await expect(runClientEffect(removeWorktreeEffect(s, sibling))).rejects.toThrow(
    'no longer listed',
  )
})

it('lists task worktrees and removes only clean ones whose task is archived, keeping the branch', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'worktree-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  const task = s.tasks.create({
    title: 'Cleanup candidate',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Try cleanup',
  })
  const cwd = await s.checkouts.directory(task.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  const list = () => runClientEffect(listWorktreesEffect(s))
  const remove = () => runClientEffect(removeWorktreeEffect(s, cwd))
  const entry = async () => (await list()).worktrees.find((item) => item.taskId === task.id)

  expect(await entry()).toMatchObject({
    state: 'active',
    dirty: false,
    taskTitle: 'Cleanup candidate',
  })
  await expect(remove()).rejects.toThrow('active task')

  s.store.updateTask(task.id, (current) => ({ ...current, archivedAt: new Date().toISOString() }))
  await writeFile(join(cwd, 'unsaved.txt'), 'work in progress\n')
  expect(await entry()).toMatchObject({ state: 'archived', dirty: true })
  await expect(remove()).rejects.toThrow('uncommitted changes')

  await rm(join(cwd, 'unsaved.txt'))
  await s.git.command(cwd, ['branch', '-m', 'custom-feature'])
  await s.git.command(cwd, ['commit', '--allow-empty', '-m', 'Feature commit'])
  const sha = await s.git.command(cwd, ['rev-parse', 'HEAD'])
  const branch = (await entry())?.branch
  await remove()
  expect(existsSync(cwd)).toBe(false)
  expect(await entry()).toBeUndefined()
  // The branch survives, so no commits are lost.
  expect((await s.git.command(f.directory, ['branch', '--list', branch ?? ''])).trim()).not.toBe('')

  // Restoring the task reattaches its kept branch, even after a rename.
  s.store.updateTask(task.id, (current) => ({
    ...current,
    archivedAt: undefined,
    title: 'Renamed later',
  }))
  const restored = await s.checkouts.directory(task.id)
  cleanups.push(() => rm(restored, { recursive: true, force: true }))
  expect((await s.git.command(restored, ['branch', '--show-current'])).trim()).toBe(branch)
  expect(await s.git.command(restored, ['rev-parse', 'HEAD'])).toBe(sha)
})

it('reuses a selected worktree and protects it while another task uses it', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'shared-worktree-test-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  const owner = s.tasks.create({
    title: 'Owner',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Own',
  })
  const cwd = await s.checkouts.directory(owner.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  await writeFile(join(cwd, 'unsaved.txt'), 'keep me\n')
  const guest = s.tasks.create({
    title: 'Guest',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Use existing',
  })
  s.store.updateTask(guest.id, (task) => ({
    ...task,
    existingWorktreePath: cwd,
    worktreeSetupComplete: true,
  }))
  expect(await s.checkouts.directory(guest.id)).toBe(cwd)
  expect(
    (await listWorktreesEffect(s).pipe((effect) => runClientEffect(effect))).worktrees.find(
      (item) => item.path === cwd,
    )?.state,
  ).toBe('active')
  s.store.updateTask(owner.id, (task) => ({ ...task, archivedAt: new Date().toISOString() }))
  await expect(runClientEffect(removeWorktreeEffect(s, cwd))).rejects.toThrow('active task')
  await expect(handoffTask(s, owner.id, 'main')).rejects.toMatchObject({
    message: expect.stringContaining(guest.title),
    blockingTaskId: guest.id,
  })
  const external = join(dirname(f.directory), `external-${owner.id}`)
  await s.git.command(f.directory, ['worktree', 'add', '-b', `external-${owner.id}`, external])
  cleanups.push(async () => {
    await s.git.command(f.directory, ['worktree', 'remove', '--force', external])
  })
  const choices = await runClientEffect(worktreeChoicesEffect(s, 'repo'))
  expect(choices.worktrees.map((item) => item.path)).toContain((await s.git.inspect(external)).path)
  expect(choices.worktrees.map((item) => item.path)).toContain(cwd)
  expect(choices.worktrees.map((item) => item.path)).not.toContain(f.directory)
})

it('housekeeping removes clean archived worktrees only when the setting is on', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'worktree-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  const create = async (title: string) => {
    const task = s.tasks.create({
      title,
      agentId: 'agent',
      repositoryId: 'repo',
      execution: 'worktree',
      objective: title,
    })
    const cwd = await s.checkouts.directory(task.id)
    cleanups.push(() => rm(cwd, { recursive: true, force: true }))
    s.store.updateTask(task.id, (current) => ({ ...current, archivedAt: new Date().toISOString() }))
    return cwd
  }
  const clean = await create('Clean archived')
  const dirty = await create('Dirty archived')
  await writeFile(join(dirty, 'unsaved.txt'), 'keep me\n')
  const housekeeping = new Housekeeping(s)

  expect(await housekeeping.removeArchivedWorktrees()).toEqual([])
  expect(existsSync(clean)).toBe(true)

  s.preferences.save({ removeArchivedWorktrees: true })
  expect(await housekeeping.removeArchivedWorktrees()).toEqual([clean])
  expect(existsSync(clean)).toBe(false)
  expect(existsSync(join(dirty, 'unsaved.txt'))).toBe(true)
})

async function archivedWorktree() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const token = 'worktree-restore-owner-token-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  const task = s.tasks.create({
    title: 'Restore during cleanup',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Keep the checkout on restore',
  })
  const cwd = await s.checkouts.directory(task.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  s.store.updateTask(task.id, (current) => ({
    ...current,
    archived: true,
    archivedAt: new Date().toISOString(),
  }))
  s.preferences.save({ removeArchivedWorktrees: true })
  const restorePatch = () =>
    patchWorkspace(
      s,
      {
        collection: 'tasks',
        id: task.id,
        changes: { archived: { before: true, after: false } },
      },
      'fixture',
    )
  const restore = () =>
    fetch(`http://127.0.0.1:${runtime.port}/api/tasks/lifecycle`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: task.id, action: 'restore' }),
    })
  const open = (requestId: string, workingDirectory?: string) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/terminals/workspace`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(workingDirectory
          ? { workingDirectory }
          : { repositoryId: 'repo', existingWorktreePath: cwd }),
        requestId,
      }),
    })
  return { s, task, cwd, restore, restorePatch, open, housekeeping: new Housekeeping(s) }
}

it('keeps a worktree when the source thread is restored before automatic removal', async () => {
  const { s, task, cwd, restorePatch, housekeeping } = await archivedWorktree()
  let inspections = 0
  let restoring: ReturnType<typeof restorePatch> | undefined
  vi.spyOn(s.terminals, 'list').mockImplementation(() => {
    // Sweep listing, removal listing, early check, then the final shell check.
    if (++inspections === 4) restoring = restorePatch()
    return []
  })
  expect(await housekeeping.removeArchivedWorktrees()).toEqual([])
  expect(restoring).toBeDefined()
  await restoring
  expect(s.store.taskSummary(task.id).archivedAt).toBeUndefined()
  expect(existsSync(cwd)).toBe(true)
})

it.each([{ gitFails: false }, { gitFails: true }])(
  'blocks restore only while automatic worktree removal runs (Git fails: $gitFails)',
  async ({ gitFails }) => {
    const { s, task, cwd, restore, restorePatch, housekeeping } = await archivedWorktree()
    const entered = deferred<void>()
    const release = deferred<void>()
    const command = s.git.command.bind(s.git)
    vi.spyOn(s.git, 'command').mockImplementation(async (path, args, ...options) => {
      if (args[0] === 'worktree' && args[1] === 'remove' && args[2] === cwd) {
        entered.resolve()
        await release.promise
        if (gitFails) throw new Error('Git kept the worktree')
      }
      return command(path, args, ...options)
    })
    const cleanup = housekeeping.removeArchivedWorktrees()
    try {
      await entered.promise
      expect((await restore()).status).toBe(409)
      await expect(restorePatch()).rejects.toThrow('being archived or deleted')
    } finally {
      release.resolve()
      await cleanup
    }
    expect(await cleanup).toEqual(gitFails ? [] : [cwd])
    expect(existsSync(cwd)).toBe(gitFails)
    expect((await restore()).status).toBe(200)
    expect(await s.checkouts.directory(task.id)).toBe(cwd)
    expect(existsSync(cwd)).toBe(true)
  },
)

it.each(['removes', 'keeps'] as const)(
  'excludes terminal startup during worktree removal when Git %s the checkout',
  async (outcome) => {
    const { s, cwd, open, housekeeping } = await archivedWorktree()
    const entered = deferred<void>()
    const release = deferred<void>()
    const command = s.git.command.bind(s.git)
    let removals = 0
    const nested = join(cwd, 'nested')
    await mkdir(nested)
    vi.spyOn(s.git, 'command').mockImplementation(async (directory, args, ...options) => {
      if (args[0] === 'worktree' && args[1] === 'remove' && args[2] === cwd) {
        removals++
        entered.resolve()
        await release.promise
        if (outcome === 'keeps') throw new Error('Git kept the worktree')
      }
      return command(directory, args, ...options)
    })
    const cleanup = housekeeping.removeArchivedWorktrees()
    const requestId = randomUUID()
    try {
      await entered.promise
      expect((await open(requestId)).status).toBe(409)
      expect((await open(randomUUID(), nested)).status).toBe(409)
      expect(s.terminals.list()).toEqual([])
    } finally {
      release.resolve()
      await cleanup
    }
    const kept = outcome === 'keeps'
    expect(await cleanup).toEqual(kept ? [] : [cwd])
    expect(existsSync(cwd)).toBe(kept)
    const retried = kept ? await open(requestId) : undefined
    expect(retried?.status).toBe(kept ? 200 : undefined)
    expect(await housekeeping.removeArchivedWorktrees()).toEqual([])
    expect(removals).toBe(1)
    expect(s.terminals.list()).toMatchObject(kept ? [{ directory: cwd, exited: false }] : [])
  },
)

it('serializes harness checkpoints with thread and standalone terminals on the checkout', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const ownerToken = 'worktree-harness-checkpoint-token-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  const { id } = s.tasks.create({
    title: 'Switch harness',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'main',
    objective: 'Keep the checkpoint closed',
  })
  s.store.updateTask(id, (task) => ({ ...task, status: 'review' }))
  const post = (path: string, input: unknown) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  const input = { id, harness: defaultTaskHarness('claude'), requestId: randomUUID(), stop: false }
  const nested = join(f.directory, 'terminal-directory')
  await mkdir(nested)
  const opened = await post('terminals/workspace', {
    workingDirectory: nested,
    requestId: randomUUID(),
  })
  expect(opened.status).toBe(200)
  const { id: terminalId } = await opened.json()
  const blocked = await post('tasks/continue-harness', input)
  expect(blocked.status).toBe(409)
  expect(await blocked.json()).toMatchObject({
    error: 'Close the terminals using this checkout before continuing elsewhere.',
  })
  expect(s.store.taskSummary(id).harnessHandoff).toBeUndefined()
  expect((await post('terminals/close', { id: terminalId })).status).toBe(200)

  const entered = deferred<void>()
  const release = deferred<void>()
  const snapshot = s.git.snapshot.bind(s.git)
  vi.spyOn(s.git, 'snapshot').mockImplementation(async (cwd, ref, ...args) => {
    if (ref.startsWith('refs/dovo/handoffs/')) {
      entered.resolve()
      await release.promise
    }
    return snapshot(cwd, ref, ...args)
  })
  const handoff = post('tasks/continue-harness', input)
  const standalone = { workingDirectory: nested, requestId: randomUUID() }
  try {
    expect(
      await Promise.race([
        entered.promise.then(() => 'checkpoint'),
        handoff.then(() => 'early reply'),
      ]),
    ).toBe('checkpoint')
    expect((await post('terminals', { taskId: id })).status).toBe(409)
    expect((await post('terminals/ensure', { taskId: id })).status).toBe(409)
    expect((await post('terminals/workspace', standalone)).status).toBe(409)
    expect(s.terminals.list()).toEqual([])
  } finally {
    release.resolve()
    await handoff
  }
  expect((await handoff).status).toBe(200)
  expect((await post('terminals', { taskId: id })).status).toBe(200)
  expect((await post('terminals/workspace', standalone)).status).toBe(200)
})

it('protects a standalone terminal worktree while its shell runs, then allows safe orphan removal', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const roots = await mkdtemp(join(tmpdir(), 'dovo-terminal-worktree-'))
  cleanups.push(() => rm(roots, { recursive: true, force: true }))
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'terminal-worktree-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const base = runtime.services
  base.store.update(() => f.workspace)
  base.preferences.save({ worktreesRoot: roots })
  const common = (
    await base.git.command(f.directory, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  ).trim()
  // What the standalone terminal backend records: a managed worktree with no task owner.
  const created = join(roots, 'repo', 'terminal-checkout')
  await base.git.command(f.directory, ['worktree', 'add', '-b', 'dovo/terminal-checkout', created])
  base.store.rememberWorktree(common, created)
  const external = join(roots, 'external', 'checkout')
  await base.git.command(f.directory, ['worktree', 'add', '-b', 'external-work', external])
  await mkdir(join(created, 'src'))
  await mkdir(join(external, 'src'))
  let calls = 0
  let liveFrom = 1
  let exited = false
  // Settled and snoozed shells keep running, so they still hold the checkout.
  const shells = () => [
    {
      title: 'Terminal 3',
      exited,
      directory: join(created, 'src'),
      settledAt: '2026-11-03T00:00:00.000Z',
      snoozedUntil: '2099-01-01T00:00:00.000Z',
    },
    { title: 'External shell', exited: false, directory: external },
  ]
  const s = {
    ...base,
    terminals: { list: () => (++calls >= liveFrom ? shells() : []) },
  }
  const listed = async () => {
    const { worktrees } = await runClientEffect(listWorktreesEffect(s))
    return {
      created: worktrees.find((item) => item.path.endsWith(join('repo', 'terminal-checkout'))),
      external: worktrees.find((item) => item.path.endsWith(join('external', 'checkout'))),
    }
  }
  const path = (await listed()).created?.path ?? created

  expect((await listed()).created).toMatchObject({
    state: 'active',
    taskTitle: 'Terminal 3',
    threadIds: [],
    dirty: false,
  })
  expect((await listed()).created?.taskId).toBeUndefined()
  // Unremembered external worktrees stay unowned even while a shell uses them.
  expect((await listed()).external).toBeUndefined()
  await expect(runClientEffect(removeWorktreeEffect(s, external))).rejects.toThrow(
    'no longer listed',
  )

  await writeFile(join(created, 'notes.txt'), 'unsaved terminal work\n')
  for (const orphanOnly of [false, true])
    await expect(runClientEffect(removeWorktreeEffect(s, path, orphanOnly))).rejects.toThrow(
      'open in Terminal 3',
    )
  expect(await readFile(join(created, 'notes.txt'), 'utf8')).toBe('unsaved terminal work\n')

  // A shell that opens while Git inspects the checkout is caught right before removal.
  await rm(join(created, 'notes.txt'))
  calls = 0
  liveFrom = 3
  await expect(runClientEffect(removeWorktreeEffect(s, path))).rejects.toThrow('open in Terminal 3')
  expect(existsSync(created)).toBe(true)

  // Once the shell has exited the checkout is an ordinary orphan: dirty work is still refused.
  liveFrom = 1
  exited = true
  await writeFile(join(created, 'notes.txt'), 'still unsaved\n')
  expect((await listed()).created).toMatchObject({ state: 'missing', dirty: true })
  expect((await listed()).created?.taskTitle).toBeUndefined()
  await expect(runClientEffect(removeWorktreeEffect(s, path))).rejects.toThrow(
    'uncommitted changes',
  )
  expect(await readFile(join(created, 'notes.txt'), 'utf8')).toBe('still unsaved\n')
  await rm(join(created, 'notes.txt'))
  await runClientEffect(removeWorktreeEffect(s, path, true))
  expect(existsSync(created)).toBe(false)
  expect(base.store.managedWorktrees(common)).not.toContain(path)
  expect(
    (await base.git.command(f.directory, ['branch', '--list', 'dovo/terminal-checkout'])).trim(),
  ).not.toBe('')
  expect(existsSync(external)).toBe(true)
})

for (const flag of ['--assume-unchanged', '--skip-worktree'])
  it(`preserves tracked edits hidden by ${flag} in choices, removal and housekeeping`, async () => {
    const f = await fixture()
    cleanups.push(f.cleanup)
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: 'hidden-edit-test-owner-token-at-least-32-characters',
      port: 0,
    })
    cleanups.push(() => runtime.close())
    const s = runtime.services
    s.store.update(() => f.workspace)
    const task = s.tasks.create({
      title: 'Hidden edit',
      agentId: 'agent',
      repositoryId: 'repo',
      execution: 'worktree',
      objective: 'Keep edits',
    })
    const cwd = await s.checkouts.directory(task.id)
    cleanups.push(() => rm(cwd, { recursive: true, force: true }))
    s.store.updateTask(task.id, (current) => ({ ...current, archivedAt: new Date().toISOString() }))
    await s.git.command(cwd, ['update-index', flag, 'hello.txt'])
    const flags = await s.git.command(cwd, ['ls-files', '-v'])
    await writeFile(join(cwd, 'hello.txt'), 'hidden work\n')
    expect((await s.git.command(cwd, ['status', '--porcelain'])).trim()).toBe('')
    expect(
      (await runClientEffect(listWorktreesEffect(s))).worktrees.find((item) => item.path === cwd)
        ?.dirty,
    ).toBe(true)
    expect(
      (await runClientEffect(worktreeChoicesEffect(s, 'repo'))).worktrees.find(
        (item) => item.path === cwd,
      )?.dirty,
    ).toBe(true)
    await expect(runClientEffect(removeWorktreeEffect(s, cwd))).rejects.toThrow(
      'uncommitted changes',
    )
    s.preferences.save({ removeArchivedWorktrees: true })
    expect(await new Housekeeping(s).removeArchivedWorktrees()).toEqual([])
    expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toBe('hidden work\n')
    expect(await s.git.command(cwd, ['ls-files', '-v'])).toBe(flags)
    await writeFile(join(cwd, 'hello.txt'), 'original\n')
    await runClientEffect(removeWorktreeEffect(s, cwd))
    expect(existsSync(cwd)).toBe(false)
  })

it('rechecks hidden edits after listing and before removing a worktree', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'hidden-race-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  const task = s.tasks.create({
    title: 'Changes during inspection',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Keep edits',
  })
  const cwd = await s.checkouts.directory(task.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  s.store.updateTask(task.id, (current) => ({ ...current, archivedAt: new Date().toISOString() }))
  await s.git.command(cwd, ['update-index', '--assume-unchanged', 'hello.txt'])
  const inspect = s.git.inspect.bind(s.git)
  let inspections = 0
  vi.spyOn(s.git, 'inspect').mockImplementation(async (...args) => {
    const result = await inspect(...args)
    if (++inspections === 2) await writeFile(join(cwd, 'hello.txt'), 'changed during inspection\n')
    return result
  })
  await expect(runClientEffect(removeWorktreeEffect(s, cwd))).rejects.toThrow('uncommitted changes')
  expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toBe('changed during inspection\n')
})

it('creates sparse worktrees from repository patterns without changing the main checkout and can disable sparsity', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  await mkdir(join(f.directory, 'keep'))
  await mkdir(join(f.directory, 'omit'))
  await writeFile(join(f.directory, 'keep', 'selected.txt'), 'selected\n')
  await writeFile(join(f.directory, 'omit', 'hidden.txt'), 'hidden\n')
  await writeFile(join(f.directory, '.worktreesparse'), '/keep/\n/.worktreesparse\n')
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'sparse-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  await s.git.command(f.directory, ['add', '.'])
  await s.git.command(f.directory, ['commit', '-qm', 'Sparse fixture'])
  const task = s.tasks.create({
    title: 'Sparse',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Work',
  })
  const cwd = await s.checkouts.directory(task.id)
  expect(await readFile(join(cwd, 'keep', 'selected.txt'), 'utf8')).toBe('selected\n')
  expect(existsSync(join(cwd, 'omit', 'hidden.txt'))).toBe(false)
  expect(await readFile(join(f.directory, 'omit', 'hidden.txt'), 'utf8')).toBe('hidden\n')
  expect((await s.git.command(f.directory, ['status', '--porcelain'])).trim()).toBe('')
  await s.git.command(cwd, ['sparse-checkout', 'disable'])
  expect(await readFile(join(cwd, 'omit', 'hidden.txt'), 'utf8')).toBe('hidden\n')
})

it('uses the target branch sparse patterns when the source checkout has other rules', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  const root = f.directory
  const container = await mkdtemp(join(tmpdir(), 'dovo-branch-sparse-'))
  cleanups.push(() => rm(container, { recursive: true, force: true }))
  const target = join(container, 'checkout')
  const sourceBranch = (await git.command(root, ['branch', '--show-current'])).trim()
  await writeFile(join(root, 'source.txt'), 'source')
  await writeFile(join(root, 'target.txt'), 'target')
  await writeFile(join(root, '.worktreesparse'), '/source.txt\n')
  await git.command(root, ['add', '.'])
  await git.command(root, ['commit', '-qm', 'Add source patterns'])
  await git.command(root, ['switch', '-c', 'target-patterns'])
  await writeFile(join(root, '.worktreesparse'), '/target.txt\n')
  await git.command(root, ['commit', '-qam', 'Select target file'])
  await git.command(root, ['switch', sourceBranch])

  await git.addWorktree(root, target, [target, 'target-patterns'])

  expect(await readFile(join(target, 'target.txt'), 'utf8')).toBe('target')
  expect(existsSync(join(target, 'source.txt'))).toBe(false)
  expect(existsSync(join(root, 'target.txt'))).toBe(true)
})

it('refuses to remove a detached worktree whose commits no branch contains', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'detached-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  s.preferences.save({ removeArchivedWorktrees: true })
  const task = s.tasks.create({
    title: 'Detached work',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'worktree',
    objective: 'Commit without a branch',
  })
  const cwd = await s.checkouts.directory(task.id)
  cleanups.push(() => rm(cwd, { recursive: true, force: true }))
  await s.git.command(cwd, ['checkout', '--detach'])
  await s.git.command(cwd, ['commit', '--allow-empty', '-m', 'Only on detached HEAD'])
  const commit = (await s.git.command(cwd, ['rev-parse', 'HEAD'])).trim()
  s.store.updateTask(task.id, (current) => ({ ...current, archivedAt: new Date().toISOString() }))

  await expect(runClientEffect(removeWorktreeEffect(s, cwd))).rejects.toThrow('detached HEAD')
  expect(await new Housekeeping(s).removeArchivedWorktrees()).toEqual([])
  expect(existsSync(cwd)).toBe(true)

  await s.git.command(f.directory, ['branch', 'rescued', commit])
  const removed = vi.spyOn(s.activity, 'add')
  expect(await new Housekeeping(s).removeArchivedWorktrees()).toEqual([cwd])
  expect(removed).toHaveBeenCalledWith(
    'task',
    task.id,
    "Removed the archived task's worktree; its commits are on another branch",
  )
})
