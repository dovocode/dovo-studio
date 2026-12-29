import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vite-plus/test'
import {
  mcpServerSchema,
  defaultTaskHarness,
  botResultSchema,
  decode,
  snapshotSchema,
} from '@dovo/protocol'
import * as desktop from '../../computer-use/bot-desktop.js'
import * as cua from '../../computer-use/cua.js'
import { waitForRuntime } from '../../testing/integration.js'
import { setupBotRuntime } from '../../testing/bots.js'

it('saves a dedicated computer per Bot and preserves the choice across retries, edits and restart', async () => {
  const f = await setupBotRuntime()
  const a = decode(botResultSchema, await (await f.create()).response.json())
  const b = decode(botResultSchema, await (await f.create()).response.json())
  expect(a.bot.desktop).toBeUndefined()
  const change = (expectedRevision: string, desktop: boolean) =>
    f.request('/api/bots/update', { id: a.id, expectedRevision, desktop })
  const enable = await change(a.bot.revision, true)
  expect(enable.status).toBe(200)
  const enabled = decode(botResultSchema, await enable.json())
  expect(enabled.bot.desktop).toBe(true)
  const updateApps = (desktopApps: unknown) =>
    f.request('/api/bots/update', { id: a.id, expectedRevision: enabled.bot.revision, desktopApps })
  expect((await updateApps({ arbitrary: 'always' })).status).toBe(400)
  expect((await updateApps({ geany: 'unexpected' })).status).toBe(400)
  expect(decode(botResultSchema, await (await change(a.bot.revision, true)).json())).toMatchObject({
    bot: { revision: enabled.bot.revision },
  })
  expect((await change(a.bot.revision, false)).status).toBe(409)
  const apps = { geany: 'always', media: 'on-demand' }
  const selected = decode(botResultSchema, await (await updateApps(apps)).json())
  expect(selected.bot.desktopApps).toEqual(apps)
  expect(decode(botResultSchema, await (await updateApps(apps)).json()).bot.revision).toBe(
    selected.bot.revision,
  )
  expect((await updateApps({})).status).toBe(409)
  const edit = await f.request('/api/bots/update', {
    id: a.id,
    expectedRevision: selected.bot.revision,
    role: 'Reporter',
  })
  expect(edit.status).toBe(200)
  await f.restart()
  const snapshot = decode(
    snapshotSchema,
    await (await f.request('/api/snapshot', undefined, 'GET')).json(),
  )
  expect(snapshot.botDesktopSupported).toBe(true)
  expect(snapshot.botDesktopAppsSupported).toBe(true)
  const store = f.runtime.services.store
  const saved = store.taskSummary(a.id).bot!
  expect(saved.desktop).toBe(true)
  expect(saved.desktopApps).toEqual(apps)
  expect(store.taskSummary(b.id).bot?.desktopApps).toBeUndefined()
  expect(store.taskSummary(b.id).bot?.desktop).toBeUndefined()
  expect((await change(saved.revision, false)).status).toBe(200)
  expect(store.taskSummary(a.id).bot?.desktop).toBeUndefined()
})

it('binds only the dedicated computer to writable turns, keeps conversation state and releases it after each turn', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const host = vi.spyOn(cua, 'resolveCuaAgentServer')
  const close = vi.fn<() => Promise<void>>(async () => {})
  const start = vi
    .spyOn(s.computerUseBroker.botDesktops, 'acquire')
    .mockImplementation(async (owner) => ({
      name: desktop.botDesktopName(owner),
      server: decode(mcpServerSchema, {
        name: 'dovo_cua',
        enabled: true,
        transport: 'stdio',
        command: 'docker',
        args: ['exec', '-i', randomUUID(), 'cua-driver', 'mcp'],
      }),
      close,
    }))
  const a = decode(botResultSchema, await (await f.create()).response.json())
  const toggle = async (id: string, value: boolean) => {
    const expectedRevision = s.store.taskSummary(id).bot!.revision
    expect(
      (await f.request('/api/bots/update', { id, expectedRevision, desktop: value })).status,
    ).toBe(200)
  }
  async function send(id: string) {
    const runs = f.inputs.length
    await f.request('/api/tasks/message', { id, messageId: randomUUID(), text: 'Open the browser' })
    await waitForRuntime(() => {
      expect(f.inputs).toHaveLength(runs + 1)
      expect(s.store.taskSummary(id).status).toBe('review')
    })
    return f.inputs[runs]
  }
  const server = (input: (typeof f.inputs)[number]) =>
    input.agent.resources?.mcpServers.find((item) => item.name === 'dovo_cua')
  await toggle(a.id, true)
  const first = await send(a.id)
  expect(first.agent.instructions).toContain('dedicated Ubuntu XFCE')
  expect(first.agent.instructions).not.toContain('shared with the user')
  expect(server(first)?.command).toBe('docker')
  expect(start.mock.calls[0][0]).toEqual({ runtimeId: s.runtimeId, botId: a.id })
  await waitForRuntime(() => expect(close).toHaveBeenCalledTimes(1))
  const second = await send(a.id)
  expect(second.sessionId).toBe('provider-session')
  expect(server(second)?.args).not.toEqual(server(first)?.args)
  await waitForRuntime(() => expect(close).toHaveBeenCalledTimes(2))
  s.commands.save({ ...s.commands.get(), cuaEnabled: true, cua: process.execPath })
  const readOnly = await f.create({
    ...f.draft(),
    harness: { ...defaultTaskHarness('codex'), permission: 'read-only' },
  })
  await toggle(readOnly.task.id, true)
  expect(server(await send(readOnly.task.id))).toBeUndefined()
  expect(start).toHaveBeenCalledTimes(2)
  expect(host).not.toHaveBeenCalled()
  start.mockRejectedValueOnce(new Error('Docker unavailable'))
  await f.request('/api/tasks/message', {
    id: a.id,
    messageId: randomUUID(),
    text: 'Check the desktop',
  })
  await waitForRuntime(() =>
    expect(s.store.taskSummary(a.id).error).toContain('Docker unavailable'),
  )
  expect(host).not.toHaveBeenCalled()
  expect(f.inputs).toHaveLength(3)
  await toggle(a.id, false)
  vi.spyOn(cua, 'cuaSkillSummary').mockResolvedValue('host skill')
  expect(server(await send(a.id))?.envValues?.DOVO_CUA_PROXY).toBeDefined()
  expect(host).toHaveBeenCalledTimes(1)
})

