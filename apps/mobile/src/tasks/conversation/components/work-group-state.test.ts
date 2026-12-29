import { describe, expect, it } from 'vite-plus/test'
import {
  orderWorkLogChronologically,
  ParentWorkLogStateStore,
  stableWorkGroupKey,
} from './work-group-state'

describe('parent work log continuity when child launches (#45)', () => {
  it('preserves chronological order, expanded command output, and parent scroll offset across child navigation', () => {
    const store = new ParentWorkLogStateStore()
    const parentEventsBeforeChild = [{ id: 'cmd-1' }, { id: 'cmd-2' }]
    const keyBefore = stableWorkGroupKey('assistant-1', parentEventsBeforeChild, 0)

    // User expands parent command output and scrolls to y = 640.
    store.setExpanded(keyBefore, true)
    store.saveScrollOffset('host-a:parent-thread', 640)

    // Child worker launches and additional tool rows shift indices (endIndex changes from 1 -> 3).
    const timeline = orderWorkLogChronologically([
      {
        id: 'child-row',
        kind: 'child-launch',
        timestampMs: 2000,
        sequence: 3,
        label: 'Spawned QA child',
        childThreadId: 'child-1',
      },
      { id: 'cmd-1', kind: 'parent-action', timestampMs: 1000, sequence: 1, label: 'pnpm test' },
      { id: 'cmd-2', kind: 'parent-action', timestampMs: 1500, sequence: 2, label: 'git diff' },
      {
        id: 'cmd-3',
        kind: 'parent-action',
        timestampMs: 2500,
        sequence: 4,
        label: 'verify output',
      },
    ])
    expect(timeline.map((item) => item.id)).toEqual(['cmd-1', 'cmd-2', 'child-row', 'cmd-3'])

    // Even after child thread round-trip and index shift, stable key keeps the parent command result expanded.
    const parentEventsAfterChild = [{ id: 'cmd-1' }, { id: 'cmd-2' }, { id: 'cmd-3' }]
    const keyAfter = stableWorkGroupKey('assistant-1', parentEventsAfterChild, 0)
    expect(keyAfter).toBe(keyBefore)
    expect(store.getExpanded(keyAfter)).toBe(true)
    expect(store.getScrollOffset('host-a:parent-thread')).toBe(640)
  })
})
