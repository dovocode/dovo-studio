import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { formatTurnDuration } from '@dovo/protocol'
import { useMobilePreferences } from '../../../runtime/preferences/app-preferences'
import { memo, useEffect, useState, type PropsWithChildren } from 'react'
import { Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import { activitySchema, activitySummary, decodeResult, mutableStruct } from '@dovo/protocol'
import { Schema } from 'effect'
import { useAuiState } from '@assistant-ui/react-native'
import { useConversationTurn } from '../state/provider'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { Icon } from '../../../ui/controls/icon'
import { activeToolTitle, activityOutcome } from '../state/tool-events'
import { artifactReferences } from '@dovo/protocol'
import { ArtifactCard } from '../../../ui/content/artifacts'
import { ToolResultImages } from './tool-result-images'

const toolSchema = mutableStruct({
  ...activitySchema.fields.events.schema.value.fields,
  status: Schema.String,
  turnId: Schema.optional(Schema.String),
  inputPayload: Schema.optional(Schema.String),
})

const workGroupDisclosureState = new Map<string, boolean>()

export const ConversationWorkGroup = memo(function ConversationWorkGroup({
  children,
  startIndex,
  endIndex,
  artifactsOnly = false,
}: PropsWithChildren<{
  startIndex: number
  endIndex: number
  artifactsOnly?: boolean
}>) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()

  const message = useAuiState((state) => state.message)
  const id = message.id
  const groupEvents = message.content.slice(startIndex, endIndex + 1).flatMap((part) => {
    if (part.type !== 'tool-call') return []
    const parsed = decodeResult(toolSchema, part.artifact)
    return parsed.success ? [parsed.data] : []
  })
  const turn = useConversationTurn(id)
  const workStatus =
    turn?.status === 'running' && message.status?.type !== 'running' ? 'interrupted' : turn?.status
  // Settings → General → Tool activity. Auto-expand failed tool groups and remember per-turn toggles.
  const { toolActivity } = useMobilePreferences()
  const disclosureKey = `${id}:${startIndex}:${endIndex}`
  const hasFailedEvent =
    workStatus === 'failed' ||
    groupEvents.some(
      (event) =>
        event.status === 'error' || event.status === 'failed' || /error|failed/i.test(event.status),
    )
  const [open, setOpen] = useState(() => {
    const saved = workGroupDisclosureState.get(disclosureKey)
    if (saved !== undefined) return saved
    return toolActivity === 'expanded' || hasFailedEvent
  })
  const active = !open ? activeToolTitle(groupEvents, workStatus === 'running') : undefined
  const summary = [
    active ? uiText('Working: {value0}', { value0: active }) : activitySummary(groupEvents),
    activityOutcome(groupEvents),
  ]
    .filter(Boolean)
    .join(' · ')
  useEffect(() => {
    const saved = workGroupDisclosureState.get(disclosureKey)
    if (saved !== undefined) {
      setOpen(saved)
      return
    }
    setOpen(toolActivity === 'expanded' || hasFailedEvent)
  }, [disclosureKey, toolActivity, hasFailedEvent])
  const now = Date.now()
  const seconds = turn
    ? Math.max(
        0,
        Math.floor(
          ((turn.finishedAt ? Date.parse(turn.finishedAt) : now) - Date.parse(turn.startedAt)) /
            1000,
        ),
      )
    : 0
  const duration = turn?.finishedAt ? formatTurnDuration(seconds * 1000) : undefined
  const count = endIndex - startIndex + 1
  const cards = groupEvents
    .flatMap((event) => artifactReferences(event.payload))
    .map((reference) => (
      <ArtifactCard key={`${reference.id}:${reference.revision}`} reference={reference} />
    ))
  const images = groupEvents.map((event) => <ToolResultImages key={event.id} event={event} />)
  if (artifactsOnly)
    return (
      <>
        {cards}
        {images}
      </>
    )
  return (
    <View style={{ paddingHorizontal: 10 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={summary}
        accessibilityHint={`${count} ${count === 1 ? uiText('tool call') : uiText('tool calls')}`}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          setOpen((value) => {
            const next = !value
            workGroupDisclosureState.set(disclosureKey, next)
            if (workGroupDisclosureState.size > 400) {
              const oldest = workGroupDisclosureState.keys().next().value
              if (oldest !== undefined) workGroupDisclosureState.delete(oldest)
            }
            return next
          })
        }}
        style={({ pressed }) => ({
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          marginHorizontal: -8,
          paddingHorizontal: 8,
          borderRadius: designTokens.radius.control,
          backgroundColor: pressed ? colors.selection : 'transparent',
        })}
      >
        <Text numberOfLines={2} style={[styles.muted, { flex: 1 }]}>
          {summary}
        </Text>
        <Icon name={open ? 'down' : 'next'} size={14} color={colors.muted} />
      </Pressable>
      {open && duration && (workStatus === 'failed' || workStatus === 'cancelled') && (
        <Text style={[styles.muted, { fontSize: 12, lineHeight: 16, paddingBottom: 4 }]}>
          {`${workStatus === 'failed' ? uiText('Failed after') : uiText('Cancelled after')} ${duration}`}
        </Text>
      )}
      {open && (
        <View
          style={{
            marginLeft: 2,
            marginBottom: 6,
            paddingLeft: 14,
            borderLeftWidth: highContrast ? 1 : 0.5,
            borderLeftColor: colors.border,
          }}
        >
          {children}
        </View>
      )}
      {!open && cards}
      {!open && images}
    </View>
  )
})
