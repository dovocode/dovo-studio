import { describe, expect, it } from 'vite-plus/test'
import {
  buildQueueRowAccessibilityTargets,
  computeQueueActionBarLayout,
  hitRectsOverlap,
} from './message-queue-a11y'

describe('queued message VoiceOver target separation (#54)', () => {
  it('keeps Remove, Edit, and Send now as non-overlapping item-named targets at standard and large text', () => {
    for (const fontScale of [1, 1.35, 1.8]) {
      const layout = computeQueueActionBarLayout({ rowWidth: 390, fontScale })
      expect(layout.rects.map((r) => r.id)).toEqual(['edit', 'remove', 'send-now'])
      for (let i = 0; i < layout.rects.length; i++) {
        for (let j = i + 1; j < layout.rects.length; j++) {
          expect(hitRectsOverlap(layout.rects[i]!, layout.rects[j]!)).toBe(false)
        }
      }
      expect(layout.stacked).toBe(fontScale >= 1.25)
    }
  })

  it('removes only item two without starting a prompt, including after reordering', () => {
    const initialQueue = [
      { id: 'q-1', text: 'Inspect API schema' },
      { id: 'q-2', text: 'Deploy hotfix' },
      { id: 'q-3', text: 'Update changelog' },
    ]
    const actionsFired: Array<{ action: string; messageId: string }> = []

    const activateRemoveAtIndex = (queue: typeof initialQueue, index: number) => {
      const item = queue[index]!
      const targets = buildQueueRowAccessibilityTargets({
        messageId: item.id,
        index,
        preview: item.text,
        canEdit: true,
        removeDisabled: false,
        sendDisabled: false,
        sendWhenIdle: true,
        queueSendNowSupported: true,
      })
      const removeTarget = targets.find((t) => t.id === 'remove')!
      const sendTarget = targets.find((t) => t.id === 'send-now')!
      expect(removeTarget.label).toContain(`queued message ${index + 1}`)
      expect(removeTarget.label).toContain(item.text)
      expect(sendTarget.label).toContain(item.text)
      expect(removeTarget.label).not.toBe(sendTarget.label)

      actionsFired.push({ action: 'remove', messageId: removeTarget.messageId })
      return queue.filter((entry) => entry.id !== removeTarget.messageId)
    }

    // Focus Remove on item two ("Deploy hotfix") and double-tap: only item two disappears, no prompt starts.
    const afterFirstRemove = activateRemoveAtIndex(initialQueue, 1)
    expect(afterFirstRemove.map((q) => q.id)).toEqual(['q-1', 'q-3'])
    expect(actionsFired).toEqual([{ action: 'remove', messageId: 'q-2' }])

    // Reorder remaining items so q-3 is first and q-1 is second, then remove item two again.
    const reordered = [afterFirstRemove[1]!, afterFirstRemove[0]!]
    const afterSecondRemove = activateRemoveAtIndex(reordered, 1)
    expect(afterSecondRemove.map((q) => q.id)).toEqual(['q-3'])
    expect(actionsFired).toEqual([
      { action: 'remove', messageId: 'q-2' },
      { action: 'remove', messageId: 'q-1' },
    ])
  })
})
