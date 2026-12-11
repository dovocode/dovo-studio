import { describe, expect, it } from 'vite-plus/test'
import {
  computeAutoClearedMobileNotifications,
  createMobileScrollFreezeController,
} from './scroll-freeze.js'

describe('mobile thread list scroll freeze & notification auto-clear', () => {
  it('holds thread order stable while scrolling and applies updates after release', () => {
    const ctrl = createMobileScrollFreezeController<{ id: string; title: string }>()
    ctrl.setItems([
      { id: 't1', title: 'First' },
      { id: 't2', title: 'Second' },
    ])
    ctrl.onScrollStart()
    const during = ctrl.setItems([
      { id: 't2', title: 'Second (new reply)' },
      { id: 't1', title: 'First' },
    ])
    expect(during.map((t) => t.id)).toEqual(['t1', 't2'])
    expect(ctrl.onScrollEnd().map((t) => t.id)).toEqual(['t2', 't1'])
  })

  it('auto-clears mobile notifications for threads viewed on another client', () => {
    const ids = computeAutoClearedMobileNotifications(
      [
        { id: 'notif-1', taskId: 't1', turnId: 'turn-9' },
        { id: 'notif-2', taskId: 't2', viewedRevision: 4 },
      ],
      [
        { id: 't1', lastViewedTurnId: 'turn-9' },
        { id: 't2', viewedRevision: 2 },
      ],
    )
    expect(ids).toEqual(['notif-1'])
  })
})
