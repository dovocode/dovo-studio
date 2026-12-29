import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vite-plus/test'
import { orchestratorWorkers } from '../packages/protocol/src/tasks/bot-work'
import { matchedModelMentionReasoningLevels } from '../packages/protocol/src/conversation/presentation/model-mentions'
import { BotDesktops } from '../packages/runtime/src/computer-use/bot-desktop-sessions'

import { driver } from './mock-client.mjs'
vi.mock('../packages/runtime/src/computer-use/bot-desktop', () => ({
  botDesktopName: ({ botId }) => botId,
  startBotDesktop: async () => ({
    id: 'guest',
    close: async () => {},
    exited: new Promise(() => {}),
  }),
}))
vi.mock('../packages/runtime/src/computer-use/remote-desktop', () => ({
  openDesktopDriver: async () => ({ close: async () => {} }),
}))

function cases(name) {
  return readFileSync(new URL('./' + name + '-cases.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
}

it('replays BotDesktopTakeover including a disconnect and an empty observation', async () => {
  const computers = new BotDesktops(() => ({}))
  const owner = { runtimeId: 'local', botId: 'bot' }
  const lease = await computers.acquire(
    owner,
    'http://127.0.0.1/api/commands/cua/bot',
    new AbortController().signal,
    () => {},
  )
  const call = (name) =>
    computers.rpc(lease.server.envValues.DOVO_MCP_BRIDGE_TOKEN, 'tools/call', {
      name,
      arguments: {},
    })
  let viewer
  try {
    for (const { event, canClick, canObserve } of cases('bot-desktop-takeover')) {
      if (event === 'open') viewer = await computers.takeOver(owner)
      if (event === 'take' || event === 'handback') viewer.setHumanControl(event === 'take')
      if (event === 'disconnect') await viewer.close()
      driver.callTool.mockResolvedValue({ content: [] })
      if (event === 'image')
        driver.callTool.mockResolvedValueOnce({
          content: [{ type: 'image', data: 'AA==', mimeType: 'image/png' }],
        })
      driver.callTool.mockClear()
      expect(!(await call('computer')).isError, event).toBe(canObserve)
      expect(!(await call('click')).isError, event).toBe(canClick)
      expect(driver.callTool).toHaveBeenCalledTimes(Number(canObserve) + Number(canClick))
    }
  } finally {
    await lease.close()
    await computers.dispose()
  }
})

it('projects only followed worker summaries without changing the threads', () => {
  const tasks = ['1', '2', '3', '4'].map((id) => ({
    id,
    title: 'Worker ' + id,
    status: 'running',
    createdAt: '2026-01-01',
    messages: ['private'],
    archivedAt: id === '3' ? '2026-01-02' : undefined,
    replica: id === '4' ? { source: 'remote' } : undefined,
  }))
  const before = structuredClone(tasks)
  for (const { followed, visible } of cases('bot-orchestrator')) {
    const bot = { id: 'bot', bot: { followedThreadIds: followed.map(String) } }
    expect(orchestratorWorkers(bot, tasks)).toEqual(
      visible.map((id) => ({
        id: String(id),
        title: 'Worker ' + id,
        status: 'running',
        waiting: false,
        updatedAt: '2026-01-01',
      })),
    )
    expect(tasks).toEqual(before)
  }
})

it('resolves effort only for an available level of a matching model', () => {
  for (const { available, query, levels } of cases('model-mention-reasoning')) {
    const model = {
      reference: 'model:harness%3Acodex/atlas',
      name: 'Atlas',
      provider: 'Codex',
      model: 'atlas',
      reasoningLevels: available.map((id) => ({ id, name: id })),
    }
    expect(
      matchedModelMentionReasoningLevels(model, query).map((item) => item.id),
      query,
    ).toEqual(levels)
  }
})
