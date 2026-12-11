import { describe, expect, it } from 'vite-plus/test'
import {
  clearBulkTriage,
  EMPTY_BULK_TRIAGE,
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
})
