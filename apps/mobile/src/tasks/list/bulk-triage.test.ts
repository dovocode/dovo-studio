import { describe, expect, it } from 'vite-plus/test'
import {
  clearBulkTriage,
  EMPTY_BULK_TRIAGE,
  executeBulkTriage,
  pruneBulkTriage,
  selectAllForBulkTriage,
  toggleBulkSelection,
} from './bulk-triage.js'

describe('mobile bulk thread triage selection', () => {
  it('toggles, selects all, prunes removed threads, and clears cleanly', () => {
    let state = toggleBulkSelection(EMPTY_BULK_TRIAGE, 't1')
    expect(state).toEqual({ active: true, selectedIds: ['t1'] })

    state = toggleBulkSelection(state, 't2')
    expect(state.selectedIds).toEqual(['t1', 't2'])

    state = toggleBulkSelection(state, 't1')
    expect(state).toEqual({ active: true, selectedIds: ['t2'] })

    state = selectAllForBulkTriage(['t1', 't2', 't2', 't3'])
    expect(state.selectedIds).toEqual(['t1', 't2', 't3'])

    state = pruneBulkTriage(state, new Set(['t1', 't3']))
    expect(state.selectedIds).toEqual(['t1', 't3'])

    expect(clearBulkTriage()).toEqual(EMPTY_BULK_TRIAGE)
  })

  it('#95 supports unpin and wake-now bulk actions with partial-failure summary', async () => {
    const res = await executeBulkTriage('wake-now', ['b1', 'b2'], async (id) => {
      if (id === 'b2') throw new Error('Bot is paused')
    })
    expect(res.succeededIds).toEqual(['b1'])
    expect(res.failed).toEqual([{ taskId: 'b2', error: 'Bot is paused' }])
    expect(res.summary).toContain('1 succeeded, 1 failed')

    const unpinned = await executeBulkTriage('unpin', ['t1'], async () => {})
    expect(unpinned.succeededIds).toEqual(['t1'])
    expect(unpinned.failed).toEqual([])
  })
})
