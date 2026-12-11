import { useCallback, useEffect, useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { Text } from '../ui/content/text'
import { Schema } from 'effect'
import { parseVoiceTriageCommand, type TriageDeckItem } from '@dovo/protocol'
import type { Runtime } from '../runtime/connection/provider'
import { useTheme } from '../ui/theme'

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
  const current = items[index] ?? items[0]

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

  const counterText = `${headerPrefix} · ${Math.min(index + 1, items.length)} / ${items.length}`
  const parsedPreview = voiceInput.trim() ? parseVoiceTriageCommand(voiceInput) : null
  const previewLabel = parsedPreview ? `Intent: ${parsedPreview.action}` : ''

  const advance = () => setIndex((prev) => (prev + 1 < items.length ? prev + 1 : 0))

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
              advance()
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
              advance()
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

/** Collapsible Walk-and-Ship Triage Deck banner for the Tasks screen (hidden when 0 items). */
export function MobileTriageDeckBanner({
  overviews,
  readRuntime,
  onOpenTask,
}: {
  overviews: Runtime['overviews']
  readRuntime: Runtime['readRuntime']
  onOpenTask: (taskId: string, runtimeId: string) => void
}) {
  const { colors } = useTheme()
  const [expanded, setExpanded] = useState(false)
  const [items, setItems] = useState<Array<TriageDeckItem & { runtimeId: string }>>([])
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set())
  const [feedback, setFeedback] = useState('')

  const supportedOwners = overviews.filter(
    (o) => o.connected && o.snapshot?.leapfrogFeaturesSupported,
  )
  const ownerKey = supportedOwners
    .map((o) => `${o.profile.id}:${o.snapshot?.workspace.tasks.length ?? 0}`)
    .join(',')

  const refresh = useCallback(async () => {
    if (supportedOwners.length === 0) {
      setItems([])
      return
    }
    const collected: Array<TriageDeckItem & { runtimeId: string }> = []
    for (const owner of supportedOwners) {
      try {
        const res = (await readRuntime(
          owner.profile,
          '/api/leapfrog/triage/deck',
          {},
          Schema.Unknown,
        )) as { items?: TriageDeckItem[] }
        for (const item of res.items ?? []) {
          collected.push({ ...item, runtimeId: owner.profile.id })
        }
      } catch {
        // Ignore transient offline runtime
      }
    }
    setItems(collected)
  }, [ownerKey])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const visible = items.filter((item) => !dismissedIds.has(item.id))
  if (visible.length === 0) return null

  const pillLabel = expanded
    ? `Triage Deck (${visible.length}) · Hide`
    : `Triage Deck · ${visible.length} ready for review`

  return (
    <View style={{ paddingHorizontal: 4, paddingVertical: 4, gap: 6 }}>
      <Pressable
        onPress={() => setExpanded((prev) => !prev)}
        style={{
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 10,
          paddingHorizontal: 12,
          paddingVertical: 8,
          backgroundColor: colors.surface,
        }}
      >
        <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>{pillLabel}</Text>
      </Pressable>
      {!!feedback && <Text style={{ fontSize: 11, color: colors.muted }}>{feedback}</Text>}
      {expanded && (
        <MobileTriageDeck
          items={visible}
          onAction={(item, action) => {
            const withRuntime = item as TriageDeckItem & { runtimeId: string }
            if (action === 'open') {
              onOpenTask(item.taskId, withRuntime.runtimeId)
              return
            }
            setDismissedIds((prev) => new Set(prev).add(item.id))
            const owner = supportedOwners.find((o) => o.profile.id === withRuntime.runtimeId)
            if (owner && item.kind === 'bot-suggestion' && owner.snapshot?.smartBotsSupported) {
              const task = owner.snapshot.workspace.tasks.find((t) => t.id === item.taskId)
              const botId = task?.botJob?.botId
              if (botId) {
                void readRuntime(
                  owner.profile,
                  '/api/bot-intel/feedback',
                  {
                    botId,
                    outcome: action === 'approve' ? 'accepted' : 'dismissed',
                    reason: action === 'reject' ? 'too-noisy' : undefined,
                  },
                  Schema.Unknown,
                ).catch(() => {})
              }
            }
            setFeedback(`${action}: ${item.title}`)
          }}
          onVoiceIntent={(item, transcript) => {
            const parsed = parseVoiceTriageCommand(transcript)
            setFeedback(`Voice (${parsed.action}): ${transcript}`)
            if (parsed.action === 'follow-up') {
              const withRuntime = item as TriageDeckItem & { runtimeId: string }
              onOpenTask(item.taskId, withRuntime.runtimeId)
            }
          }}
        />
      )}
    </View>
  )
}
