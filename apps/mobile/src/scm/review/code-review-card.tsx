import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, StyleSheet, View } from 'react-native'
import { designTokens } from '@dovo/design'
import type { Task, CodeFinding } from '@dovo/protocol'
import { useTaskReview } from './use-task-review'
import { useTheme } from '../../ui/theme'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'

/** Severity as a quiet dot. The row beside it also names the severity in words. */
export function SeverityDot({ severity }: { severity: CodeFinding['severity'] }) {
  const { colors } = useTheme()
  return (
    <View style={{ width: 16, alignItems: 'center' }}>
      <View
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor:
            severity === 'high'
              ? colors.error
              : severity === 'medium'
                ? colors.warning
                : colors.muted,
        }}
      />
    </View>
  )
}

/** The two lines every finding row shares: the title, then the severity and where it points. */
export function FindingSummary({ finding, note }: { finding: CodeFinding; note?: string }) {
  const { colors, styles } = useTheme()
  const line = { fontSize: 13, lineHeight: 18 } as const
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={2} style={[styles.text, { fontWeight: '600' }]}>
        {finding.title}
      </Text>
      <Text numberOfLines={2} style={{ ...line, color: colors.muted }}>
        <Text style={{ ...line, color: colors.muted, textTransform: 'capitalize' }}>
          {finding.severity}
        </Text>
        {` · ${finding.path}:${finding.line}`}
        {note ? ` · ${note}` : ''}
      </Text>
    </View>
  )
}

export function CodeReviewCard({
  task,
  onOpen,
}: {
  task: Task
  onOpen: (finding?: CodeFinding) => void
}) {
  const uiText = useInterfaceText()

  const { report, error } = useTaskReview(task.id, task.status, !task.example)
  const { styles, colors, highContrast } = useTheme()
  const latest = report?.reviews[0]
  if (!latest) return null
  const findings = latest.findings.filter(
    (finding) => finding.status === 'open' || finding.status === 'addressed',
  )
  const summary = uiText('{value0} · {value1} open findings{value2}{value3}', {
    value0: latest.reviewer,
    value1: findings.length,
    value2: report?.current ? '' : uiText(' · changes since review'),
    value3: report?.approved ? uiText(' · approved') : '',
  })
  const row = {
    minHeight: designTokens.touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  } as const
  return (
    <View
      style={[
        styles.card,
        { marginHorizontal: 16, marginBottom: 8, padding: 0, gap: 0, overflow: 'hidden' },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Open review')}
        accessibilityValue={{ text: summary }}
        onPress={() => onOpen()}
        style={({ pressed }) => ({
          ...row,
          backgroundColor: pressed ? colors.selection : 'transparent',
        })}
      >
        <Icon name="scope" size={16} color={colors.muted} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.sectionTitle}>
            {uiText('Independent review · {value0}', { value0: latest.status })}
          </Text>
          <Text numberOfLines={2} style={{ fontSize: 13, lineHeight: 18, color: colors.muted }}>
            {summary}
          </Text>
        </View>
        <Icon name="next" size={16} color={colors.muted} />
      </Pressable>
      {findings.slice(0, 3).map((finding) => (
        <Pressable
          key={finding.id}
          accessibilityRole="button"
          accessibilityLabel={finding.title}
          accessibilityValue={{ text: `${finding.severity} · ${finding.path}:${finding.line}` }}
          onPress={() => onOpen(finding)}
          style={({ pressed }) => ({
            ...row,
            borderTopWidth: highContrast ? 1 : StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
            backgroundColor: pressed ? colors.selection : 'transparent',
          })}
        >
          <SeverityDot severity={finding.severity} />
          <FindingSummary finding={finding} />
        </Pressable>
      ))}
      {!!(latest.error || error) && (
        <Text
          accessibilityRole="alert"
          style={[styles.error, { paddingHorizontal: 12, paddingBottom: 10 }]}
        >
          {latest.error || error}
        </Text>
      )}
    </View>
  )
}
