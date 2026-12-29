import { expect, it } from 'vite-plus/test'
import { toolEvent } from './tool-event'
it('recognizes tool lifecycle events from all four providers and ignores text deltas', () => {
  expect(
    toolEvent('codex', 'item/completed', {
      item: { id: '1', type: 'commandExecution', command: 'git status', status: 'completed' },
    }),
  ).toMatchObject({ title: 'git status', status: 'completed' })
  expect(
    toolEvent('claude', 'assistant', {
      message: { content: [{ type: 'tool_use', id: '2', name: 'Read' }] },
    }),
  ).toMatchObject({ title: 'Read', status: 'running' })
  expect(
    toolEvent('acp', 'tool_call', {
      update: {
        sessionUpdate: 'tool_call',
        title: 'Inspect files',
        toolCallId: '3',
        status: 'in_progress',
      },
    }),
  ).toMatchObject({ toolId: '3', title: 'Inspect files' })
  expect(
    toolEvent('opencode', 'message.part.updated', {
      properties: {
        part: { type: 'tool', callID: '4', tool: 'bash', state: { status: 'completed' } },
      },
    }),
  ).toMatchObject({ title: 'bash', status: 'completed' })
  expect(toolEvent('codex', 'item/agentMessage/delta', { delta: 'Hello' })).toBeUndefined()
})

it('derives Muse row labels from tool args instead of the bare tool name', () => {
  const muse = (item: Record<string, unknown>) =>
    toolEvent('muse', 'item/started', {
      item: { kind: 'toolCall', itemId: '1', status: 'inProgress', ...item },
    })
  expect(
    muse({
      tool: 'bash',
      args: JSON.stringify({ command: 'pnpm test', description: 'Run tests' }),
    }),
  ).toMatchObject({ toolId: '1', title: 'pnpm test', status: 'running' })
  expect(
    muse({ tool: 'read_file', args: JSON.stringify({ path: 'packages/app.ts' }) }),
  ).toMatchObject({ title: 'Read app.ts' })
  expect(
    muse({
      tool: 'edit_file',
      args: JSON.stringify({ path: 'packages/app.ts', find: 'a', replace: 'b' }),
    }),
  ).toMatchObject({ title: 'Edit app.ts' })
  expect(
    muse({ tool: 'search', args: JSON.stringify({ pattern: 'needle', paths: ['packages'] }) }),
  ).toMatchObject({ title: 'Search needle' })
  expect(muse({ tool: 'bash', args: '{broken' })).toMatchObject({ title: 'bash' })
  expect(
    toolEvent('muse', 'item/completed', {
      item: { kind: 'userShell', itemId: '2', commandText: 'ls -la', status: 'completed' },
    }),
  ).toMatchObject({ title: 'ls -la', status: 'completed' })
})

it('records Hermes native tool lifecycle events', () => {
  expect(
    toolEvent('hermes', 'tool.complete', {
      tool_id: 'hermes-tool',
      name: 'Patch file',
      result: {},
    }),
  ).toEqual({ toolId: 'hermes-tool', title: 'Patch file', status: 'completed' })
})

it.each(['imageGeneration', 'imageView'])(
  'tracks native Codex %s lifecycle without using image data as a label',
  (type) => {
    const item = { id: 'image', type, path: '/tmp/image.png', result: 'base64-image' }
    expect(toolEvent('codex', 'item/started', { item })).toMatchObject({
      toolId: 'image',
      status: 'running',
    })
    expect(toolEvent('codex', 'item/completed', { item })).toMatchObject({
      toolId: 'image',
      status: 'completed',
      title: type === 'imageView' ? 'View image' : 'Generate image',
    })
    expect(
      toolEvent('codex', 'item/completed', {
        item: { ...item, status: 'failed', failure: { type: 'usageLimitExceeded' } },
      }),
    ).toMatchObject({ status: 'failed' })
  },
)

it('tracks server-side Claude discovery through success and typed failure', () => {
  expect(
    toolEvent('claude', 'assistant', {
      message: { content: [{ type: 'server_tool_use', id: 'discovery', name: 'ToolSearch' }] },
    }),
  ).toEqual({ toolId: 'discovery', title: 'ToolSearch', status: 'running' })
  for (const [content, status] of [
    [[{ type: 'tool_reference', tool_name: 'browser' }], 'completed'],
    [{ type: 'tool_search_tool_result_error', error_code: 'unavailable' }, 'failed'],
  ]) {
    expect(
      toolEvent('claude', 'assistant', {
        message: {
          content: [{ type: 'tool_search_tool_result', tool_use_id: 'discovery', content }],
        },
      }),
    ).toMatchObject({ toolId: 'discovery', status })
  }
})

it.each([
  'web_search',
  'web_fetch',
  'code_execution',
  'bash_code_execution',
  'text_editor_code_execution',
  'advisor',
])('settles other Claude server-side %s calls instead of leaving them active', (name) => {
  expect(
    toolEvent('claude', 'assistant', {
      message: {
        content: [{ type: name + '_tool_result', tool_use_id: 'server-call', content: [] }],
      },
    }),
  ).toMatchObject({ toolId: 'server-call', status: 'completed' })
  expect(
    toolEvent('claude', 'assistant', {
      message: {
        content: [
          {
            type: name + '_tool_result',
            tool_use_id: 'server-call',
            content: { type: name + '_tool_result_error', error_code: 'unavailable' },
          },
        ],
      },
    }),
  ).toMatchObject({ toolId: 'server-call', status: 'failed' })
})

it('uses programmatic ACP tool names when a display title is omitted', () => {
  expect(
    toolEvent('acp', 'tool_call', {
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'mcp-1',
        name: 'mcp_dovo_task_dovo_help',
        status: 'in_progress',
      },
    }),
  ).toEqual({
    toolId: 'mcp-1',
    title: 'mcp_dovo_task_dovo_help',
    status: 'in_progress',
  })
})

it('exposes manual playback metadata only for relative Codex sound clips', () => {
  const clip = (path: string) =>
    toolEvent('codex', 'item/completed', { item: { id: 's', type: 'audioGeneration', path } })
  expect(clip('out/sound.wav')).toMatchObject({
    soundClips: [{ path: 'out/sound.wav', mimeType: 'audio/wav', autoplay: false }],
  })
  for (const path of ['https://example.org/a.wav', '../file.mp3', '/absolute.wav', 'out/test.html'])
    expect(clip(path)).not.toHaveProperty('soundClips')
})
