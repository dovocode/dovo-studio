import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useId, useRef, useState } from 'react'
import {
  useSettingsTarget,
  type SettingsSection,
  type SettingsStorage,
  type StudioView,
} from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { projectDisplayName, settingsScopeLabels } from '@dovo/protocol'
import {
  useLeftSidebar,
  SidebarHeader,
  Button,
  Popover,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import {
  Archive,
  Activity,
  Timer,
  Brain,
  Shapes,
  Bell,
  Bot,
  ChartNoAxesCombined,
  ChevronDown,
  FileDiff,
  FileClock,
  GitBranch,
  GitPullRequest,
  HardDrive,
  Keyboard,
  ListTodo,
  ListStart,
  Layers,
  MessagesSquare,
  Download,
  Globe,
  Mic,
  Monitor,
  MousePointer2,
  MonitorSmartphone,
  Palette,
  Search,
  Settings2,
  Smartphone,
  Terminal,
  Puzzle,
  Wrench,
  X,
} from 'lucide-react'

const icons: Record<string, typeof Search> = {
  general: Settings2,
  'task-list-settings': ListTodo,
  'browser-settings': Globe,
  'conversation-settings': MessagesSquare,
  'speech-settings': Mic,
  'launcher-settings': Search,
  'updates-settings': Download,
  'text-generation': Mic,
  notifications: Bell,
  appearance: Palette,
  diffs: FileDiff,
  shortcuts: Keyboard,
  usage: ChartNoAxesCombined,
  agents: Bot,
  resources: Wrench,
  'source-control': GitBranch,
  'pull-request-settings': GitPullRequest,
  'pull-request-monitoring-settings': GitPullRequest,
  'task-defaults': ListStart,
  'task-behavior': Timer,
  commands: Terminal,
  worktrees: HardDrive,
  memory: Brain,
  'artifact-settings': Shapes,
  'computer-use': MousePointer2,
  'remote-desktop': Monitor,
  'device-previews': Smartphone,
  'studio-tools-settings': Puzzle,
  runtime: MonitorSmartphone,
  'running-tasks': Activity,
  activity: FileClock,
  'archived-tasks': Archive,
}

type NavigationSection = SettingsSection | 'more'
const headings: readonly [NavigationSection, string][] = [
  ['app', 'App'],
  ['tasks', 'Threads'],
  ['agents', 'Agents & tools'],
  ['coding', 'Git & reviews'],
  ['computers', 'Computers'],
  ['archived', 'History'],
  ['more', 'More'],
]

/** Where a page saves. Mixed pages explain each group in their content. */
const storage: Record<SettingsStorage, { icon: typeof Search; label: string }> = {
  device: { icon: Smartphone, label: 'This device' },
  computer: { icon: Monitor, label: 'Per computer' },
  inherited: { icon: Layers, label: 'Computer & project' },
}

const mixedPages = new Set(['browser-settings', 'pull-request-monitoring-settings', 'runtime'])

function pageStorage(view?: StudioView) {
  if (view?.id === 'usage') return { icon: ChartNoAxesCombined, label: 'Across computers' }
  if (view && mixedPages.has(view.id))
    return { icon: MonitorSmartphone, label: 'This device + computer' }
  return view?.settingsScope ? storage[view.settingsScope] : null
}

function storageDescription(view?: StudioView) {
  if (view?.id === 'usage')
    return 'Usage and account limits come from paired computers. Choose a computer on this page to filter them.'
  if (!view?.settingsScope)
    return 'Browse archived threads from paired computers, restore them when needed, or delete them.'
  if (view.settingsScope === 'inherited')
    return 'Choose where defaults apply at the top of the page.'
  if (mixedPages.has(view.id))
    return 'App preferences stay on this device. Computer settings use the computer selected on this page.'
  return view.settingsScope === 'device'
    ? 'Saved automatically on this device.'
    : 'Each page shows the computer it uses. Changes are shared with its paired devices.'
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  const needle = query.trim()
  if (!needle) return <>{text}</>
  const lower = text.toLowerCase()
  const idx = lower.indexOf(needle.toLowerCase())
  if (idx < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded-sm bg-surface-selection px-0.5 text-foreground">
        {text.slice(idx, idx + needle.length)}
      </mark>
      {text.slice(idx + needle.length)}
    </>
  )
}

/** Grouped desktop settings navigation, with searchable categories and storage indicators. */
export function SettingsNav({
  views,
  activeId,
  onSelect,
  initialField,
  showHeading = true,
  focusSearchOnFind = false,
}: {
  views: readonly StudioView[]
  activeId: string
  initialField?: string
  showHeading?: boolean
  focusSearchOnFind?: boolean
  onSelect: (viewId: string) => boolean | void | Promise<boolean | void>
}) {
  const uiText = useInterfaceText()

  const input = useRef<HTMLInputElement>(null)
  const navigation = useRef<HTMLElement>(null)
  const links = useRef<HTMLDivElement>(null)
  const linksId = useId()
  const [moreSections, setMoreSections] = useState(false)
  const selectionAttempt = useRef(0)
  const [query, setQuery] = useApplicationState('')
  const [jump, setJump] = useState<{ viewId: string; label: string } | null>(null)
  const [searchStatus, setSearchStatus] = useState('')
  useEffect(() => {
    if (initialField) setJump({ viewId: activeId, label: initialField })
  }, [initialField, activeId])
  const { target, scope, source, repository } = useSettingsTarget()
  useEffect(
    () => () => {
      selectionAttempt.current++
    },
    [],
  )
  const clearSearch = () => {
    selectionAttempt.current++
    setQuery('')
    setJump(null)
    setSearchStatus('')
  }
  useEffect(() => {
    if (!jump) return
    if (jump.viewId !== activeId) {
      setJump(null)
      setSearchStatus('')
      return
    }
    const root = document.querySelector('[data-settings-content]')
    if (!root) return
    let highlighted: HTMLElement | undefined
    const labels = new Set([jump.label, uiText(jump.label)])
    const reveal = () => {
      const candidates = root.querySelectorAll<HTMLElement>(
        '[data-setting-label], [aria-label], label, summary',
      )
      const element = [...candidates].find((element) =>
        labels.has(
          element.dataset.settingLabel ??
            element.getAttribute('aria-label') ??
            element.textContent?.trim() ??
            '',
        ),
      )
      if (!element) return false
      let parent: HTMLElement | null = element
      while (parent && parent !== root) {
        if (parent instanceof HTMLDetailsElement) parent.open = true
        parent = parent.parentElement
      }
      highlighted = element.closest<HTMLElement>('[data-setting-label]') ?? element
      highlighted.setAttribute('data-search-highlight', '')
      highlighted.classList.add('bg-accent')
      if (!highlighted.hasAttribute('tabindex')) highlighted.tabIndex = -1
      highlighted.focus({ preventScroll: true })
      highlighted.scrollIntoView({ block: 'center', behavior: 'instant' })
      setSearchStatus(`Showing ${uiText(jump.label)}.`)
      return true
    }
    const observer = new MutationObserver(() => {
      if (reveal()) {
        observer.disconnect()
        clearTimeout(timeout)
      }
    })
    const unavailable = `${uiText(jump.label)} is not shown for this target. ${views.find((view) => view.id === jump.viewId)?.settingsFieldRequirements?.[jump.label] ?? 'Choose another project, computer or agent on this page.'}`
    const timeout = window.setTimeout(() => observer.disconnect(), 15000)
    if (reveal()) clearTimeout(timeout)
    else {
      setSearchStatus(unavailable)
      observer.observe(root, { childList: true, subtree: true })
    }
    return () => {
      observer.disconnect()
      clearTimeout(timeout)
      highlighted?.removeAttribute('data-search-highlight')
      highlighted?.classList.remove('bg-accent')
    }
  }, [jump, activeId, target.environmentId, target.projectId, uiText])
  const select = async (id: string) => {
    const attempt = ++selectionAttempt.current
    const accepted = id === activeId || (await onSelect(id)) !== false
    return accepted && attempt === selectionAttempt.current
  }
  const needle = query.trim().toLowerCase()
  const terms = needle.split(/\s+/)
  const sectionFor = (view: StudioView): NavigationSection => {
    return view.settingsSection ?? (view.settingsScope === 'device' ? 'app' : 'more')
  }
  const ordered = headings.flatMap(([section]) =>
    views.filter((view) => sectionFor(view) === section).sort((a, b) => a.order - b.order),
  )
  const fieldMatches = new Map(
    ordered.map((view) => [
      view.id,
      needle
        ? (view.settingsFields ?? []).filter((label) => {
            const field = `${label} ${uiText(label)}`.toLowerCase()
            const page = `${view.title} ${uiText(view.title)}`.toLowerCase()
            return (
              terms.some((term) => field.includes(term)) &&
              terms.every((term) => field.includes(term) || page.includes(term))
            )
          })
        : [],
    ]),
  )
  const matches = ordered.filter((view) => {
    if (!needle || fieldMatches.get(view.id)?.length) return true
    const category = headings.find(([section]) => section === sectionFor(view))?.[1] ?? ''
    const words = `${uiText(view.title)} ${view.keywords ?? ''} ${category} ${uiText(category)}`
      .toLowerCase()
      .split(/\s+/)
    return (
      terms.every((term) => words.some((word) => word.startsWith(term))) ||
      view.title.toLowerCase().includes(needle)
    )
  })
  const openSetting = async (viewId: string, label: string) => {
    const attempt = selectionAttempt.current + 1
    setSearchStatus(`Opening ${uiText(label)}…`)
    if (!(await select(viewId))) {
      if (attempt === selectionAttempt.current) setSearchStatus('')
      return
    }
    setJump({ viewId, label })
  }
  const firstField = ordered.flatMap((view) =>
    (fieldMatches.get(view.id) ?? []).map((label) => ({ viewId: view.id, label })),
  )[0]
  const resultCount =
    matches.length + [...fieldMatches.values()].reduce((count, fields) => count + fields.length, 0)
  const moveResult = (current: HTMLElement | null, direction: number) => {
    const results = [
      ...(navigation.current?.querySelectorAll<HTMLButtonElement>('[data-search-result]') ?? []),
    ]
    if (!results.length) return
    const index = results.findIndex((element) => element === current)
    results[(index + direction + results.length) % results.length]?.focus()
  }
  const project = projectDisplayName(
    repository,
    target.projectId ? 'Unavailable project' : 'All projects',
  )
  const computer = target.environmentId ? (source?.name ?? 'Unavailable computer') : 'All computers'
  const activeView = views.find((view) => view.id === activeId)
  const activeSection = activeView ? sectionFor(activeView) : undefined
  const jumpToSection = (section: NavigationSection) => {
    links.current
      ?.querySelector<HTMLElement>(`[data-settings-section="${section}"]`)
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  const visibleHeadings = headings.filter(([section]) =>
    matches.some((view) => sectionFor(view) === section),
  )
  const scopeLabel = pageStorage(activeView)?.label ?? 'History on paired computers'
  const [sidebarVisible] = useLeftSidebar()
  useEffect(() => {
    if (sidebarVisible)
      navigation.current
        ?.querySelector('[aria-current="page"]')
        ?.scrollIntoView({ block: 'nearest' })
  }, [activeId, sidebarVisible])
  useEffect(() => {
    const region = links.current
    if (!region) return
    const updateEdges = () => {
      const moreBelow = region.scrollHeight - region.clientHeight - region.scrollTop > 1
      setMoreSections(moreBelow)
      region.style.setProperty('--settings-nav-fade-top', region.scrollTop > 1 ? '14px' : '0px')
      region.style.setProperty('--settings-nav-fade-bottom', moreBelow ? '18px' : '0px')
    }
    updateEdges()
    const observer = new ResizeObserver(updateEdges)
    observer.observe(region)
    region.addEventListener('scroll', updateEdges, { passive: true })
    return () => {
      observer.disconnect()
      region.removeEventListener('scroll', updateEdges)
    }
  }, [query, sidebarVisible, views])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isSlash = event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey
      const isFind =
        focusSearchOnFind &&
        event.key.toLowerCase() === 'f' &&
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey
      if (!isSlash && !isFind) return
      const target = event.target as HTMLElement | null
      if (
        isSlash &&
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      )
        return
      if (!input.current) return
      event.preventDefault()
      input.current.focus()
      input.current.select()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [focusSearchOnFind])
  return (
    <nav
      ref={navigation}
      onKeyDown={(event) => {
        if (!needle || event.target === input.current) return
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          moveResult(
            document.activeElement instanceof HTMLElement ? document.activeElement : null,
            event.key === 'ArrowDown' ? 1 : -1,
          )
        }
        if (event.key === 'Escape') {
          clearSearch()
          input.current?.focus()
        }
      }}
      style={sidebarVisible ? undefined : { display: 'none' }}
      aria-label="Settings sections"
      className="studio-navigation-sidebar studio-side-panel flex min-h-0 shrink-0 flex-col md:w-52 md:overflow-hidden lg:w-[280px]"
    >
      <SidebarHeader />
      <div className="studio-overview-pane flex min-h-0 flex-1 flex-col gap-3 overflow-hidden bg-sidebar px-4 py-3 md:px-1.5">
        <div className="md:hidden">
          <Select value={activeId} onValueChange={select}>
            <SelectTrigger aria-label="Settings section">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {headings.map(([section, label]) => {
                const items = ordered.filter((view) => sectionFor(view) === section)
                if (!items.length) return null
                return (
                  <SelectGroup key={section}>
                    <SelectLabel className="text-xs text-muted-foreground">{label}</SelectLabel>
                    {items.map((view) => (
                      <SelectItem key={view.id} value={view.id}>
                        {uiText(view.title)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )
              })}
            </SelectContent>
          </Select>
          <p className="mt-2 text-xs text-muted-foreground">{scopeLabel}</p>
        </div>
        <div className="shrink-0 px-1 md:px-1.5">
          {showHeading && (
            <h1 className="mb-2 hidden px-1 text-base font-semibold tracking-tight md:block">
              {uiText('Settings')}
            </h1>
          )}
          {/* Buttons and inputs inherit their font size (see studio-ui styles). */}
          <div className="relative text-[0.8125rem]">
            <Search
              aria-hidden="true"
              className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={input}
              aria-label="Search settings"
              placeholder="Search settings"
              value={query}
              onChange={(event) => {
                selectionAttempt.current++
                setQuery(event.target.value)
                setJump(null)
                setSearchStatus('')
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  moveResult(null, event.key === 'ArrowDown' ? 1 : 0)
                }
                if (event.key === 'Enter') {
                  event.preventDefault()
                  if (firstField) void openSetting(firstField.viewId, firstField.label)
                  else if (matches[0]) void select(matches[0].id)
                }
                if (event.key === 'Escape') clearSearch()
              }}
              className="pl-8 pr-8"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear settings search"
                onClick={clearSearch}
                className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3.5" />
              </button>
            ) : (
              <kbd
                aria-hidden="true"
                className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-border/60 bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground md:inline-block"
              >
                /
              </kbd>
            )}
          </div>
        </div>
        {needle ? (
          <p role="status" className="px-2 text-xs text-muted-foreground">
            {resultCount} {resultCount === 1 ? 'result' : 'results'}
          </p>
        ) : visibleHeadings.length > 2 ? (
          <div
            aria-label="Settings quick jump"
            style={{
              maskImage: 'linear-gradient(to right, currentColor calc(100% - 18px), transparent)',
            }}
            className="hidden shrink-0 items-center gap-1 overflow-x-auto px-1.5 pr-5 pb-0.5 [scrollbar-width:none] md:flex"
          >
            {visibleHeadings.map(([section, label]) => {
              const isCurrent = activeSection === section
              return (
                <button
                  key={section}
                  type="button"
                  aria-label={`Jump to ${uiText(label)}`}
                  onClick={() => jumpToSection(section)}
                  className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    isCurrent
                      ? 'bg-surface-selection text-foreground'
                      : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                  }`}
                >
                  {uiText(label)}
                </button>
              )
            })}
          </div>
        ) : null}
        <div
          ref={links}
          id={linksId}
          role="region"
          aria-label="Settings navigation"
          style={{
            scrollbarWidth: 'thin',
            maskImage:
              'linear-gradient(transparent, currentColor var(--settings-nav-fade-top, 0px), currentColor calc(100% - var(--settings-nav-fade-bottom, 18px)), transparent)',
            paddingBottom: 20,
          }}
          tabIndex={0}
          className={`${needle ? 'flex max-h-64 md:max-h-none' : 'hidden'} min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring md:flex`}
        >
          {headings.map(([section, label]) => {
            const items = matches.filter((view) => sectionFor(view) === section)
            if (!items.length) return null
            return (
              <div key={section} data-settings-section={section} className="text-sm">
                <h2 className="flex items-center px-2 pt-3 pb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-muted-foreground/80">
                  {label}
                  <span
                    aria-hidden="true"
                    className="ml-auto text-[10px] font-normal tabular-nums opacity-60"
                  >
                    {items.length}
                  </span>
                </h2>
                <div className="space-y-0.5">
                  {items.map((view) => {
                    const Icon = icons[view.id] ?? Settings2
                    const active = activeId === view.id
                    const placement = pageStorage(view)
                    const Storage = placement?.icon
                    const label = placement?.label
                    return (
                      <div key={view.id}>
                        <div
                          className={`group flex min-h-8 w-full items-center gap-1 rounded-xl border border-transparent pr-1 text-[0.8125rem] transition-colors ${
                            active
                              ? 'studio-nav-selected font-medium'
                              : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                          }`}
                        >
                          <button
                            type="button"
                            data-search-result
                            aria-current={active ? 'page' : undefined}
                            aria-label={uiText(view.title)}
                            onClick={() => select(view.id)}
                            className="flex min-h-8 min-w-0 flex-1 scroll-my-6 items-center gap-2 rounded-xl py-1 pl-3 text-left"
                          >
                            <Icon
                              size={16}
                              strokeWidth={1.7}
                              aria-hidden="true"
                              className={`shrink-0 ${active ? 'text-foreground' : 'text-muted-foreground/70'}`}
                            />
                            <span className="min-w-0 flex-1 break-words leading-snug">
                              <HighlightedText text={uiText(view.title)} query={query} />
                            </span>
                          </button>
                          {Storage && label && (
                            <Popover.Root>
                              <Popover.Trigger asChild>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="size-7 shrink-0 rounded-lg p-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
                                  aria-label={`Settings scope for ${uiText(view.title)}`}
                                  title={label}
                                >
                                  <Storage size={13} aria-hidden="true" />
                                </Button>
                              </Popover.Trigger>
                              <Popover.Portal>
                                <Popover.Content
                                  side="right"
                                  align="start"
                                  sideOffset={8}
                                  className="studio-menu-surface z-50 w-72 max-w-[calc(100vw-24px)] space-y-2 rounded-2xl border bg-[var(--studio-floating-fill)] p-3 text-xs text-popover-foreground"
                                >
                                  <p className="font-semibold">
                                    {uiText(view.title)} · {label}
                                  </p>
                                  {view.settingsScope === 'inherited' && (
                                    <>
                                      <p>Current scope: {settingsScopeLabels[scope]}</p>
                                      <p className="break-words font-medium [overflow-wrap:anywhere]">
                                        {project} · {computer}
                                      </p>
                                    </>
                                  )}
                                  <p className="text-muted-foreground">
                                    {storageDescription(view)}
                                  </p>
                                </Popover.Content>
                              </Popover.Portal>
                            </Popover.Root>
                          )}
                        </div>
                        {!!fieldMatches.get(view.id)?.length && (
                          <div className="ml-4 mt-0.5 space-y-0.5 border-l border-border-hairline pl-2">
                            {fieldMatches.get(view.id)?.map((label) => (
                              <button
                                key={label}
                                data-search-result
                                type="button"
                                onClick={() => openSetting(view.id, label)}
                                className="block min-h-7 w-full rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <HighlightedText text={uiText(label)} query={query} />
                                {view.settingsFieldRequirements?.[label] && (
                                  <span className="mt-0.5 block text-[11px] text-muted-foreground/80">
                                    {view.settingsFieldRequirements[label]}
                                  </span>
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
          {!matches.length && (
            <p role="status" className="px-2 text-xs text-muted-foreground">
              No settings match “{query}”.
            </p>
          )}
        </div>
        {moreSections && (
          <button
            type="button"
            aria-controls={linksId}
            onClick={() => {
              const region = links.current
              if (!region) return
              region.focus({ preventScroll: true })
              region.scrollBy({ top: Math.max(160, region.clientHeight * 0.7) })
            }}
            className="hidden h-7 shrink-0 items-center justify-center gap-1.5 rounded-md text-xs text-muted-foreground hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:flex"
          >
            More sections <ChevronDown size={13} aria-hidden="true" />
          </button>
        )}
        {searchStatus && (
          <p role="status" className="px-2 text-xs text-muted-foreground">
            {searchStatus}
          </p>
        )}
      </div>
    </nav>
  )
}
