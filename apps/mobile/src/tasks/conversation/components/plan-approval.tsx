import { useMemo, useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { randomUUID } from 'expo-crypto'
import {
  buildPlanImplementationPrompt,
  latestPlanMarkdown,
  parsePlanSteps,
  planAwaitingApproval,
  responses,
  type PlanStepEdit,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../../../runtime/connection/provider'
import type { Runtime } from '../../../runtime/connection/provider'
import { useSelectedRuntime } from '../../../runtime/connection/selector'

const selectPlanApprovalRuntime = (runtime: Runtime) => ({
  connected: runtime.connected,
  callEffect: runtime.callEffect,
})
import { useAction } from '../../../ui/controls/use-action'
import { Action } from '../../../ui/controls/action'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'

/** Interactive plan approval: tap a step to strike it, long-press to add a note, then implement. */
export function PlanApproval({ task, embedded = false }: { task: Task; embedded?: boolean }) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const { connected, callEffect } = useSelectedRuntime(runtimeProvider, selectPlanApprovalRuntime)
  const { act, busy, error } = useAction()
  const [edits, setEdits] = useState<Record<number, PlanStepEdit>>({})
  const [noteStep, setNoteStep] = useState<number | null>(null)
  const planSource = planAwaitingApproval(task) ? task : undefined

  const steps = useMemo(() => {
    const md = latestPlanMarkdown(planSource?.messages ?? task.messages)
    return md ? parsePlanSteps(md) : []
  }, [planSource?.messages, task.messages])

  if (!planSource) return null

  const editCount = Object.values(edits).filter((e) => e.skip || e.note?.trim()).length

  return (
    <View
      style={
        embedded
          ? { gap: 8 }
          : {
              marginHorizontal: 16,
              marginBottom: 6,
              padding: 10,
              borderRadius: 12,
              backgroundColor: colors.surface,
              borderWidth: highContrast ? 1 : 0,
              borderColor: colors.border,
              gap: 8,
            }
      }
    >
      {steps.length > 0 && (
        <View style={{ gap: 6 }}>
          {steps.map((step) => {
            const edit = edits[step.index]
            const skipped = !!edit?.skip
            return (
              <View key={step.index} style={{ gap: 4 }}>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: !skipped }}
                  accessibilityActions={[{ name: 'addNote', label: uiText('Note for this step…') }]}
                  onAccessibilityAction={(event) => {
                    if (event.nativeEvent.actionName === 'addNote') setNoteStep(step.index)
                  }}
                  onPress={() =>
                    setEdits((prev) => ({
                      ...prev,
                      [step.index]: { ...prev[step.index], skip: !prev[step.index]?.skip },
                    }))
                  }
                  onLongPress={() =>
                    setNoteStep((curr) => (curr === step.index ? null : step.index))
                  }
                  style={{ flexDirection: 'row', gap: 6, alignItems: 'center', minHeight: 44 }}
                >
                  <Text style={styles.muted}>{`${step.index}.`}</Text>
                  <Text
                    style={[
                      styles.text,
                      {
                        flex: 1,
                        textDecorationLine: skipped ? 'line-through' : 'none',
                        opacity: skipped ? 0.5 : 1,
                      },
                    ]}
                  >
                    {step.text}
                  </Text>
                </Pressable>
                {(noteStep === step.index || !!edit?.note) && !skipped && (
                  <TextInput
                    value={edit?.note ?? ''}
                    onChangeText={(text) =>
                      setEdits((prev) => ({
                        ...prev,
                        [step.index]: { ...prev[step.index], note: text, skip: false },
                      }))
                    }
                    accessibilityLabel={uiText('Note for this step…')}
                    placeholder={uiText('Note for this step…')}
                    placeholderTextColor={colors.muted}
                    style={{
                      marginLeft: 18,
                      paddingHorizontal: 8,
                      paddingVertical: 5,
                      borderRadius: 8,
                      borderWidth: 0.5,
                      borderColor: colors.border,
                      color: colors.text,
                      fontSize: 13,
                    }}
                  />
                )}
              </View>
            )
          })}
        </View>
      )}
      <Action
        label={editCount > 0 ? uiText('Implement with edits') : uiText('Implement plan')}
        disabled={!connected || busy}
        onPress={() =>
          act(() =>
            callEffect(
              '/api/tasks/message',
              {
                id: task.id,
                messageId: randomUUID(),
                text: buildPlanImplementationPrompt(steps, edits),
              },
              responses.ok,
            ),
          )
        }
      />
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  )
}
