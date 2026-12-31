import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { View } from 'react-native'
import {
  botResultSchema,
  botWorkSummary,
  liveViewsSchema,
  taskIsWorking,
  type LiveViews,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../runtime/connection/selector'
import { useNavigation } from '../shell/navigation'
import type { ThreadWorkspaceTile } from '../tasks/detail/thread-workspace-sheet'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useAction } from '../ui/controls/use-action'
import { Sheet } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import { MobileBotHome } from './bot-home'

const BotViewer = lazy(async () => ({
  default: (await import('../screens/remote-desktop')).MobileRemoteDesktop,
}))

const EMPTY_BOT_SLICE = {
  connected: false,
  profileKey: '',
  call: undefined as typeof runtimeProvider extends never
    ? never
    : ReturnType<typeof runtimeProvider.useRuntime>['call'] | undefined,
  botItemsSupported: false,
  desktop: false,
  liveSupported: false,
  botConversationArchiveSupported: false,
  openItemsCount: 0,
  needsYouCount: 0,
  routines: 0,
  workers: 0,
  offlineWorkers: 0,
  running: 0,
  review: 0,
  failed: 0,
}

export function useBotWorkspace({
  task,
  pane,
  onLiveView,
  onRoutines,
  onWorkers,
}: {
  task: Task
  pane: string
  onLiveView?: (kind: 'browser' | 'devices') => void
  onRoutines: () => void
  onWorkers: () => void
}): {
  tiles: ThreadWorkspaceTile[]
  subtitle: string
  subtitleTone: 'muted' | 'error'
  modals: ReactNode
} {
  const uiText = useInterfaceText()
  const { navigate } = useNavigation()
  const { styles } = useTheme()
  const isBot = !!task.bot
  const state = useSelectedRuntime(
    runtimeProvider,
    (runtime) => {
      if (!isBot) return EMPTY_BOT_SLICE
      const snap = runtime.snapshot
      let openCount = 0
      let needsYou = 0
      for (const item of snap?.botItems ?? []) {
        if (item.botId !== task.id || item.status === 'done' || item.status === 'canceled') continue
        openCount++
        if (item.status === 'needs-you') needsYou++
      }
      const summary = botWorkSummary(
        task,
        snap?.workspace.tasks ?? [],
        snap?.workspace.automations ?? [],
        snap?.runs ?? [],
        snap?.runtimeId,
      )
      return {
        connected: runtime.connected,
        profileKey: JSON.stringify([runtime.profile?.id, runtime.profile?.connection, task.id]),
        call: runtime.call,
        botItemsSupported: Boolean(snap?.botItemsSupported),
        desktop: !!(task.bot?.desktop && snap?.botDesktopSupported),
        liveSupported: !!onLiveView && snap?.browserViewerControlSupported === true,
        botConversationArchiveSupported: Boolean(snap?.botConversationArchiveSupported),
        openItemsCount: openCount,
        needsYouCount: needsYou,
        routines: summary.routines,
        workers: summary.workers,
        offlineWorkers: summary.offlineWorkers,
        running: summary.running,
        review: summary.review,
        failed: summary.failed,
      }
    },
    sameRuntimeSlice,
  )

  const [revision, setRevision] = useState<{ revision: string; lastMessageId: string }>()
  const [showDesktop, setShowDesktop] = useState(false)
  const [views, setViews] = useState<LiveViews>()
  const [homeOpen, setHomeOpen] = useState(false)
  const action = useAction()

  useEffect(() => {
    setRevision(undefined)
    setShowDesktop(false)
    setViews(undefined)
    setHomeOpen(false)
  }, [state.profileKey])

  if (!isBot) {
    return { tiles: [], subtitle: '', subtitleTone: 'muted', modals: null }
  }

  const lastMessageId = task.messages.at(-1)?.id
  const labels = {
    browser: uiText('Browser'),
    devices: uiText('Devices'),
    desktop: uiText('Bot computer'),
  }
  const viewStatus = (item: LiveViews['views'][number]) =>
    item.unavailable ??
    item.controller +
      ' · ' +
      (item.lastFrame
        ? uiText('Last frame {value0}', {
            value0: new Date(item.lastFrame).toLocaleTimeString(),
          })
        : uiText('No frame reported'))

  const loadViews = async () => {
    if (!state.call) return
    try {
      setViews(await state.call('/api/previews/live-views', { taskId: task.id }, liveViewsSchema))
    } catch {
      setViews({
        computer: uiText('Could not load live views. Reconnect and try again.'),
        views: [],
      })
    }
  }

  const openView = (kind: LiveViews['views'][number]['kind']) => {
    setViews(undefined)
    if (kind === 'desktop') setShowDesktop(true)
    else onLiveView?.(kind)
  }

  const status = state.failed
    ? `${state.failed} ${uiText('failed')}`
    : state.review
      ? `${state.review} ${uiText('need review')}`
      : state.running
        ? `${state.running} ${uiText('working')}`
        : ''

  const subtitle = [
    status,
    state.offlineWorkers ? `${state.offlineWorkers} ${uiText('offline')}` : '',
    !state.connected ? uiText('Last saved state') : '',
  ]
    .filter(Boolean)
    .join(' · ')

  const archiveDisabled =
    !state.connected ||
    !state.botConversationArchiveSupported ||
    !lastMessageId ||
    taskIsWorking(task) ||
    action.busy

  const tiles: ThreadWorkspaceTile[] = [
    ...(state.botItemsSupported
      ? [
          {
            id: 'bot-home',
            group: 'bot' as const,
            label: uiText('Bot Home'),
            icon: 'checkCircle' as const,
            badge: String(state.openItemsCount),
            attention: state.needsYouCount > 0,
            onPress: () => setHomeOpen(true),
          },
        ]
      : []),
    {
      id: 'bot-routines',
      group: 'bot',
      label: uiText('Routines'),
      icon: 'routines',
      badge: String(state.routines),
      attention: state.failed > 0 || state.review > 0,
      onPress: onRoutines,
    },
    {
      id: 'bot-workers',
      group: 'bot',
      label: uiText('Workers'),
      icon: 'agents',
      badge: String(state.workers),
      selected: pane === 'agents',
      onPress: onWorkers,
    },
    ...(state.liveSupported
      ? [
          {
            id: 'bot-live-views',
            group: 'bot' as const,
            label: uiText('Live views'),
            icon: 'web' as const,
            disabled: !state.connected,
            onPress: () => void loadViews(),
          },
        ]
      : []),
    ...(state.desktop
      ? [
          {
            id: 'bot-computer',
            group: 'bot' as const,
            label: uiText('Bot computer'),
            icon: 'device' as const,
            disabled: !state.connected,
            onPress: () => setShowDesktop(true),
          },
        ]
      : []),
    {
      id: 'bot-archive-new',
      group: 'bot',
      label: uiText('Archive and start new'),
      icon: 'newChat',
      disabled: archiveDisabled,
      onPress: () => {
        if (task.bot && lastMessageId) {
          setRevision({ revision: task.bot.revision, lastMessageId })
        }
      },
    },
  ]

  const modals = (
    <>
      {views && (
        <Sheet title={task.title + ' · ' + views.computer} onClose={() => setViews(undefined)}>
          {views.views.map((item) => (
            <View key={item.kind} style={{ gap: 4, padding: 8 }}>
              <Action
                secondary
                disabled={!!item.unavailable}
                label={labels[item.kind]}
                onPress={() => openView(item.kind)}
              />
              <Text style={styles.muted}>{viewStatus(item)}</Text>
            </View>
          ))}
        </Sheet>
      )}
      {state.desktop && showDesktop && (
        <Suspense fallback={null}>
          <BotViewer botId={task.id} botName={task.title} onClose={() => setShowDesktop(false)} />
        </Suspense>
      )}
      {homeOpen && (
        <Sheet title={uiText('Bot Home')} scrollable={false} onClose={() => setHomeOpen(false)}>
          <MobileBotHome
            task={task}
            onOpenTask={(id) => {
              setHomeOpen(false)
              navigate('tasks', id)
            }}
          />
        </Sheet>
      )}
      {!!revision && (
        <Sheet
          title={uiText('Archive and start new?')}
          busy={action.busy}
          onClose={() => setRevision(undefined)}
        >
          <Text>
            {uiText(
              'Save this conversation in Side threads and start a fresh conversation. Settings, memory, routines and your unsent draft stay.',
            )}
          </Text>
          <Action
            label={uiText(action.busy ? 'Saving…' : 'Archive and start new')}
            disabled={!state.connected || action.busy}
            onPress={() =>
              action.act(async () => {
                if (!state.call) return
                await state.call(
                  '/api/bots/archive-conversation',
                  {
                    id: task.id,
                    expectedRevision: revision.revision,
                    expectedLastMessageId: revision.lastMessageId,
                  },
                  botResultSchema,
                )
                setRevision(undefined)
              })
            }
          />
          <Action
            secondary
            label={uiText('Cancel')}
            disabled={action.busy}
            onPress={() => setRevision(undefined)}
          />
          {!!action.error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {action.error}
            </Text>
          )}
        </Sheet>
      )}
    </>
  )

  return {
    tiles,
    subtitle,
    subtitleTone: state.failed > 0 ? 'error' : 'muted',
    modals,
  }
}
