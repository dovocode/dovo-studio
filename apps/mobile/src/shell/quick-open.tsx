import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FlatList, Pressable, View } from 'react-native'
import { router } from 'expo-router'
import {
  sameRuntimeFields,
  useRuntimeSelector,
  type useRuntime,
} from '../runtime/connection/provider'
import { useCarMode, useMobilePreferences } from '../runtime/preferences/app-preferences'
import { Field } from '../ui/controls/field'
import { Sheet, type SheetHandle } from '../ui/layout/sheet'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { useNavigation } from './navigation'
import { taskHref } from './task-route'
import {
  buildQuickOpenProjects,
  buildQuickOpenTerminals,
  buildQuickOpenThreads,
  filterQuickOpenItems,
  type QuickOpenItem,
} from './quick-open-items'

type Listener = () => void
const listeners = new Set<Listener>()

export function openQuickOpen() {
  for (const listener of listeners) listener()
}

type RuntimeValue = ReturnType<typeof useRuntime>
const selectQuickOpenRuntime = (runtime: RuntimeValue) => ({
  overviews: runtime.overviews,
})

export function QuickOpenSheet() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = () => setOpen(true)
    listeners.add(show)
    return () => {
      listeners.delete(show)
    }
  }, [])
  if (!open) return null
  return <QuickOpenContent onClose={() => setOpen(false)} />
}

function QuickOpenContent({ onClose }: { onClose: () => void }) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { navigate } = useNavigation()
  const car = useCarMode()
  const { botsOverviewEnabled } = useMobilePreferences()
  const { overviews } = useRuntimeSelector(selectQuickOpenRuntime, sameRuntimeFields)
  const [query, setQuery] = useState('')
  const sheet = useRef<SheetHandle>(null)

  const items = useMemo<QuickOpenItem[]>(() => {
    const hasOnlineComputer = overviews.some((entry) => entry.connected)
    const actions: QuickOpenItem[] = [
      ...(hasOnlineComputer
        ? [
            {
              id: 'action:new-thread',
              kind: 'action' as const,
              title: uiText('New thread'),
              destination: '/new',
            },
          ]
        : []),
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
      {
        id: 'nav:settings',
        kind: 'navigation',
        title: uiText('Settings'),
        destination: 'settings',
      },
    ]
    const threads = buildQuickOpenThreads(
      overviews.map((entry) => ({
        runtimeId: entry.profile.id,
        runtimeName: entry.profile.name,
        tasks: entry.snapshot?.workspace.tasks ?? [],
      })),
    )
    const terminals = car
      ? []
      : buildQuickOpenTerminals(
          overviews.map((entry) => ({
            runtimeId: entry.profile.id,
            runtimeName: entry.profile.name,
            terminals: entry.snapshot?.terminals ?? [],
          })),
        )
    const projects = buildQuickOpenProjects(
      overviews.map((entry) => ({
        runtimeId: entry.profile.id,
        runtimeName: entry.profile.name,
        repositories: entry.snapshot?.workspace.repositories ?? [],
      })),
    )
    return [...actions, ...threads, ...terminals, ...projects]
  }, [overviews, car, botsOverviewEnabled, uiText])

  const filtered = useMemo(() => filterQuickOpenItems(items, query), [items, query])

  const run = (item: QuickOpenItem) => {
    sheet.current?.dismiss(() => {
      if (item.kind === 'thread' && item.runtimeId && item.taskId) {
        router.navigate(taskHref(item.runtimeId, item.taskId), { withAnchor: true })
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
      if (item.destination === '/new') {
        router.push('/new', { withAnchor: true })
        return
      }
      if (item.destination) {
        navigate(item.destination as Parameters<typeof navigate>[0])
      }
    })
  }

  return (
    <Sheet ref={sheet} title={uiText('Search')} onClose={onClose} scrollable={false}>
      <View style={{ flex: 1, gap: 12 }}>
        <Field
          label={uiText('Search')}
          value={query}
          onChangeText={setQuery}
          placeholder={uiText('Search')}
          autoFocus
        />
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={16}
          windowSize={7}
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={item.subtitle ? `${item.title}, ${item.subtitle}` : item.title}
              onPress={() => run(item)}
              style={({ pressed }) => ({
                paddingVertical: 10,
                paddingHorizontal: 12,
                borderRadius: 10,
                backgroundColor: pressed ? colors.surface : 'transparent',
              })}
            >
              <Text numberOfLines={1} style={styles.text}>
                {item.title}
              </Text>
              {item.subtitle ? (
                <Text numberOfLines={1} style={styles.muted}>
                  {item.subtitle}
                </Text>
              ) : null}
            </Pressable>
          )}
        />
      </View>
    </Sheet>
  )
}
