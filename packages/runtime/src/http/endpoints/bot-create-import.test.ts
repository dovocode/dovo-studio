import { afterEach, expect, it } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { botResultSchema, decode, type BotResources } from '@dovo/protocol'
import { setupBotRuntime } from '../../testing/bots.js'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function botFolder(schedule = '0 9 * * 1') {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-bot-source-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'skills'))
  writeFileSync(
    join(dir, 'bot.json'),
    JSON.stringify({
      name: 'Imported Helper',
      role: 'Release coordinator',
      responsibilities: 'Track releases.',
      routines: [{ name: 'Weekly check', schedule, objective: 'Check tags' }],
    }),
  )
  writeFileSync(join(dir, 'skills/triage.md'), '# Triage\nCheck logs first.')
  return dir
}
const skill = (name: string, content: string) => ({
  name,
  description: name,
  content,
  enabled: true,
})
const resources = (skills: BotResources['skills']): BotResources => ({
  mcpServers: [],
  skills,
  disabledMcpServers: [],
  disabledSkills: [],
})

it('imports a Bot with its skills and paused routines, once per request', async () => {
  const f = await setupBotRuntime()
  const directoryPath = botFolder()
  const input = { directoryPath, requestId: randomUUID() }
  const responses = await Promise.all([
    f.request('/api/bots/import/commit', input),
    f.request('/api/bots/import/commit', input),
  ])
  expect(responses.map((response) => response.status)).toEqual([200, 200])
  const [first, second] = await Promise.all(
    responses.map(async (response) => decode(botResultSchema, await response.json())),
  )
  expect(second!.id).toBe(first!.id)
  expect(first!.bot.resources?.skills).toMatchObject([
    { name: 'triage', content: '# Triage\nCheck logs first.', enabled: true },
  ])
  expect(first!.bot.wakeups).toMatchObject([
    { label: 'Weekly check', prompt: 'Check tags', schedule: '0 9 * * 1', enabled: false },
  ])

  // The owner removes the skill, then a client retries after a restart without the source folder.
  f.runtime.services.store.updateTask(first!.id, (task) => ({
    ...task,
    bot: task.bot && { ...task.bot, resources: undefined },
  }))
  rmSync(directoryPath, { recursive: true, force: true })
  await f.restart()
  const retried = await f.request('/api/bots/import/commit', input)
  expect(retried.status).toBe(200)
  const replayed = decode(botResultSchema, await retried.json())
  expect(replayed.id).toBe(first!.id)
  expect(replayed.bot.resources).toBeUndefined()
  expect(replayed.bot.wakeups).toHaveLength(1)
  expect(f.runtime.services.store.get().tasks.filter((task) => task.bot)).toHaveLength(1)

  const reused = await f.request('/api/bots/import/commit', { ...input, name: 'Another' })
  expect(reused.status).toBe(409)
})

it('adds missing routines when it updates an existing Bot', async () => {
  const f = await setupBotRuntime()
  const { id } = decode(botResultSchema, await (await f.create()).response.json())
  const input = { directoryPath: botFolder(), existingBotId: id }
  for (let run = 0; run < 2; run++)
    expect((await f.request('/api/bots/import/commit', input)).status).toBe(200)
  expect(f.runtime.services.botWakeups.list(id)).toMatchObject([
    { label: 'Weekly check', schedule: '0 9 * * 1', prompt: 'Check tags', enabled: false },
  ])
})

it('refuses an import with an invalid schedule without creating a Bot', async () => {
  const f = await setupBotRuntime()
  const response = await f.request('/api/bots/import/commit', { directoryPath: botFolder('soon') })
  expect(response.status).toBe(400)
  expect(f.runtime.services.store.get().tasks.filter((task) => task.bot)).toHaveLength(0)
})

