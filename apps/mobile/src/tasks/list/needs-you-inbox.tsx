import { useEffect, useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { router } from 'expo-router'
import {
  ATTENTION_INBOX_LABELS,
  attentionInboxCounts,
  buildAttentionInbox,
  filterAttentionInbox,
  responses,
  type AttentionInboxFilter,
  type AttentionInboxItem,
  type AttentionInboxKind,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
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
  const [filter, setFilter] = useState<AttentionInboxFilter>('all')
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null)
  const car = useCarMode()

  const items = useMemo(() => buildAttentionInbox(overviews), [overviews])
  const counts = useMemo(() => attentionInboxCounts(items), [items])
  const visible = useMemo(() => filterAttentionInbox(items, filter), [items, filter])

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

  const decideApproval = (item: AttentionInboxItem, decision: 'once' | 'deny') => {
    if (!item.requestId || busyId || profile?.id !== item.runtimeId) return
    triggerNotificationHaptic(decision === 'deny' ? 'warning' : 'success')
    setBusyId(item.id)
    setError('')
    void call(
      '/api/approvals',
      { id: item.requestId, allow: decision !== 'deny', decision },
      responses.ok,
    )
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusyId(''))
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
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {(
              [
                ['all', uiText('All'), counts.total],
                ['blocking', uiText('Blocking'), counts.blocking],
                ['ci_pr', uiText('CI & PRs'), counts.ciPr],
                ['bots_threads', uiText('Bots & threads'), counts.botsThreads],
              ] as const
            ).map(([key, label, count]) => {
              const active = filter === key
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  onPress={() => setFilter(key)}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 999,
                    backgroundColor: active ? colors.accent : colors.surface,
                    borderWidth: active ? 0 : 0.5,
                    borderColor: colors.border,
                    opacity: pressed ? 0.75 : 1,
                  })}
                >
                  <Text
                    style={[
                      styles.muted,
                      {
                        color: active ? colors.onAccent : colors.text,
                        fontWeight: active ? '600' : '500',
                      },
                    ]}
                  >
                    {label}
                  </Text>
                  <Text
                    style={[
                      styles.muted,
                      {
                        color: active ? colors.onAccent : colors.muted,
                        opacity: active ? 0.85 : 1,
                      },
                    ]}
                  >
                    {String(count)}
                  </Text>
                </Pressable>
              )
            })}
          </View>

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
            <View style={{ gap: 6 }}>
              {visible.map((item) => {
                const canDecideInline =
                  item.kind === 'approval' && !!item.requestId && profile?.id === item.runtimeId
                const busy = busyId === item.id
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
                          item.kind === 'approval' || item.kind === 'question'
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
                          <Text
                            numberOfLines={1}
                            style={[styles.text, { fontWeight: '600', flex: 1 }]}
                          >
                            {item.title}
                          </Text>
                          <Text style={styles.muted}>
                            {uiText(ATTENTION_INBOX_LABELS[item.kind])}
                          </Text>
                        </View>
                        <Text numberOfLines={2} style={styles.muted}>
                          {item.summary}
                        </Text>
                      </View>
                    </Pressable>
                    {canDecideInline && (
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
                            {uiText('Deny')}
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
                          <Text
                            style={[styles.muted, { fontWeight: '600', color: colors.onAccent }]}
                          >
                            {uiText('Allow once')}
                          </Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                )
              })}
            </View>
          )}
        </Sheet>
      )}
    </>
  )
}
