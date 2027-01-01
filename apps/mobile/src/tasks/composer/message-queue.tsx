import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  applyQueueOrderOverlay,
  hasSteeringQueueItem,
  isTaskQueuePaused,
} from '@dovo/studio-core/composer-queue'
import { designTokens } from '@dovo/design'
import { Effect } from 'effect'
import {
  watchMessage,
  watchMessagePreview,
  parseUserMessageQuotes,
  messageSourceLabel,
  messageSourceFor,
  queuedMessageVersion,
  canSendQueuedImmediately,
  createDraftStash,
  draftStashScope,
  randomUUID,
  turnSettingsBadge,
  responses,
  type Task,
} from '@dovo/protocol'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { WatchMessageCard } from '../conversation/components/watch-message'
import { MessageSource } from '../conversation/components/message-source'
import { compactMessageSenderLine } from '../conversation/components/message-source-provenance'
import { HarnessIcon } from '../../agents/harness-icon'
import { pendingQueue } from './pending-send'
import { Alert, View, useWindowDimensions } from 'react-native'
import { stashClearedQueuePrompts } from '../../screens/mobile-refinements'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { GestureDetector, Pressable } from 'react-native-gesture-handler'
import { QueueDragTarget, useQueueDrag } from './queue-drag'
import {
  buildQueueRowAccessibilityTargets,
  computeQueueActionBarLayout,
} from './message-queue-a11y'
import { Text } from '../../ui/content/text'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { useAction } from '../../ui/controls/use-action'
import { ActivityIconColumn, COMPOSER_PADDING, COMPOSER_TEXT_EDGE } from './composer-columns'
import { QueueMenu } from './queue-menu'
import { Icon } from '../../ui/controls/icon'
import { IconButton } from '../../ui/controls/icon-button'
import { useTheme } from '../../ui/theme'
import { useTaskConversation } from '../conversation/state/provider'
import { useEffect, useRef, useState } from 'react'
import { Sheet } from '../../ui/layout/sheet'
const queueDraftStash = createDraftStash({
  getAllKeys: () => AsyncStorage.getAllKeys(),
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
})

const selectMessageQueueRuntime = (runtime: Runtime) => ({
  activeId: runtime.activeId,
  connected: runtime.connected,
  callEffect: runtime.callEffect,
  acpInstallations: runtime.snapshot?.acpInstallations,
  queueSendNowSupported: runtime.snapshot?.queueSendNowSupported === true,
  promptQueueStagingSupported: runtime.snapshot?.promptQueueStagingSupported === true,
})

