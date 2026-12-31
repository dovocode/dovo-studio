import { describe, expect, it } from 'vite-plus/test'
import { cleanupEffect, storageCategories, storageSize } from './storage-model'

describe('storageCategories', () => {
  it('adds indexes to their table and puts the rest last', () => {
    const rows = storageCategories([
      { name: 'activity', bytes: 600 },
      { name: 'sqlite_autoindex_activity_1', bytes: 100 },
      { name: 'conversation_items', bytes: 100 },
      { name: 'checkpoint_blobs', bytes: 40 },
      { name: 'attachment_blobs', bytes: 60 },
      { name: 'conversation_search_data', bytes: 50 },
      { name: 'devices', bytes: 150 },
      { name: 'bot_items', bytes: 0 },
    ])
    expect(rows).toEqual([
      { label: 'Tool output and activity', bytes: 700, share: 700 / 1100 },
      { label: 'Threads and messages', bytes: 140, share: 140 / 1100 },
      { label: 'Attachments', bytes: 60, share: 60 / 1100 },
      { label: 'Search index', bytes: 50, share: 50 / 1100 },
      { label: 'Everything else', bytes: 150, share: 150 / 1100 },
    ])
  })

  it('accepts an empty database', () => {
    expect(storageCategories([])).toEqual([])
  })

  it('groups blobs_store and telemetry caches into dedicated categories', () => {
    const rows = storageCategories([
      { name: 'blobs_store', bytes: 500 },
      { name: 'peer_pull_cache', bytes: 200 },
      { name: 'remote_mcp_events', bytes: 100 },
    ])
    expect(rows).toEqual([
      { label: 'Blobs store', bytes: 500, share: 500 / 800 },
      { label: 'Pull requests and forges', bytes: 200, share: 200 / 800 },
      { label: 'Tool output and activity', bytes: 100, share: 100 / 800 },
    ])
  })
})

it('formats sizes with one decimal until 100', () => {
  expect(storageSize(0)).toBe('0 B')
  expect(storageSize(1536)).toBe('1.5 KB')
  expect(storageSize(250 * 1024 * 1024)).toBe('250 MB')
  expect(storageSize(3.25 * 1024 ** 3)).toBe('3.3 GB')
})

describe('cleanupEffect', () => {
  const gigabyte = 1024 ** 3
  const megabyte = 1024 ** 2

  it('shows both sizes when they read differently', () => {
    expect(cleanupEffect({ beforeBytes: 3 * gigabyte, afterBytes: 2 * gigabyte })).toEqual({
      kind: 'resized',
      before: '3.0 GB',
      after: '2.0 GB',
    })
  })

  it('shows the freed space when both sizes read the same', () => {
    expect(
      cleanupEffect({ beforeBytes: 3 * gigabyte, afterBytes: 3 * gigabyte - 8 * megabyte }),
    ).toEqual({ kind: 'smaller', freed: '8.0 MB' })
  })

  it('does not claim a smaller file when nothing was returned to the disk', () => {
    expect(cleanupEffect({ beforeBytes: gigabyte, afterBytes: gigabyte })).toEqual({
      kind: 'unchanged',
    })
  })
})
