import { describe, expect, it, vi } from 'vite-plus/test'
import {
  activitySchema,
  decode,
  messageSchema,
  turnSchema,
  type ChatMessage,
  type TaskTurn,
} from '@dovo/protocol'
import type { ToolEvents } from '../conversation/state/tool-events'
import {
  ACTIVITY_PAGE_SIZE,
  collectExportableMessages,
  completeMarkdownExport,
  readTaskActivityEvents,
  renderMarkdownExportRange,
} from './markdown-export'

function makeMessage(input: Parameters<typeof decode<typeof messageSchema>>[1]): ChatMessage {
  return decode(messageSchema, input)
}

function makeTurn(input: Parameters<typeof decode<typeof turnSchema>>[1]): TaskTurn {
  return decode(turnSchema, input)
}

describe('selected range Markdown export (#98)', () => {
  it('exports an exact range across two history pages using real task activity tool outputs and preserves fences', async () => {
    const page1: ChatMessage[] = [
      makeMessage({
        id: 'm1',
        role: 'user',
        text: 'Turn 1: inspect login',
        createdAt: '2026-12-28T10:00:00Z',
        turnId: 'turn-1',
      }),
      makeMessage({
        id: 'm-agent-lane',
        role: 'user',
        text: 'sk-live-internal-agent-instruction',
        createdAt: '2026-12-28T10:00:30Z',
        audience: 'agent',
      }),
      makeMessage({
        id: 'm2',
        role: 'assistant',
        text: 'Turn 2 with code:\n```ts\nconst ok = true\n```',
        createdAt: '2026-12-28T10:01:00Z',
        turnId: 'turn-1',
        attachments: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'trace.log',
            size: 120,
            mime: 'text/plain',
          },
        ],
      }),
    ]
    const page2: ChatMessage[] = [
      // Duplicate boundary message m2 across pages must appear only once.
      page1[2]!,
      makeMessage({
        id: 'm-ctrl',
        role: 'user',
        text: '<!-- dovo:internal checkpoint -->',
        createdAt: '2026-12-28T10:01:30Z',
      }),
      makeMessage({
        id: 'm-system',
        role: 'user',
        text: 'System control notice',
        createdAt: '2026-12-28T10:01:45Z',
        source: { kind: 'system', label: 'System' },
      }),
      makeMessage({
        id: 'm3',
        role: 'user',
        text: 'Turn 3: add test\napi_key=example-test-key\n<dovo-private>personal details</dovo-private>',
        createdAt: '2026-12-28T10:02:00Z',
        turnId: 'turn-2',
        attachments: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            name: 'spec.md',
            size: 80,
            mime: 'text/markdown',
          },
        ],
      }),
      makeMessage({
        id: 'm4',
        role: 'assistant',
        text: 'Turn 4: done',
        createdAt: '2026-12-28T10:03:00Z',
        turnId: 'turn-2',
      }),
    ]

    const turns: TaskTurn[] = [
      makeTurn({
        id: 'turn-1',
        assistantId: 'm2',
        agentId: 'agent-1',
        provider: 'codex',
        model: 'gpt-5',
        startedAt: '2026-12-28T10:00:00Z',
        finishedAt: '2026-12-28T10:01:10Z',
        status: 'completed',
      }),
      makeTurn({
        id: 'turn-2',
        assistantId: 'm4',
        agentId: 'agent-1',
        provider: 'codex',
        model: 'gpt-5',
        startedAt: '2026-12-28T10:02:00Z',
        finishedAt: '2026-12-28T10:03:10Z',
        status: 'completed',
      }),
    ]

    const collected = collectExportableMessages([
      { messages: page1, turns: [turns[0]!] },
      { messages: page2, turns },
    ])
    expect(collected.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4'])
    expect(collected.turns.map((t) => t.id)).toEqual(['turn-1', 'turn-2'])

    // Real runtime `/api/activity` events (newest-first, as returned by storage/activity.ts).
    const activity = decode(activitySchema, {
      events: [
        // Tool belonging to m4 (outside selected range 1..2) must not appear.
        {
          id: 'ev-turn2-cmd',
          time: '2026-12-28T10:02:40Z',
          kind: 'tool',
          scope: 'task-98',
          summary: 'commandExecution',
          payload: JSON.stringify({
            turnId: 'turn-2',
            messageId: 'm4',
            toolId: 'cmd-2',
            status: 'completed',
            event: {
              item: {
                type: 'commandExecution',
                command: 'pnpm lint',
                aggregatedOutput: 'turn 4 output should be excluded',
              },
            },
          }),
        },
        // Internal reasoning event for m2 must never be exported as tool output.
        {
          id: 'ev-reasoning',
          time: '2026-12-28T10:01:05Z',
          kind: 'reasoning',
          scope: 'task-98',
          summary: 'Thinking',
          payload: JSON.stringify({
            turnId: 'turn-1',
            messageId: 'm2',
            toolId: 'reason-1',
            status: 'completed',
            event: {
              item: { type: 'reasoning', summary: ['private chain of thought'] },
            },
          }),
        },
        // MCP tool result with base64 image must export only readable text, never base64 blobs.
        {
          id: 'ev-mcp',
          time: '2026-12-28T10:01:04Z',
          kind: 'tool',
          scope: 'task-98',
          summary: 'js',
          payload: JSON.stringify({
            turnId: 'turn-1',
            messageId: 'm2',
            toolId: 'mcp-1',
            status: 'completed',
            event: {
              item: {
                type: 'mcpToolCall',
                tool: 'mcp__cua_repl__js',
                arguments: { title: 'Inspect screen', code: 'await app.state()' },
                result: {
                  content: [
                    { type: 'text', text: 'Login screen ready' },
                    { type: 'image', data: 'SUPER_SECRET_BASE64_IMAGE' },
                  ],
                },
              },
            },
          }),
        },
        // Older-format fileChange event attributed by turnId + timestamp (no messageId) includes unified diff.
        {
          id: 'ev-diff',
          time: '2026-12-28T10:01:03Z',
          kind: 'tool',
          scope: 'task-98',
          summary: 'File changes',
          payload: JSON.stringify({
            turnId: 'turn-1',
            toolId: 'patch-1',
            status: 'completed',
            event: {
              item: {
                type: 'fileChange',
                changes: [{ path: 'login.ts', kind: 'update', diff: '@@ -1 +1 @@\n-old\n+new' }],
              },
            },
          }),
        },
        // Command output containing triple backticks gets wrapped in a 4-backtick fence.
        {
          id: 'ev-cmd-done',
          time: '2026-12-28T10:01:02Z',
          kind: 'tool',
          scope: 'task-98',
          summary: 'commandExecution',
          payload: JSON.stringify({
            turnId: 'turn-1',
            messageId: 'm2',
            toolId: 'cmd-1',
            status: 'completed',
            event: {
              item: {
                type: 'commandExecution',
                command: 'pnpm test',
                aggregatedOutput: 'output with ```fences``` inside',
              },
            },
          }),
        },
        // Activity from a different task scope must be ignored.
        {
          id: 'ev-other-task',
          time: '2026-12-28T10:01:01Z',
          kind: 'tool',
          scope: 'other-task',
          summary: 'commandExecution',
          payload: JSON.stringify({
            turnId: 'turn-1',
            messageId: 'm2',
            toolId: 'other-1',
            status: 'completed',
            event: {
              item: {
                type: 'commandExecution',
                command: 'secret-other-task',
                aggregatedOutput: 'must not leak across tasks',
              },
            },
          }),
        },
      ],
    }).events

    const task = {
      id: 'task-98',
      title: 'Auth Debug',
      status: 'review' as const,
      messages: collected.messages,
      turns: collected.turns,
    }

    // Export turns 2..3 (indices 1..2) spanning page 1 and page 2.
    const md = renderMarkdownExportRange(task, activity, {
      title: 'Auth Debug',
      firstIndex: 1,
      lastIndex: 2,
      includeToolOutput: true,
      includeAttachmentNames: true,
    })

    expect(md).toContain('# Auth Debug')
    expect(md).not.toContain('Turn 1: inspect login')
    expect(md).not.toContain('Turn 4: done')
    expect(md).not.toContain('sk-live-internal-agent-instruction')
    expect(md).not.toContain('dovo:internal')
    expect(md).not.toContain('System control notice')
    expect(md).not.toContain('example-test-key')
    expect(md).not.toContain('personal details')
    expect(md).not.toContain('private chain of thought')
    expect(md).not.toContain('SUPER_SECRET_BASE64_IMAGE')
    expect(md).not.toContain('turn 4 output should be excluded')
    expect(md).not.toContain('must not leak across tasks')
    expect(md.match(/Turn 2 with code:/g)).toHaveLength(1)
    expect(md).toContain('```ts\nconst ok = true\n```')
    expect(md).toContain('#### Tool: pnpm test')
    expect(md).toContain('````text\noutput with ```fences``` inside\n````')
    expect(md).toContain(
      '```diff\n--- "a/login.ts"\n+++ "b/login.ts"\n@@ -1 +1 @@\n-old\n+new\n```',
    )
    expect(md).toContain('#### Tool: Inspect screen\n\n```text\nLogin screen ready\n```')
    expect(md).toContain('_Attached: trace.log_')
    expect(md).toContain('_Attached: spec.md_')

    // Switches off tool output and attachment names cleanly.
    const mdPlain = renderMarkdownExportRange(task, activity, {
      title: 'Auth Debug',
      firstIndex: 1,
      lastIndex: 2,
      includeToolOutput: false,
      includeAttachmentNames: false,
    })
    expect(mdPlain).not.toContain('#### Tool:')
    expect(mdPlain).not.toContain('_Attached:')

    // Cancelling leaves the clipboard untouched; confirming copies once.
    const writeClipboard = vi.fn<(text: string) => void>()
    const cancelled = await completeMarkdownExport(md, { confirmed: false, writeClipboard })
    expect(cancelled).toBe('cancelled')
    expect(writeClipboard).not.toHaveBeenCalled()

    const copied = await completeMarkdownExport(md, { confirmed: true, writeClipboard })
    expect(copied).toBe('copied')
    expect(writeClipboard).toHaveBeenCalledTimes(1)
    expect(writeClipboard).toHaveBeenCalledWith(md)
  })

  it('paginates /api/activity across 100-row pages, deduplicates artifact rows, and respects archivedAt', async () => {
    const makePageEvents = (start: number, count: number): ToolEvents =>
      Array.from({ length: count }, (_, i) => ({
        id: `ev-${start + i}`,
        time: `2026-12-28T10:${String(Math.floor((200 - (start + i)) / 60)).padStart(2, '0')}:${String((200 - (start + i)) % 60).padStart(2, '0')}Z`,
        kind: 'tool',
        scope: 'task-paged',
        summary: 'Tool',
        payload: '{}',
      }))

    const artifactRow: ToolEvents[number] = {
      id: 'artifact:report-1',
      time: '2026-12-28T10:00:10Z',
      kind: 'tool',
      scope: 'task-paged',
      summary: 'Artifact',
      payload: '{}',
    }

    const pages: Record<number, ToolEvents> = {
      0: [...makePageEvents(0, ACTIVITY_PAGE_SIZE), artifactRow],
      [ACTIVITY_PAGE_SIZE]: [
        artifactRow,
        ...makePageEvents(ACTIVITY_PAGE_SIZE, 10),
        {
          id: 'ev-before-archive',
          time: '2026-12-28T09:59:00Z',
          kind: 'tool',
          scope: 'task-paged',
          summary: 'Archived tool',
          payload: '{}',
        },
      ],
    }

    const readPage = vi.fn<Parameters<typeof readTaskActivityEvents>[2]>(
      async (offset) => pages[offset] ?? [],
    )
    const result = await readTaskActivityEvents(
      'task-paged',
      '2026-12-28T10:00:00Z',
      readPage,
      new AbortController().signal,
    )

    expect(readPage).toHaveBeenCalledTimes(2)
    expect(readPage.mock.calls.map((args) => args[0])).toEqual([0, ACTIVITY_PAGE_SIZE])
    expect(result.filter((e) => e.id === 'artifact:report-1')).toHaveLength(1)
    expect(result.some((e) => e.id === 'ev-before-archive')).toBe(false)
    expect(result).toHaveLength(ACTIVITY_PAGE_SIZE + 10 + 1)
  })
})