export function MessageQueue({ task, visible = true }: { task: Task; visible?: boolean }) {
  const uiText = useInterfaceText()
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions()
  const listMaxHeight = Math.max(180, Math.min(Math.round(windowHeight * 0.36), 320))
  const actionBarLayout = computeQueueActionBarLayout({
    rowWidth: Math.max(240, windowWidth - COMPOSER_PADDING * 2),
    fontScale,
  })

  const { colors, styles, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const note = { paddingLeft: COMPOSER_TEXT_EDGE, paddingRight: 14, paddingVertical: 6 }
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const {
      activeId,
      connected,
      callEffect,
      acpInstallations,
      queueSendNowSupported,
      promptQueueStagingSupported,
    } = useSelectedRuntime(runtimeProvider, selectMessageQueueRuntime),
    { run, busy: requestBusy, error } = useAction()
  const admitted = useRef(false)
  const pendingOrderRef = useRef<string | null>(null)
  const [pendingOrder, setPendingOrder] = useState<string | null>(null)
  const [moveOverlay, setMoveOverlay] = useState<{ order: string; ids: string[] } | null>(null)
  const [duplicateReceipt, setDuplicateReceipt] = useState<{
    taskId: string
    id: string
    order: string
  } | null>(null)
  const [highlightedCopy, setHighlightedCopy] = useState<string | null>(null)
  const head = task.queue?.[0]
  const queuePaused = isTaskQueuePaused(task)
  const hasSteering = hasSteeringQueueItem(task.queue)
  const order = JSON.stringify([task.id, task.queue?.map((message) => message.id) ?? []])
  const currentOrder = useRef(order)
  currentOrder.current = order
  const staleProjection = pendingOrder === order
  const busy = requestBusy || staleProjection
  useEffect(() => {
    if (pendingOrder !== null && pendingOrder !== order) {
      if (pendingOrderRef.current === pendingOrder) pendingOrderRef.current = null
      setPendingOrder((current) => (current === pendingOrder ? null : current))
    }
  }, [order, pendingOrder])
  useEffect(() => {
    if (moveOverlay && (moveOverlay.order !== order || hasSteering)) setMoveOverlay(null)
  }, [order, hasSteering, moveOverlay])
  const { actions, followLatest } = useTaskConversation()
  const pendingMessages = actions.pendingMessages
  const authoritativeQueue = pendingQueue(task, pendingMessages)
  const pendingQueueSend = authoritativeQueue.some((message) =>
    pendingMessages.some((pending) => pending.message.id === message.id),
  )
  // Presentation only: never rebase an in-flight move onto a changed authoritative order.
  const overlayIds = moveOverlay?.order === order && !hasSteering ? moveOverlay.ids : null
  const queue = applyQueueOrderOverlay(authoritativeQueue, overlayIds)
  const firstPaused = queue.findIndex((message) => message.paused)
  const change = (action: string, messageId?: string, beforeMessageId?: string | null) => {
    if (admitted.current || busy || pendingOrderRef.current === order) return
    const immediate =
      action === 'send-now' ? queue.find((item) => item.id === messageId) : undefined
    if (
      action === 'send-now' &&
      (!immediate || !queueSendNowSupported || !canSendQueuedImmediately(task, immediate))
    )
      return
    const changesOrder = action === 'move' || action === 'duplicate'
    if (action === 'move') {
      const ids = task.queue?.map((message) => message.id) ?? []
      if (
        hasSteering ||
        !messageId ||
        !ids.includes(messageId) ||
        beforeMessageId === undefined ||
        beforeMessageId === messageId ||
        (beforeMessageId !== null && !ids.includes(beforeMessageId))
      )
        return
      const next = ids.filter((id) => id !== messageId)
      next.splice(
        beforeMessageId === null ? next.length : next.indexOf(beforeMessageId),
        0,
        messageId,
      )
      if (next.every((id, index) => id === ids[index])) return
      setMoveOverlay({ order, ids: next })
    }
    if (changesOrder) {
      pendingOrderRef.current = order
      setPendingOrder(order)
    }
    admitted.current = true
    if (action === 'steer' || immediate) followLatest?.()
    const duplicateMessageId = action === 'duplicate' ? randomUUID() : undefined
    void run(() =>
      callEffect(
        '/api/tasks/queue',
        {
          id: task.id,
          action,
          runId: action === 'steer' || immediate ? task.activeRunId : undefined,
          ...(immediate ? { expectedVersion: queuedMessageVersion(immediate) } : {}),
          messageId,
          duplicateMessageId,
          beforeMessageId,
          ...(action === 'move' && promptQueueStagingSupported
            ? { expectedMessageIds: task.queue?.map((message) => message.id) ?? [] }
            : {}),
        },
        responses.queueAction,
      ).pipe(
        Effect.tap((result) =>
          Effect.sync(() => {
            if (
              changesOrder &&
              (result.recovered ||
                !result.queueMessageIds ||
                JSON.stringify([task.id, result.queueMessageIds]) === currentOrder.current)
            ) {
              if (pendingOrderRef.current === order) pendingOrderRef.current = null
              setPendingOrder((current) => (current === order ? null : current))
              setMoveOverlay((current) => (current?.order === order ? null : current))
            }
            // New hosts return the journal's actual copy ID; older foreground hosts use ours.
            const copyId = result.duplicateMessageId ?? duplicateMessageId
            if (action === 'duplicate' && copyId)
              setDuplicateReceipt({ taskId: task.id, id: copyId, order })
          }),
        ),
        Effect.tapError(() =>
          Effect.sync(() => {
            if (changesOrder && pendingOrderRef.current === order) {
              pendingOrderRef.current = null
              setMoveOverlay((current) => (current?.order === order ? null : current))
              setPendingOrder((current) => (current === order ? null : current))
            }
          }),
        ),
      ),
    ).finally(() => {
      admitted.current = false
    })
  }
  const canEdit = (message: (typeof queue)[number]) =>
    connected &&
    !busy &&
    !task.archived &&
    !task.archivedAt &&
    !message.steering &&
    !actions.editing &&
    actions.draft.ready &&
    !actions.busy &&
    !actions.attaching &&
    !actions.dictation.active &&
    !pendingMessages.some((item) => item.message.id === message.id)
  const confirmed = queue.filter(
    (message) =>
      !message.steering && !pendingMessages.some((item) => item.message.id === message.id),
  )
  const canDrag =
    connected &&
    !busy &&
    !pendingQueueSend &&
    !task.archived &&
    !task.archivedAt &&
    !hasSteering &&
    confirmed.length > 1
  const drag = useQueueDrag({
    ids: confirmed.map((message) => message.id),
    enabled: canDrag,
    move: (id, before) => change('move', id, before),
  })
  useEffect(() => {
    if (
      !duplicateReceipt ||
      duplicateReceipt.taskId !== task.id ||
      !task.queue?.some((message) => message.id === duplicateReceipt.id)
    )
      return
    // A recovered copy may already be in this snapshot before its replay response arrives.
    if (pendingOrderRef.current === duplicateReceipt.order) pendingOrderRef.current = null
    setPendingOrder((current) => (current === duplicateReceipt.order ? null : current))
    setHighlightedCopy(duplicateReceipt.id)
    const row = drag.rows.current.get(duplicateReceipt.id)
    if (row) {
      drag.scroll.current?.scrollTo({ y: Math.max(0, row.y - 8), animated: true })
      setDuplicateReceipt(null)
    }
  }, [task.id, task.queue, duplicateReceipt])
  useEffect(() => {
    if (!highlightedCopy) return
    const timer = setTimeout(() => setHighlightedCopy(null), 3000)
    return () => clearTimeout(timer)
  }, [highlightedCopy])
  const selectedIndex = queue.findIndex((message) => message.id === selectedId)
  const selected = queue[selectedIndex]
  const selectedWatch = selected ? watchMessage(selected) : null
  const selectedSource = selected ? messageSourceFor(selected) : undefined
  if (!queue.length) return null
  const canClearQueue =
    connected &&
    !busy &&
    !task.archived &&
    !task.archivedAt &&
    confirmed.length > 0 &&
    !pendingQueueSend
  const clearQueue = () => {
    if (!canClearQueue) return
    const itemsToClear = [...confirmed]
    Alert.alert(uiText('Clear'), uiText('Stashed drafts'), [
      { text: uiText('Cancel'), style: 'cancel' },
      {
        text: uiText('Clear'),
        style: 'destructive',
        onPress: () => {
          void (async () => {
            const scope = activeId ? draftStashScope(activeId, task.id) : undefined
            if (scope) {
              await stashClearedQueuePrompts(itemsToClear, async (text) => {
                await queueDraftStash.save(scope, {
                  id: randomUUID(),
                  text,
                  createdAt: Date.now(),
                })
              })
            }
            admitted.current = true
            try {
              await run(() =>
                Effect.forEach(
                  itemsToClear,
                  (message) =>
                    callEffect(
                      '/api/tasks/queue',
                      { id: task.id, action: 'remove', messageId: message.id },
                      responses.queueAction,
                    ),
                  { discard: true },
                ),
              )
            } finally {
              admitted.current = false
            }
          })()
        },
      },
    ])
  }
  const playback = (
    <IconButton
      icon={queuePaused ? 'play' : 'pause'}
      variant={queuePaused ? 'filled' : 'plain'}
      label={
        head?.paused
          ? uiText('Resume first prompt')
          : task.queuePaused
            ? uiText('Run queue')
            : uiText('Pause queue')
      }
      disabled={
        !connected ||
        busy ||
        !!task.archived ||
        !!task.archivedAt ||
        !confirmed.length ||
        pendingQueueSend ||
        !!head?.steering
      }
      onPress={() =>
        head?.paused
          ? change('resume-message', head.id)
          : change(task.queuePaused ? 'resume' : 'pause')
      }
    />
  )
  return (
    <View
      testID="Queued messages"
      accessibilityLabel={uiText('{value0} queued {value1}{value2}', {
        value0: queue.length,
        value1: queue.length === 1 ? 'message' : 'messages',
        value2: queuePaused ? ', paused' : ', after this turn',
      })}
      style={{ display: visible ? 'flex' : 'none' }}
    >
      <Text
        accessibilityLiveRegion="polite"
        style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}
      >
        {uiText('{value0} queued {value1}{value2}', {
          value0: queue.length,
          value1: queue.length === 1 ? 'message' : 'messages',
          value2: queuePaused ? ', paused' : '',
        })}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: designTokens.touchTarget,
          paddingHorizontal: COMPOSER_PADDING,
          borderBottomWidth: hairline,
          borderBottomColor: colors.border,
        }}
      >
        <ActivityIconColumn>
          <Icon name="queue" size={14} color={colors.muted} />
        </ActivityIconColumn>
        <Text style={[styles.muted, { flex: 1, minWidth: 0 }]} numberOfLines={1}>
          {queuePaused
            ? uiText('{value0} queued (paused)', { value0: queue.length })
            : `${uiText('{value0} queued', { value0: queue.length })} · ${uiText('Runs after this turn')}`}
        </Text>
        {confirmed.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Clear')}
            disabled={!canClearQueue}
            onPress={clearQueue}
            style={({ pressed }) => ({
              minHeight: 36,
              paddingHorizontal: 8,
              borderRadius: 8,
              justifyContent: 'center',
              backgroundColor: pressed ? colors.selection : 'transparent',
              opacity: canClearQueue ? 1 : 0.4,
            })}
          >
            <Text style={[styles.muted, { fontSize: 12, fontWeight: '600' }]}>
              {uiText('Clear')}
            </Text>
          </Pressable>
        )}
        {playback}
      </View>
      {(busy || pendingQueueSend) && (
        <Text accessibilityLiveRegion="polite" style={[styles.muted, note]}>
          <InterfaceText>{'Waiting for confirmation'}</InterfaceText>
        </Text>
      )}
      <GestureDetector gesture={drag.scrollGesture}>
        <ScrollView
          ref={drag.scroll}
          removeClippedSubviews={false}
          onLayout={({ nativeEvent: { layout } }) => {
            drag.viewport.current.height = layout.height
          }}
          onContentSizeChange={(_width, height) => {
            drag.viewport.current.contentHeight = height
          }}
          onScroll={({ nativeEvent: { contentOffset } }) => {
            drag.viewport.current.offset = contentOffset.y
          }}
          scrollEventThrottle={16}
          style={{ maxHeight: listMaxHeight }}
          accessibilityLabel={uiText('Queued message list')}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
        >
          {queue.map((message, index) => {
            const reorderIndex = confirmed.findIndex((item) => item.id === message.id)
            const source = messageSourceFor(message)
            const pendingMessage = pendingMessages.find((item) => item.message.id === message.id)
            const removeDisabled =
              !connected ||
              busy ||
              !!task.archived ||
              !!task.archivedAt ||
              !!pendingMessage ||
              !!message.steering
            const paused = message.paused || task.queuePaused
            const sendDisabled =
              removeDisabled ||
              !!actions.editing ||
              (!queueSendNowSupported && task.status !== 'running') ||
              !canSendQueuedImmediately(task, message)
            const sendNow = () => change(queueSendNowSupported ? 'send-now' : 'steer', message.id)
            const sendWhenIdle = queueSendNowSupported && task.status !== 'running'
            const blockedBy = firstPaused >= 0 && firstPaused < index ? firstPaused + 1 : undefined
            const state = [
              paused ? 'Paused' : '',
              blockedBy ? `Waiting behind paused message ${blockedBy}` : '',
            ]
              .filter(Boolean)
              .join(' · ')
            const preview =
              watchMessagePreview(message) ||
              message.attachments?.map((file) => file.name).join(', ') ||
              ''
            const rowTargets = buildQueueRowAccessibilityTargets({
              messageId: message.id,
              index,
              preview,
              canEdit: canEdit(message),
              removeDisabled,
              sendDisabled,
              sendWhenIdle,
              queueSendNowSupported,
            })
            const editTarget = rowTargets[0]!
            const removeTarget = rowTargets[1]!
            const sendTarget = rowTargets[2]!
            // Keep a native stacking context before drag styles change; otherwise Fabric
            // reparents the gesture targets and cancels the active native pan.
            return (
              <View
                key={message.id}
                collapsable={false}
                testID={`Queued message row ${index + 1}`}
                accessibilityLabel={
                  highlightedCopy === message.id ? uiText('Duplicated queued message') : undefined
                }
                onLayout={({ nativeEvent: { layout } }) => {
                  drag.rows.current.set(message.id, layout)
                  if (duplicateReceipt?.taskId === task.id && duplicateReceipt.id === message.id) {
                    drag.scroll.current?.scrollTo({
                      y: Math.max(0, layout.y - 8),
                      animated: true,
                    })
                    setDuplicateReceipt(null)
                  }
                  if (highlightedCopy === message.id)
                    drag.scroll.current?.scrollTo({
                      y: Math.max(0, layout.y - 8),
                      animated: true,
                    })
                }}
                style={{
                  minHeight: designTokens.touchTarget,
                  flexDirection: actionBarLayout.stacked ? 'column' : 'row',
                  alignItems: actionBarLayout.stacked ? 'stretch' : 'center',
                  gap: actionBarLayout.stacked ? 4 : 6,
                  paddingHorizontal: COMPOSER_PADDING,
                  paddingVertical: actionBarLayout.stacked ? 4 : 0,
                  borderBottomWidth: index < queue.length - 1 ? hairline : 0,
                  borderColor: colors.border,
                  ...(highlightedCopy === message.id ? { backgroundColor: colors.selection } : {}),
                  ...(drag.drag?.id === message.id
                    ? {
                        transform: [{ translateY: drag.drag.translation }],
                        zIndex: 2,
                        backgroundColor: colors.surface,
                        opacity: 0.85,
                      }
                    : {}),
                }}
              >
                <View
                  style={{
                    flex: actionBarLayout.stacked ? undefined : 1,
                    minWidth: 0,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <QueueDragTarget
                    handle
                    scrollGesture={drag.scrollGesture}
                    enabled={canDrag && !pendingMessage && !message.steering}
                    begin={() => drag.begin(message.id)}
                    update={drag.update}
                    end={drag.end}
                    cancel={drag.cancel}
                  >
                    <View testID={`Drag queued message ${index + 1}`}>
                      <Text
                        accessibilityLabel={
                          pendingMessage
                            ? pendingMessage.state === 'failed'
                              ? uiText('Could not send · Retry from composer')
                              : pendingMessage.state === 'accepted'
                                ? uiText('Accepted')
                                : uiText('Waiting for confirmation')
                            : uiText('Message {value0}{value1}', {
                                value0: index + 1,
                                value1: state ? `, ${state}` : '',
                              })
                        }
                        style={[
                          styles.muted,
                          {
                            width: 24,
                            height: 24,
                            lineHeight: 24,
                            borderRadius: 12,
                            overflow: 'hidden',
                            backgroundColor: colors.selection,
                            textAlign: 'center',
                            fontSize: 12,
                          },
                        ]}
                      >
                        {pendingMessage
                          ? pendingMessage.state === 'failed'
                            ? '!'
                            : pendingMessage.state === 'accepted'
                              ? index + 1
                              : '…'
                          : index + 1}
                      </Text>
                      {(paused || blockedBy) && (
                        <View
                          style={{
                            position: 'absolute',
                            right: -3,
                            bottom: -2,
                            borderRadius: 6,
                            padding: 2,
                            backgroundColor: colors.surface,
                          }}
                        >
                          <Icon
                            name={paused ? 'pause' : 'history'}
                            size={10}
                            color={paused ? colors.warning : colors.muted}
                          />
                        </View>
                      )}
                    </View>
                  </QueueDragTarget>
                  {drag.drag?.drop?.messageId === message.id && (
                    <View
                      pointerEvents="none"
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        height: 2,
                        ...(drag.drag.drop.edge === 'before' ? { top: 0 } : { bottom: 0 }),
                        backgroundColor: colors.accent,
                      }}
                    />
                  )}
                  <QueueDragTarget
                    scrollGesture={drag.scrollGesture}
                    enabled={canDrag && !pendingMessage && !message.steering}
                    begin={() => drag.begin(message.id)}
                    update={drag.update}
                    end={drag.end}
                    cancel={drag.cancel}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityHint={uiText(
                        'Queued message {value0} of {value1}, {value2}.{value3}',
                        {
                          value0: index + 1,
                          value1: queue.length,
                          value2: message.steering ? 'being delivered' : 'not sent',
                          value3:
                            canDrag && !pendingMessage && !message.steering
                              ? ' Touch and hold to reorder.'
                              : '',
                        },
                      )}
                      accessibilityActions={
                        canDrag && !pendingMessage && !message.steering
                          ? [
                              { name: 'increment', label: uiText('Move message later') },
                              { name: 'decrement', label: uiText('Move message earlier') },
                            ]
                          : undefined
                      }
                      onAccessibilityAction={({ nativeEvent: { actionName } }) => {
                        const source = confirmed.findIndex((item) => item.id === message.id)
                        if (!canDrag || source < 0 || pendingMessage) return
                        if (actionName === 'decrement' && source > 0)
                          change('move', message.id, confirmed[source - 1].id)
                        if (actionName === 'increment' && source < confirmed.length - 1)
                          change('move', message.id, confirmed[source + 2]?.id ?? null)
                      }}
                      accessibilityLabel={uiText(
                        'View queued message {value0}: {value1}{value2}{value3}{value4}',
                        {
                          value0: index + 1,
                          value1: preview,
                          value2: state ? `; ${state}` : '',
                          value3: message.turnSettings ? '; custom turn settings' : '',
                          value4: message.plan ? '; plan mode' : '',
                        },
                      )}
                      onPress={() => setSelectedId(message.id)}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        minHeight: 44,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        {source && source.kind !== 'user' && (
                          <Text
                            numberOfLines={1}
                            style={[styles.text, { fontSize: 12, fontWeight: '500' }]}
                          >
                            {compactMessageSenderLine(source) || messageSourceLabel(source)}
                          </Text>
                        )}
                        <Text
                          numberOfLines={1}
                          ellipsizeMode="tail"
                          style={[styles.text, { fontSize: 13, lineHeight: 20, minWidth: 0 }]}
                        >
                          {preview.replace(/\s+/g, ' ')}
                          {!!message.text &&
                            !!message.attachments?.length &&
                            uiText(
                              message.attachments.length === 1
                                ? ' · {value0} file'
                                : ' · {value0} files',
                              {
                                value0: message.attachments.length,
                              },
                            )}
                        </Text>
                      </View>
                      {message.plan && (
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 3,
                            borderRadius: 999,
                            backgroundColor: colors.selection,
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                          }}
                        >
                          <Icon name="checklist" size={11} color={colors.accent} />
                          <Text
                            numberOfLines={1}
                            style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}
                          >
                            {uiText('Plan')}
                          </Text>
                        </View>
                      )}
                      {message.turnSettings &&
                        (() => {
                          const badge = turnSettingsBadge(message.turnSettings, acpInstallations)
                          return (
                            <View
                              accessibilityLabel={badge.fullLabel}
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 4,
                                maxWidth: 148,
                                borderRadius: 999,
                                borderWidth: highContrast ? 1 : 0,
                                borderColor: colors.border,
                                backgroundColor: colors.selection,
                                paddingHorizontal: 7,
                                paddingVertical: 2,
                              }}
                            >
                              <HarnessIcon
                                provider={badge.iconProvider}
                                harness={badge.harness}
                                size={12}
                              />
                              <Text
                                numberOfLines={1}
                                ellipsizeMode="tail"
                                style={{
                                  flexShrink: 1,
                                  fontSize: 12,
                                  fontWeight: '500',
                                  color: colors.text,
                                }}
                              >
                                {badge.pillLabel}
                              </Text>
                            </View>
                          )
                        })()}
                    </Pressable>
                  </QueueDragTarget>
                </View>

                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: actionBarLayout.stacked ? 'flex-end' : 'flex-start',
                    gap: actionBarLayout.gap,
                    flexShrink: 0,
                  }}
                >
                  <IconButton
                    icon="edit"
                    label={editTarget.label}
                    disabled={editTarget.disabled}
                    onPress={() => actions.beginEdit(message)}
                  />
                  <IconButton
                    icon="trash"
                    label={removeTarget.label}
                    disabled={removeTarget.disabled}
                    onPress={() => change('remove', message.id)}
                  />
                  <IconButton
                    icon={sendWhenIdle ? 'send' : 'steer'}
                    label={sendTarget.label}
                    disabled={sendTarget.disabled}
                    onPress={sendNow}
                  />
                  <QueueMenu
                    label={uiText('Actions for queued message {value0}', {
                      value0: index + 1,
                    })}
                    actions={[
                      {
                        title: uiText('Move earlier'),
                        label: uiText('Move queued message {value0} earlier', {
                          value0: index + 1,
                        }),
                        icon: 'moveUp',
                        disabled: !canDrag || reorderIndex <= 0,
                        onPress: () => change('move', message.id, confirmed[reorderIndex - 1]?.id),
                      },
                      {
                        title: uiText('Move later'),
                        label: uiText('Move queued message {value0} later', { value0: index + 1 }),
                        icon: 'moveDown',
                        disabled:
                          !canDrag || reorderIndex < 0 || reorderIndex >= confirmed.length - 1,
                        onPress: () =>
                          change('move', message.id, confirmed[reorderIndex + 2]?.id ?? null),
                      },
                      {
                        title: paused ? uiText('Resume') : uiText('Pause'),
                        label: uiText('{value0} queued message {value1}', {
                          value0: paused ? 'Resume' : 'Pause',
                          value1: index + 1,
                        }),
                        icon: paused ? 'play' : 'pause',
                        disabled:
                          !connected ||
                          busy ||
                          task.archived ||
                          !!task.archivedAt ||
                          !!pendingMessage ||
                          !!message.steering,
                        onPress: () =>
                          message.paused
                            ? change('resume-message', message.id)
                            : task.queuePaused
                              ? change('resume')
                              : change('pause-message', message.id),
                      },
                      {
                        title: uiText('Edit'),
                        label: editTarget.label,
                        icon: 'edit',
                        disabled: editTarget.disabled,
                        onPress: () => actions.beginEdit(message),
                      },
                      {
                        title: uiText('Duplicate'),
                        label: uiText('Duplicate queued message {value0}', { value0: index + 1 }),
                        icon: 'copy',
                        disabled:
                          !connected ||
                          busy ||
                          task.archived ||
                          !!task.archivedAt ||
                          !!pendingMessage ||
                          !!message.steering ||
                          queue.length >= 50,
                        onPress: () => change('duplicate', message.id),
                      },
                      {
                        title: queueSendNowSupported
                          ? uiText('Send immediately')
                          : uiText('Steer now'),
                        label: sendTarget.label,
                        icon: sendWhenIdle ? 'send' : 'steer',
                        disabled: sendTarget.disabled,
                        onPress: sendNow,
                      },
                      {
                        title: uiText('Remove'),
                        label: removeTarget.label,
                        icon: 'close',
                        disabled: removeTarget.disabled,
                        onPress: () => change('remove', message.id),
                      },
                      {
                        title: uiText('Return to composer'),
                        label: uiText('Return message {value0} to composer', { value0: index + 1 }),
                        icon: 'restore',
                        disabled: !canEdit(message),
                        onPress: () => {
                          void actions.restoreQueuedMessage(message)
                        },
                      },
                    ]}
                  />
                </View>
              </View>
            )
          })}
        </ScrollView>
      </GestureDetector>
      {selected && (
        <Sheet
          title={uiText('Queued message {value0}', { value0: selectedIndex + 1 })}
          onClose={() => setSelectedId(null)}
        >
          {!selectedWatch && selectedSource && selectedSource.kind !== 'user' && (
            <MessageSource source={selectedSource} taskId={task.id} />
          )}
          {(task.queuePaused ||
            selected.paused ||
            (firstPaused >= 0 && firstPaused < selectedIndex)) && (
            <Text style={styles.muted}>
              {task.queuePaused
                ? uiText('Queue paused')
                : selected.paused
                  ? uiText('Paused')
                  : uiText('Waiting behind paused message {value0}', { value0: firstPaused + 1 })}
            </Text>
          )}
          {selectedWatch ? (
            <WatchMessageCard
              update={selectedWatch}
              taskId={task.id}
              renderTitle={
                selectedWatch.kind === 'thread' && selectedWatch.thread
                  ? (content) => (
                      <MessageSource
                        source={{
                          kind: 'thread',
                          runtimeId: selectedWatch.thread!.runtimeId,
                          ...(selectedWatch.thread!.runtimeIdentity
                            ? { runtimeIdentity: selectedWatch.thread!.runtimeIdentity }
                            : {}),
                          threadId: selectedWatch.thread!.threadId,
                          title: selectedWatch.title,
                          ...(selectedWatch.thread!.computerName
                            ? { computerName: selectedWatch.thread!.computerName }
                            : {}),
                        }}
                        taskId={task.id}
                        style={{ minHeight: 44, minWidth: 0, justifyContent: 'center' }}
                      >
                        {content}
                      </MessageSource>
                    )
                  : undefined
              }
            />
          ) : selected.text ? (
            (() => {
              const segments = parseUserMessageQuotes(selected.text)
              if (!segments.some((segment) => segment.kind === 'quote')) {
                return (
                  <Text selectable style={styles.text}>
                    {selected.text}
                  </Text>
                )
              }
              return (
                <View style={{ gap: 8 }}>
                  {segments.map((segment, segmentIndex) =>
                    segment.kind === 'quote' ? (
                      <View
                        key={`quote-${segmentIndex}`}
                        style={{
                          borderRadius: 10,
                          borderLeftWidth: 3,
                          borderLeftColor: colors.accent,
                          backgroundColor: colors.elevated,
                          paddingVertical: 8,
                          paddingHorizontal: 10,
                          gap: 4,
                        }}
                      >
                        {!!segment.label && (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                            <Icon name="quote" size={11} color={colors.accent} />
                            <Text style={[styles.muted, { fontSize: 12, fontWeight: '600' }]}>
                              {segment.label}
                            </Text>
                          </View>
                        )}
                        <Text
                          selectable
                          style={[styles.text, { fontSize: 14, lineHeight: 19, opacity: 0.86 }]}
                        >
                          {segment.quote}
                        </Text>
                      </View>
                    ) : (
                      <Text key={`text-${segmentIndex}`} selectable style={styles.text}>
                        {segment.text}
                      </Text>
                    ),
                  )}
                </View>
              )
            })()
          ) : (
            <Text selectable style={styles.text}>
              {selected.attachments?.map((file) => file.name).join(', ')}
            </Text>
          )}
          {!!selected.text && !!selected.attachments?.length && (
            <Text style={styles.muted}>
              {selected.attachments.map((file) => file.name).join(', ')}
            </Text>
          )}
          {selected.turnSettings &&
            (() => {
              const badge = turnSettingsBadge(selected.turnSettings, acpInstallations)
              return (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    alignSelf: 'flex-start',
                    gap: 6,
                    borderRadius: 999,
                    borderWidth: highContrast ? 1 : 0,
                    borderColor: colors.border,
                    backgroundColor: colors.surface,
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                  }}
                >
                  <HarnessIcon provider={badge.iconProvider} harness={badge.harness} size={14} />
                  <Text style={[styles.text, { fontSize: 13, fontWeight: '500' }]}>
                    {badge.fullLabel}
                  </Text>
                </View>
              )
            })()}
          {selected.turnSettings && (
            <Text style={styles.muted}>
              <InterfaceText>
                {
                  'This message uses its own turn settings. Edit it to use thread defaults before steering.'
                }
              </InterfaceText>
            </Text>
          )}
        </Sheet>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={[styles.error, note]}>
          {error}
        </Text>
      )}
    </View>
  )
}
