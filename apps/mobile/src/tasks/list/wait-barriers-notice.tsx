import { designTokens } from '@dovo/design'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { mutableStruct, threadWaitBarrierSchema, type ThreadWaitBarrier } from '@dovo/protocol'
import { useMemo, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { useNavigation } from '../../shell/navigation'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Icon, type IconName } from '../../ui/controls/icon'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import {
  waitingBarriers,
  type BarrierTargetState,
  type WaitingBarrier,
} from '../../workspace/wait-barriers'

const modeLabels = {
  all: 'Wait for all',
  any: 'Wait for any',
  'all-ready-now': 'Wait until all are ready',
} satisfies Record<ThreadWaitBarrier['mode'], string>

const states = {
  done: { label: 'Done', icon: 'check' },
  running: { label: 'Running', icon: 'loader' },
  failed: { label: 'Failed', icon: 'error' },
  idle: { label: 'Not started', icon: 'circle' },
  offline: { label: 'Offline', icon: 'device' },
} satisfies Record<BarrierTargetState, { label: string; icon: IconName }>

const barrierResult = mutableStruct({ barrier: threadWaitBarrierSchema })

/** Threads waiting for other threads. With `taskId`, only the barriers of that thread.
 * Computers without barrier snapshots show nothing. */
export function WaitBarriersNotice({ taskId }: { taskId?: string }) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const overviews = useSelectedRuntime(runtimeProvider, (runtime) => runtime.overviews)
  const waiting = useMemo(() => waitingBarriers(overviews, taskId), [overviews, taskId])
  const [open, setOpen] = useState(false)
  if (!waiting.length && !open) return null
  return (
    <>
      {!!waiting.length && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setOpen(true)}
          style={({ pressed }) => ({
            minHeight: 44,
            marginHorizontal: taskId ? 16 : 0,
            marginVertical: 4,
            paddingHorizontal: 12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            borderRadius: designTokens.radius.card,
            backgroundColor: pressed ? colors.selection : colors.surface,
          })}
        >
          <Icon name="snooze" size={16} color={colors.muted} />
          <Text style={{ flex: 1, color: colors.text, fontSize: 13 }}>
            {uiText('Waiting barriers ({value0})', { value0: waiting.length })}
          </Text>
          <Icon name="next" size={12} color={colors.muted} />
        </Pressable>
      )}
      {open && <WaitBarriersSheet waiting={waiting} onClose={() => setOpen(false)} />}
    </>
  )
}

function WaitBarriersSheet({
  waiting,
  onClose,
}: {
  waiting: readonly WaitingBarrier[]
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { navigate } = useNavigation()
  const { readRuntime, refreshRuntime } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    readRuntime: runtime.readRuntime,
    refreshRuntime: runtime.refreshRuntime,
  }))
  const sheet = useRef<SheetHandle>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const act = async (action: 'trigger-now' | 'cancel', { key, owner, barrier }: WaitingBarrier) => {
    setBusy(key)
    setError('')
    try {
      await readRuntime(
        owner,
        `/api/tasks/barriers/${action}`,
        { barrierId: barrier.id },
        barrierResult,
        'POST',
      )
      await refreshRuntime(owner).catch(() => undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }
  return (
    <Sheet ref={sheet} title={uiText('Waiting barriers')} onClose={onClose}>
      {!waiting.length && <Text style={styles.muted}>{uiText('No thread is waiting.')}</Text>}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {waiting.map((entry) => {
        const { key, barrier, owner, connected, targets } = entry
        return (
          <View key={key} style={{ gap: 6, paddingBottom: 12 }}>
            <Text accessibilityRole="header" style={[styles.text, { fontWeight: '600' }]}>
              {barrier.action.kind === 'new-thread'
                ? barrier.action.title || uiText('Follow-up thread')
                : uiText('Follow-up prompt')}
            </Text>
            <Text style={styles.muted}>
              {owner.name} · {uiText(modeLabels[barrier.mode])} ·{' '}
              {uiText('{value0} of {value1} done', {
                value0: targets.filter((target) => target.state === 'done').length,
                value1: targets.length,
              })}
            </Text>
            <Text numberOfLines={3} style={styles.muted}>
              {barrier.action.prompt}
            </Text>
            {targets.map((target) => (
              <Pressable
                key={target.key}
                accessibilityRole="button"
                accessibilityLabel={`${target.title}, ${uiText(states[target.state].label)}`}
                onPress={() =>
                  sheet.current?.dismiss(() => navigate('tasks', target.threadId, target.runtimeId))
                }
                style={({ pressed }) => ({
                  minHeight: 44,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  borderRadius: 8,
                  backgroundColor: pressed ? colors.selection : 'transparent',
                })}
              >
                <Icon
                  name={states[target.state].icon}
                  size={16}
                  color={
                    target.state === 'done'
                      ? colors.success
                      : target.state === 'failed'
                        ? colors.error
                        : target.state === 'running'
                          ? colors.accent
                          : colors.muted
                  }
                />
                <Text numberOfLines={1} style={[styles.text, { flex: 1 }]}>
                  {target.title}
                </Text>
                <Text style={styles.muted}>{uiText(states[target.state].label)}</Text>
              </Pressable>
            ))}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Action
                label={uiText('Run now')}
                disabled={!connected || !!busy}
                onPress={() => void act('trigger-now', entry)}
              />
              <Action
                secondary
                label={uiText('Cancel wait')}
                disabled={!connected || !!busy}
                onPress={() => void act('cancel', entry)}
              />
            </View>
          </View>
        )
      })}
    </Sheet>
  )
}
