import { useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, View } from 'react-native'
import { Sheet } from '../ui/layout/sheet'
import {
  formatBatchedReviewAnnotations,
  type LineAttributionSpan,
  type ReviewAnnotation,
} from '@dovo/protocol'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'

export function MobileReviewAnnotationTray({
  annotations,
  showAiAttribution,
  onToggleAiAttribution,
  attributionSpans,
  onRemove,
  onSendBatch,
}: {
  annotations: readonly ReviewAnnotation[]
  showAiAttribution?: boolean
  onToggleAiAttribution?: (next: boolean) => void
  attributionSpans?: readonly LineAttributionSpan[]
  onRemove: (id: string) => void
  onSendBatch: (promptText: string, annotations: readonly ReviewAnnotation[]) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const [sheetOpen, setSheetOpen] = useState(false)
  const drafts = annotations.filter((a) => a.status !== 'sent')
  const aiCount = (attributionSpans ?? []).filter((s) => s.author === 'ai').length
  const visibleDrafts = drafts.slice(0, 2)

  const renderDraft = (ann: ReviewAnnotation) => (
    <View
      key={ann.id}
      style={{
        padding: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        gap: 4,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
        <Text style={[styles.muted, { flexShrink: 1, minWidth: 0, fontSize: 12 }]}>
          {`${ann.path}:L${ann.startLine}${ann.endLine > ann.startLine ? `-L${ann.endLine}` : ''}`}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${uiText('Remove')} ${ann.path}:L${ann.startLine}`}
          hitSlop={14}
          onPress={() => onRemove(ann.id)}
        >
          <Text style={styles.muted}>{uiText('Remove')}</Text>
        </Pressable>
      </View>
      <Text>{ann.note}</Text>
    </View>
  )

  return (
    <View style={{ gap: 10, padding: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {!!onToggleAiAttribution && (
          <Action
            secondary={!showAiAttribution}
            label={`${uiText('AI attribution')}${aiCount ? ` (${aiCount})` : ''}`}
            onPress={() => onToggleAiAttribution(!showAiAttribution)}
          />
        )}
        <Action
          label={`${uiText('Send batch to agent')} (${drafts.length})`}
          disabled={drafts.length === 0}
          onPress={() => onSendBatch(formatBatchedReviewAnnotations(drafts), drafts)}
        />
        {drafts.length > visibleDrafts.length && (
          <Action
            secondary
            label={`${uiText('View all')} (${drafts.length})`}
            onPress={() => setSheetOpen(true)}
          />
        )}
      </View>
      {visibleDrafts.length > 0 && <View style={{ gap: 8 }}>{visibleDrafts.map(renderDraft)}</View>}
      {sheetOpen && (
        <Sheet
          size="half"
          title={`${uiText('Review notes')} (${drafts.length})`}
          onClose={() => setSheetOpen(false)}
        >
          <View style={{ gap: 8 }}>{drafts.map(renderDraft)}</View>
        </Sheet>
      )}
    </View>
  )
}