it('creates a Bot with chosen and template skills and keeps owner edits on replay', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const createTask = f.draft()
  const input = {
    requestId: randomUUID(),
    createTask,
    role: 'CI investigator',
    responsibilities: 'Triage CI failures.',
    templateId: 'ci-failure-investigator',
    resources: resources([skill('house-rules', 'Report first.')]),
  }
  const created = decode(botResultSchema, await (await f.request('/api/bots/create', input)).json())
  const names = created.bot.resources!.skills.map((entry) => entry.name)
  expect(names[0]).toBe('house-rules')
  expect(names.length).toBeGreaterThan(1)

  const edited = await f.request('/api/bots/update', {
    id: created.id,
    expectedRevision: created.bot.revision,
    lookAround: { ...created.bot.lookAround!, enabled: true, schedule: '5 6 * * *' },
    resources: resources([]),
  })
  expect(edited.status).toBe(200)
  const saved = decode(botResultSchema, await edited.json())
  for (const wakeup of s.botWakeups.list(created.id)) s.botWakeups.remove(created.id, wakeup.id)

  const replay = await f.request('/api/bots/create', input)
  expect(replay.status).toBe(200)
  const after = decode(botResultSchema, await replay.json())
  expect(after.bot.lookAround).toMatchObject({ enabled: true, schedule: '5 6 * * *' })
  expect(after.bot.resources).toBeUndefined()
  expect(after.bot.revision).toBe(saved.bot.revision)
  expect(s.botWakeups.list(created.id)).toHaveLength(0)
})

it('creates the Deploy Watch routine without the local signal gate', async () => {
  const f = await setupBotRuntime()
  const response = await f.request('/api/bots/create', {
    requestId: randomUUID(),
    createTask: f.draft(),
    role: 'Deploy watch',
    responsibilities: 'Watch deploys.',
    templateId: 'deploy-watch',
  })
  const { id } = decode(botResultSchema, await response.json())
  const wakeups = f.runtime.services.botWakeups.list(id)
  expect(wakeups).toHaveLength(1)
  expect(wakeups[0]!.onlyOnChange).toBeFalsy()
})

it('moves an archived conversation so that deleting its old Bot keeps it', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const alpha = decode(botResultSchema, await (await f.create()).response.json()).id
  const beta = decode(botResultSchema, await (await f.create()).response.json()).id
  const archive = {
    ...f.draft(),
    id: randomUUID(),
    title: 'Archived conversation',
    status: 'done' as const,
    archivedAt: new Date().toISOString(),
    botConversation: { botId: alpha, requestRevision: 'revision' },
  }
  s.store.update((ws) => ({ ...ws, tasks: [...ws.tasks, archive] }))

  const moved = await f.request('/api/bots/move-conversation', {
    taskId: archive.id,
    targetBotId: beta,
  })
  expect(await moved.json()).toMatchObject({ previousBotId: alpha, targetBotId: beta })
  expect(s.store.taskSummary(archive.id)).toMatchObject({
    botConversation: { botId: beta, requestRevision: 'revision' },
    botJob: { botId: beta },
  })
  expect((await f.request('/api/tasks/lifecycle', { id: alpha, action: 'delete' })).status).toBe(
    200,
  )
  expect(s.store.get().tasks.map((task) => task.id)).toEqual(
    expect.arrayContaining([beta, archive.id]),
  )
})

it('keeps a guest proposal pending when sending fails and removes it with its thread', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const { id } = decode(botResultSchema, await (await f.create()).response.json())
  const share = s.guestShares.createShare({ taskId: id })
  const proposal = s.guestShares.proposeMessage({
    token: share.token,
    guestName: 'Alex',
    text: 'Check the backoff',
  })
  const updateTaskHistory = s.store.updateTaskHistory.bind(s.store)
  s.store.updateTaskHistory = () => {
    throw new Error('disk full')
  }
  const decision = { messageId: proposal.id, decision: 'sent' }
  expect((await f.request('/api/guest-share/decide', decision)).ok).toBe(false)
  s.store.updateTaskHistory = updateTaskHistory
  expect(s.guestShares.listMessages(id)[0]!.status).toBe('pending')
  expect((await f.request('/api/guest-share/decide', decision)).status).toBe(200)
  expect(s.store.task(id).messages.at(-1)!.text).toBe('[Guest: Alex] Check the backoff')

  // A proposal whose thread was deleted by an earlier version can still be dismissed.
  const orphan = s.guestShares.createShare({ taskId: 'deleted-thread' })
  const orphaned = s.guestShares.proposeMessage({ token: orphan.token, guestName: 'A', text: 'Hi' })
  const decideOrphan = (choice: string) =>
    f.request('/api/guest-share/decide', { messageId: orphaned.id, decision: choice })
  expect((await decideOrphan('sent')).status).toBe(404)
  expect((await decideOrphan('sent')).status).toBe(404)
  expect((await decideOrphan('dismissed')).status).toBe(200)

  expect((await f.request('/api/tasks/lifecycle', { id, action: 'delete' })).status).toBe(200)
  expect(s.guestShares.listShares(id)).toEqual([])
  expect(s.guestShares.listMessages(id)).toEqual([])
})
