import { describe, expect, it } from 'vite-plus/test'
import {
  APPROVAL_SCOPE_COPY,
  MODEL_SELECTION_DESCRIPTIONS,
  THREAD_DENSITY_LABELS,
  approvalScopeLabel,
  formatThreadHandoffLinks,
  mergeInboxState,
} from './wave6-continuity.js'

describe('Wave 6 continuity & shared copy helpers (#24, #26, #29, #30, #42)', () => {
  it('merges read and dismissed Activity Inbox keys monotonically without duplicates (#24)', () => {
    const merged = mergeInboxState(
      { readKeys: ['a', 'b'], dismissedKeys: ['x'], updatedAt: '2026-12-20T10:00:00.000Z' },
      { readKeys: ['b', 'c'], dismissedKeys: ['x', 'y'], updatedAt: '2026-12-20T11:00:00.000Z' },
    )
    expect(merged.readKeys).toEqual(['b', 'c', 'a'])
    expect(merged.dismissedKeys).toEqual(['x', 'y'])
    expect(merged.updatedAt).toBe('2026-12-20T11:00:00.000Z')
  })

  it('formats consistent thread handoff deep links and studio links (#26)', () => {
    expect(formatThreadHandoffLinks('rt-1', 'task/42')).toEqual({
      deepLink: 'dovo://task/task%2F42',
      studioLink: 'studio:rt-1:thread:task/42',
    })
  })

  it('exposes aligned density labels, Tune/Maestro descriptions, and approval scope copy (#29, #30, #42)', () => {
    expect(THREAD_DENSITY_LABELS).toEqual({
      minimal: 'Minimal',
      compact: 'Compact',
      comfortable: 'Comfortable',
    })
    expect(MODEL_SELECTION_DESCRIPTIONS.auto).toContain('Tune')
    expect(MODEL_SELECTION_DESCRIPTIONS.smart).toContain('Maestro')
    expect(approvalScopeLabel('once')).toBe(APPROVAL_SCOPE_COPY.once)
    expect(approvalScopeLabel('session')).toBe('Allow for this thread')
    expect(approvalScopeLabel('always')).toBe('Always allow')
    expect(approvalScopeLabel('deny')).toBe('Deny')
  })
})
