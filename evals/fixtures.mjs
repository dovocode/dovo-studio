import { governanceFixtures } from './governance-fixtures.mjs'
import { frontierProtocolFixtures } from './frontier-protocol-fixtures.mjs'

const atlas = {
  name: 'Atlas',
  provider: 'Codex',
  model: 'atlas',
  reference: 'model:harness%3Acodex/atlas',
  reasoningLevels: [
    { id: 'low', name: 'Low' },
    { id: 'high', name: 'High' },
  ],
}
const pro = { ...atlas, model: 'atlas-pro', name: 'Atlas Pro', reference: atlas.reference + '-pro' }

export const fixtures = [
  {
    id: 'files/name-before-directory',
    task: 'paths',
    input: [['chat/index.ts', 'src/live-chat.ts', 'src/chat.ts', 'chart.ts'], 'CHAT'],
    expected: ['src/chat.ts', 'src/live-chat.ts', 'chat/index.ts', 'chart.ts'],
  },
  {
    id: 'files/unicode-limit',
    task: 'paths',
    input: [['café/menu.md', 'café.ts', 'notes'], 'cafe\u0301', 1],
    expected: ['café.ts'],
  },
  {
    id: 'title/prefix-and-quotes',
    task: 'title',
    input: ['Title: "Keep drafts offline"'],
    expected: 'Keep drafts offline',
  },
  {
    id: 'title/fenced',
    task: 'title',
    input: ['```text\n**Restore the tray**\n```'],
    expected: 'Restore the tray',
  },
  {
    id: 'title/reject-multiline',
    task: 'title',
    input: ['Update the tray\nMore text'],
    expected: null,
  },
  {
    id: 'pull/files',
    task: 'breakdown',
    input: [
      [
        { path: 'src/form.ts' },
        { path: 'src/form.test.ts' },
        { path: 'README.md' },
        { path: '__mocks__/store.ts' },
        { path: 'pnpm-lock.yaml' },
        { path: 'src/form.test.ts', attributes: { generated: true } },
      ],
    ],
    expected: { normal: 1, tests: 1, docs: 1, mocks: 1, generated: 2 },
  },
  {
    id: 'pull/binary-and-lines',
    task: 'breakdown',
    input: [
      [
        { path: 'app.ts', additions: 4, deletions: 2 },
        { path: 'image.png' },
        { path: 'docs/help.md', additions: 1 },
      ],
      'lines',
    ],
    expected: { normal: 6, docs: 1 },
  },
  {
    id: 'mention/encoded',
    task: 'parse',
    input: ['model:acp%3Amy%20agent/org%2Fatlas?reasoning=extra%20high'],
    expected: { harness: 'acp:my agent', model: 'org/atlas', reasoning: 'extra high' },
  },
  {
    id: 'mention/malformed-override',
    task: 'parse',
    input: ['model:acp/atlas?reasoning=%00'],
    expected: null,
  },
  {
    id: 'mention/exact-first',
    task: 'models',
    input: [[pro, atlas], 'atlas'],
    expected: ['atlas', 'atlas-pro'],
  },
  { id: 'mention/effort-prefix', task: 'levels', input: [atlas, 'atlas hi'], expected: ['high'] },
  { id: 'mention/outside-catalog', task: 'levels', input: [atlas, 'atlas ultra'], expected: [] },
  {
    id: 'tool/outline',
    task: 'codeIntel',
    input: [{ action: 'outline', path: 'src/index.ts', depth: 2 }],
    expected: true,
  },
  {
    id: 'tool/invalid-depth',
    task: 'codeIntel',
    input: [{ action: 'outline', depth: 0 }],
    expected: false,
  },
  {
    id: 'tool/unknown-field',
    task: 'codeIntel',
    input: [{ action: 'outline', unexpected: true }],
    expected: false,
  },
  {
    id: 'tool/verify-test',
    task: 'verifyRun',
    input: [{ kind: 'test', paths: ['src/tray.test.ts'], timeoutMs: 1000 }],
    expected: true,
  },
  {
    id: 'tool/timeout-cap',
    task: 'verifyRun',
    input: [{ kind: 'test', timeoutMs: 180001 }],
    expected: false,
  },
  { id: 'tool/invalid-kind', task: 'verifyRun', input: [{ kind: 'unknown' }], expected: false },
  ...governanceFixtures,
  ...frontierProtocolFixtures,
]
