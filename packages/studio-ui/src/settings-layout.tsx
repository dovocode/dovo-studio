import { useInterfaceText } from '@dovo/studio-core/interface-language'
import * as Popover from './components/ui/popover'
import { Check, ChevronDown } from 'lucide-react'
import type { SettingsChange } from '@dovo/protocol'
import { Card } from '@dovo/web-ui/card'
import { Switch } from './components/ui/switch'
import { PageHeader } from './page-header'
import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  type ReactNode,
} from 'react'
import { Button } from './components/ui/button'
import { Disclosure } from './disclosure'

export const SettingsSaveScope = createContext<{ label: string; online: boolean } | null>(null)

export function SettingsStorageInfo({ children }: { children: ReactNode }) {
  return (
    <span className="studio-settings-storage-line inline-flex items-start gap-1.5 text-control leading-normal text-foreground/80">
      <Check className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </span>
  )
}

/** Settings page frame and row, in the label-left / control-right style of Codex and T3 Code. */
export function SettingsPage({
  title,
  description,
  children,
  local = false,
  storageInfo,
  beforeToolbar,
  toolbar,
  wide = false,
}: {
  title: string
  description: string
  children: ReactNode
  local?: boolean
  storageInfo?: ReactNode
  beforeToolbar?: ReactNode
  toolbar?: ReactNode
  wide?: boolean
}) {
  const uiText = useInterfaceText()

  const content = useRef<HTMLDivElement>(null)
  const toolbarElement = useRef<HTMLDivElement>(null)
  const hasToolbar = !!toolbar
  const [sections, setSections] = useState<string[]>([])
  const [activeSection, setActiveSection] = useState('')
  const [ownsNavigation, setOwnsNavigation] = useState(false)
  useEffect(() => {
    const frame = content.current
    if (!frame) return
    const collect = () => {
      const seen = new Set<string>()
      const next: string[] = []
      setOwnsNavigation(frame.querySelector(':scope > [role="tablist"]') !== null)
      for (const node of frame.querySelectorAll<HTMLElement>(
        '.studio-settings-group[data-setting-label]',
      )) {
        if (node.parentElement?.closest('.studio-settings-group')) continue
        const label = node.dataset.settingLabel?.trim()
        if (!label || seen.has(label)) continue
        seen.add(label)
        next.push(label)
      }
      setSections((prev) =>
        prev.length === next.length && prev.every((item, index) => item === next[index])
          ? prev
          : next,
      )
      setActiveSection((prev) => (prev && next.includes(prev) ? prev : (next[0] ?? '')))
    }
    collect()
    const observer = new MutationObserver(collect)
    observer.observe(frame, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-setting-label'],
    })
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const frame = content.current
    const scroll = frame?.parentElement
    if (!frame || !scroll || sections.length < 3) return
    const updateActive = () => {
      const topOffset = scroll.getBoundingClientRect().top + 96
      let current = sections[0] ?? ''
      for (const label of sections) {
        const node = [...frame.querySelectorAll<HTMLElement>('.studio-settings-group')].find(
          (candidate) =>
            !candidate.parentElement?.closest('.studio-settings-group') &&
            candidate.dataset.settingLabel === label,
        )
        if (!node) continue
        if (node.getBoundingClientRect().top <= topOffset) current = label
      }
      setActiveSection(current)
    }
    scroll.addEventListener('scroll', updateActive, { passive: true })
    return () => scroll.removeEventListener('scroll', updateActive)
  }, [sections])
  const jumpToSection = (label: string) => {
    const frame = content.current
    if (!frame) return
    const node = [...frame.querySelectorAll<HTMLElement>('.studio-settings-group')].find(
      (candidate) =>
        !candidate.parentElement?.closest('.studio-settings-group') &&
        candidate.dataset.settingLabel === label,
    )
    if (!node) return
    if (node instanceof HTMLDetailsElement) node.open = true
    setActiveSection(label)
    node.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  useLayoutEffect(() => {
    const frame = content.current
    const bar = toolbarElement.current
    const scroll = frame?.parentElement
    if (!frame || !bar || !scroll) return
    const measure = () => {
      scroll.style.setProperty('--studio-settings-toolbar-height', `${bar.offsetHeight}px`)
      const profile = frame.querySelector<HTMLElement>('.studio-agent-profile-header')
      const stickyProfile = profile && getComputedStyle(profile).position === 'sticky'
      scroll.style.setProperty(
        '--studio-settings-profile-height',
        `${stickyProfile ? profile.offsetHeight : 0}px`,
      )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    observer.observe(frame)
    measure()
    return () => {
      observer.disconnect()
      scroll.style.removeProperty('--studio-settings-toolbar-height')
      scroll.style.removeProperty('--studio-settings-profile-height')
    }
  }, [hasToolbar])
  return (
    <section className="studio-settings-page flex min-h-0 min-w-0 flex-1 flex-col">
      <PageHeader
        title={
          <span className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 text-muted-foreground">{uiText('Settings')}</span>
            <span aria-hidden="true" className="shrink-0 text-muted-foreground/50">
              /
            </span>
            <span className="truncate">{title}</span>
          </span>
        }
        heading={false}
      />
      <div
        role="region"
        aria-label={`${title} settings`}
        tabIndex={0}
        className="studio-settings-scroll min-h-0 flex-1 scroll-pt-[calc(var(--studio-settings-toolbar-height,0px)+var(--studio-settings-profile-height,0px)+0.75rem)] overflow-y-auto px-4 py-[var(--studio-settings-scroll-padding)] outline-none [--studio-settings-scroll-padding:1.25rem] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-8"
        onFocusCapture={(event) => {
          const target = event.target
          if (!(target instanceof HTMLElement) || target === event.currentTarget) return
          if (!event.currentTarget.contains(target)) return
          if (
            target.closest(
              '.studio-settings-toolbar, .studio-agent-profile-header, [data-settings-sticky-actions]',
            )
          )
            return
          const viewport = event.currentTarget
          const bounds = viewport.getBoundingClientRect()
          const toolbar = viewport
            .querySelector('.studio-settings-toolbar')
            ?.getBoundingClientRect()
          const profileNode = target.closest('.studio-agents-detail')
            ? viewport.querySelector<HTMLElement>('.studio-agent-profile-header')
            : null
          const profile =
            profileNode && getComputedStyle(profileNode).position === 'sticky'
              ? profileNode.getBoundingClientRect()
              : undefined
          const footerNode = viewport.querySelector<HTMLElement>('[data-settings-sticky-actions]')
          const footer =
            footerNode && getComputedStyle(footerNode).position === 'sticky'
              ? footerNode.getBoundingClientRect()
              : undefined
          if (!toolbar && !profile && !footer) return
          const top = Math.max(
            bounds.top,
            toolbar?.bottom ?? bounds.top,
            profile?.bottom ?? bounds.top,
          )
          const bottom = Math.min(bounds.bottom, footer?.top ?? bounds.bottom)
          const focused = target.getBoundingClientRect()
          if (focused.bottom > bottom) viewport.scrollTop += focused.bottom - bottom + 12
          else if (focused.top < top) viewport.scrollTop -= top - focused.top + 12
        }}
      >
        <div
          ref={content}
          className={`studio-settings-content ${wide ? 'max-w-6xl' : 'max-w-3xl'} space-y-5 pb-20`}
        >
          <div className="studio-settings-intro space-y-1.5">
            <h1 className="text-xl leading-7 font-semibold tracking-tight">{title}</h1>
            {description && (
              <p className="max-w-[68ch] text-control leading-relaxed text-muted-foreground">
                {description}
              </p>
            )}
            {(local || storageInfo) && (
              <div className="studio-settings-storage flex flex-wrap items-center gap-2 text-control leading-normal text-foreground/80">
                {local && (
                  <SettingsStorageInfo>
                    {uiText('This device · saved automatically')}
                  </SettingsStorageInfo>
                )}
                {storageInfo && <SettingsStorageInfo>{storageInfo}</SettingsStorageInfo>}
              </div>
            )}
          </div>
          {sections.length >= 3 && !ownsNavigation && (
            <nav
              aria-label="Page sections"
              className="studio-settings-jump flex flex-wrap items-center gap-1"
            >
              {sections.map((label) => {
                const active = activeSection === label
                return (
                  <button
                    key={label}
                    type="button"
                    aria-label={`Jump to ${label}`}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => jumpToSection(label)}
                    className={`rounded-full border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      active
                        ? 'border-border-default bg-surface-selection font-medium text-foreground'
                        : 'border-transparent bg-control-bg/50 text-muted-foreground hover:border-border-hairline hover:bg-control-hover hover:text-foreground'
                    }`}
                  >
                    {label}
                  </button>
                )
              })}
            </nav>
          )}
          {beforeToolbar}
          {toolbar && (
            <div
              ref={toolbarElement}
              className="studio-settings-toolbar sticky top-[calc(-1*var(--studio-settings-scroll-padding))] z-20"
            >
              {toolbar}
            </div>
          )}
          {children}
        </div>
      </div>
    </section>
  )
}
export function SettingsGroup({
  title,
  description,
  children,
  advanced = false,
  saveRequired = false,
}: {
  title: string
  description?: string
  children: ReactNode
  advanced?: boolean
  saveRequired?: boolean
}) {
  const uiText = useInterfaceText()

  const id = useId()
  const content = (
    <Card asChild className="studio-settings-card divide-y divide-border/50 overflow-hidden p-0">
      <div>{children}</div>
    </Card>
  )
  if (advanced)
    return (
      <Disclosure
        className="studio-settings-group"
        data-setting-label={title}
        title={
          <span>
            {title}
            {saveRequired && (
              <span className="ml-2 text-micro font-normal text-muted-foreground">
                {uiText('Save to apply')}
              </span>
            )}
            {description && (
              <span className="mt-1 block text-xs font-normal leading-relaxed text-muted-foreground">
                {description}
              </span>
            )}
          </span>
        }
      >
        {content}
      </Disclosure>
    )
  return (
    <section
      data-setting-label={title}
      tabIndex={-1}
      aria-labelledby={id}
      className="studio-settings-group scroll-mt-4 space-y-2 outline-none"
    >
      <div className="studio-settings-group-heading">
        <h2
          id={id}
          aria-label={saveRequired ? title : undefined}
          aria-describedby={saveRequired ? `${id}-save` : undefined}
          className="text-sm font-semibold tracking-tight"
        >
          {title}
          {saveRequired && (
            <span
              id={`${id}-save`}
              className="shrink-0 text-micro font-normal tracking-normal text-muted-foreground"
            >
              {uiText('Save to apply')}
            </span>
          )}
        </h2>
        {description && (
          <p className="mt-1 break-words text-control leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {content}
    </section>
  )
}
export function SettingRow({
  label,
  description,
  source,
  children,
}: {
  label: string
  description?: ReactNode
  source?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <div
      data-setting-label={label}
      tabIndex={-1}
      className="studio-setting-row scroll-mt-4 px-4 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[search-highlight]:bg-accent data-[search-highlight]:ring-2 data-[search-highlight]:ring-inset data-[search-highlight]:ring-ring"
    >
      <div className="studio-setting-copy min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5">
          <p id={`${id}-label`} className="text-control font-medium">
            {label}
          </p>
          {source}
        </div>
        {description && (
          <p
            id={`${id}-description`}
            className="mt-1 break-words text-control leading-relaxed text-muted-foreground"
          >
            {description}
          </p>
        )}
      </div>
      <div
        role="group"
        aria-labelledby={`${id}-label`}
        aria-describedby={description ? `${id}-description` : undefined}
        className="studio-setting-control flex min-w-0 max-w-full items-center"
      >
        {children}
      </div>
    </div>
  )
}

/** Explicit-save editors share status, discard behavior and persistent actions. */
export function SettingsSaveBar({
  dirty,
  saving,
  saveLabel = 'Save changes',
  saveType = 'button',
  disabled,
  saved,
  description,
  onSave,
  onDiscard,
  children,
  changeCount,
  changes = [],
  saveError,
  readLatestChanges,
  surface = 'page',
}: {
  surface?: 'page' | 'embedded'
  changeCount?: number
  changes?: SettingsChange[]
  saveError?: string
  readLatestChanges?: () => Promise<SettingsChange[]>
  saveLabel?: string
  saveType?: 'button' | 'submit'
  dirty: boolean
  saving: boolean
  disabled?: boolean
  saved?: boolean
  description: string
  onSave: () => void
  onDiscard: () => void
  children?: ReactNode
}) {
  const scope = useContext(SettingsSaveScope)
  const uiText = useInterfaceText()
  const [review, setReview] = useState(false)
  const [latest, setLatest] = useState<SettingsChange[] | null>(null)
  const [reviewError, setReviewError] = useState('')
  const reader = useRef(readLatestChanges)
  reader.current = readLatestChanges
  useEffect(() => {
    setLatest(null)
    setReviewError('')
    if (!saveError || !dirty || !reader.current) return
    let active = true
    void reader.current().then(
      (value) => {
        if (active) {
          setLatest(value)
          setReview(true)
        }
      },
      (error: unknown) => {
        if (active) setReviewError(error instanceof Error ? error.message : String(error))
      },
    )
    return () => {
      active = false
    }
  }, [saveError, dirty])
  const count = changeCount || changes.length || 1
  if (!dirty && !saving)
    return (
      <div className="studio-settings-saved space-y-3 text-xs text-muted-foreground">
        <p role={saved ? 'status' : undefined} className="flex items-center gap-2">
          {saved && <Check className="size-3.5" aria-hidden="true" />}
          {saved ? 'Changes saved.' : description}
        </p>
        {children && (
          <Disclosure title="More settings actions">
            <div className="flex flex-wrap gap-2 pt-2">{children}</div>
          </Disclosure>
        )}
      </div>
    )
  const status = saving
    ? 'Saving…'
    : dirty
      ? scope?.online === false
        ? uiText('Unsaved edits kept on this device')
        : `${count} unsaved ${count === 1 ? 'change' : 'changes'}`
      : saved
        ? 'Changes saved.'
        : description
  return (
    <div
      className={`studio-settings-savebar ${surface === 'embedded' ? 'studio-settings-savebar-embedded' : 'sticky'} z-10 flex flex-wrap items-center justify-between gap-3`}
      data-settings-sticky-actions={surface === 'page' ? '' : undefined}
      role="group"
      aria-label={uiText('Settings save actions')}
      aria-busy={saving}
    >
      <div role="status" className="w-full min-w-0 text-xs sm:w-auto sm:flex-1">
        <div className="flex min-h-6 items-center gap-2 font-medium">
          <span
            aria-hidden="true"
            className={`size-1.5 shrink-0 rounded-full bg-status-warning ${dirty ? '' : 'invisible'}`}
          />
          {dirty && changes.length > 0 ? (
            <button
              type="button"
              className="rounded px-1 py-2 underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-expanded={review}
              onClick={() => setReview((value) => !value)}
            >
              {status}
            </button>
          ) : (
            status
          )}
        </div>
        <div className="mt-0.5 flex flex-wrap gap-x-3 text-control leading-relaxed wrap-anywhere text-foreground/80">
          {scope && <p>{uiText('Applies to {value0}', { value0: scope.label })}</p>}
          <p>{description}</p>
        </div>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {children && (
          <Popover.Root>
            <Popover.Trigger asChild>
              <Button type="button" variant="ghost" size="sm" aria-label="More settings actions">
                {uiText('More')} <ChevronDown className="size-3" aria-hidden="true" />
              </Button>
            </Popover.Trigger>
            <Popover.Content
              side="top"
              align="end"
              sideOffset={8}
              className="studio-menu-surface z-50 w-64 rounded-2xl border bg-[var(--studio-floating-fill)] p-2 text-popover-foreground"
            >
              {children}
            </Popover.Content>
          </Popover.Root>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!dirty || saving}
          onClick={onDiscard}
        >
          {uiText('Discard')}
        </Button>
        <Button
          type={saveType}
          disabled={!dirty || saving || disabled}
          onClick={saveType === 'submit' ? undefined : onSave}
        >
          {saveLabel}
        </Button>
      </div>
      {dirty && review && (
        <div
          className="max-h-64 w-full space-y-3 overflow-auto text-xs"
          aria-label={uiText('Settings change review')}
        >
          <p className="font-medium">{uiText('Your changes')}</p>
          {changes.map((change) => (
            <div key={change.key} className="break-words [overflow-wrap:anywhere]">
              <p className="font-medium">{change.label}</p>
              <p className="whitespace-pre-wrap text-muted-foreground">
                {change.before} → {change.after}
              </p>
            </div>
          ))}
          {latest && (
            <>
              <p className="font-medium">{uiText('Latest saved changes · your draft is kept')}</p>
              {latest.length ? (
                latest.map((change) => (
                  <div key={change.key} className="break-words [overflow-wrap:anywhere]">
                    <p className="font-medium">{change.label}</p>
                    <p className="whitespace-pre-wrap text-muted-foreground">
                      {change.before} → {change.after}
                    </p>
                  </div>
                ))
              ) : (
                <p>{uiText('No remotely changed fields found.')}</p>
              )}
              <p>{uiText('Discard and reload to use the latest saved settings.')}</p>
            </>
          )}
        </div>
      )}
      {reviewError && (
        <p role="alert" className="w-full text-xs text-destructive">
          Could not read latest saved changes: {reviewError}. Your draft is kept.
        </p>
      )}
    </div>
  )
}
/** A small segmented control for 2–3 mutually exclusive choices. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly [T, string][]
  onChange: (value: T) => void
}) {
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="studio-segmented inline-flex max-w-full flex-wrap gap-1 border border-border/50"
    >
      {options.map(([id, name], index) => (
        <button
          key={id}
          ref={(button) => {
            buttons.current[index] = button
          }}
          tabIndex={value === id ? 0 : -1}
          onKeyDown={(event) => {
            if (
              !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(
                event.key,
              )
            )
              return
            event.preventDefault()
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? options.length - 1
                  : (index +
                      (event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1) +
                      options.length) %
                    options.length
            const option = options[next]
            if (option) {
              onChange(option[0])
              buttons.current[next]?.focus()
            }
          }}
          type="button"
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={`min-h-7 border px-3 py-1 text-xs pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
            value === id
              ? 'font-medium'
              : 'border-transparent text-muted-foreground hover:bg-background/50 hover:text-foreground'
          }`}
        >
          {name}
        </button>
      ))}
    </div>
  )
}
export function Toggle({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}) {
  return (
    <Switch aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />
  )
}
