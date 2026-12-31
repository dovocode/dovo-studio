import { lazy, Suspense, Fragment, useState, type ReactNode } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, View } from 'react-native'
import {
  liveViewsSchema,
  type LiveViews,
  botResultSchema,
  botWorkSummary,
  taskIsWorking,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/context'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Icon, type IconName } from '../ui/controls/icon'
import { useAction } from '../ui/controls/use-action'
import { useLiquidGlass } from '../ui/layout/floating-chrome'
import { Sheet } from '../ui/layout/sheet'
import { Surface } from '../ui/layout/surface'
import { useTheme } from '../ui/theme'
import { useNavigation } from '../shell/navigation'
import { MobileBotHome } from './bot-home'

const BotViewer = lazy(async () => ({
  default: (await import('../screens/remote-desktop')).MobileRemoteDesktop,
}))
const selectBotWorkProfile = (runtime: Runtime) => runtime.profile
export function BotWorkSummary(props: {
  onLiveView?: (kind: 'browser' | 'devices') => void
  task: Task
  floating?: boolean
  onRoutines: () => void
  onWorkers: () => void
}) {
  const profile = useSelectedRuntime(runtimeProvider, selectBotWorkProfile)
  return (
    <BotWorkControls
      key={JSON.stringify([profile?.id, profile?.connection, props.task.id])}
      {...props}
    />
  )
}
function BotWorkControls({
  onLiveView,
  task,
  floating = false,
  onRoutines,
  onWorkers,
}: {
  onLiveView?: (kind: 'browser' | 'devices') => void
  task: Task
  floating?: boolean
  onRoutines: () => void
  onWorkers: () => void
}) {
  const uiText = useInterfaceText()
  const { navigate } = useNavigation()
  const {
    connected,
    call,
    botItemsSupported,
    desktop,
    liveSupported,
    botConversationArchiveSupported,
    openItemsCount,
    needsYouCount,
    routines,
    workers,
    offlineWorkers,
    running,
    review,
    failed,
  } = useSelectedRuntime(runtimeProvider, (runtime) => {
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
      desktop: !!(task.bot?.desktop && snap?.botDesktopSupported),
      liveSupported: !!onLiveView && snap?.browserViewerControlSupported === true,
      call: runtime.call,
      botItemsSupported: Boolean(snap?.botItemsSupported),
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
  })
  const { colors, styles } = useTheme()
  const glass = useLiquidGlass()
  const lastMessageId = task.messages.at(-1)?.id
  const [revision, setRevision] = useState<{ revision: string; lastMessageId: string }>()
  const [showDesktop, setShowDesktop] = useState(false)
  const [views, setViews] = useState<LiveViews>()
  const labels = { browser: 'Browser', devices: 'Devices', desktop: 'Bot computer' }
  const viewStatus = (item: LiveViews['views'][number]) =>
    item.unavailable ??
    item.controller +
      ' · ' +
      (item.lastFrame
        ? 'Last frame ' + new Date(item.lastFrame).toLocaleTimeString()
        : 'No frame reported')
  const loadViews = async () => {
    try {
      setViews(await call('/api/previews/live-views', { taskId: task.id }, liveViewsSchema))
    } catch {
      setViews({ computer: 'Could not load live views. Reconnect and try again.', views: [] })
    }
  }
  const openView = (kind: LiveViews['views'][number]['kind']) => {
    setViews(undefined)
    if (kind === 'desktop') setShowDesktop(true)
    else onLiveView?.(kind)
  }
  const [homeOpen, setHomeOpen] = useState(false)
  const action = useAction()
  const status = failed
    ? `${failed} ${uiText('failed')}`
    : review
      ? `${review} ${uiText('need review')}`
      : running
        ? `${running} ${uiText('working')}`
        : ''
  const segment = (
    name: IconName,
    label: string,
    count: number,
    accessibilityLabel: string,
    onPress: () => void,
    tone: 'default' | 'accent' | 'warning' | 'error' = 'default',
  ) => {
    const active = count > 0 || tone !== 'default'
    const accentColor =
      tone === 'error'
        ? colors.error
        : tone === 'warning'
          ? colors.warning
          : tone === 'accent' || count > 0
            ? colors.accent
            : colors.muted
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        style={({ pressed }) => ({
          flex: 1,
          minHeight: 44,
          minWidth: 44,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 4,
          paddingHorizontal: 6,
          backgroundColor: pressed ? (glass ? colors.selection : colors.elevated) : 'transparent',
        })}
      >
        <Icon name={name} size={14} color={tone === 'default' ? colors.muted : accentColor} />
        <Text
          numberOfLines={1}
          style={{
            fontSize: 13,
            fontWeight: '600',
            color: colors.text,
            opacity: active ? 0.96 : 0.78,
            flexShrink: 1,
          }}
        >
          {label}
        </Text>
        <Text
          numberOfLines={1}
          style={{
            fontSize: 12,
            color: accentColor,
            fontWeight: '600',
            fontVariant: ['tabular-nums'],
          }}
        >
          {count}
        </Text>
      </Pressable>
    )
  }
  const archiveDisabled =
    !connected ||
    !botConversationArchiveSupported ||
    !lastMessageId ||
    taskIsWorking(task) ||
    action.busy
  const segments: { key: string; element: ReactNode }[] = [
    ...(botItemsSupported
      ? [
          {
            key: 'home',
            element: segment(
              'checkCircle',
              uiText('Home'),
              openItemsCount,
              uiText('Bot Home'),
              () => setHomeOpen(true),
              needsYouCount > 0 ? 'warning' : 'default',
            ),
          },
        ]
      : []),
    {
      key: 'routines',
      element: segment(
        'routines',
        uiText('Routines'),
        routines,
        uiText('Routines · {value0}{value1}{value2}{value3}', {
          value0: routines,
          value1: running ? ` · ${running} ${uiText('working')}` : '',
          value2: review ? ` · ${review} ${uiText('need review')}` : '',
          value3: failed ? ` · ${failed} ${uiText('failed')}` : '',
        }),
        onRoutines,
        failed > 0 ? 'error' : review > 0 ? 'warning' : 'default',
      ),
    },
    {
      key: 'workers',
      element: segment(
        'agents',
        uiText('Workers'),
        workers,
        uiText('Workers · {value0} active{value1}', {
          value0: workers,
          value1: offlineWorkers ? ` · ${offlineWorkers} ${uiText('offline')}` : '',
        }),
        onWorkers,
        workers > 0 ? 'accent' : 'default',
      ),
    },
  ]
  const statusSummary = [
    status,
    offlineWorkers ? `${offlineWorkers} ${uiText('offline')}` : '',
    !connected ? uiText('Last saved state') : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <View
      accessibilityLabel={uiText('Bot work overview')}
      pointerEvents={floating ? 'box-none' : undefined}
      style={{ paddingHorizontal: 16, paddingVertical: 4, gap: 4 }}
    >
      <View
        pointerEvents={floating ? 'box-none' : undefined}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
      >
        <Surface
          glass={glass}
          interactive={glass}
          borderRadius={999}
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: 'row',
            alignItems: 'center',
            overflow: 'hidden',
          }}
        >
          {segments.map((item, index) => (
            <Fragment key={item.key}>
              {index > 0 && (
                <View
                  style={{ width: 1, height: 18, backgroundColor: colors.border, opacity: 0.7 }}
                />
              )}
              {item.element}
            </Fragment>
          ))}
        </Surface>
        <Surface
          glass={glass}
          interactive={glass && !archiveDisabled}
          borderRadius={999}
          style={{ overflow: 'hidden' }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Archive and start new')}
            disabled={archiveDisabled}
            onPress={() => {
              if (task.bot && lastMessageId)
                setRevision({ revision: task.bot.revision, lastMessageId })
            }}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              backgroundColor: pressed
                ? glass
                  ? colors.selection
                  : colors.elevated
                : 'transparent',
              alignItems: 'center',
              justifyContent: 'center',
              // Fade the icon, not the glass around it. UIKit cannot draw glass in a faded view.
              opacity: archiveDisabled ? 0.45 : 1,
            })}
          >
            <Icon name="newChat" size={16} color={glass ? colors.text : colors.muted} />
          </Pressable>
        </Surface>
      </View>
      {!!statusSummary &&
        (floating ? (
          <View pointerEvents="box-none" style={{ alignItems: 'flex-start' }}>
            <Surface
              glass={glass}
              borderRadius={999}
              style={{ paddingHorizontal: 10, paddingVertical: 3 }}
            >
              <Text style={[styles.muted, { fontSize: 13 }, failed ? styles.error : undefined]}>
                {statusSummary}
              </Text>
            </Surface>
          </View>
        ) : (
          <Text style={[styles.muted, { fontSize: 14 }, failed ? styles.error : undefined]}>
            {statusSummary}
          </Text>
        ))}
      {(liveSupported || desktop) && (
        <View
          pointerEvents={floating ? 'box-none' : undefined}
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}
        >
          {liveSupported && (
            <Surface
              glass={floating && glass}
              interactive={floating && glass && connected}
              borderRadius={999}
              style={{ overflow: 'hidden' }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={uiText('Live views')}
                accessibilityState={{ disabled: !connected }}
                disabled={!connected}
                onPress={() => void loadViews()}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  minHeight: 34,
                  paddingHorizontal: 11,
                  backgroundColor: pressed ? colors.selection : 'transparent',
                  opacity: connected ? 1 : 0.45,
                })}
              >
                <Icon name="web" size={14} color={colors.accent} />
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.accent }}>
                  {uiText('Live views')}
                </Text>
              </Pressable>
            </Surface>
          )}
          {desktop && (
            <Surface
              glass={floating && glass}
              interactive={floating && glass && connected}
              borderRadius={999}
              style={{ overflow: 'hidden' }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={uiText('Open Bot computer')}
                accessibilityState={{ disabled: !connected }}
                disabled={!connected}
                onPress={() => setShowDesktop(true)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  minHeight: 34,
                  paddingHorizontal: 11,
                  backgroundColor: pressed ? colors.selection : 'transparent',
                  opacity: connected ? 1 : 0.45,
                })}
              >
                <Icon name="device" size={14} color={colors.accent} />
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.accent }}>
                  {uiText('Open Bot computer')}
                </Text>
              </Pressable>
            </Surface>
          )}
        </View>
      )}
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
      {desktop && showDesktop && (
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
            disabled={!connected || action.busy}
            onPress={() =>
              action.act(async () => {
                await call(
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
    </View>
  )
}
