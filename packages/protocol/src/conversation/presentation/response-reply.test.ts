import { expect, it } from 'vite-plus/test'
import {
  parseUserMessageQuotes,
  responseReply,
  responseSelectionReply,
  userMessagePreview,
} from './response-reply.js'
import { agentChoiceDisplayName, turnSettingsBadge } from '../../tasks/acp-harness.js'
import { defaultTaskHarness } from '../../workspace.js'

it('references the original assistant ID and keeps its quote bounded', () => {
  const reply = responseReply({ id: 'message-1', text: 'First line\n' + 'x'.repeat(10000) })
  expect(reply).toContain('"message-1"')
  expect(reply).toContain('conversation_read')
  expect(reply).toContain('> First line\n> ')
  expect(reply.endsWith('\n> …\n\n')).toBe(true)
  expect(reply.length).toBeLessThan(700)
})

it('parses reply quotes and surrounding user text without exposing prompt boilerplate', () => {
  const text =
    'Try these as well\n\n' +
    responseSelectionReply(
      '53b0088a-2c8e-42ce-a3af-11c351563075',
      'refund with the parent field pointing at the original payment.\nAn import with operation: delete for the original payment.',
    )
  const segments = parseUserMessageQuotes(text)
  expect(segments).toEqual([
    { kind: 'text', text: 'Try these as well' },
    {
      kind: 'quote',
      messageId: '53b0088a-2c8e-42ce-a3af-11c351563075',
      label: 'Reply',
      quote:
        'refund with the parent field pointing at the original payment.\nAn import with operation: delete for the original payment.',
    },
  ])
  expect(userMessagePreview(text)).toBe(
    'Try these as well · “refund with the parent field pointing at the original payment. An import with…”',
  )
})

it('parses plain blockquotes and cited plan blocks cleanly', () => {
  const segments = parseUserMessageQuotes(
    '[Cited from proposed plan — Auth flow]\n> Keep HTTP for LAN.\n\nSounds good\n\n> Standalone quote line',
  )
  expect(segments).toEqual([
    { kind: 'quote', label: 'Cited from proposed plan — Auth flow', quote: 'Keep HTTP for LAN.' },
    { kind: 'text', text: 'Sounds good' },
    { kind: 'quote', quote: 'Standalone quote line' },
  ])
})

it('builds friendly queued-message harness pills and avoids duplicate picker names', () => {
  const antigravity = {
    ...defaultTaskHarness('acp'),
    endpoint: 'agy',
    args: ['acp'],
    model: 'gemini-4-neon',
    reasoning: 'xhigh',
  }
  const badge = turnSettingsBadge({
    provider: 'acp',
    model: 'gemini-4-neon',
    reasoning: 'xhigh',
    harness: antigravity,
  })
  expect(badge.iconProvider).toBe('antigravity')
  expect(badge.harnessName).toBe('Antigravity')
  expect(badge.pillLabel).toBe('4 Neon · Extra')
  expect(badge.fullLabel).toBe('Antigravity · 4 Neon · Extra')

  expect(
    agentChoiceDisplayName({
      ...defaultTaskHarness('claude'),
      id: 'dovo:claude',
      name: 'Claude Code',
    }),
  ).toBe('Claude Code')
  expect(
    agentChoiceDisplayName({
      ...defaultTaskHarness('vibe'),
      id: 'dovo:vibe',
      name: 'Mistral Vibe',
    }),
  ).toBe('Mistral Vibe')
  expect(
    agentChoiceDisplayName({ ...defaultTaskHarness('claude'), id: 'custom-1', name: 'Reviewer' }),
  ).toBe('Reviewer · Claude')
  expect(
    agentChoiceDisplayName({
      ...defaultTaskHarness('claude'),
      id: 'custom-2',
      name: 'Work Claude',
    }),
  ).toBe('Work Claude')
})
