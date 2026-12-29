import { expect, it } from 'vite-plus/test'
import { createRuntimeReadCache } from '../../runtime/cache/read-cache.js'
import { runtimeProfile } from '../../runtime/connection/runtime-fleet.js'
import { decode } from '../../shared/schema.js'
import { explainProvisionalUsage, type ProvisionalUsage } from './provisional-usage.js'
import { mergeUsageNotices, type UsageHistoryResult } from './usage-history.js'
import { refreshUsageEntry } from './usage-refresh.js'

const generic = 'codex: excluded CLI records; usage may be incomplete.'
const gap = (extra: Partial<ProvisionalUsage> = {}): ProvisionalUsage => ({
  provider: 'codex',
  from: '2026-12-28T10:00:00.000Z',
  to: '2026-12-28T10:05:00.000Z',
  reason: 'missing-total',
  requests: 2,
  tokens: 2400,
  estimatedCostUsd: 0.02,
  notice: generic,
  source: 'directory',
  ...extra,
})
const moment = (value: string) =>
  new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

it('replaces the generic warning with the range, the reason and a separate estimate', () => {
  const history = {
    notices: ['Pricing is offline.', generic],
    transcriptNoticeSources: { [generic]: ['directory'] },
    provisional: [gap()],
  }
  const explained = explainProvisionalUsage(history)
  const text = `Codex totals are provisional from ${moment(gap().from)} to ${moment(gap().to)}: 2 requests have no running total yet. 2k tokens (estimated $0.02) are not in the totals.`
  expect(explained.notices).toEqual(['Pricing is offline.', text])
  expect(explained.transcriptNoticeSources).toMatchObject({ [text]: ['directory'] })
  expect(history.notices).toContain(generic)
})

it('keeps the generic warning from an older computer and accepts an unknown reason', () => {
  const old = { notices: [generic] }
  expect(explainProvisionalUsage(old)).toBe(old)
  const [text] = explainProvisionalUsage({
    notices: [generic],
    provisional: [gap({ reason: 'later', tokens: undefined, estimatedCostUsd: undefined })],
  }).notices
  expect(text).toContain('some counters are not confirmed.')
  expect(text).not.toContain('tokens')
})

it('shows the newest ranges and counts the rest', () => {
  const at = (hour: number) => `2026-12-28T0${hour}:00:00.000Z`
  const { notices } = explainProvisionalUsage({
    notices: [generic],
    provisional: [1, 2, 3, 4, 5].map((hour) => gap({ from: at(hour), to: at(hour) })),
  })
  expect(notices).toHaveLength(4)
  expect(notices[0]).toContain(`provisional at ${moment(at(5))}`)
  expect(notices[3]).toBe('2 earlier provisional ranges.')
})

it('explains the range once when two runtimes on one computer read the same history', async () => {
  const values = new Map<string, string>()
  const refresh = async (id: string) => {
    const profile = runtimeProfile({
      address: `http://${id}:51464`,
      token: 'device-token-1234567890',
    })
    const cache = createRuntimeReadCache(
      profile.connection,
      {
        getItem: async (key) => values.get(key) ?? null,
        setItem: async (key, value) => values.set(key, value),
        removeItem: async (key) => values.delete(key),
        removePrefix: async () => {},
      },
      async () => id,
    )
    const published: UsageHistoryResult[] = []
    const notices = await refreshUsageEntry({
      profile,
      cache,
      connected: true,
      force: false,
      kind: 'history',
      refresh: async () => {},
      publish: (history) => published.push(history),
      read: async (_profile, _path, _input, schema) =>
        decode(schema, {
          sourceId: id,
          records: [],
          notices: [generic],
          transcriptNoticeSources: { [generic]: ['directory'] },
          provisional: [gap()],
        }),
    })
    return { id, notices, sources: published.at(-1)?.transcriptNoticeSources }
  }
  const shown = mergeUsageNotices([await refresh('first'), await refresh('second')])
  expect(shown.first).toContain('Codex totals are provisional from')
  expect(shown.first).not.toContain(generic)
  expect(shown.second).toBe('')
})
