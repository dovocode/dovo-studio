import { useEffect, useRef } from 'react'
import { createThreadJump, jumpLimit } from '../list/thread-jump'

const primary = 'button.studio-thread-card, button[data-browser-tab-select]'
const editable =
  'input, textarea, select, [role="textbox"], [role="combobox"], .xterm, [data-terminal], .cm-editor, .monaco-editor'
const overlay = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

function visibleRows(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLButtonElement>(primary)].filter(
    (button) => !button.disabled && button.getClientRects().length && !button.closest('[inert]'),
  )
}

export function useWorkspaceNavigation(
  clearSearch: () => void,
  onTypeShortcut?: (index: number) => void,
) {
  const sidebarRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let returnTo: HTMLElement | undefined
    let pinned: HTMLButtonElement[] = []
    const jump = createThreadJump({
      mac: /Mac|iPhone|iPad/.test(navigator.platform),
      keys: () => {
        const section = sidebarRef.current?.querySelector<HTMLElement>('[data-section="pinned"]')
        if (section) {
          pinned = visibleRows(section).slice(0, jumpLimit)
        } else {
          const rows = [
            ...(sidebarRef.current?.querySelectorAll<HTMLElement>(
              '[data-workspace-pinned="true"]',
            ) ?? []),
          ]
          pinned = rows.flatMap((row) => visibleRows(row)).slice(0, jumpLimit)
        }
        return pinned.map((_, index) => String(index + 1))
      },
      show: (keys) => {
        for (const [index, button] of pinned.entries()) {
          const row = button.closest<HTMLElement>('[data-workspace-kind]')
          if (!row) continue
          // Reuse the Threads number badge on all three kinds of pinned row.
          if (keys.length) {
            row.dataset.taskRowKey = keys[index]
            row.dataset.jumpNumber = keys[index]
          } else {
            delete row.dataset.taskRowKey
            delete row.dataset.jumpNumber
          }
        }
        if (!keys.length) pinned = []
      },
      jump: (key) => {
        const button = pinned[Number(key) - 1]
        if (button?.isConnected && !button.disabled) {
          button.focus()
          button.click()
        }
      },
    })
    const keydown = (event: KeyboardEvent) => {
      const sidebar = sidebarRef.current
      const search = searchRef.current
      const target = event.target
      if (
        !sidebar ||
        !search ||
        !(target instanceof HTMLElement) ||
        event.defaultPrevented ||
        event.isComposing ||
        (target !== search && (target.isContentEditable || target.closest(editable))) ||
        (target !== document.body && !sidebar.closest('section')?.contains(target)) ||
        target.closest(overlay) ||
        !sidebar.getClientRects().length ||
        sidebar.querySelector('[aria-haspopup][aria-expanded="true"]')
      ) {
        jump.cancel()
        return
      }
      if (jump.keydown(event)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
      if (event.key === '/' && target !== search) {
        event.preventDefault()
        returnTo = target === document.body ? undefined : target
        search.focus()
        search.select()
        return
      }
      if (!sidebar.contains(target)) return
      if (
        onTypeShortcut &&
        target !== search &&
        (event.key === '1' || event.key === '2' || event.key === '3' || event.key === '4')
      ) {
        event.preventDefault()
        onTypeShortcut(Number(event.key) - 1)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        if (search.value) {
          clearSearch()
          search.focus()
        } else if (target !== search) {
          search.focus()
        } else {
          const previous = returnTo?.getClientRects().length ? returnTo : undefined
          const selected = sidebar.querySelector<HTMLElement>('[aria-current]')
          const home = sidebar.querySelector<HTMLElement>('[data-workspace-home]')
          const destination = previous ?? selected ?? home
          destination?.focus()
          returnTo = undefined
        }
        return
      }
      if (target !== search && !target.matches(primary)) return
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      if (target === search && search.value && (event.key === 'Home' || event.key === 'End')) return
      const rows = visibleRows(sidebar)
      if (!rows.length) return
      const index = rows.findIndex((button) => button === target)
      event.preventDefault()
      if (event.key === 'Home') rows[0].focus()
      else if (event.key === 'End' || (event.key === 'ArrowUp' && index < 0)) rows.at(-1)?.focus()
      else if (event.key === 'ArrowDown') rows[index + 1]?.focus()
      else rows[index - 1]?.focus()
    }
    const keyup = (event: KeyboardEvent) => jump.keyup(event)
    window.addEventListener('keydown', keydown, true)
    window.addEventListener('keyup', keyup, true)
    window.addEventListener('blur', jump.cancel)
    window.addEventListener('pointerdown', jump.cancel, true)
    return () => {
      jump.cancel()
      window.removeEventListener('keydown', keydown, true)
      window.removeEventListener('keyup', keyup, true)
      window.removeEventListener('blur', jump.cancel)
      window.removeEventListener('pointerdown', jump.cancel, true)
    }
  }, [clearSearch, onTypeShortcut])
  return { sidebarRef, searchRef }
}
