import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vite-plus/test'
import { runGitContextTool } from '../../agent-tools/mcp-efficiency-tools.js'
import { startRuntime } from '../../index.js'
import { fixture } from '../../testing/fixture.js'
import { refreshTaskChanges } from '../git/task-changes.js'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})
const ownerToken = 'worktree-compare-owner-token-at-least-32-characters'

async function setup() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const worktreesRoot = join(f.directory, '..', `${Date.now()}-compare-worktrees`)
  cleanups.push(() => rm(worktreesRoot, { recursive: true, force: true }))
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.preferences.save({ worktreesRoot })
  s.store.update(() => f.workspace)
  const thread = async (title: string) => {
    const task = s.tasks.create({
      title,
      agentId: 'agent',
      repositoryId: 'repo',
      execution: 'worktree',
      objective: title,
    })
    return { id: task.id, directory: await s.checkouts.directory(task.id) }
  }
  const left = await thread('Left')
  const right = await thread('Right')
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    expect(response.status).toBe(200)
    return response.json()
  }
  return { s, left, right, post }
}

it('compares large and binary files by content', async () => {
  const { s, left, right, post } = await setup()
  const large = 'x'.repeat(70 * 1024)
  const binary = randomBytes(512)
  binary[0] = 0
  const otherBinary = Buffer.from(binary)
  otherBinary[511] ^= 1
  for (const [directory, bytes, tail] of [
    [left.directory, binary, 'left!'],
    [right.directory, otherBinary, 'right'],
  ] as const) {
    await writeFile(join(directory, 'large-different.txt'), large + tail)
    await writeFile(join(directory, 'large-same.txt'), large)
    await writeFile(join(directory, 'different.bin'), bytes)
    await writeFile(join(directory, 'same.bin'), binary)
  }
  for (const task of [left, right])
    await refreshTaskChanges(s.store, s.git, task.id, task.directory)
  const { files } = await post('/api/tasks/compare-worktrees', {
    leftTaskId: left.id,
    rightTaskId: right.id,
  })
  expect(
    Object.fromEntries(
      files.map((file: { path: string; status: string }) => [file.path, file.status]),
    ),
  ).toEqual({
    'different.bin': 'both-different',
    'large-different.txt': 'both-different',
    'large-same.txt': 'both-same',
    'same.bin': 'both-same',
  })
})

it('takes a deletion from another worktree and rejects a path the source never had', async () => {
  const { s, left, right, post } = await setup()
  await rm(join(left.directory, 'hello.txt'))
  await writeFile(join(right.directory, 'only-here.txt'), 'keep me\n')
  const result = await post('/api/tasks/cherry-pick-files', {
    sourceTaskId: left.id,
    targetTaskId: right.id,
    paths: ['hello.txt', 'only-here.txt'],
  })
  expect(result.appliedPaths).toEqual(['hello.txt'])
  expect(result.conflictedPaths).toEqual(['only-here.txt'])
  expect(existsSync(join(right.directory, 'hello.txt'))).toBe(false)
  expect(await readFile(join(right.directory, 'only-here.txt'), 'utf8')).toBe('keep me\n')
  // The checkpoint still holds the deleted file.
  expect(await s.git.command(right.directory, ['show', `${result.checkpointId}:hello.txt`])).toBe(
    'original\n',
  )
})

it('takes a deletion through the agent tool but never removes a directory', async () => {
  const { s, left, right } = await setup()
  await rm(join(left.directory, 'hello.txt'))
  const take = () =>
    runGitContextTool(s, right.id, {
      action: 'cherry_pick_files',
      sourceTaskId: left.id,
      paths: ['hello.txt'],
    })
  expect(await take()).toMatchObject({ ok: true, appliedPaths: ['hello.txt'] })
  expect(existsSync(join(right.directory, 'hello.txt'))).toBe(false)
  await mkdir(join(right.directory, 'hello.txt'))
  expect(await take()).toMatchObject({ ok: false, failedPaths: ['hello.txt'] })
  expect(existsSync(join(right.directory, 'hello.txt'))).toBe(true)
})
