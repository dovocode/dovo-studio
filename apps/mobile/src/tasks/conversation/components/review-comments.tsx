import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import { pendingReviewComments, responses, reviewCommentsPrompt, type Task } from '@dovo/protocol'
import { useApplicationState } from '../../../runtime/state/application-state'
import * as runtimeProvider from '../../../runtime/connection/provider'
import type { Runtime } from '../../../runtime/connection/provider'
import { useSelectedRuntime } from '../../../runtime/connection/selector'

const selectReviewCommentsRuntime = (runtime: Runtime) => ({
  connected: runtime.connected,
  callEffect: runtime.callEffect,
})
import { useAction } from '../../../ui/controls/use-action'
import { Action } from '../../../ui/controls/action'
import { Sheet } from '../../../ui/layout/sheet'
import { Icon } from '../../../ui/controls/icon'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'

/** Review comments left on the computer that the agent has not received yet. */
export function ReviewComments({
  task,
  linkedAgentSubthread,
}: {
  task: Task
  linkedAgentSubthread?: Task
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()

  const { connected, callEffect } = useSelectedRuntime(runtimeProvider, selectReviewCommentsRuntime)
  const { act, busy, error } = useAction()
  const [open, setOpen] = useApplicationState(false)
  const primaryPending = pendingReviewComments(task)
  const sourceTask =
    primaryPending.length > 0 || !linkedAgentSubthread ? task : linkedAgentSubthread
  const pending = primaryPending.length > 0 ? primaryPending : pendingReviewComments(sourceTask)
  if (!pending.length) return null
  const send = () =>
    act(() =>
      callEffect(
        '/api/tasks/message',
        { id: task.id, messageId: randomUUID(), text: reviewCommentsPrompt(pending.length) },
        responses.ok,
      ),
    )
  const label =
    pending.length === 1
      ? uiText('1 review comment ready')
      : uiText('{value0} review comments ready', { value0: pending.length })
  return (
    <View style={{ paddingHorizontal: 16 }}>
      <Pressable
        testID="Review comments"
        accessibilityRole="button"
        accessibilityLabel={uiText('{value0}. Opens the list to send or remove them.', {
          value0: label,
        })}
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          opacity: pressed ? 0.55 : 1,
        })}
      >
        <Icon name="chat" size={15} color={colors.muted} />
        <Text style={[styles.muted, { flex: 1 }]}>{label}</Text>
        <Icon name="next" size={12} color={colors.muted} />
      </Pressable>
      {open && (
        <Sheet title={uiText('Review comments')} onClose={() => setOpen(false)} busy={busy}>
          <Text style={styles.muted}>
            <InterfaceText>
              {'These reach the agent with your next message, or send them now.'}
            </InterfaceText>
          </Text>
          <Action label={uiText('Send to agent')} disabled={!connected || busy} onPress={send} />
          {pending.map((comment) => (
            <View key={comment.id} style={[styles.card, { gap: 6 }]}>
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {comment.file ?? uiText('File')}
                {comment.diffComment ? `:${comment.diffComment.start}` : ''}
              </Text>
              <Text style={styles.text}>{comment.diffComment?.body ?? comment.text}</Text>
              <Action
                destructive
                secondary
                label={uiText('Remove')}
                disabled={!connected || busy}
                onPress={() =>
                  act(() =>
                    callEffect(
                      '/api/tasks/feedback/remove',
                      { id: sourceTask.id, messageId: comment.id },
                      responses.ok,
                    ),
                  )
                }
              />
            </View>
          ))}
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
        </Sheet>
      )}
    </View>
  )
}
