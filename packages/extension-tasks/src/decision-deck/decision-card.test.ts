import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vite-plus/test'
import type { StudioExtensionEntry } from '@dovo/protocol'
import { placementViews } from '../studio-extensions/placement'
import { DecisionCard } from './decision-card'
import type { DeckAttempt, DeckEntry } from './deck-model'
import { MorningBriefContent } from './morning-brief'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))
vi.mock('../studio-extensions/placement', async (load) => ({
  ...(await load<typeof import('../studio-extensions/placement')>()),
  ExtensionPlacement: ({ placement }: { placement: string }) =>
    createElement('i', { 'data-host': placement }),
}))

const entry = (updates: Partial<DeckEntry> = {}): DeckEntry => ({
  key: 'a',
  runtimeId: 'desk',
  runtimeName: 'Desk',
  online: true,
  threadTitle: 'Add billing',
  item: {
    id: 'run',
    kind: 'approval',
    runtimeId: 'desk',
    runtimeName: 'desk',
    taskId: 'task',
    title: 'Run a command',
    summary: 'pnpm prisma migrate deploy',
    urgency: 'high',
    createdAt: '2026-03-02T10:00:00.000Z',
    actionChoices: [],
  },
  decisions: ['approve', 'deny', 'snooze'],
  via: 'deck',
  ...updates,
})
const render = (value: DeckEntry, attempt?: DeckAttempt, error?: string) =>
  renderToStaticMarkup(
    createElement(DecisionCard, {
      entry: value,
      attempt,
      error,
      answer: '',
      onAnswerChange: () => {},
      onDecide: () => {},
      onOpenThread: () => {},
    }),
  )
const buttons = (html: string) =>
  [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(
    ([, attributes = '', content = '']) => ({
      label: content.replace(/<[^>]*>/g, '').trim(),
      disabled: / disabled=""/.test(attributes) || /aria-disabled="true"/.test(attributes),
    }),
  )

it('names the computer, the thread and the full command before you approve', () => {
  const html = render(entry())
  expect(html).toContain('Add billing · Desk')
  expect(html).toContain('pnpm prisma migrate deploy')
  expect(html).toContain('data-host="decision-card"')
  expect(buttons(html)).toEqual([
    { label: 'Allow once', disabled: false },
    { label: 'Reject', disabled: false },
    { label: 'Snooze for 1 hour', disabled: false },
    { label: 'Open thread', disabled: false },
  ])
})

it('blocks decisions for an offline computer and still opens the thread', () => {
  const states = buttons(render(entry({ online: false })))
  expect(states.filter(({ disabled }) => !disabled).map(({ label }) => label)).toEqual([
    'Open thread',
  ])
})

it('offers only the same decision again after a lost reply', () => {
  const html = render(
    entry(),
    { requestId: 'one', decision: 'approve', phase: 'unconfirmed' },
    'The request timed out.',
  )
  expect(html).toContain('The request timed out.')
  expect(buttons(html).map(({ label }) => label)).toEqual(['Send again'])
})

it('offers the answers of a question and never Approve', () => {
  const value = entry()
  const html = render({
    ...value,
    item: { ...value.item, kind: 'question', title: 'Which database?' },
    decisions: ['answer', 'deny'],
    question: {
      fieldId: 'q',
      mode: 'choice',
      choices: [
        { label: 'Postgres', value: 'pg' },
        { label: 'SQLite', value: 'sqlite' },
      ],
    },
  })
  expect(buttons(html).map(({ label }) => label)).toEqual([
    'Postgres',
    'SQLite',
    'Reject',
    'Open thread',
  ])
})

const brief = {
  id: 'brief',
  generatedAt: '2026-03-02T07:00:00.000Z',
  periodHours: 12,
  shippedPrs: 3,
  verifiedTurns: 8,
  blockedCount: 1,
  totalSpendUsd: 4.5,
  savedByLocalLlmUsd: 0,
  loopBreakerPauses: 0,
  highlights: ['Approve the release'],
}

it('shows the morning totals and leaves out savings that were not measured', () => {
  const html = renderToStaticMarkup(createElement(MorningBriefContent, { brief }))
  expect(html).toContain('data-unified-block="MetricGrid"')
  expect(html).toContain('$4.50')
  expect(html).toContain('Approve the release')
  expect(html).not.toContain('Saved by local models')
  expect(
    renderToStaticMarkup(
      createElement(MorningBriefContent, { brief: { ...brief, savedByLocalLlmUsd: 1.2 } }),
    ),
  ).toContain('$1.20')
})

it('hosts only enabled extension views that asked for the place', () => {
  const extension = (id: string, enabled: boolean, placement: string) =>
    ({
      id,
      enabled,
      installed: {
        name: id,
        contributions: [
          { id: 'view', kind: 'view', placement },
          { id: 'tool', kind: 'tool' },
        ],
      },
    }) as unknown as StudioExtensionEntry
  const entries = [
    extension('card', true, 'decision-card'),
    extension('off', false, 'decision-card'),
    extension('bar', true, 'status-bar'),
    extension('page', true, 'page'),
  ]
  const ids = (placement: Parameters<typeof placementViews>[1]) =>
    placementViews(entries, placement).map(({ entry: value }) => value.id)
  expect(ids('decision-card')).toEqual(['card'])
  expect(ids('status-bar')).toEqual(['bar'])
  expect(ids('diff-lens')).toEqual([])
})
