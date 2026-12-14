import { useState } from 'react'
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
import { Sheet } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import { MobileBotHome } from './bot-home'

const selectBotWorkProfile = (runtime: Runtime) => runtime.profile
export function BotWorkSummary(props: {
  task: Task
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
  task,
  onRoutines,
  onWorkers,
}: {
  task: Task
  onRoutines: () => void
  onWorkers: () => void
}) {
  const uiText = useInterfaceText()
  const {
    connected,
    call,
    botItemsSupported,
    botConversationArchiveSupported,
    openItemsCount,
    routines,
    workers,
    offlineWorkers,
    running,
    review,
    failed,
  } = useSelectedRuntime(runtimeProvider, (runtime) => {
    const snap = runtime.snapshot
    let openCount = 0
    for (const item of snap?.botItems ?? [])
      if (item.botId === task.id && item.status !== 'done' && item.status !== 'canceled')
        openCount++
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
      routines: summary.routines,
      workers: summary.workers,
      offlineWorkers: summary.offlineWorkers,
      running: summary.running,
      review: summary.review,
      failed: summary.failed,
    }
  })
  const { colors, styles } = useTheme()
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
  const chip = (
    name: IconName,
    label: string,
    count: number | undefined,
    accessibilityLabel: string,
    onPress: () => void,
    disabled = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minHeight: 44,
        minWidth: 44,
        paddingHorizontal: 12,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.elevated : colors.surface,
        opacity: disabled ? 0.45 : 1,
      })}
    >
      <Icon name={name} size={16} color={colors.muted} />
      {!!label && <Text style={{ fontSize: 14.5, fontWeight: '600' }}>{label}</Text>}
      {count !== undefined && (
        <Text
          style={{
            fontSize: 13.5,
            color: colors.accent,
            fontWeight: '600',
            fontVariant: ['tabular-nums'],
          }}
        >
          {count}
        </Text>
      )}
    </Pressable>
  )
  return (
    <View
      accessibilityLabel={uiText('Bot work overview')}
      style={{ paddingHorizontal: 16, paddingVertical: 6, gap: 4 }}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        {botItemsSupported &&
          chip('checkCircle', uiText('Home'), openItemsCount, uiText('Bot Home'), () =>
            setHomeOpen(true),
          )}
        {chip(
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
        )}
        {chip(
          'agents',
          uiText('Workers'),
          workers,
          uiText('Workers · {value0} active{value1}', {
            value0: workers,
            value1: offlineWorkers ? ` · ${offlineWorkers} ${uiText('offline')}` : '',
          }),
          onWorkers,
        )}
        {chip(
          'newChat',
          '',
          undefined,
          uiText('Archive and start new'),
          () => {
            if (task.bot && lastMessageId)
              setRevision({ revision: task.bot.revision, lastMessageId })
          },
          !connected ||
            !botConversationArchiveSupported ||
            !lastMessageId ||
            taskIsWorking(task) ||
            action.busy,
        )}
      </View>
      {(!!status || !connected || !!offlineWorkers) && (
        <Text style={[styles.muted, { fontSize: 13.5 }, failed ? styles.error : undefined]}>
          {[
            status,
            offlineWorkers ? `${offlineWorkers} ${uiText('offline')}` : '',
            !connected ? uiText('Last saved state') : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      )}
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
