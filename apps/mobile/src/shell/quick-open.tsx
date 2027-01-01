import { designTokens } from '@dovo/design'
import {
  addRecentSearch,
  knowledgeSearchHitSchema,
  mutableArray,
  mutableStruct,
  prepareRuntimeTask,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { randomUUID } from 'expo-crypto'
import { router } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { AppScrollView as ScrollView, AppFlatList as FlatList } from '../ui/layout/scroll'
import {
  sameRuntimeFields,
  useRuntimeSelector,
  type useRuntime,
} from '../runtime/connection/provider'
import {
  updateMobilePreferences,
  useCarMode,
  useMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { saveRuntimeDraft } from '../tasks/draft/use-draft'
import { Text } from '../ui/content/text'
import { SearchField } from '../ui/controls/field'
import { Chip, chipRow } from '../ui/controls/chip'
import { Icon, type IconName } from '../ui/controls/icon'
import { Sheet, type SheetHandle } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import { useCompanionCopy } from './companion-copy'
import {
  createCompanionOpenChannel,
  type CompanionLauncherMode,
  type CompanionLauncherTarget,
  type CompanionOpenRequest,
} from './companion-links'
import { useNavigation } from './navigation'
import { QuickAiPanel } from './quick-ai-panel'
import {
  MOBILE_QUICK_AI_STORAGE_KEY,
  createQuickAiChat,
  parsePersistedQuickAiState,
  prepareDelegatedThreadDraft,
  rememberQuickAiChat,
  resolveQuickAiRuntime,
  serializePersistedQuickAiState,
  type QuickAiChat,
  type QuickAiSeed,
} from './quick-ai-session'
import {
  appendTypedCompanionActions,
  buildCompanionThreadsFromOverviews,
  buildQuickOpenAiCommands,
  buildQuickOpenProjects,
  buildQuickOpenSovereignApps,
  buildQuickOpenTerminals,
  filterQuickOpenItems,
  summarizeCompanionFleetStatus,
  type CompanionStatusFilter,
  type CompanionStatusTone,
  type QuickOpenItem,
} from './quick-open-items'
import { openSovereignApp } from '../sovereign-apps/sovereign-app-route'
import { taskHref } from './task-route'

const knowledgeHitsResponseSchema = mutableStruct({
  hits: mutableArray(knowledgeSearchHitSchema),
})

export type { CompanionLauncherMode, CompanionLauncherTarget }

const openChannel = createCompanionOpenChannel()

// In-memory Quick AI session state synced with AsyncStorage so history survives app restarts.
let sessionActiveChat: QuickAiChat | null = null
let sessionRecentChats: QuickAiChat[] = []
let sessionQuickAiHydrated = false
let sessionQuickAiDirty = false
let sessionQuickAiHydrating: Promise<void> | null = null

function persistQuickAiSession() {
  sessionQuickAiDirty = true
  void AsyncStorage.setItem(
    MOBILE_QUICK_AI_STORAGE_KEY,
    serializePersistedQuickAiState({
      activeChat: sessionActiveChat,
      recentChats: sessionRecentChats,
    }),
  ).catch(() => {})
}

function hydrateQuickAiSession(): Promise<void> {
  if (sessionQuickAiHydrated) return Promise.resolve()
  if (sessionQuickAiHydrating) return sessionQuickAiHydrating
  sessionQuickAiHydrating = AsyncStorage.getItem(MOBILE_QUICK_AI_STORAGE_KEY)
    .then((raw) => {
      if (sessionQuickAiDirty) return
      const restored = parsePersistedQuickAiState(raw)
      if (!sessionActiveChat && restored.activeChat) sessionActiveChat = restored.activeChat
      if (!sessionRecentChats.length && restored.recentChats.length) {
        sessionRecentChats = restored.recentChats
      }
    })
    .catch(() => {})
    .finally(() => {
      sessionQuickAiHydrated = true
      sessionQuickAiHydrating = null
    })
  return sessionQuickAiHydrating
}

export function openQuickOpen(target?: CompanionLauncherTarget) {
  openChannel.open(target)
}

function quickOpenIcon(item: QuickOpenItem): IconName {
  if (item.kind === 'ai') return 'magic'
  if (item.kind === 'action') return 'newChat'
  if (item.kind === 'thread') return 'chat'
  if (item.kind === 'terminal') return 'terminal'
  if (item.kind === 'project') return 'projects'
  switch (item.destination) {
    case 'tasks':
      return 'tasks'
    case 'pulls':
      return 'pulls'
    case 'terminal':
      return 'terminal'
    case 'browser':
      return 'web'
    case 'issues':
      return 'issues'
    case 'bots':
      return 'bot'
    case 'artifacts':
      return 'artifactList'
    case 'dashboards':
      return 'stack'
    case '/sovereign-app':
      return 'artifactList'
    case '/frontier-labs':
      return 'stack'
    case 'settings':
      return 'settings'
    default:
      return 'search'
  }
}

type RuntimeValue = ReturnType<typeof useRuntime>
const selectQuickOpenRuntime = (runtime: RuntimeValue) => ({
  overviews: runtime.overviews,
  profiles: runtime.profiles,
  activeId: runtime.activeId,
  connected: runtime.connected,
  snapshot: runtime.snapshot,
  call: runtime.call,
})

export function QuickOpenSheet() {
  const [request, setRequest] = useState<CompanionOpenRequest | null>(null)
  useEffect(() => openChannel.subscribe((next) => setRequest(next)), [])
  if (!request) return null
  return (
    <QuickOpenContent
      initial={request}
      onClose={() => {
        openChannel.clearDedupe()
        setRequest(null)
      }}
    />
  )
}

function QuickOpenContent({
  initial,
  onClose,
}: {
  initial: CompanionOpenRequest
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const copy = useCompanionCopy()
  const { colors, styles } = useTheme()
  const { navigate } = useNavigation()
  const car = useCarMode()
  const { botsOverviewEnabled, recentThreadSearches } = useMobilePreferences()
  const { overviews, profiles, activeId, connected, snapshot, call } = useRuntimeSelector(
    selectQuickOpenRuntime,
    sameRuntimeFields,
  )

  const [mode, setMode] = useState<CompanionLauncherMode>(initial.mode)
  const [query, setQuery] = useState(() => initial.query ?? '')
  const [knowledgeItems, setKnowledgeItems] = useState<QuickOpenItem[]>([])
  const [statusFilter, setStatusFilter] = useState<CompanionStatusFilter>('all')
  const [aiSeed, setAiSeed] = useState<QuickAiSeed | undefined>(initial.seed)
  const [aiBusy, setAiBusy] = useState(false)
  const [delegating, setDelegating] = useState(false)
  const [delegationError, setDelegationError] = useState('')
  const delegatingRef = useRef(false)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    void hydrateQuickAiSession().then(() => {
      if (!mountedRef.current) return
      if (!initial.seed && sessionActiveChat) {
        setActiveChat((current) => current ?? sessionActiveChat)
      }
      if (sessionRecentChats.length > 0) {
        setRecentChats((current) => (current.length > 0 ? current : sessionRecentChats))
      }
    })
    return () => {
      mountedRef.current = false
    }
  }, [initial.seed])
  const [activeChat, setActiveChat] = useState<QuickAiChat | null>(() => {
    if (initial.seed) {
      const target = resolveQuickAiRuntime(overviews, activeId, initial.seed.runtimeId)
      if (target) return createQuickAiChat(target.profile, randomUUID(), initial.seed)
    }
    return sessionActiveChat
  })
  const [recentChats, setRecentChats] = useState<QuickAiChat[]>(() => sessionRecentChats)
  const [now] = useState(() => Date.now())
  const sheet = useRef<SheetHandle>(null)

  useEffect(() => {
    setMode(initial.mode)
    if (initial.query !== undefined) setQuery(initial.query)
    if (initial.seed) {
      setAiSeed(initial.seed)
      const target = resolveQuickAiRuntime(overviews, activeId, initial.seed.runtimeId)
      if (target) {
        const seeded = createQuickAiChat(target.profile, randomUUID(), initial.seed)
        sessionActiveChat = seeded
        setActiveChat(seeded)
      }
    }
  }, [initial])

  const updateActiveChat = useCallback((next: QuickAiChat | null) => {
    sessionActiveChat = next
    setActiveChat(next)
    setDelegationError('')
    persistQuickAiSession()
  }, [])

  const rememberChat = useCallback((chat: QuickAiChat) => {
    sessionRecentChats = rememberQuickAiChat(sessionRecentChats, chat)
    setRecentChats(sessionRecentChats)
    persistQuickAiSession()
  }, [])

  const clearRecentChats = useCallback(() => {
    sessionRecentChats = []
    setRecentChats([])
    persistQuickAiSession()
  }, [])

  const fleet = useMemo(() => summarizeCompanionFleetStatus(overviews, now), [overviews, now])

  const canStartThread = useMemo(() => overviews.some((entry) => !!entry.snapshot), [overviews])

  const openQuickAiWithSeed = useCallback(
    (seed?: QuickAiSeed) => {
      if (seed) {
        setAiSeed(seed)
        const target = resolveQuickAiRuntime(overviews, activeId, seed.runtimeId)
        if (target) {
          updateActiveChat(createQuickAiChat(target.profile, randomUUID(), seed))
        }
      }
      setMode('ai')
    },
    [overviews, activeId, updateActiveChat],
  )

  /** Delegate optional text into the existing new thread UI (/new -> StartupThread) without auto-sending. */
  const delegateToNewThread = useCallback(
    (draftText?: string, preferredRuntimeId?: string) => {
      if (delegatingRef.current) return
      delegatingRef.current = true
      setDelegating(true)
      setDelegationError('')
      void prepareDelegatedThreadDraft({
        draftText,
        preferredRuntimeId,
        overviews,
        activeId,
        createTaskId: randomUUID,
        saveDraft: saveRuntimeDraft,
      })
        .then((result) => {
          if (!mountedRef.current) return
          if (!result.ok) {
            setDelegationError(result.error)
            return
          }
          if (result.mode === 'draft') {
            sheet.current?.dismiss(() => {
              const href = taskHref(
                result.runtimeId,
                result.taskId,
                undefined,
                undefined,
                result.runtimeIdentity,
              )
              router.push(
                { pathname: href.pathname, params: { ...href.params, draft: 'true' } },
                { withAnchor: true },
              )
            })
            return
          }
          sheet.current?.dismiss(() => {
            router.push('/new', { withAnchor: true })
          })
        })
        .finally(() => {
          delegatingRef.current = false
          if (mountedRef.current) setDelegating(false)
        })
    },
    [overviews, activeId],
  )

  const searching = !!query.trim()

  useEffect(() => {
    const trimmed = query.trim()
    if (
      mode !== 'search' ||
      statusFilter !== 'all' ||
      !connected ||
      !snapshot?.knowledgeBrainGlobalSearchSupported ||
      trimmed.length < 3 ||
      /^[#@$>?]/.test(trimmed)
    ) {
      setKnowledgeItems([])
      return
    }
    setKnowledgeItems([])
    let cancelled = false
    const timer = setTimeout(() => {
      void call(
        `/api/knowledge-brain/search?q=${encodeURIComponent(trimmed)}&limit=5`,
        undefined,
        knowledgeHitsResponseSchema,
        'GET',
      )
        .then((res) => {
          if (cancelled) return
          setKnowledgeItems(
            res.hits.map((hit, index) => ({
              id: `knowledge:${activeId ?? 'local'}:${hit.documentId}:${index}`,
              kind: 'action' as const,
              title: hit.title,
              subtitle: `${uiText('Knowledge Brain')} · ${hit.snippet}`,
              keywords: `memory lesson knowledge ${hit.kind}`,
              runtimeId: activeId ?? undefined,
              statusLabel: hit.kind,
              statusTone: 'accent' as const,
              knowledgeSnippet: `${hit.title}\n\n${hit.snippet}`,
            })),
          )
        })
        .catch(() => {
          if (!cancelled) setKnowledgeItems([])
        })
    }, 220)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [
    activeId,
    call,
    connected,
    mode,
    query,
    snapshot?.knowledgeBrainGlobalSearchSupported,
    statusFilter,
    uiText,
  ])

  const items = useMemo<QuickOpenItem[]>(() => {
    const visible = overviews.filter((entry) => !entry.unauthorized)
    const limit = searching ? Infinity : undefined
    const hasOnlineComputer = overviews.some((entry) => entry.connected)
    const actions: QuickOpenItem[] = [
      ...(hasOnlineComputer || canStartThread
        ? [
            {
              id: 'action:new-thread',
              kind: 'action' as const,
              title: uiText('New thread'),
              destination: '/new',
            },
          ]
        : []),
      ...buildQuickOpenAiCommands(),
      { id: 'nav:tasks', kind: 'navigation', title: uiText('Threads'), destination: 'tasks' },
      ...(!car
        ? [
            {
              id: 'nav:pulls',
              kind: 'navigation' as const,
              title: uiText('Pull requests'),
              destination: 'pulls',
            },
            {
              id: 'nav:terminal',
              kind: 'navigation' as const,
              title: uiText('Terminals'),
              destination: 'terminal',
            },
            {
              id: 'nav:browser',
              kind: 'navigation' as const,
              title: uiText('Browser'),
              destination: 'browser',
            },
            {
              id: 'nav:issues',
              kind: 'navigation' as const,
              title: uiText('Issues'),
              destination: 'issues',
            },
          ]
        : []),
      ...(!car && botsOverviewEnabled && overviews.some((entry) => entry.snapshot?.botsSupported)
        ? [
            {
              id: 'nav:bots',
              kind: 'navigation' as const,
              title: uiText('Bots'),
              destination: 'bots',
            },
          ]
        : []),
      ...(!car && overviews.some((entry) => entry.snapshot?.artifactsEnabled)
        ? [
            {
              id: 'nav:artifacts',
              kind: 'navigation' as const,
              title: uiText('Artifacts'),
              destination: 'artifacts',
            },
          ]
        : []),
      ...(!car && overviews.some((entry) => entry.snapshot?.dashboardsSupported)
        ? [
            {
              id: 'nav:dashboards',
              kind: 'navigation' as const,
              title: uiText('Dashboards'),
              destination: 'dashboards',
            },
          ]
        : []),
      ...(!car &&
      overviews.some(
        (entry) =>
          entry.snapshot?.sovereignAppsSupported ||
          entry.snapshot?.missionProgramsSupported ||
          entry.snapshot?.tacticCommonsSupported ||
          entry.snapshot?.meshwareProtocolSupported ||
          entry.snapshot?.peerSyncSupported,
      )
        ? [
            {
              id: 'nav:frontier-labs',
              kind: 'navigation' as const,
              title: uiText('Models & local tools'),
              keywords:
                'frontier labs local apps sovereign apps missions shared fixes tactics peer sharing meshware peer sync scorecard',
              destination: '/frontier-labs',
            },
          ]
        : []),
      ...(!car ? buildQuickOpenSovereignApps(visible) : []),
      {
        id: 'nav:settings',
        kind: 'navigation',
        title: uiText('Settings'),
        destination: 'settings',
      },
    ]
    const threads = buildCompanionThreadsFromOverviews(visible, now, limit)
    const terminals = car
      ? []
      : buildQuickOpenTerminals(
          visible.map((entry) => ({
            runtimeId: entry.profile.id,
            runtimeName: entry.profile.name,
            terminals: entry.snapshot?.terminals ?? [],
          })),
          limit,
        )
    const projects = buildQuickOpenProjects(
      visible.map((entry) => ({
        runtimeId: entry.profile.id,
        runtimeName: entry.profile.name,
        repositories: entry.snapshot?.workspace.repositories ?? [],
      })),
      limit,
    )
    return [...actions, ...threads, ...terminals, ...projects]
  }, [searching, overviews, car, botsOverviewEnabled, canStartThread, now, uiText])

  const filtered = useMemo(() => {
    const matched = filterQuickOpenItems(items, query, statusFilter)
    const withKnowledge =
      statusFilter === 'all' && knowledgeItems.length > 0
        ? [...matched, ...knowledgeItems]
        : matched
    return statusFilter === 'all'
      ? appendTypedCompanionActions(withKnowledge, query, { canStartThread })
      : withKnowledge
  }, [items, knowledgeItems, query, statusFilter, canStartThread])

  const statusToneColor = (tone: CompanionStatusTone | undefined) => {
    switch (tone) {
      case 'warning':
        return colors.warning
      case 'accent':
        return colors.accent
      case 'success':
        return colors.success
      case 'error':
        return colors.error
      default:
        return colors.muted
    }
  }

  const run = (item: QuickOpenItem) => {
    if (delegatingRef.current) return
    if (query.trim().length >= 2) {
      updateMobilePreferences({
        recentThreadSearches: addRecentSearch(recentThreadSearches, query),
      })
    }
    if (item.kind === 'ai') {
      const typed = query.trim()
      if (item.id === 'ai:open') {
        openQuickAiWithSeed(typed ? { question: typed } : undefined)
      } else if (item.id === 'typed:quick-ai') {
        openQuickAiWithSeed({ question: item.aiInstruction ?? typed })
      } else {
        openQuickAiWithSeed({
          question: item.aiInstruction ?? '',
          ...(typed && !typed.startsWith('?') ? { context: typed } : {}),
        })
      }
      return
    }
    if (item.knowledgeSnippet) {
      delegateToNewThread(item.knowledgeSnippet, item.runtimeId)
      return
    }
    if (item.destination === '/new') {
      delegateToNewThread(item.draftText)
      return
    }
    sheet.current?.dismiss(() => {
      if (item.appId) {
        openSovereignApp(item.appId, item.runtimeId)
        return
      }
      if (item.destination === '/frontier-labs') {
        router.navigate('/frontier-labs', { withAnchor: true })
        return
      }
      if (item.kind === 'thread' && item.runtimeId && item.taskId) {
        const owner = profiles.find((profile) => profile.id === item.runtimeId)
        if (owner) prepareRuntimeTask(owner.connection, item.taskId)
        router.navigate(
          taskHref(item.runtimeId, item.taskId, undefined, undefined, item.runtimeIdentity),
          { withAnchor: true },
        )
        return
      }
      if (item.kind === 'terminal' && item.runtimeId && item.terminalId) {
        router.navigate(
          `/terminal/${encodeURIComponent(item.runtimeId)}/${encodeURIComponent(item.terminalId)}`,
          { withAnchor: true },
        )
        return
      }
      if (item.kind === 'project') {
        router.navigate('/projects', { withAnchor: true })
        return
      }
      if (item.destination) {
        navigate(item.destination as Parameters<typeof navigate>[0])
      }
    })
  }

  const statusChips: Array<{
    key: CompanionStatusFilter
    label: string
    count?: number
    tone?: CompanionStatusTone
  }> = [
    { key: 'all', label: copy.statusAll },
    {
      key: 'needs-input' as const,
      label: uiText('Needs input'),
      ...(fleet.needsInput > 0 ? { count: fleet.needsInput, tone: 'warning' as const } : {}),
    },
    {
      key: 'working' as const,
      label: uiText('Working'),
      ...(fleet.working > 0 ? { count: fleet.working, tone: 'accent' as const } : {}),
    },
    ...(fleet.waiting > 0
      ? [
          {
            key: 'waiting' as const,
            label: uiText('Waiting'),
            count: fleet.waiting,
            tone: 'warning' as const,
          },
        ]
      : []),
    {
      key: 'recent' as const,
      label: uiText('Recent'),
    },
  ]

  const sheetBusy = aiBusy || delegating

  return (
    <Sheet
      ref={sheet}
      title={mode === 'ai' ? copy.quickAi : copy.launcher}
      busy={sheetBusy}
      onClose={onClose}
      scrollable={false}
    >
      <View style={{ flex: 1, gap: 12, paddingHorizontal: 16, paddingBottom: 12 }}>
        {/* Reversible mode switcher: Search / Quick AI */}
        <View
          accessibilityRole="tablist"
          style={{
            flexDirection: 'row',
            backgroundColor: colors.surface,
            borderRadius: 12,
            padding: 3,
            gap: 4,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          {(
            [
              { key: 'search', label: uiText('Search'), icon: 'search' as const },
              { key: 'ai', label: copy.quickAi, icon: 'magic' as const },
            ] as const
          ).map((tab) => {
            const selected = mode === tab.key
            return (
              <Pressable
                key={tab.key}
                testID={`Companion tab ${tab.key}`}
                accessibilityRole="tab"
                accessibilityState={{ selected, disabled: sheetBusy && !selected }}
                disabled={sheetBusy && !selected}
                onPress={() => {
                  setDelegationError('')
                  setMode(tab.key)
                }}
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  minHeight: 44,
                  borderRadius: 9,
                  backgroundColor: selected ? colors.background : 'transparent',
                  opacity: sheetBusy && !selected ? 0.45 : 1,
                }}
              >
                <Icon name={tab.icon} size={15} color={selected ? colors.accent : colors.muted} />
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: selected ? '600' : '500',
                    color: selected ? colors.text : colors.muted,
                  }}
                >
                  {tab.label}
                </Text>
              </Pressable>
            )
          })}
        </View>

        {mode === 'ai' ? (
          <QuickAiPanel
            overviews={overviews}
            profiles={profiles}
            activeId={activeId}
            seed={aiSeed}
            chat={activeChat}
            recent={recentChats}
            onChangeChat={updateActiveChat}
            onRememberChat={rememberChat}
            onClearRecent={clearRecentChats}
            onContinueInThread={(draft, runtimeId) => delegateToNewThread(draft, runtimeId)}
            onOpenSettings={() =>
              sheet.current?.dismiss(() => {
                router.push('/settings/devices')
              })
            }
            onBusyChange={setAiBusy}
            delegating={delegating}
            delegationError={delegationError}
          />
        ) : (
          <View style={{ flex: 1, gap: 10 }}>
            <SearchField
              label={uiText('Search')}
              value={query}
              onChangeText={(next) => {
                setQuery(next)
                if (delegationError) setDelegationError('')
              }}
              placeholder={copy.searchPlaceholder}
              autoFocus
            />
            {!!delegationError && (
              <Text accessibilityRole="alert" style={[styles.error, { fontSize: 13 }]}>
                {delegationError}
              </Text>
            )}

            {/* Agent & computer status summary bar with reversible filter chips */}
            {fleet.totalComputers > 0 && (
              <ScrollView
                horizontal
                persistentScrollbar={false}
                style={[chipRow, { flexGrow: 0 }]}
                contentContainerStyle={{ gap: 6, alignItems: 'center' }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    minHeight: 32,
                    paddingHorizontal: 10,
                    borderRadius: 999,
                    backgroundColor: colors.surface,
                  }}
                >
                  <View
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 3.5,
                      backgroundColor: fleet.onlineComputers > 0 ? colors.success : colors.muted,
                    }}
                  />
                  <Text style={[styles.muted, { fontSize: 13 }]}>
                    {copy.computersOnline(fleet.onlineComputers, fleet.totalComputers)}
                  </Text>
                </View>
                {statusChips.length > 1 &&
                  statusChips.map((chip) => (
                    <Chip
                      key={chip.key}
                      label={chip.count !== undefined ? `${chip.label} ${chip.count}` : chip.label}
                      selected={statusFilter === chip.key}
                      leading={
                        chip.tone && (
                          <View
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: 3.5,
                              backgroundColor: statusToneColor(chip.tone),
                            }}
                          />
                        )
                      }
                      onPress={() =>
                        setStatusFilter((current) =>
                          current === chip.key && chip.key !== 'all' ? 'all' : chip.key,
                        )
                      }
                    />
                  ))}
              </ScrollView>
            )}

            {!query.trim() && statusFilter === 'all' && recentThreadSearches.length > 0 && (
              <View style={{ gap: 6 }}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <Text style={styles.muted}>{uiText('Recent searches')}</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => updateMobilePreferences({ recentThreadSearches: [] })}
                    style={({ pressed }) => ({
                      minHeight: designTokens.touchTarget,
                      justifyContent: 'center',
                      paddingHorizontal: 6,
                      borderRadius: 8,
                      backgroundColor: pressed ? colors.selection : 'transparent',
                    })}
                  >
                    <Text style={[styles.muted, { color: colors.accent }]}>{uiText('Clear')}</Text>
                  </Pressable>
                </View>
                <ScrollView
                  horizontal
                  persistentScrollbar={false}
                  style={[chipRow, { flexGrow: 0 }]}
                  contentContainerStyle={{ gap: 6 }}
                >
                  {recentThreadSearches.map((recent) => (
                    <Chip key={recent} label={recent} onPress={() => setQuery(recent)} />
                  ))}
                </ScrollView>
              </View>
            )}

            <FlatList
              data={filtered}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              initialNumToRender={16}
              windowSize={7}
              contentContainerStyle={{ gap: 2 }}
              ListEmptyComponent={
                <View style={{ paddingVertical: 32, alignItems: 'center' }}>
                  <Text style={styles.muted}>{uiText('No matching results')}</Text>
                </View>
              }
              renderItem={({ item }) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={[item.title, item.statusLabel, item.subtitle]
                    .filter(Boolean)
                    .join(', ')}
                  onPress={() => run(item)}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    minHeight: 46,
                    paddingVertical: 10,
                    paddingHorizontal: 10,
                    borderRadius: 12,
                    backgroundColor: pressed ? colors.selection : 'transparent',
                  })}
                >
                  <Icon
                    name={quickOpenIcon(item)}
                    size={18}
                    color={
                      item.kind === 'action' || item.kind === 'ai'
                        ? colors.accent
                        : item.kind === 'thread' && item.statusTone
                          ? statusToneColor(item.statusTone)
                          : colors.muted
                    }
                  />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text numberOfLines={1} style={styles.text}>
                      {item.title}
                    </Text>
                    {!!item.subtitle && (
                      <Text numberOfLines={1} style={[styles.muted, { fontSize: 13 }]}>
                        {item.subtitle}
                      </Text>
                    )}
                  </View>
                  {!!item.statusLabel && (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: 999,
                        backgroundColor: colors.surface,
                        maxWidth: '40%',
                      }}
                    >
                      <View
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: statusToneColor(item.statusTone),
                        }}
                      />
                      <Text
                        numberOfLines={1}
                        style={{
                          fontSize: 12,
                          fontWeight: '500',
                          color: statusToneColor(item.statusTone),
                        }}
                      >
                        {item.statusLabel}
                      </Text>
                    </View>
                  )}
                </Pressable>
              )}
            />
          </View>
        )}
      </View>
    </Sheet>
  )
}
