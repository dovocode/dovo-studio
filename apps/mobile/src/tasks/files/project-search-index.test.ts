import { describe, expect, it } from 'vite-plus/test'
import { ProjectSearchCoordinator } from './project-search-index'

describe('Refresh project search when a checkout is replaced in place (#65)', () => {
  it('invalidates search index on checkout replacement at the same path, keeps the query, ignores late old replies, and finds only new.ts in both modes', () => {
    const coordinator = new ProjectSearchCoordinator<string[]>({
      connectionKey: 'http://192.168.1.10:3000|tok-1',
      taskId: 'task-1',
      checkoutId: '',
      rootFingerprint: 'path:/work/app|inode:1001|rev:0',
    })

    // 1. User searches in file-names mode on checkout 1 (contains old.ts)
    coordinator.setMode('files')
    coordinator.setQuery('ts')
    const oldFilesTicket = coordinator.beginSearch()
    expect(coordinator.acceptReply(oldFilesTicket, ['old.ts'])).toBe(true)
    expect(coordinator.currentResult()?.data).toEqual(['old.ts'])

    // Start another in-flight request against checkout 1 right before replacement
    const lateOldTicket = coordinator.beginSearch()

    // 2. Replace checkout in place at the exact same path with new checkout (contains new.ts)
    const transition = coordinator.updateRoot({
      connectionKey: 'http://192.168.1.10:3000|tok-1',
      taskId: 'task-1',
      checkoutId: '',
      rootFingerprint: 'path:/work/app|inode:2002|rev:1',
    })
    expect(transition.invalidated).toBe(true)
    // Query stays intact and stale result is immediately invalidated
    expect(coordinator.getQuery()).toBe('ts')
    expect(coordinator.currentResult()).toBeUndefined()

    // 3. Late reply from former checkout arrives after replacement -> MUST be ignored
    expect(coordinator.acceptReply(lateOldTicket, ['old.ts'])).toBe(false)
    expect(coordinator.currentResult()).toBeUndefined()

    // 4. Fresh file-names search returns only new.ts
    const newFilesTicket = coordinator.beginSearch()
    expect(newFilesTicket.fresh).toBe(true)
    expect(coordinator.acceptReply(newFilesTicket, ['new.ts'])).toBe(true)
    expect(coordinator.currentResult()?.data).toEqual(['new.ts'])

    // 5. Switch to code-contents search mode on the replacement checkout -> finds only new.ts
    coordinator.setMode('content')
    coordinator.setQuery('export')
    const newContentTicket = coordinator.beginSearch()
    expect(coordinator.acceptReply(newContentTicket, ['new.ts:1:export const ok = true'])).toBe(
      true,
    )
    expect(coordinator.currentResult()?.data).toEqual(['new.ts:1:export const ok = true'])
  })
})
