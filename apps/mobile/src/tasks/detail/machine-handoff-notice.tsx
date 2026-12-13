import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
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
import { useRuntime } from '../../runtime/connection/provider'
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

  const runtime = useRuntime()
  const { navigate } = useNavigation()
  const { styles, colors } = useTheme()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  // The handoff ID is the transfer job ID; it also survives later copies of this thread.
  const jobs = runtime.snapshot?.projectTransfers
  const job = findMachineHandoffJob(handoff, taskId, jobs)
  const task = runtime.snapshot?.workspace.tasks.find((item) => item.id === taskId)
  const draftSummary = handoff.state === 'staged' ? undefined : preservedDraftSummary(task)
  const target = runtime.overviews.find(
    (entry) =>
      (entry.profile.connection.runtimeId ?? entry.snapshot?.runtimeId) === handoff.targetRuntimeId,
  )
  const name = job?.targetName ?? target?.profile.name ?? 'another computer'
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
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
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
        {status.canOpen && targetTaskId && !target && (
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
          disabled={busy || !target}
          onPress={() => {
            if (target) navigate('tasks', targetTaskId, target.profile.id)
          }}
        />
      )}
      {status.canRetry && job && (
        <Action
          secondary
          label={uiText('Retry move')}
          disabled={busy || !runtime.connected}
          onPress={() =>
            void act(() =>
              runtime.call(
                '/api/scm/project-transfer/retry',
                { id: job.id },
                projectTransferSchema,
              ),
            )
          }
        />
      )}
      {status.canCancel && job && (
        <Action
          secondary
          label={uiText('Cancel move')}
          disabled={busy || !runtime.connected}
          onPress={() =>
            void act(() =>
              runtime.call(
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
