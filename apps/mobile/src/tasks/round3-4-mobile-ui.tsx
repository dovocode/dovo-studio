import { useState } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'
import {
  formatAccountSwitchNotice,
  projectCollapsibleAskCards,
  promptCancelReasonLabel,
  resolveElicitationRequester,
  type GateScriptConfig,
  type OptimisticThreadDraft,
  type PromptCancelReason,
  type VerifiedElicitationRequester,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

/** #1: Mobile optional pre-flight gate script input for routines. */
export function MobileGateScriptField({
  supported,
  value,
  onChange,
  colors,
}: {
  supported: boolean
  value: GateScriptConfig
  onChange: (next: GateScriptConfig) => void
  colors: { text: string; muted: string; border: string; surface: string }
}) {
  const uiText = useInterfaceText()
  if (!supported) {
    return (
      <Text style={{ color: colors.muted, fontSize: 12 }}>
        {uiText('Pre-flight gate scripts need an updated computer runtime.')}
      </Text>
    )
  }

  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>
        {uiText('Pre-flight gate script')}
      </Text>
      <Text style={{ color: colors.muted, fontSize: 12 }}>
        {uiText('Exit 0 to wake the agent, or non-zero to skip without spending tokens.')}
      </Text>
      <TextInput
        accessibilityLabel={uiText('Pre-flight gate script')}
        multiline
        value={value.gateScript ?? ''}
        onChangeText={(gateScript) => onChange({ ...value, gateScript })}
        placeholder={uiText('Optional shell check…')}
        placeholderTextColor={colors.muted}
        style={{
          color: colors.text,
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth: 0.5,
          borderRadius: 10,
          padding: 10,
          fontSize: 13,
          minHeight: 68,
        }}
      />
    </View>
  )
}

/** #4 & #22: Verified elicitation requester badge + explicit cancellation reason. */
export function MobileVerifiedElicitationBadge({
  supported,
  requester,
  fallbackInput,
  cancelReason,
  colors,
}: {
  supported: boolean
  requester?: VerifiedElicitationRequester
  fallbackInput?: Parameters<typeof resolveElicitationRequester>[0]
  cancelReason?: PromptCancelReason
  colors: { text: string; muted: string; border: string; surface: string }
}) {
  const uiText = useInterfaceText()
  if (!supported) return null
  const resolved = requester ?? resolveElicitationRequester(fallbackInput ?? {})

  return (
    <View style={{ gap: 4 }}>
      <View
        style={{
          alignSelf: 'flex-start',
          borderColor: colors.border,
          borderWidth: 0.5,
          backgroundColor: colors.surface,
          borderRadius: 999,
          paddingHorizontal: 10,
          paddingVertical: 4,
        }}
      >
        <Text style={{ color: resolved.verified ? colors.text : colors.muted, fontSize: 12 }}>
          {resolved.verified
            ? uiText('Requested by {value0}', { value0: resolved.displayName })
            : uiText('Unverified requester: {value0}', { value0: resolved.displayName })}
        </Text>
      </View>
      {cancelReason && (
        <Text style={{ color: colors.muted, fontSize: 12 }}>
          {promptCancelReasonLabel(cancelReason)}
        </Text>
      )}
    </View>
  )
}

/** #7: Unified one-tap mobile voice pill + inline level bar that preserves draft text. */
export function MobileUnifiedVoicePill({
  mode,
  level,
  onTap,
  onCancel,
  advancedContent,
  colors,
}: {
  mode: 'idle' | 'recording' | 'transcribing'
  level: number
  onTap: () => void
  onCancel?: () => void
  advancedContent?: React.ReactNode
  colors: { text: string; muted: string; border: string; surface: string; accent: string }
}) {
  const uiText = useInterfaceText()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const clamped = Math.max(0, Math.min(1, level))
  const barWeights = [0.35, 0.7, 1, 0.65, 0.4]

  return (
    <View style={{ gap: 6 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          alignSelf: 'flex-start',
          borderRadius: 999,
          borderWidth: 0.5,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          paddingHorizontal: 12,
          paddingVertical: 6,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            mode === 'recording'
              ? uiText('Stop voice dictation and insert text')
              : mode === 'transcribing'
                ? uiText('Transcribing voice dictation')
                : uiText('Start voice dictation')
          }
          onPress={onTap}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
        >
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: mode === 'recording' ? colors.accent : colors.muted,
            }}
          />
          <Text style={{ color: colors.text, fontSize: 13, fontWeight: '500' }}>
            {mode === 'recording'
              ? uiText('Stop & insert')
              : mode === 'transcribing'
                ? uiText('Transcribing…')
                : uiText('Voice')}
          </Text>
        </Pressable>

        {mode === 'recording' && (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 14 }}>
            {barWeights.map((weight, idx) => (
              <View
                key={idx}
                style={{
                  width: 3,
                  borderRadius: 2,
                  height: Math.max(3, Math.round(clamped * weight * 14)),
                  backgroundColor: colors.accent,
                }}
              />
            ))}
          </View>
        )}

        {mode === 'recording' && onCancel && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Cancel voice dictation')}
            onPress={onCancel}
          >
            <Text style={{ color: colors.muted, fontSize: 12 }}>{uiText('Cancel')}</Text>
          </Pressable>
        )}

        {advancedContent && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Toggle advanced voice settings')}
            onPress={() => setAdvancedOpen((prev) => !prev)}
          >
            <Text style={{ color: colors.muted, fontSize: 12 }}>
              {advancedOpen ? uiText('Hide') : uiText('Advanced')}
            </Text>
          </Pressable>
        )}
      </View>

      {advancedOpen && advancedContent && (
        <View
          style={{
            borderColor: colors.border,
            borderWidth: 0.5,
            backgroundColor: colors.surface,
            borderRadius: 10,
            padding: 10,
          }}
        >
          {advancedContent}
        </View>
      )}
    </View>
  )
}

