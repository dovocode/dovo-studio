import { describe, expect, it } from 'vite-plus/test'
import { approvalRequestText, questionRequestText } from './input-request-text.js'

const approval = (title: string, detail: unknown) => ({
  title,
  detail: typeof detail === 'string' ? detail : JSON.stringify(detail),
})

describe('approvalRequestText', () => {
  it.each([
    ['a Claude command', approval('Bash', { command: 'pnpm test\n--run' }), 'pnpm test --run'],
    [
      'a Codex command',
      approval('Run command', { threadId: 't', command: ['bash', '-lc', 'ls'], cwd: '/repo' }),
      'bash -lc ls',
    ],
    [
      'a Copilot command',
      approval('Copilot shell request', { kind: 'shell', fullCommandText: 'git push' }),
      'git push',
    ],
    [
      'arguments wrapped by an ACP agent',
      approval('Tool request', { toolCallId: '1', rawInput: { command: 'make' } }),
      'make',
    ],
    [
      'an address',
      approval('WebFetch', { url: 'https://example.com', prompt: 'Read it' }),
      'https://example.com',
    ],
    [
      'a file with the action',
      approval('Write', { file_path: 'src/a.ts', content: 'x' }),
      'Write: src/a.ts',
    ],
    [
      'a file the title already names',
      approval('Edit src/a.ts', { path: 'src/a.ts' }),
      'Edit src/a.ts',
    ],
    ['plain text detail', approval('bash', 'npm test *'), 'bash: npm test *'],
    [
      'unknown fields',
      approval('Call MCP tool files.search', { mode: 'deep' }),
      'Call MCP tool files.search',
    ],
    ['broken JSON', approval('Write', '{"file_path": "src/a'), 'Write'],
    ['an empty detail', approval('Apply file changes', ''), 'Apply file changes'],
  ])('shows %s', (_name, request, expected) => {
    expect(approvalRequestText(request)).toBe(expected)
  })

  it('exposes direction overrides that could disguise a command', () => {
    expect(approvalRequestText(approval('Bash', { command: 'rm \u202Etxt.a' }))).toBe(
      'rm ⟦U+202E⟧txt.a',
    )
  })

  it('keeps a long command short enough for a row', () => {
    const text = approvalRequestText(approval('Bash', { command: 'x'.repeat(5000) }))
    expect(text).toHaveLength(300)
    expect(text.endsWith('…')).toBe(true)
  })
})

it('shows the first question instead of the generic prompt title', () => {
  const question = {
    id: 'q',
    header: 'Scope',
    question: 'Which\nplatforms?',
    options: [],
    multiple: false,
    custom: true,
    secret: false,
    required: true,
    inputType: 'text' as const,
  }
  expect(questionRequestText({ prompt: { title: 'Questions', questions: [question] } })).toBe(
    'Which platforms?',
  )
})
