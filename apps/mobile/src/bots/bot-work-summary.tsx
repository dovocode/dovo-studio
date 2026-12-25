import { designTokens } from '@dovo/design'
import { Fragment, useState, type ReactNode } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, View } from 'react-native'
import { botResultSchema, botWorkSummary, taskIsWorking, type Task } from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/context'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Icon, type IconName } from '../ui/controls/icon'
import { useAction } from '../ui/controls/use-action'
import { BarSurface } from '../ui/layout/bar-surface'
import { useLiquidGlassBar } from '../ui/layout/floating-chrome'
import { Sheet } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import { MobileBotHome } from './bot-home'

const selectBotWorkProfile = (runtime: Runtime) => runtime.profile
export function BotWorkSummary(props: {
  task: Task
  onRoutines: () => void
  onWorkers: () => void
  floating?: boolean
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
  task,
  onRoutines,
  onWorkers,
  floating = false,
}: {
  task: Task
  onRoutines: () => void
  onWorkers: () => void
  floating?: boolean
}) {
  const uiText = useInterfaceText()
  const {
    connected,
    call,
    botItemsSupported,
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
  const glass = useLiquidGlassBar()
  const lastMessageId = task.messages.at(-1)?.id
  const [revision, setRevision] = useState<{ revision: string; lastMessageId: string }>()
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
          minHeight: designTokens.touchTarget,
          minWidth: designTokens.touchTarget,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 4,
          paddingHorizontal: 6,
          backgroundColor: !glass && pressed ? colors.elevated : 'transparent',
          opacity: glass && pressed ? 0.65 : 1,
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
            opacity: active ? 1 : 0.6,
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
  const segmentItems = segments.map((item, index) => (
    <Fragment key={item.key}>
      {index > 0 && (
        <View
          style={{
            width: glass ? 0.5 : 1,
            height: 18,
            backgroundColor: colors.border,
            opacity: glass ? 0.5 : 0.7,
          }}
        />
      )}
      {item.element}
    </Fragment>
  ))
  const statusLine = [
    status,
    offlineWorkers ? `${offlineWorkers} ${uiText('offline')}` : '',
    !connected ? uiText('Last saved state') : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <View
      pointerEvents="box-none"
      accessibilityLabel={uiText('Bot work overview')}
      style={{ paddingHorizontal: 16, paddingVertical: 4, gap: 6 }}
    >
      <View pointerEvents="box-none" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {glass ? (
          <BarSurface
            interactive
            style={{
              flex: 1,
              minWidth: 0,
              flexDirection: 'row',
              alignItems: 'center',
              minHeight: designTokens.touchTarget,
            }}
          >
            {segmentItems}
          </BarSurface>
        ) : (
          <View
            style={{
              flex: 1,
              minWidth: 0,
              flexDirection: 'row',
              alignItems: 'center',
              borderRadius: 22,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface,
              overflow: 'hidden',
            }}
          >
            {segmentItems}
          </View>
        )}
        {glass ? (
          <BarSurface
            interactive={!archiveDisabled}
            style={{
              width: designTokens.touchTarget,
              height: designTokens.touchTarget,
              opacity: archiveDisabled ? 0.45 : 1,
            }}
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
                width: designTokens.touchTarget,
                height: designTokens.touchTarget,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: pressed ? 0.65 : 1,
              })}
            >
              <Icon name="newChat" size={16} color={colors.text} />
            </Pressable>
          </BarSurface>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Archive and start new')}
            disabled={archiveDisabled}
            onPress={() => {
              if (task.bot && lastMessageId)
                setRevision({ revision: task.bot.revision, lastMessageId })
            }}
            style={({ pressed }) => ({
              width: designTokens.touchTarget,
              height: designTokens.touchTarget,
              borderRadius: designTokens.touchTarget / 2,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.elevated : colors.surface,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: archiveDisabled ? 0.45 : 1,
            })}
          >
            <Icon name="newChat" size={16} color={colors.muted} />
          </Pressable>
        )}
      </View>
      {!!statusLine &&
        (floating && glass ? (
          <BarSurface
            style={{
              alignSelf: 'flex-start',
              paddingHorizontal: 12,
              paddingVertical: 4,
            }}
          >
            <Text style={[styles.muted, { fontSize: 12.5 }, failed ? styles.error : undefined]}>
              {statusLine}
            </Text>
          </BarSurface>
        ) : (
          <Text style={[styles.muted, { fontSize: 13.5 }, failed ? styles.error : undefined]}>
            {statusLine}
          </Text>
        ))}
      {homeOpen && (
        <Sheet title={uiText('Bot Home')} onClose={() => setHomeOpen(false)}>
          <MobileBotHome task={task} />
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
