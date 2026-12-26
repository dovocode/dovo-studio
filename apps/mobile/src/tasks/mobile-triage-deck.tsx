import { useState } from 'react'
import { TextInput, View } from 'react-native'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'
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
  const { colors, styles } = useTheme()
  const [index, setIndex] = useState(0)
  const [voiceInput, setVoiceInput] = useState('')
  const clampedIndex = items.length > 0 ? Math.min(index, items.length - 1) : 0
  const current = items[clampedIndex]

  const emptyText = 'All caught up. No pending decisions.'
  const headerPrefix = 'Triage'
  const approveLabel = 'Approve'
  const rejectLabel = 'Reject'
  const deferLabel = 'Later'
  const openLabel = 'Open'
  const sendVoiceLabel = 'Run voice'
  const voicePlaceholder = 'Dictate: approve hunk 1, ask codex to add a test'

  if (!current) {
    return (
      <View style={styles.card}>
        <Text style={styles.muted}>{emptyText}</Text>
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
    <View style={styles.card}>
      <Text style={styles.caption}>{counterText}</Text>
      <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '600' }}>{current.title}</Text>
      <Text style={styles.muted}>{current.summary}</Text>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
        {current.actions.includes('approve') && (
          <Action
            label={approveLabel}
            onPress={() => {
              onAction(current, 'approve')
              setIndex(clampedIndex)
            }}
          />
        )}
        {current.actions.includes('reject') && (
          <Action
            secondary
            destructive
            label={rejectLabel}
            onPress={() => {
              onAction(current, 'reject')
              setIndex(clampedIndex)
            }}
          />
        )}
        {current.actions.includes('defer') && (
          <Action
            secondary
            label={deferLabel}
            onPress={() => {
              onAction(current, 'defer')
              advance()
            }}
          />
        )}
        {current.actions.includes('open') && (
          <Action secondary label={openLabel} onPress={() => onAction(current, 'open')} />
        )}
      </View>

      {onVoiceIntent && (
        <View style={{ gap: 6, paddingTop: 6 }}>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput
              value={voiceInput}
              onChangeText={setVoiceInput}
              placeholder={voicePlaceholder}
              placeholderTextColor={colors.muted}
              accessibilityLabel={voicePlaceholder}
              style={[styles.input, { flex: 1 }]}
            />
            <Action
              secondary
              label={sendVoiceLabel}
              disabled={!voiceInput.trim()}
              onPress={() => {
                if (!voiceInput.trim()) return
                onVoiceIntent(current, voiceInput.trim())
                setVoiceInput('')
              }}
            />
          </View>
          {previewLabel ? <Text style={styles.muted}>{previewLabel}</Text> : null}
        </View>
      )}
    </View>
  )
}
