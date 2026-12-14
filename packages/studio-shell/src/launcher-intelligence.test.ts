import { expect, it } from 'vite-plus/test'
import {
  suggestedAction,
  investigationPrompt,
  currencyInput,
  relatedCandidates,
  relatedResults,
} from './launcher-intelligence'

it('accepts explicit currency pairs and keeps expressions local', () => {
  expect(currencyInput('125.5 eur to USD')).toEqual({ amount: 125.5, from: 'EUR', to: 'USD' })
  expect(currencyInput('-2,5 GBP → JPY')?.amount).toBe(-2.5)
  for (const text of [
    '15 kg to lb',
    '1 EUR to EUR',
    '1 EUR to XYZ',
    'https://example.test/1 EUR to USD',
    '1234',
  ])
    expect(currencyInput(text)).toBeUndefined()
})
it('sends only reviewed labels from the selected computer and never resolves invented actions', () => {
  const entry = {
    id: 'secret-link',
    runtimeId: 'work',
    taskId: 'token',
    title: 'Checkout',
    category: 'Issue',
    detail: 'Acme',
  }
  const other = { ...entry, runtimeId: 'home', title: 'Private' }
  const next = { ...entry, id: 'other', title: 'Purchase' }
  const { rows, context } = relatedCandidates([entry, other, next], 'work')
  expect(context).toBe('[1,"Issue","Checkout","Acme"]\n[2,"Issue","Purchase","Acme"]')
  expect(relatedResults('[2,2,1]', rows)).toEqual([next, entry])
  for (const answer of ['not JSON', '[0]', '[1,3]', '["1"]', '{"run":"cancel"}', '[1.2]'])
    expect(() => relatedResults(answer, rows)).toThrow('invalid result')
  const many = relatedCandidates(
    Array.from({ length: 500 }, () => ({ ...entry, title: '"'.repeat(500) })),
    'work',
  )
  expect(many.context.length).toBeLessThan(16000)
})

it('suggests a local action without attaching the previous window or trusting a lookalike site', () => {
  expect(suggestedAction({ app: 'Browser', url: 'https://github.com/x/y/pull/42' }, '')?.[0]).toBe(
    'Review pull request',
  )
  expect(
    suggestedAction({ app: 'Browser', url: 'https://github.com.example.com/x/y/pull/42' }, ''),
  ).toBeUndefined()
  expect(suggestedAction(undefined, 'TypeError: undefined')?.[0]).toBe('Diagnose error')
  expect(suggestedAction({ app: 'Slack' }, '')?.[0]).toBe('Summarize discussion')
  expect(investigationPrompt('one\n"two"')).toContain(JSON.stringify('one\n"two"'))
})
