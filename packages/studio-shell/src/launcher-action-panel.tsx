import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import { Input, Kbd } from '@dovo/studio-ui'
import { LAUNCHER_IDLE_ROW, LAUNCHER_SELECTED_ROW } from './launcher-thread-style'

export type LauncherActionItem = {
  id: string
  label: string
  section?: string
  shortcut?: string
  icon?: ReactNode
  destructive?: boolean
  run: () => void
}

export function LauncherActionPanel({
  title,
  actions,
  unavailableMessage,
  onClose,
}: {
  title: string
  actions: readonly LauncherActionItem[]
  unavailableMessage?: string
  onClose: () => void
}) {
  const [filter, setFilter] = useState('')
  const [selectedId, setSelectedId] = useState<string>()
  const inputRef = useRef<HTMLInputElement>(null)
  const selectedRef = useRef<HTMLButtonElement>(null)
  const listboxId = useId()

  const filtered = useMemo(() => {
    if (unavailableMessage) return []
    const q = filter.trim().toLowerCase()
    if (!q) return actions
    return actions.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || (item.section?.toLowerCase().includes(q) ?? false),
    )
  }, [actions, filter, unavailableMessage])

  const activeIndex = useMemo(() => {
    if (!filtered.length) return -1
    const idx = selectedId ? filtered.findIndex((item) => item.id === selectedId) : 0
    return idx >= 0 ? idx : 0
  }, [filtered, selectedId])

  const optionId = (id: string) => `${listboxId}-opt-${encodeURIComponent(id)}`
  const activeOptionId = activeIndex >= 0 ? optionId(filtered[activeIndex]!.id) : undefined

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-end p-2.5 pb-12"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <div
        role="dialog"
        aria-label={'Actions for ' + title}
        className="studio-menu-surface flex max-h-80 w-72 flex-col overflow-hidden rounded-[var(--radius-overlay)] border border-border-default bg-[var(--surface-overlay-effective)] text-ink-primary shadow-[var(--skin-shadow-elevation-4)]"
      >
        <div className="border-b border-border-hairline bg-surface-l1/90 px-3 py-1.5">
          <p className="truncate text-[11px] font-medium text-ink-secondary">{title}</p>
        </div>
        <div
          id={listboxId}
          role="listbox"
          aria-label="Available actions"
          className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5"
        >
          {unavailableMessage ? (
            <p role="status" className="px-3 py-5 text-center text-xs text-ink-tertiary">
              {unavailableMessage}
            </p>
          ) : (
            !filtered.length && (
              <p className="py-5 text-center text-xs text-ink-tertiary">No matching actions</p>
            )
          )}
          {filtered.map((item, i) => {
            const isSelected = i === activeIndex
            const prevSection = i > 0 ? filtered[i - 1]?.section : undefined
            const showDivider = i > 0 && item.section !== prevSection
            return (
              <div key={item.id}>
                {showDivider && <div className="my-1 border-t border-border-hairline" />}
                <button
                  id={optionId(item.id)}
                  type="button"
                  ref={isSelected ? selectedRef : null}
                  role="option"
                  aria-selected={isSelected}
                  className={
                    'flex w-full items-center gap-2 rounded-[var(--radius-control)] border px-2.5 py-1.5 text-left text-xs transition-colors duration-[var(--motion-instant)] ' +
                    (isSelected ? LAUNCHER_SELECTED_ROW : LAUNCHER_IDLE_ROW) +
                    (item.destructive ? ' text-status-danger' : '')
                  }
                  onMouseMove={() => {
                    if (selectedId !== item.id) setSelectedId(item.id)
                  }}
                  onClick={() => {
                    onClose()
                    item.run()
                  }}
                >
                  {item.icon && <span className="shrink-0 opacity-85">{item.icon}</span>}
                  <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                  {item.shortcut && <Kbd className="shrink-0">{item.shortcut}</Kbd>}
                </button>
              </div>
            )
          })}
        </div>
        <div className="flex items-center gap-1.5 border-t border-border-hairline bg-surface-l1/90 px-2.5 py-1.5">
          <Search size={13} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
          <Input
            ref={inputRef}
            role="combobox"
            aria-expanded={true}
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            aria-label="Search for actions"
            placeholder="Search for actions…"
            className="h-6 flex-1 border-none bg-transparent px-0 text-xs text-ink-primary placeholder:text-ink-tertiary shadow-none focus-visible:outline-none focus-visible:ring-0"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              setSelectedId(undefined)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                if (!filtered.length) return
                const next =
                  (activeIndex + filtered.length + (e.key === 'ArrowDown' ? 1 : -1)) %
                  filtered.length
                setSelectedId(filtered[next]?.id)
              } else if (e.key === 'Enter' && activeIndex >= 0) {
                e.preventDefault()
                const chosen = filtered[activeIndex]
                if (chosen) {
                  onClose()
                  chosen.run()
                }
              }
            }}
          />
        </div>
      </div>
    </div>
  )
}
