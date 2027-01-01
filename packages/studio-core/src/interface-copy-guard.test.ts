import { describe, expect, it } from 'vite-plus/test'
import en from './interface-catalogs/en'
import pending from './interface-copy-pending.json'

/** Guards i18n pending copy debt so duplicates, empty strings, or already-translated entries cannot accumulate (#79). */
const MAX_PENDING_INTERFACE_COPY = 3450

describe('interface-copy-pending debt guard', () => {
  it('contains only unique, non-empty, untranslated strings within the tracked ceiling', () => {
    expect(pending.length).toBeLessThanOrEqual(MAX_PENDING_INTERFACE_COPY)
    const seen = new Set<string>()
    for (const entry of pending) {
      expect(entry.trim().length).toBeGreaterThan(0)
      expect(seen.has(entry)).toBe(false)
      expect(Object.hasOwn(en, entry)).toBe(false)
      seen.add(entry)
    }
  })
})
