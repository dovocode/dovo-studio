import { useEffect, useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { router } from 'expo-router'
import {
  ATTENTION_INBOX_LABELS,
  IMPLEMENT_PLAN_PROMPT,
  createRuntimeClient,
  isBlockingAttentionKind,
  responses,
  type AttentionInboxItem,
  type AttentionInboxKind,
  type GroupedAttentionInboxItem,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  approvalDecisionRequests,
  attentionFixChecksPrompt,
  questionAnswerPayload,
  quickMessagePayload,
  useNeedsYouState,
} from '@dovo/studio-core/needs-you'
import { sameRuntimeFields, useRuntimeSelector } from '../../runtime/connection/provider'
import { useCarMode } from '../../runtime/preferences/app-preferences'
import { taskHref } from '../../shell/task-route'
import { Text } from '../../ui/content/text'
import { Icon, type IconName } from '../../ui/controls/icon'
import { triggerNotificationHaptic } from '../../ui/haptics'
import { speakText, stopSpeaking } from '../../ui/speech'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import { formatVoiceTriagePrompt } from './car-voice-triage'

const KIND_ICON: Record<AttentionInboxKind, IconName> = {
  approval: 'error',
  question: 'info',
  plan: 'edit',
  ci_failure: 'error',
  bot_wakeup: 'bot',
  pr_ready: 'pulls',
  review: 'checkCircle',
}

export function NeedsYouInboxBar() {
  const uiText = useInterfaceText()
  const { overviews, profile, call } = useRuntimeSelector(
    (runtime) => ({
      overviews: runtime.overviews,
      profile: runtime.profile,
      call: runtime.call,
    }),
    sameRuntimeFields,
  )
  const { colors, styles } = useTheme()
  const [open, setOpen] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null)
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({})
  const car = useCarMode()

  const {
    items,
    standup,
    counts,
    blockingItems,
    otherItems,
    ordered: visible,
  } = useNeedsYouState(overviews)

  useEffect(() => {
    if (speakingIndex === null) return
    const current = visible[speakingIndex]
    if (!current) {
      stopSpeaking()
      setSpeakingIndex(null)
      return
    }
    speakText(formatVoiceTriagePrompt(current, speakingIndex, visible.length), {
      onDone: () => {
        setSpeakingIndex((idx) => (idx === speakingIndex ? null : idx))
      },
    })
    return () => stopSpeaking()
  }, [speakingIndex, visible])

  if (!items.length && !open) return null

  const openItem = (item: AttentionInboxItem) => {
    setOpen(false)
    const href = taskHref(
      item.runtimeId,
      item.taskId,
      item.kind === 'question' ? item.requestId : undefined,
      undefined,
      undefined,
      undefined,
      item.kind === 'approval' ? item.requestId : undefined,
    )
    router.push(href)
  }

  /** Route inbox actions directly to the item's owning paired computer. */
  const requestOnOwner = (item: AttentionInboxItem, path: string, payload: unknown) => {
    if (profile?.id === item.runtimeId) {
      return call(path, payload, responses.ok)
    }
    const target = overviews.find((entry) => entry.profile.id === item.runtimeId)
    if (!target) return Promise.reject(new Error('This computer is not connected.'))
    return createRuntimeClient(target.profile.connection).request(path, payload, responses.ok)
  }

  const decideApproval = (item: GroupedAttentionInboxItem, decision: 'once' | 'deny') => {
    const requests = approvalDecisionRequests(item, decision)
    if (busyId || !requests.length) return
    triggerNotificationHaptic(decision === 'deny' ? 'warning' : 'success')
    setBusyId(item.id)
    setError('')
    void Promise.all(
      requests.map(({ member, payload }) => requestOnOwner(member, '/api/approvals', payload)),
    )
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusyId(''))
  }

  const answerQuestion = (item: AttentionInboxItem, value: string) => {
    const payload = questionAnswerPayload(item, value)
    if (!payload || busyId) return
    triggerNotificationHaptic('success')
    setBusyId(item.id)
    setError('')
    void requestOnOwner(item, '/api/questions/answer', payload)
      .then(() =>
        setDraftAnswers((prev) => {
          const next = { ...prev }
          delete next[item.id]
          return next
        }),
      )
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusyId(''))
  }

  const sendQuickMessage = (item: AttentionInboxItem, text: string) => {
    if (busyId) return
    triggerNotificationHaptic('success')
    setBusyId(item.id)
    setError('')
    void requestOnOwner(item, '/api/tasks/message', quickMessagePayload(item, text))
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusyId(''))
  }

  const fixChecks = (item: AttentionInboxItem) => {
    sendQuickMessage(item, attentionFixChecksPrompt(item))
  }

  const renderCard = (item: GroupedAttentionInboxItem) => {
    const busy = busyId === item.id
    const groupCount = item.groupedMembers?.length ?? 0
    return (
      <View
        key={item.id}
        style={{
          gap: 8,
          paddingHorizontal: 12,
          paddingVertical: 10,
          borderRadius: 12,
          backgroundColor: colors.surface,
          borderWidth: 0.5,
          borderColor: colors.border,
        }}
      >
        <Pressable
          accessibilityRole="button"
          onPress={() => openItem(item)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 10,
            opacity: pressed ? 0.72 : 1,
          })}
        >
          <Icon
            name={KIND_ICON[item.kind]}
            size={16}
            color={
              isBlockingAttentionKind(item.kind)
                ? colors.accent
                : item.kind === 'ci_failure'
                  ? colors.error
                  : colors.muted
            }
          />
          <View style={{ flex: 1, gap: 2 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <Text numberOfLines={1} style={[styles.text, { fontWeight: '600', flex: 1 }]}>
                {groupCount > 1 ? `${item.summary} · ${groupCount} threads` : item.title}
              </Text>
              <Text style={styles.muted}>
                {item.runtimeName} · {uiText(ATTENTION_INBOX_LABELS[item.kind])}
              </Text>
            </View>
            <Text numberOfLines={2} style={styles.muted}>
              {groupCount > 1
                ? item.groupedMembers!.map((member) => member.title).join(', ')
                : item.summary}
            </Text>
          </View>
        </Pressable>

        {item.kind === 'question' && item.question?.mode === 'choice' && (
          <View
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'flex-end' }}
          >
            {item.question.choices.map((choice) => (
              <Pressable
                key={choice.value}
                accessibilityRole="button"
                disabled={busy}
                onPress={() => answerQuestion(item, choice.value)}
                style={({ pressed }) => ({
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 999,
                  backgroundColor: colors.selection,
                  opacity: busy || pressed ? 0.65 : 1,
                })}
              >
                <Text style={[styles.muted, { fontWeight: '600', color: colors.accent }]}>
                  {choice.label}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        {item.kind === 'question' && item.question?.mode === 'text' && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <TextInput
              value={draftAnswers[item.id] ?? ''}
              onChangeText={(text) => setDraftAnswers((prev) => ({ ...prev, [item.id]: text }))}
              placeholder={uiText('Type a short answer…')}
              placeholderTextColor={colors.muted}
              style={{
                flex: 1,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 10,
                borderWidth: 0.5,
                borderColor: colors.border,
                color: colors.text,
                fontSize: 13,
              }}
            />
            <Pressable
              accessibilityRole="button"
              disabled={busy || !(draftAnswers[item.id] ?? '').trim()}
              onPress={() => answerQuestion(item, draftAnswers[item.id] ?? '')}
              style={({ pressed }) => ({
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: colors.accent,
                opacity: busy || pressed ? 0.65 : 1,
              })}
            >
              <Text style={[styles.muted, { fontWeight: '600', color: colors.onAccent }]}>
                {uiText('Reply')}
              </Text>
            </Pressable>
          </View>
        )}

        {item.kind === 'approval' && !!item.requestId && (
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => decideApproval(item, 'deny')}
              style={({ pressed }) => ({
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 999,
                borderWidth: 0.5,
                borderColor: colors.border,
                opacity: busy || pressed ? 0.65 : 1,
              })}
            >
              <Text style={[styles.muted, { fontWeight: '600', color: colors.text }]}>
                {groupCount > 1 ? uiText('Deny all') : uiText('Deny')}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => decideApproval(item, 'once')}
              style={({ pressed }) => ({
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: colors.accent,
                opacity: busy || pressed ? 0.65 : 1,
              })}
            >
              <Text style={[styles.muted, { fontWeight: '600', color: colors.onAccent }]}>
                {groupCount > 1 ? uiText('Allow all once') : uiText('Allow once')}
              </Text>
            </Pressable>
          </View>
        )}

        {item.kind === 'plan' && (
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => sendQuickMessage(item, IMPLEMENT_PLAN_PROMPT)}
              style={({ pressed }) => ({
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: colors.accent,
                opacity: busy || pressed ? 0.65 : 1,
              })}
            >
              <Text style={[styles.muted, { fontWeight: '600', color: colors.onAccent }]}>
                {uiText('Implement')}
              </Text>
            </Pressable>
          </View>
        )}

        {item.kind === 'ci_failure' && (
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => fixChecks(item)}
              style={({ pressed }) => ({
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: colors.selection,
                opacity: busy || pressed ? 0.65 : 1,
              })}
            >
              <Text style={[styles.muted, { fontWeight: '600', color: colors.accent }]}>
                {uiText('Fix checks')}
              </Text>
            </Pressable>
          </View>
        )}
      </View>
    )
  }

  return (
    <>
      {items.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Needs you')}
          onPress={() => setOpen(true)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 9,
            marginBottom: 4,
            borderRadius: 12,
            backgroundColor: colors.surface,
            borderWidth: 0.5,
            borderColor: colors.border,
            opacity: pressed ? 0.72 : 1,
          })}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
            <Icon name="unread" size={16} color={colors.accent} />
            <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Needs you')}</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {car && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  speakingIndex !== null ? uiText('Stop voice triage') : uiText('Voice triage')
                }
                onPress={(event) => {
                  event.stopPropagation?.()
                  if (speakingIndex !== null) {
                    stopSpeaking()
                    setSpeakingIndex(null)
                  } else {
                    setOpen(true)
                    setSpeakingIndex(0)
                  }
                }}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 8,
                  backgroundColor: colors.selection,
                }}
              >
                <Text style={[styles.muted, { color: colors.accent, fontWeight: '600' }]}>
                  {speakingIndex !== null ? uiText('Stop') : uiText('Read aloud')}
                </Text>
              </Pressable>
            )}
            {counts.blocking > 0 && (
              <Text style={[styles.muted, { color: colors.accent, fontWeight: '600' }]}>
                {uiText('{value0} blocking', { value0: String(counts.blocking) })}
              </Text>
            )}
            <Text style={[styles.muted, { fontWeight: '600' }]}>{String(counts.total)}</Text>
            <Icon name="next" size={15} color={colors.muted} />
          </View>
        </Pressable>
      )}

      {open && (
        <Sheet title={uiText('Needs you')} onClose={() => setOpen(false)}>
          {!!error && (
            <Text
              accessibilityRole="alert"
              style={[styles.muted, { color: colors.error, marginBottom: 8 }]}
            >
              {error}
            </Text>
          )}

          {!visible.length ? (
            <Text style={[styles.muted, { paddingVertical: 16, textAlign: 'center' }]}>
              {uiText('Nothing waiting on you right now.')}
            </Text>
          ) : (
            <View style={{ gap: 12 }}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    speakingIndex !== null ? uiText('Stop voice triage') : uiText('Voice triage')
                  }
                  onPress={() => {
                    if (speakingIndex !== null) {
                      stopSpeaking()
                      setSpeakingIndex(null)
                    } else {
                      setSpeakingIndex(0)
                    }
                  }}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 10,
                    backgroundColor: colors.selection,
                    opacity: pressed ? 0.72 : 1,
                  })}
                >
                  <Icon name="microphone" size={14} color={colors.accent} />
                  <Text style={[styles.muted, { color: colors.accent, fontWeight: '600' }]}>
                    {speakingIndex !== null ? uiText('Stop') : uiText('Read aloud')}
                  </Text>
                </Pressable>
                {speakingIndex !== null && visible.length > 1 && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={styles.muted}>
                      {uiText('{value0} of {value1}', {
                        value0: String(speakingIndex + 1),
                        value1: String(visible.length),
                      })}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() =>
                        setSpeakingIndex((idx) => (idx === null ? 0 : (idx + 1) % visible.length))
                      }
                      style={({ pressed }) => ({
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 8,
                        backgroundColor: colors.surface,
                        borderWidth: 0.5,
                        borderColor: colors.border,
                        opacity: pressed ? 0.72 : 1,
                      })}
                    >
                      <Text style={[styles.muted, { color: colors.text, fontWeight: '600' }]}>
                        {uiText('Next')}
                      </Text>
                    </Pressable>
                  </View>
                )}
              </View>
              {blockingItems.length > 0 && (
                <View style={{ gap: 6 }}>
                  <Text style={[styles.muted, { fontWeight: '600', textTransform: 'uppercase' }]}>
                    {uiText('Blocking')} ({String(blockingItems.length)})
                  </Text>
                  {blockingItems.map(renderCard)}
                </View>
              )}
              {otherItems.length > 0 && (
                <View style={{ gap: 6 }}>
                  <Text style={[styles.muted, { fontWeight: '600', textTransform: 'uppercase' }]}>
                    {uiText('Everything else')} ({String(otherItems.length)})
                  </Text>
                  {otherItems.map(renderCard)}
                </View>
              )}
              {standup.length > 0 && (
                <View style={{ gap: 6 }}>
                  <Text style={[styles.muted, { fontWeight: '600', textTransform: 'uppercase' }]}>
                    {uiText('Bot standup')} ({String(standup.length)})
                  </Text>
                  {standup.map((row) => (
                    <View
                      key={`${row.runtimeId}:${row.botId}`}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: 10,
                        backgroundColor: colors.surface,
                        borderWidth: 0.5,
                        borderColor: colors.border,
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <Text style={[styles.text, { flex: 1, fontSize: 13 }]}>{row.line}</Text>
                      <Text style={styles.muted}>{row.runtimeName}</Text>
                    </View>
                  ))}
                </View>
              )}
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setOpen(false)
                  router.push('/frontier-labs')
                }}
                style={({ pressed }) => ({
                  paddingVertical: 8,
                  alignItems: 'center',
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <Text style={[styles.muted, { color: colors.accent, fontWeight: '600' }]}>
                  {uiText('Open Frontier Labs')}
                </Text>
              </Pressable>
            </View>
          )}
        </Sheet>
      )}
    </>
  )
}
