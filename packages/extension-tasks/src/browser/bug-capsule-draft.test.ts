import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BugCapsule } from '@dovo/protocol'
import { expect, it, vi } from 'vite-plus/test'
import { BugCapsuleSummary } from './bug-capsule-action'
import { bugCapsuleDraft, bugCapsuleProblems } from './bug-capsule-draft'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))

const at = '2026-01-01T00:00:00.000Z'
const request = { method: 'GET', durationMs: 4, headers: {}, failed: false, status: 200 }
const capsule: BugCapsule = {
  id: 'capsule-1',
  createdAt: at,
  url: 'http://localhost:3000/pay',
  viewport: { width: 1280, height: 720 },
  domSnippet: '',
  consoleEntries: [
    { level: 'log', message: 'ready', timestamp: at },
    { level: 'error', message: 'Total is undefined\n  at pay.tsx:4', timestamp: at },
  ],
  networkEntries: [
    { ...request, url: 'http://localhost:3000/ok' },
    { ...request, url: 'http://localhost:3000/api/total', status: 500 },
    { ...request, url: 'http://localhost:4000/', status: 0, failed: true, errorText: 'refused' },
  ],
  devServerStderrTail: '',
  redactedFieldCount: 2,
}

it('keeps errors and failed requests, and drops lines that work', () => {
  expect(bugCapsuleProblems(capsule)).toEqual({
    consoleErrors: ['Total is undefined\n  at pay.tsx:4'],
    failedRequests: [
      'GET http://localhost:3000/api/total 500',
      'GET http://localhost:4000/ refused',
    ],
  })
})

it('gives the agent the capsule ID and one line per problem', () => {
  const draft = bugCapsuleDraft(capsule)
  expect(draft).toContain('bug capsule capsule-1')
  expect(draft).toContain('- Total is undefined at pay.tsx:4')
  expect(draft).toContain('Failed requests (2):')
  expect(bugCapsuleDraft({ ...capsule, consoleEntries: [], networkEntries: [] })).not.toContain(
    'Console errors',
  )
})

it('shows a zero count instead of hiding a clean section', () => {
  const html = renderToStaticMarkup(createElement(BugCapsuleSummary, { capsule }))
  expect(html).toMatch(/Server errors <span[^>]*>0</)
  expect(html).toContain('Removed values: 2')
})
