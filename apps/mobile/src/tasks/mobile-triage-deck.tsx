import { useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { Text } from '../ui/content/text'
import { parseVoiceTriageCommand, type AttentionEntry, type TriageDeckItem } from '@dovo/protocol'

/** Project unified `AttentionEntry` items into triage-deck cards so one attention model drives every surface (#23). */
export function attentionEntriesToTriageItems(
  entries: readonly AttentionEntry[],
): Array<TriageDeckItem & { runtimeId: string }> {
  return entries
    .filter((entry) => Boolean(entry.taskId))
    .map((entry) => ({
      id: entry.key,
      taskId: entry.taskId!,
      runtimeId: entry.runtimeId,
      kind:
        entry.kind === 'approval'
          ? ('approval' as const)
          : entry.kind === 'bot-item-decision'
            ? ('bot-suggestion' as const)
            : ('review-finding' as const),
      title: entry.title,
      summary: entry.subtitle || entry.title,
      severity:
        entry.kind === 'approval' || entry.kind === 'thread-failure' || entry.kind === 'ci-failure'
          ? ('high' as const)
          : entry.kind === 'question' || entry.kind === 'bot-item-decision'
            ? ('medium' as const)
            : ('low' as const),
      actions:
        entry.kind === 'approval' || entry.kind === 'bot-item-decision'
          ? (['approve', 'reject', 'defer', 'open'] as const)
          : (['defer', 'open'] as const),
      createdAt: entry.updatedAt,
    }))
}

/**
 * Walk-and-Ship Mobile Triage Deck: rapid swipe/tap decision cards across all paired
 * computers (approvals, review findings, bot suggestions) + voice command steering.
 */
export function MobileTriageDeck({
  items,
  onAction,
  onVoiceIntent,
}: {
  items: readonly TriageDeckItem[]
  onAction: (item: TriageDeckItem, action: 'approve' | 'reject' | 'defer' | 'open') => void
  onVoiceIntent?: (item: TriageDeckItem, transcript: string) => void
}) {
  const [index, setIndex] = useState(0)
  const [voiceInput, setVoiceInput] = useState('')
  const clampedIndex = items.length > 0 ? Math.min(index, items.length - 1) : 0
  const current = items[clampedIndex]

  const emptyText = 'All caught up — no pending decisions.'
  const headerPrefix = 'Triage Deck'
  const approveLabel = 'Approve'
  const rejectLabel = 'Reject'
  const deferLabel = 'Later'
  const openLabel = 'Open'
  const sendVoiceLabel = 'Run Voice'
  const voicePlaceholder = 'Dictate: approve hunk 1, ask codex to add a test'

  if (!current) {
    return (
      <View style={{ padding: 14, borderWidth: 1, borderRadius: 12 }}>
        <Text style={{ fontSize: 13 }}>{emptyText}</Text>
      </View>
    )
  }

  const counterText = `${headerPrefix} · ${clampedIndex + 1} / ${items.length}`
  const parsedPreview = voiceInput.trim() ? parseVoiceTriageCommand(voiceInput) : null
  const previewLabel = parsedPreview ? `Intent: ${parsedPreview.action}` : ''

  const advance = () =>
    setIndex((prev) => {
      const currentIdx = Math.min(prev, Math.max(0, items.length - 1))
      return currentIdx + 1 < items.length ? currentIdx + 1 : 0
    })

  return (
    <View style={{ gap: 10, padding: 14, borderWidth: 1, borderRadius: 14 }}>
      <Text style={{ fontSize: 11, fontWeight: '600' }}>{counterText}</Text>
      <Text style={{ fontSize: 15, fontWeight: '700' }}>{current.title}</Text>
      <Text style={{ fontSize: 13 }}>{current.summary}</Text>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {current.actions.includes('approve') && (
          <Pressable
            onPress={() => {
              onAction(current, 'approve')
              setIndex(clampedIndex)
            }}
            style={{ borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}
          >
            <Text style={{ fontSize: 12, fontWeight: '600' }}>{approveLabel}</Text>
          </Pressable>
        )}
        {current.actions.includes('reject') && (
          <Pressable
            onPress={() => {
              onAction(current, 'reject')
              setIndex(clampedIndex)
            }}
            style={{ borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}
          >
            <Text style={{ fontSize: 12, fontWeight: '600' }}>{rejectLabel}</Text>
          </Pressable>
        )}
        {current.actions.includes('defer') && (
          <Pressable
            onPress={() => {
              onAction(current, 'defer')
              advance()
            }}
            style={{ borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}
          >
            <Text style={{ fontSize: 12 }}>{deferLabel}</Text>
          </Pressable>
        )}
        {current.actions.includes('open') && (
          <Pressable
            onPress={() => onAction(current, 'open')}
            style={{ borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}
          >
            <Text style={{ fontSize: 12 }}>{openLabel}</Text>
          </Pressable>
        )}
      </View>

      {onVoiceIntent && (
        <View style={{ gap: 6, paddingTop: 6 }}>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput
              value={voiceInput}
              onChangeText={setVoiceInput}
              placeholder={voicePlaceholder}
              style={{
                flex: 1,
                borderWidth: 1,
                borderRadius: 8,
                paddingHorizontal: 10,
                paddingVertical: 6,
              }}
            />
            <Pressable
              onPress={() => {
                if (!voiceInput.trim()) return
                onVoiceIntent(current, voiceInput.trim())
                setVoiceInput('')
              }}
              style={{ borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 }}
            >
              <Text style={{ fontSize: 12, fontWeight: '600' }}>{sendVoiceLabel}</Text>
            </Pressable>
          </View>
          {previewLabel ? <Text style={{ fontSize: 11 }}>{previewLabel}</Text> : null}
        </View>
      )}
    </View>
  )
}