it('keeps Bot computer ownership local and rejects client-supplied job associations', async () => {
  const f = await setupBotRuntime()
  const { store, runtimeId } = f.runtime.services
  const a = decode(botResultSchema, await (await f.create()).response.json())
  await f.request('/api/bots/update', { id: a.id, expectedRevision: a.bot.revision, desktop: true })
  const owner = { runtimeId, botId: a.id }
  const job = { ...f.draft(), botJob: { botId: a.id, runId: randomUUID() } }
  expect(
    (
      await f.request(
        '/api/workspace',
        { collection: 'tasks', id: job.id, create: job, changes: {} },
        'PATCH',
      )
    ).status,
  ).toBe(400)
  expect(store.botDesktopOwner(job)).toEqual(owner)
  const mention = { ...owner, sourceTaskId: 'caller', sourceMessageId: 'message' }
  expect(store.botDesktopOwner({ ...f.draft(), botMention: mention })).toBeUndefined()
  expect(
    store.botDesktopOwner({ ...f.draft(), botMention: { ...mention, sourceRuntimeId: 'another' } }),
  ).toEqual(owner)
  expect(desktop.botDesktopName(owner)).not.toBe(
    desktop.botDesktopName({ ...owner, runtimeId: 'another' }),
  )
  expect(desktop.botDesktopName(owner)).not.toBe(
    desktop.botDesktopName({ ...owner, botId: 'another' }),
  )
})

it('allows only a paired human to open an enabled Bot and never falls back to the host', async () => {
  const f = await setupBotRuntime()
  const { store, computerUseBroker, remoteDesktop } = f.runtime.services
  const bot = decode(botResultSchema, await (await f.create()).response.json())
  const request = { action: 'start-bot', id: randomUUID(), botId: bot.id }
  const path = '/api/remote-desktop'
  const start = () => f.request(path, request)
  const open = vi.spyOn(computerUseBroker.botDesktops, 'takeOver')
  const physical = vi.spyOn(cua, 'resolveCuaMcpLaunch')
  expect((await start()).status).toBe(403)
  await f.request('/api/bots/update', {
    id: bot.id,
    expectedRevision: bot.bot.revision,
    desktop: true,
  })
  await expect(
    remoteDesktop.request({ ...request, action: 'start-bot' }, 'agent:one', 'Agent', () => {}),
  ).rejects.toThrow('human')
  expect(open).not.toHaveBeenCalled()
  expect((await start()).status).toBe(409)
  expect(open).toHaveBeenCalledTimes(1)
  expect(physical).not.toHaveBeenCalled()
  expect(remoteDesktop.status()).toBeNull()
  expect(store.taskSummary(bot.id).bot?.desktop).toBe(true)
})

it('follows independent threads with a read-only coordinator and no attached tool servers', async () => {
  const f = await setupBotRuntime()
  const a = decode(botResultSchema, await (await f.create()).response.json())
  const worker = { ...f.draft(), title: 'Worker A', draft: 'private draft' }
  const other = { ...f.draft(), title: 'Worker B' }
  const s = f.runtime.services
  s.store.update((w) => ({ ...w, tasks: [...w.tasks, worker, other] }))
  const update = (ids: string[] | null) =>
    f.request('/api/bots/update', {
      id: a.id,
      expectedRevision: s.store.taskSummary(a.id).bot!.revision,
      followedThreadIds: ids,
    })
  expect((await update([a.id])).status).toBe(409)
  expect((await update([worker.id, other.id])).status).toBe(200)
  await f.request('/api/tasks/message', {
    id: a.id,
    messageId: randomUUID(),
    text: 'Report status',
  })
  await waitForRuntime(() => expect(s.store.taskSummary(a.id).status).toBe('review'))
  const input = f.inputs[0]
  expect(input.agent.permission).toBe('read-only')
  expect(input.agent.resources?.mcpServers ?? []).toHaveLength(0)
  expect(input.agent.instructions).toContain('Worker A')
  expect(input.agent.instructions).not.toContain('private draft')
  expect((await update([other.id])).status).toBe(200)
  expect(s.store.task(worker.id).draft).toBe('private draft')
  expect(s.store.task(worker.id).delegation).toBeUndefined()
  expect((await update(null)).status).toBe(200)
  expect(s.store.taskSummary(a.id).bot?.followedThreadIds).toBeUndefined()
})