/** #12: Inline rate-limit account-switch divider for mobile chat transcripts. */
export function MobileAccountSwitchDivider({
  phase,
  agentLabel,
  fromAccountLabel,
  toAccountLabel,
  colors,
}: {
  phase: 'switching' | 'moved' | 'skipped-signed-out'
  agentLabel: string
  fromAccountLabel?: string
  toAccountLabel?: string
  colors: { muted: string; border: string; surface: string }
}) {
  const notice = formatAccountSwitchNotice({
    phase,
    agentLabel,
    fromAccountLabel,
    toAccountLabel,
  })
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 6 }}>
      <View style={{ flex: 1, height: 0.5, backgroundColor: colors.border }} />
      <View
        style={{
          borderRadius: 999,
          borderWidth: 0.5,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          paddingHorizontal: 10,
          paddingVertical: 3,
        }}
      >
        <Text style={{ color: colors.muted, fontSize: 12 }}>{notice.text}</Text>
      </View>
      <View style={{ flex: 1, height: 0.5, backgroundColor: colors.border }} />
    </View>
  )
}

/** #16: Optimistic new-thread banner while the computer finishes provisioning the thread. */
export function MobileOptimisticThreadBanner({
  draft,
  onPullToRefresh,
  colors,
}: {
  draft: OptimisticThreadDraft
  onPullToRefresh?: () => void
  colors: { text: string; muted: string; border: string; surface: string }
}) {
  const uiText = useInterfaceText()
  return (
    <View
      style={{
        borderRadius: 12,
        borderWidth: 0.5,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        padding: 12,
        gap: 6,
      }}
    >
      <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>
        {draft.title || uiText('Starting new thread…')}
      </Text>
      <Text style={{ color: colors.muted, fontSize: 12 }}>
        {draft.state === 'optimistic' || draft.state === 'binding'
          ? uiText('Opening immediately while syncing with your computer.')
          : uiText('Pull down to refresh if messages have not appeared yet.')}
      </Text>
      {onPullToRefresh && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Refresh thread')}
          onPress={onPullToRefresh}
        >
          <Text style={{ color: colors.text, fontSize: 12, fontWeight: '600' }}>
            {uiText('Refresh')}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

export interface MobileAskSummaryCard {
  id: string
  answered: boolean
  questionPreview: string
  answerSummary?: string
  thumbnailLabel?: string
}

/** #16: Collapsible answered ask cards + rich Needs-you question preview & thumbnail label. */
export function MobileCollapsibleAskList({
  items,
  onSelectAsk,
  colors,
}: {
  items: readonly MobileAskSummaryCard[]
  onSelectAsk?: (id: string) => void
  colors: { text: string; muted: string; border: string; surface: string }
}) {
  const uiText = useInterfaceText()
  const [expandedIds, setExpandedIds] = useState<string[]>([])
  const projected = projectCollapsibleAskCards(items, new Set(expandedIds))
  const rows: Array<{ item: MobileAskSummaryCard; collapsed: boolean }> = [
    ...projected.open.map((item) => ({ item, collapsed: false })),
    ...projected.expandedAnswered.map((item) => ({ item, collapsed: false })),
    ...projected.collapsedAnswered.map((item) => ({ item, collapsed: true })),
  ]

  const toggle = (id: string) => {
    setExpandedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  return (
    <View style={{ gap: 8 }}>
      {rows.map(({ item, collapsed }) => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          accessibilityLabel={
            item.answered
              ? uiText('Toggle answered question details')
              : uiText('Open pending question')
          }
          onPress={() => {
            if (item.answered) toggle(item.id)
            else onSelectAsk?.(item.id)
          }}
          style={{
            borderRadius: 10,
            borderWidth: 0.5,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            padding: 10,
            gap: 4,
          }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600', flex: 1 }}>
              {item.questionPreview}
            </Text>
            {item.thumbnailLabel && (
              <Text style={{ color: colors.muted, fontSize: 11 }}>{item.thumbnailLabel}</Text>
            )}
          </View>
          {item.answered && collapsed ? (
            <Text style={{ color: colors.muted, fontSize: 12 }}>
              {uiText('Answered · tap to expand')}
            </Text>
          ) : item.answerSummary ? (
            <Text style={{ color: colors.muted, fontSize: 12 }}>{item.answerSummary}</Text>
          ) : null}
        </Pressable>
      ))}
    </View>
  )
}
