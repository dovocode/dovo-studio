import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react'

const overlay = 'dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'
const editor =
  'input, textarea, select, [role="textbox"], [role="combobox"], .xterm, .cm-editor, .monaco-editor'

function visible(element: HTMLElement) {
  return (
    !element.closest('[inert], [aria-hidden="true"]') &&
    !element.matches(':disabled, [aria-disabled="true"]') &&
    element.getClientRects().length > 0
  )
}

/** Move focus only. Row buttons keep their own activation, selection and context menus. */
export function useSidebarKeyboard({
  rows,
  clearSearch,
  focusSearchOnFind = false,
}: {
  rows: string
  clearSearch?: () => void
  focusSearchOnFind?: boolean
}) {
  const searchRef = useRef<HTMLInputElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      const search = searchRef.current
      const target = event.target
      if (
        !search ||
        !(target instanceof HTMLElement) ||
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey
      )
        return
      const find =
        focusSearchOnFind && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f'
      if (
        !find &&
        (event.key !== '/' ||
          event.metaKey ||
          event.ctrlKey ||
          target.isContentEditable ||
          target.closest(editor))
      )
        return
      if (target.closest(overlay) !== search.closest(overlay) || !visible(search)) return
      event.preventDefault()
      if (target !== search) returnTo.current = target === document.body ? null : target
      search.focus()
      search.select()
    }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [focusSearchOnFind])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const { currentTarget, target, key } = event
    const search = searchRef.current
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      !(target instanceof HTMLElement) ||
      !currentTarget.contains(target) ||
      target.closest(overlay) !== currentTarget.closest(overlay) ||
      (target !== search && !target.matches(rows))
    )
      return
    if (key === 'Escape') {
      const previous = returnTo.current
      const selected = currentTarget.querySelector<HTMLElement>(`:is(${rows})[aria-current]`)
      const destination =
        search && (search.value || target !== search)
          ? search
          : previous && visible(previous)
            ? previous
            : selected
      if (!destination) return
      event.preventDefault()
      if (search?.value) clearSearch?.()
      if (destination !== search) returnTo.current = null
      destination.focus()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return
    if (target === search && search.value && (key === 'Home' || key === 'End')) return
    const items = [...currentTarget.querySelectorAll<HTMLElement>(rows)].filter(visible)
    if (!items.length) return
    const index = items.indexOf(target)
    event.preventDefault()
    if (key === 'Home') items[0].focus()
    else if (key === 'End' || (key === 'ArrowUp' && index < 0)) items.at(-1)?.focus()
    else if (key === 'ArrowDown') items[index + 1]?.focus()
    else items[index - 1]?.focus()
  }
  return { searchRef, onKeyDown }
}
