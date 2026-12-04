import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const mobile = 'apps/mobile/src/tasks/conversation/state/'
const paths = [
  'packages/protocol/src/conversation/timeline.ts',
  'packages/extension-tasks/src/chat/thread/conversation-turns.ts',
  mobile + 'messages.ts',
  mobile + 'tool-events.ts',
]
const base = process.argv[2] ?? 'HEAD'

async function load(ref) {
  const sources = new Map(
    ref
      ? paths.map((path) => [
          root + path,
          execFileSync('git', ['show', ref + ':' + path], { cwd: root, encoding: 'utf8' }),
        ])
      : [],
  )
  const result = await build({
    stdin: {
      contents:
        paths.map((path) => "export * from './" + path + "'").join('\n') +
        "\nexport {createRecentTools} from './packages/protocol/src/automation/activity.ts'",
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    banner: {
      js: `import { createRequire } from 'node:module'; const require = createRequire(${JSON.stringify(root + 'package.json')});`,
    },
    alias: { '@dovo/protocol': root + 'packages/protocol/src/index.ts' },
    plugins: [
      {
        name: 'baseline',
        setup(builder) {
          builder.onLoad({ filter: /\.ts$/ }, ({ path }) =>
            sources.has(path) ? { contents: sources.get(path), loader: 'ts' } : undefined,
          )
        },
      },
    ],
  })
  return import(
    `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`
  )
}

function fixture(count, eventCount) {
  const time = (index) => new Date(Date.UTC(2026, 11, 4) + index * 1000).toISOString()
  const turns = Array.from({ length: count / 2 }, (_, index) => ({
    id: 'turn-' + index,
    assistantId: 'message-' + (index * 2 + 1),
    startedAt: time(index * 2),
    status: index === count / 2 - 1 ? 'running' : 'completed',
  }))
  const messages = Array.from({ length: count }, (_, index) => ({
    id: 'message-' + index,
    role: index % 2 ? 'assistant' : 'user',
    text: 'Message ' + index,
    createdAt: time(index),
    turnId: turns[Math.floor(index / 2)].id,
  }))
  const events = Array.from({ length: eventCount }, (_, index) => {
    const turn = turns[Math.floor((index * turns.length) / eventCount)]
    return {
      id: 'event-' + index,
      kind: 'tool',
      scope: 'thread',
      summary: 'Command',
      time: turn.startedAt,
      payload: JSON.stringify({
        turnId: turn.id,
        messageId: index ? turn.assistantId : 'outside-window',
        toolId: 'tool-' + index,
        status: 'completed',
        event: { item: { command: 'pnpm exec vp test', output: 'Test passed\n'.repeat(32) } },
      }),
    }
  })
  const task = { id: 'thread', status: 'running', messages, turns }
  const frames = Array.from({ length: 60 }, (_, index) => ({
    ...task,
    messages: [...messages.slice(0, -1), { ...messages.at(-1), text: 'Chunk '.repeat(index + 1) }],
  }))
  return { task, events, frames }
}

function prepare(impl, client, { task, events }) {
  const timeline = impl.createConversationTimeline?.()
  if (client === 'mobile') {
    const projectTools = timeline ? impl.createTaskToolEvents() : impl.taskToolEvents
    const messages = impl.createConversationMessages(timeline ? projectTools : undefined)
    const announcementSteps = projectTools(task, events)
    return (input) => {
      const current = timeline?.(input)
      return {
        presentation: current?.index.presentation() ?? impl.conversationPresentation(input),
        messages: messages(input, events, current),
        unassigned: current
          ? current.index.activity(announcementSteps).unassigned
          : impl.unassignedConversationTools(input, impl.taskToolEvents(input, events)),
      }
    }
  }
  const tools = impl.createRecentTools()(events)
  const keys = impl.createConversationTurnKeys()
  return (input) => {
    const current = timeline?.(input)
    if (current) {
      const { byMessage, byTurn, unassigned } = current.index.activity(tools)
      return {
        owners: current.index.owners,
        groups: keys(current.groups, current.index),
        byMessage,
        byTurn,
        unassigned,
      }
    }
    const owners = impl.conversationMessageTurns(input)
    const byMessage = impl.conversationToolsByMessage(input, tools)
    const byTurn = new Map()
    for (const tool of tools) {
      if (!tool.turnId) continue
      const group = byTurn.get(tool.turnId) ?? []
      group.push(tool)
      byTurn.set(tool.turnId, group)
    }
    const unassigned = impl.unassignedConversationTools(input, tools, byMessage)
    return { owners, groups: keys(impl.conversationTurns(input)), byMessage, byTurn, unassigned }
  }
}

function stats(samples) {
  samples.sort((a, b) => a - b)
  return {
    p50: +samples[Math.floor(samples.length * 0.5)].toFixed(4),
    p95: +samples[Math.floor(samples.length * 0.95)].toFixed(4),
  }
}

const versions = await Promise.all([load(base), load()])
for (const [messages, events] of [
  [74, 100],
  [500, 300],
  [500, 1000],
]) {
  const input = fixture(messages, events)
  for (const client of ['desktop', 'mobile']) {
    const [before, after] = versions.map((impl) => prepare(impl, client, input))
    for (const frame of [input.task, ...input.frames]) assert.deepEqual(after(frame), before(frame))
    const timings = [[], []]
    for (let round = 0; round < 8; round++)
      for (const index of round % 2 ? [1, 0] : [0, 1]) {
        const run = index ? after : before
        for (const frame of input.frames) {
          const start = performance.now()
          run(frame)
          timings[index].push(performance.now() - start)
        }
      }
    console.log(
      JSON.stringify({
        client,
        messages,
        events,
        samples: timings[0].length,
        baselineMs: stats(timings[0]),
        checkoutMs: stats(timings[1]),
      }),
    )
  }
}
