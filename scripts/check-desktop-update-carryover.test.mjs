import test from 'node:test'
import assert from 'node:assert/strict'
import {
  runThreePhaseCarryoverCheck,
  verifyStableNightlyFeedIsolation,
} from './check-desktop-update-carryover.mjs'

test('3-phase create -> read -> back desktop upgrade/rollback carryover preserves tabs, LAN URLs, bookmarks, and history', () => {
  const result = runThreePhaseCarryoverCheck()
  assert.equal(result.ok, true)
  assert.deepEqual(result.phase1.createdTabIds, ['tab-pinned', 'tab-lan'])
  assert.equal(result.phase2.carriedTabs, 2)
  assert.equal(result.phase2.totalTabsAfterV2Write, 3)
  assert.deepEqual(result.phase3.rollbackTabIds, ['tab-pinned', 'tab-lan', 'tab-v2-added'])
  assert.equal(result.phase3.bookmarkCount, 1)
  assert.equal(result.phase3.historyCount, 1)
})

test('Stable and Nightly desktop update channels stay isolated on separate feeds and app names', () => {
  const result = verifyStableNightlyFeedIsolation(process.cwd())
  assert.equal(result.ok, true)
  assert.equal(result.stableFeed, 'latest')
  assert.equal(result.nightlyFeed, 'nightly')
  assert.equal(result.prereleaseIsolated, true)
  assert.equal(result.appNamesIsolated, true)
})
