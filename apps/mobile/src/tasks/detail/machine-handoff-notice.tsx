import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { View } from 'react-native'
import { designTokens } from '@dovo/design'
import { Schema } from 'effect'
import {
  findMachineHandoffJob,
  machineHandoffStatus,
  preservedDraftSummary,
  projectTransferActive,
  projectTransferLabel,
  projectTransferSchema,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { useNavigation } from '../../shell/navigation'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { useTheme } from '../../ui/theme'

/**
 * Replaces the message input while a thread moves, or after it moved, to another computer.
 * The source stays read-only, so two computers never run the same thread.
 */
export function MachineHandoffNotice({
  handoff,
  taskId,
}: {
  handoff: NonNullable<Task['machineHandoff']>
  taskId: string
}) {
  const uiText = useInterfaceText()

  const { connected, call, job, draftSummary, targetProfileId, targetProfileName } =
    useSelectedRuntime(runtimeProvider, (runtime) => {
      const foundJob = findMachineHandoffJob(handoff, taskId, runtime.snapshot?.projectTransfers)
      const task =
        handoff.state === 'staged'
          ? undefined
          : runtime.snapshot?.workspace.tasks.find((item) => item.id === taskId)
      const foundTarget = runtime.overviews.find(
        (entry) =>
          (entry.profile.connection.runtimeId ?? entry.snapshot?.runtimeId) ===
          handoff.targetRuntimeId,
      )
      return {
        connected: runtime.connected,
        call: runtime.call,
        job: foundJob,
        draftSummary: handoff.state === 'staged' ? undefined : preservedDraftSummary(task),
        targetProfileId: foundTarget?.profile.id,
        targetProfileName: foundTarget?.profile.name,
      }
    })
  const { navigate } = useNavigation()
  const { styles, colors, highContrast } = useTheme()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const name = job?.targetName ?? targetProfileName ?? 'another computer'
  const targetTaskId = handoff.targetTaskId ?? job?.targetTaskId
  const status = machineHandoffStatus(handoff, job, name)
  const act = async (action: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }
  return (
    <View
      style={{
        gap: 8,
        margin: 12,
        padding: 12,
        borderRadius: designTokens.radius.card,
        borderWidth: highContrast ? 1 : 0,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{status.title}</Text>
        <Text style={styles.muted}>{status.detail}</Text>
        {draftSummary && <Text style={styles.muted}>{draftSummary}</Text>}
        {job && handoff.state !== 'staged' && job.state !== 'completed' && (
          <Text
            style={job.state === 'failed' ? styles.error : styles.muted}
            accessibilityLabel={
              projectTransferActive(job) && job.totalBytes
                ? `${projectTransferLabel(job)}, ${Math.floor((job.bytes / job.totalBytes) * 100)}%`
                : undefined
            }
          >
            {projectTransferLabel(job)}
          </Text>
        )}
        {status.canOpen && targetTaskId && !targetProfileId && (
          <Text style={styles.muted}>
            <InterfaceText values={{ value0: name }}>
              {'Pair {value0} to open this thread.'}
            </InterfaceText>
          </Text>
        )}
      </View>
      {status.canOpen && targetTaskId && (
        <Action
          secondary
          label={uiText('Open on {value0}', { value0: name })}
          disabled={busy || !targetProfileId}
          onPress={() => {
            if (targetProfileId) navigate('tasks', targetTaskId, targetProfileId)
          }}
        />
      )}
      {status.canRetry && job && (
        <Action
          secondary
          label={uiText('Retry move')}
          disabled={busy || !connected}
          onPress={() =>
            void act(() =>
              call('/api/scm/project-transfer/retry', { id: job.id }, projectTransferSchema),
            )
          }
        />
      )}
      {status.canCancel && job && (
        <Action
          secondary
          label={uiText('Cancel move')}
          disabled={busy || !connected}
          onPress={() =>
            void act(() =>
              call(
                '/api/scm/project-transfer/cancel',
                { id: job.id },
                Schema.Struct({ ok: Schema.Boolean }),
              ),
            )
          }
        />
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  )
}
