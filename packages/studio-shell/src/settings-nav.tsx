import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  modifiedPreferenceKeys,
  useAppPreferences,
  useSettingsTarget,
  type AppPreferences,
  type SettingsSection,
  type SettingsStorage,
  type StudioView,
} from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  desktopSettingsRank,
  projectDisplayName,
  settingsGroups,
  settingsScopeLabels,
} from '@dovo/protocol'
import {
  useLeftSidebar,
  useNavigationSidebar,
  useSidebarKeyboard,
  SidebarHeader,
  Button,
  Popover,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import { SearchField } from '@dovo/studio-ui/search-field'
import {
  Archive,
  Activity,
  Timer,
  Brain,
  Shapes,
  Bell,
  Blocks,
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
  Rocket,
  Search,
  Settings2,
  Smartphone,
  Terminal,
  Puzzle,
  WandSparkles,
  Wrench,
} from 'lucide-react'

const icons: Record<string, typeof Search> = {
  general: Settings2,
  'task-list-settings': ListTodo,
  'browser-settings': Globe,
  'conversation-settings': MessagesSquare,
  'speech-settings': Mic,
  'launcher-settings': Rocket,
  'updates-settings': Download,
  'text-generation': WandSparkles,
  notifications: Bell,
  appearance: Palette,
  diffs: FileDiff,
  shortcuts: Keyboard,
  usage: ChartNoAxesCombined,
  agents: Bot,
  resources: Wrench,
  'source-control': GitBranch,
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
  'studio-extensions': Blocks,
  runtime: MonitorSmartphone,
  'running-tasks': Activity,
  activity: FileClock,
  'archived-tasks': Archive,
}

type NavigationSection = SettingsSection | 'more'
/** Shared groups first. Pages without a group stay reachable under More. */
const headings: readonly { id: NavigationSection; title: string }[] = [
  ...settingsGroups,
  { id: 'more', title: 'More' },
]

/** Where a page saves. Mixed pages explain each group in their content. */
const storage: Record<SettingsStorage, { icon: typeof Search; label: string }> = {
  device: { icon: Smartphone, label: 'This device' },
  computer: { icon: Monitor, label: 'Per computer' },
  inherited: { icon: Layers, label: 'Computer & project' },
}

const mixedPages = new Set(['browser-settings', 'pull-request-monitoring-settings', 'runtime'])

export const SETTINGS_VIEW_PREFERENCE_KEYS: Readonly<
  Record<string, readonly (keyof AppPreferences)[]>
> = {
  general: [
    'interfaceLanguage',
    'timeFormat',
    'backgroundActivity',
    'quitShortcut',
    'closeToTray',
    'confirmArchive',
    'confirmStop',
    'confirmDelete',
    'confirmUnpin',
    'unifiedWorkspaceEnabled',
    'browserWorkspaceEnabled',
    'showIssues',
    'showJira',
    'botsInThreads',
    'botsOverviewEnabled',
    'openThreadsAtLastMessage',
    'rawAudioAttachments',
    'disableImageAttachmentResizing',
    'providerUpdateChecks',
  ],
  appearance: [
    'theme',
    'themePalette',
    'materialSkin',
    'density',
    'skin',
    'skinEffects',
    'skinAudio',
    'skinAudioVolume',
    'themeGlow',
    'themeGradients',
    'colorVision',
    'highContrast',
    'codeTheme',
    'applyCodeThemeToApp',
    'appFontFamily',
    'codeFontFamily',
    'terminalFontFamily',
    'terminalFontSize',
    'terminalCopyOnSelect',
    'terminalNotifyLongCommandSeconds',
    'textSize',
    'chatWidth',
    'motion',
    'navigationLabels',
    'syncAppearanceAcrossDevices',
  ],
  'conversation-settings': [
    'sendWith',
    'followUp',
    'minimalComposer',
    'showPlanButton',
    'showSendOptions',
    'showSkillsInSlashMenu',
    'richTextComposer',
    'showMarkdownSourceToggle',
    'markdownComposerPreview',
    'showContextUsage',
    'collapseComposerOnScroll',
    'responseStreaming',
    'toolActivity',
    'showToolDetails',
    'codeBlockWrapDefault',
    'codeBlockLineNumbersDefault',
    'codeBlockAutoCollapseLines',
  ],
  'task-list-settings': [
    'projectGrouping',
    'workingSection',
    'threadDensity',
    'projectOrder',
    'taskSort',
    'taskGrouping',
    'hideFinishedSubagents',
    'inboxGroupBy',
  ],
  notifications: [
    'inAppNotifications',
    'notifyInput',
    'notifyDone',
    'notifyAutomations',
    'notifySkipFinishedTurns',
    'inputPreview',
    'notifySound',
    'notificationQuietHours',
    'mutedProjectIds',
  ],
  diffs: [
    'hideWhitespaceChanges',
    'proactivePanels',
    'collapseChangedFiles',
    'diffLayout',
    'diffOverflow',
    'diffLineNumbers',
    'diffHighlight',
    'prePushVerifyEnabled',
  ],
  'browser-settings': [
    'browserSortByActivity',
    'browserLinkOpening',
    'browserViewport',
    'browserAutoSettleMinutes',
    'browserCloseSettledMinutes',
    'browserSearchBangs',
    'browserMutedOrigins',
    'autoSyncBrowserProfiles',
  ],
  'speech-settings': [
    'dictationEnabled',
    'dictationProvider',
    'dictationModelId',
    'dictationLanguage',
    'readAloudVoice',
    'turnAnnouncements',
  ],
  shortcuts: ['taskLauncherShortcut', 'shortcutOverrides'],
}

export function modifiedSettingsViewIds(preferences: AppPreferences): Set<string> {
  const changed = new Set(modifiedPreferenceKeys(preferences))
  const views = new Set<string>()
  for (const [viewId, keys] of Object.entries(SETTINGS_VIEW_PREFERENCE_KEYS)) {
    if (keys.some((key) => changed.has(key))) views.add(viewId)
  }
  return views
}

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

  const navigation = useRef<HTMLElement>(null)
  const links = useRef<HTMLDivElement>(null)
  const linksId = useId()
  const [moreSections, setMoreSections] = useState(false)
  const selectionAttempt = useRef(0)
  const [query, setQuery] = useApplicationState('')
  const [modifiedOnly, setModifiedOnly] = useState(false)
  const [jump, setJump] = useState<{ viewId: string; label: string } | null>(null)
  const [searchStatus, setSearchStatus] = useState('')
  const preferences = useAppPreferences()
  const modifiedViews = useMemo(() => modifiedSettingsViewIds(preferences), [preferences])
  useEffect(() => {
    if (initialField) setJump({ viewId: activeId, label: initialField })
  }, [initialField, activeId])
  const { target, scope, source, pendingComputer, repository } = useSettingsTarget()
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
  const ordered = headings.flatMap(({ id }) =>
    views
      .filter((view) => sectionFor(view) === id)
      .sort((a, b) => desktopSettingsRank(a.id) - desktopSettingsRank(b.id) || a.order - b.order),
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
    if (modifiedOnly && !modifiedViews.has(view.id)) return false
    if (!needle || fieldMatches.get(view.id)?.length) return true
    const category = headings.find(({ id }) => id === sectionFor(view))?.title ?? ''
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
  const { searchRef: input, onKeyDown } = useSidebarKeyboard({
    rows: '[data-search-result]',
    clearSearch,
    focusSearchOnFind,
  })
  const project = projectDisplayName(
    repository,
    pendingComputer
      ? 'Selected project'
      : target.projectId
        ? 'Unavailable project'
        : 'All projects',
  )
  const computer = target.environmentId
    ? ((source ?? pendingComputer)?.name ?? 'Unavailable computer')
    : 'All computers'
  const activeView = views.find((view) => view.id === activeId)
  const scopeLabel = pageStorage(activeView)?.label ?? 'History on paired computers'
  const [sidebarVisible] = useLeftSidebar()
  const headerContext = useNavigationSidebar()
  const hasSidebarBrand = Boolean(
    headerContext?.brand && !headerContext.compact && !headerContext.collapsed,
  )
  useEffect(() => {
    const nav = navigation.current
    const region = links.current
    if (!sidebarVisible || !nav || !region) return
    // Fonts, label wrapping and More sections change the list height after it opens.
    // Keep the selected page in view until the person takes over.
    const observer = new ResizeObserver(() =>
      region.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' }),
    )
    for (const element of [region, ...region.children]) observer.observe(element)
    const takeOver = new AbortController()
    const release = () => {
      observer.disconnect()
      takeOver.abort()
    }
    for (const type of ['wheel', 'pointerdown', 'keydown'])
      nav.addEventListener(type, release, { passive: true, signal: takeOver.signal })
    return release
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
  return (
    <nav
      ref={navigation}
      onKeyDown={onKeyDown}
      style={sidebarVisible ? undefined : { display: 'none' }}
      aria-label="Settings sections"
      className="studio-navigation-sidebar studio-side-panel flex min-h-0 shrink-0 flex-col md:w-60 md:overflow-hidden lg:w-64"
    >
      <SidebarHeader />
      <div className="studio-overview-pane flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden bg-sidebar px-3 py-2.5 md:px-1.5">
        <div className="md:hidden">
          <Select value={activeId} onValueChange={select}>
            <SelectTrigger aria-label="Settings section">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {headings.map(({ id: section, title }) => {
                const items = ordered.filter((view) => sectionFor(view) === section)
                if (!items.length) return null
                return (
                  <SelectGroup key={section}>
                    <SelectLabel className="text-xs text-muted-foreground">
                      {uiText(title)}
                    </SelectLabel>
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
          {showHeading && !hasSidebarBrand && (
            <h1 className="mb-1.5 hidden px-1.5 text-sm font-semibold tracking-tight md:block">
              {uiText('Settings')}
            </h1>
          )}
          <div className="relative text-control">
            <SearchField
              inputRef={input}
              aria-label={uiText('Search settings')}
              placeholder={uiText('Search settings')}
              clearLabel="Clear settings search"
              value={query}
              onValueChange={(nextValue) => {
                if (!nextValue) {
                  clearSearch()
                  return
                }
                selectionAttempt.current++
                setQuery(nextValue)
                setJump(null)
                setSearchStatus('')
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Enter') {
                  event.preventDefault()
                  if (firstField) void openSetting(firstField.viewId, firstField.label)
                  else if (matches[0]) void select(matches[0].id)
                }
              }}
              className="h-7.5 rounded-[var(--radius-control)] pr-8 text-control"
            />
            {!query && (
              <kbd
                aria-hidden="true"
                className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-border-hairline bg-muted/50 px-1.5 py-0.5 font-mono text-micro text-muted-foreground md:inline-block"
              >
                /
              </kbd>
            )}
          </div>
          {(modifiedViews.size > 0 || modifiedOnly) && (
            <div className="mt-1.5 flex items-center gap-1.5">
              <button
                type="button"
                aria-pressed={modifiedOnly}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-micro transition-colors ${
                  modifiedOnly
                    ? 'border-primary/50 bg-primary/15 font-medium text-foreground'
                    : 'border-border-hairline text-muted-foreground hover:bg-control-hover hover:text-foreground'
                }`}
                onClick={() => setModifiedOnly((value) => !value)}
              >
                <span className="size-1.5 rounded-full bg-ink-accent" aria-hidden="true" />
                <span>Modified ({modifiedViews.size})</span>
              </button>
              {modifiedOnly && (
                <button
                  type="button"
                  className="text-micro text-muted-foreground hover:text-foreground"
                  onClick={() => setModifiedOnly(false)}
                >
                  Show all
                </button>
              )}
            </div>
          )}
        </div>
        {needle ? (
          <p role="status" className="px-2 text-xs text-muted-foreground">
            {resultCount} {resultCount === 1 ? 'result' : 'results'}
          </p>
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
          {headings.map(({ id: section, title }) => {
            const items = matches.filter((view) => sectionFor(view) === section)
            if (!items.length) return null
            return (
              <div key={section} className="group/section text-sm">
                <h2 className="px-3 pt-4 pb-1 text-xs font-semibold text-foreground group-first/section:pt-1">
                  {uiText(title)}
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
                          className={`group flex min-h-8 w-full items-center gap-1 rounded-[var(--radius-control)] border border-transparent pr-1 text-control transition-colors ${
                            active
                              ? 'studio-nav-selected font-medium'
                              : 'text-muted-foreground hover:bg-control-hover hover:text-foreground'
                          }`}
                        >
                          <button
                            type="button"
                            data-search-result
                            aria-current={active ? 'page' : undefined}
                            aria-label={uiText(view.title)}
                            onClick={() => select(view.id)}
                            className="flex min-h-8 min-w-0 flex-1 scroll-my-6 items-center gap-2 rounded-[var(--radius-control)] py-1 pl-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          >
                            <Icon
                              size={16}
                              strokeWidth={1.7}
                              aria-hidden="true"
                              className={`shrink-0 ${active ? 'text-foreground' : 'text-muted-foreground'}`}
                            />
                            <span className="min-w-0 flex-1 break-words leading-snug">
                              <HighlightedText text={uiText(view.title)} query={query} />
                            </span>
                            {modifiedViews.has(view.id) && (
                              <span
                                className="size-1.5 shrink-0 rounded-full bg-ink-accent"
                                title="Has customized preferences on this device"
                                aria-label="Modified"
                              />
                            )}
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
                              <Popover.Content
                                side="right"
                                align="start"
                                sideOffset={8}
                                className="studio-menu-surface z-50 max-h-[var(--available-height)] w-72 max-w-[calc(100vw-24px)] space-y-2 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-3 text-xs"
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
                                <p className="text-muted-foreground">{storageDescription(view)}</p>
                              </Popover.Content>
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
                                  <span className="mt-0.5 block text-micro text-muted-foreground">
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
            {uiText('More sections')} <ChevronDown size={13} aria-hidden="true" />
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
