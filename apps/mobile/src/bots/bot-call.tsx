import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AppState, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import { createBotCall } from '@dovo/client-runtime'
import { botCallReplies, responses, type Task } from '@dovo/protocol'
import { useRuntime } from '../runtime/connection/provider'
import { Sheet } from '../ui/layout/sheet'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Switch } from '../ui/controls/switch'
import { BotAvatar } from './bot-avatar'
import { mobileBotCallAudio } from './bot-call-audio'
import { evaluateBotCallAppStateTransition, isBotCallSessionActive } from './bot-call-background'
import {
  updateMobilePreferences,
  useMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { useTheme } from '../ui/theme'

export function BotCall({ task, onClose }: { task: Task; onClose: () => void }) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const preferences = useMobilePreferences()
  const { call: request, connected, snapshot, profile } = useRuntime()
  const [backgroundActive, setBackgroundActive] = useState(false)
  const scope = JSON.stringify([
    profile?.id,
    profile?.connection.address,
    profile?.connection.token,
    task.id,
  ])
  const call = useMemo(
    () =>
      createBotCall(
        mobileBotCallAudio(preferences.botVoicePause),
        async (messageId, text) => {
          await request(
            '/api/tasks/message',
            { id: task.id, messageId, text, preserveQueuePause: true },
            responses.ok,
          )
        },
        randomUUID,
      ),
    [scope, request, preferences.botVoicePause],
  )
  const state = useSyncExternalStore(call.subscribe, call.getSnapshot, call.getSnapshot)
  const handsFreeRef = useRef(preferences.handsFreeBackgroundCall)
  handsFreeRef.current = preferences.handsFreeBackgroundCall
  const phaseRef = useRef(state.phase)
  phaseRef.current = state.phase
  const callActive = isBotCallSessionActive(state.phase)
  const available =
    connected &&
    task.bot?.state === 'active' &&
    snapshot?.queuePausePreservationSupported === true &&
    !task.queuePaused &&
    !task.queue?.[0]?.paused &&
    !task.archived &&
    !task.archivedAt &&
    !task.replica
  const needsInput =
    !!snapshot?.questions.some((q) => q.taskId === task.id) ||
    !!snapshot?.approvals.some((a) => a.taskId === task.id) ||
    !!snapshot?.secureInputs?.some((q) => q.taskId === task.id)
  useEffect(() => {
    call.sync(botCallReplies(task, call.requests()), {
      available,
      needsInput,
      error: !connected
        ? 'Connection lost. Reconnect before continuing.'
        : 'Resume this Bot and its queue before calling.',
    })
  }, [call, task, available, needsInput, connected, state.phase])
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const decision = evaluateBotCallAppStateTransition(nextState, {
        handsFreeBackgroundCall: handsFreeRef.current,
        callPhase: phaseRef.current,
      })
      setBackgroundActive(decision.backgroundActive)
      if (decision.endCall) call.end()
    })
    return () => {
      subscription.remove()
      call.end()
    }
  }, [call])
  const close = () => {
    setBackgroundActive(false)
    call.end()
    onClose()
  }
  const label = state.muted
    ? 'Muted'
    : state.phase === 'waiting'
      ? 'Listening · Bot is working'
      : state.phase === 'needs-input'
        ? 'Review needed in chat'
        : state.phase === 'error'
          ? 'Call paused'
          : state.phase === 'idle'
            ? 'Ready to call'
            : state.phase === 'ended'
              ? 'Call ended'
              : state.phase[0].toUpperCase() + state.phase.slice(1)
  return (
    <Sheet title={uiText('Call {value0}', { value0: task.title })} onClose={close}>
      <View style={{ gap: 16, alignItems: 'center', paddingVertical: 24 }}>
        <BotAvatar botId={task.id} avatar={task.bot?.avatar} name={task.title} size={96} />
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {label}
        </Text>
        <Text style={styles.muted}>{task.bot?.role}</Text>
      </View>
      <View style={{ gap: 12 }}>
        {preferences.handsFreeBackgroundCall && callActive && (
          <View
            style={{
              borderWidth: 1,
              borderColor: state.muted ? colors.border : colors.accent,
              backgroundColor: colors.elevated,
              borderRadius: 12,
              padding: 12,
              gap: 8,
            }}
            accessibilityLiveRegion="polite"
          >
            <Text style={styles.text}>
              {state.muted
                ? uiText('Hands-free background call muted')
                : backgroundActive
                  ? uiText('Hands-free call active in background')
                  : uiText('Hands-free background audio ready')}
            </Text>
            <Text style={styles.muted}>
              {uiText('Locking your screen keeps voice audio connected until you tap End call.')}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Action
                  secondary
                  label={state.muted ? uiText('Unmute') : uiText('Mute')}
                  onPress={() => call.mute()}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Action label={uiText('End call')} onPress={close} />
              </View>
            </View>
          </View>
        )}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 12,
            paddingHorizontal: 12,
            paddingVertical: 10,
          }}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.text}>{uiText('Keep call active when locked')}</Text>
            <Text style={styles.muted}>
              {uiText(
                'Allows hands-free audio while the screen is locked or Dovo is in the background.',
              )}
            </Text>
          </View>
          <Switch
            value={preferences.handsFreeBackgroundCall}
            onValueChange={(next) => {
              updateMobilePreferences({ handsFreeBackgroundCall: next })
              if (!next) setBackgroundActive(false)
            }}
            accessibilityLabel={uiText('Keep call active when locked')}
          />
        </View>
        <Text style={styles.muted}>
          <InterfaceText>
            {
              'Uses this Bot’s conversation and permissions, with this device’s speech service. Keep Dovo open. Continuous listening lets speech interrupt a reply. It is experimental. Use headphones if playback causes false interruptions.'
            }
          </InterfaceText>
        </Text>
        {!!state.heard && (
          <Text style={styles.text} selectable>
            <InterfaceText values={{ value0: state.heard }}>{'You: {value0}'}</InterfaceText>
          </Text>
        )}
        {!!state.reply && (
          <Text style={styles.text} selectable>
            {task.title}: {state.reply}
          </Text>
        )}
        {!snapshot?.queuePausePreservationSupported && (
          <Text style={styles.muted}>
            <InterfaceText>{'Update this Bot’s computer before calling.'}</InterfaceText>
          </Text>
        )}
        {!!state.error && (
          <Text style={styles.error} accessibilityRole="alert">
            {state.error}
          </Text>
        )}
        {state.phase === 'idle' || state.phase === 'ended' ? (
          <Action
            label={uiText('Start call')}
            disabled={!available || needsInput}
            onPress={() => call.start()}
          />
        ) : (
          <>
            <Action
              secondary
              label={state.muted ? uiText('Unmute') : uiText('Mute')}
              onPress={() => call.mute()}
            />
            {state.phase === 'speaking' && (
              <Action secondary label={uiText('Interrupt')} onPress={() => call.interrupt()} />
            )}
            {state.phase === 'error' && (
              <Action
                label={state.retrySend ? uiText('Retry same message') : uiText('Resume call')}
                disabled={!available || needsInput}
                onPress={() => call.retry()}
              />
            )}
          </>
        )}
        <Action
          secondary
          label={
            state.continuous
              ? uiText('Continuous listening on')
              : uiText('Continuous listening off')
          }
          onPress={() => call.setContinuous(!state.continuous)}
        />
        <Action label={uiText('End call')} onPress={close} />
        {needsInput && <Action secondary label={uiText('Review in chat')} onPress={close} />}
        <Text style={styles.muted}>
          <InterfaceText>
            {
              'Your messages and full replies stay in the chat. End call stops audio and keeps work already started.'
            }
          </InterfaceText>
        </Text>
      </View>
    </Sheet>
  )
}
