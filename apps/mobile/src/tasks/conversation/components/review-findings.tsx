import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  fixFindingsPrompt,
  responses,
  reviewFindings,
  type ReviewFinding,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../../../runtime/connection/provider'
import type { Runtime } from '../../../runtime/connection/provider'
import { useSelectedRuntime } from '../../../runtime/connection/selector'

const selectReviewFindingsRuntime = (runtime: Runtime) => ({
  connected: runtime.connected,
  callEffect: runtime.callEffect,
})
import { useAction } from '../../../ui/controls/use-action'
import { Action } from '../../../ui/controls/action'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { Surface } from '../../../ui/layout/surface'
import { designTokens } from '@dovo/design'

/** The agent's own review as a list; fix one finding or all of them. */
export function ReviewFindings({
  task,
  linkedAgentSubthread,
  onOpen,
}: {
  task: Task
  linkedAgentSubthread?: Task
  onOpen: () => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()

  const { connected, callEffect } = useSelectedRuntime(runtimeProvider, selectReviewFindingsRuntime)
  const { act, busy, error } = useAction()
  const primaryFindings = reviewFindings(task)
  const findings =
    primaryFindings.length > 0 || !linkedAgentSubthread
      ? primaryFindings
      : reviewFindings(linkedAgentSubthread)
  if (!findings.length) return null
  const fix = (items: readonly ReviewFinding[]) =>
    act(() =>
      callEffect(
        '/api/tasks/message',
        { id: task.id, messageId: randomUUID(), text: fixFindingsPrompt(items) },
        responses.ok,
      ),
    )
  return (
    <Surface
      style={{
        borderRadius: designTokens.radius.overlay,
        padding: 12,
        marginHorizontal: 16,
        marginBottom: 6,
        gap: 6,
      }}
    >
      <Text style={[styles.text, { fontWeight: '600' }]}>
        <InterfaceText
          values={{
            value0: findings.length,
            value1: findings.length === 1 ? uiText('finding') : uiText('findings'),
          }}
        >
          {'{value0} review {value1}'}
        </InterfaceText>
      </Text>
      {findings.slice(0, 8).map((finding, index) => (
        <View key={index} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('{value0} line {value1}: {value2}. Opens changes.', {
              value0: finding.path,
              value1: finding.line,
              value2: finding.text,
            })}
            onPress={onOpen}
            style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.55 : 1 })}
          >
            <Text style={{ color: colors.muted, fontSize: 12 }}>
              {finding.path}:{finding.line}
            </Text>
            <Text numberOfLines={3} style={styles.muted}>
              {finding.text}
            </Text>
          </Pressable>
          <Action
            secondary
            label={uiText('Fix')}
            disabled={!connected || busy}
            onPress={() => fix([finding])}
          />
        </View>
      ))}
      {findings.length > 8 && (
        <Text style={styles.muted}>
          <InterfaceText values={{ value0: findings.length - 8 }}>
            {'And {value0} more.'}
          </InterfaceText>
        </Text>
      )}
      <Action
        label={uiText('Fix all')}
        disabled={!connected || busy}
        onPress={() => fix(findings)}
      />
      {!!error && <Text style={styles.error}>{error}</Text>}
    </Surface>
  )
}
