import { useEffect } from 'react'
import { useCommittedCallback } from '../detail/use-committed-callback'
import { createThreadJump, visibleJumpKeys } from './thread-jump'

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const rowSelector = '[data-task-row-key]'

/** Numbers sit on the row elements, so holding a key never renders the list again. */
export function useThreadJump(list: HTMLElement | null, onJump: (key: string) => void) {
  const jump = useCommittedCallback(onJump)
  useEffect(() => {
    if (!list) return
    const rows = () => [...list.querySelectorAll<HTMLElement>(rowSelector)]
    const controller = createThreadJump({
      mac,
      jump,
      keys: () =>
        visibleJumpKeys(
          rows().map((row) => {
            const { top, bottom } = row.getBoundingClientRect()
            return { key: row.dataset.taskRowKey!, top, bottom }
          }),
          list.getBoundingClientRect(),
        ),
      show: (keys) => {
        for (const row of rows()) {
          const index = keys.indexOf(row.dataset.taskRowKey!)
          if (index < 0) delete row.dataset.jumpNumber
          else row.dataset.jumpNumber = String(index + 1)
        }
      },
    })
    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing || document.querySelector('[role="alertdialog"]')) return
      if (!controller.keydown(event)) return
      // The app also binds Cmd or Ctrl with 1 to 5 to its sections.
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    window.addEventListener('keydown', keydown, true)
    window.addEventListener('keyup', controller.keyup, true)
    window.addEventListener('blur', controller.cancel)
    window.addEventListener('pointerdown', controller.cancel, true)
    return () => {
      controller.cancel()
      window.removeEventListener('keydown', keydown, true)
      window.removeEventListener('keyup', controller.keyup, true)
      window.removeEventListener('blur', controller.cancel)
      window.removeEventListener('pointerdown', controller.cancel, true)
    }
  }, [list, jump])
}
