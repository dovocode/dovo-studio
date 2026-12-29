import { useInterfaceText } from '@dovo/studio-core/interface-language'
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
import { resolveHandoffDestination } from '../../runtime/connection/forgotten-computers'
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

  const { connected, call, job, draftSummary, destination } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => {
      const foundJob = findMachineHandoffJob(handoff, taskId, runtime.snapshot?.projectTransfers)
      const task =
        handoff.state === 'staged'
          ? undefined
          : runtime.snapshot?.workspace.tasks.find((item) => item.id === taskId)
      const resolvedDestination = resolveHandoffDestination(
        handoff,
        runtime.overviews,
        runtime.forgottenComputers ?? [],
        foundJob?.targetName,
      )
      return {
        connected: runtime.connected,
        call: runtime.call,
        job: foundJob,
        draftSummary: handoff.state === 'staged' ? undefined : preservedDraftSummary(task),
        destination: resolvedDestination,
      }
    },
  )
  const { navigate } = useNavigation()
  const { styles, colors, highContrast } = useTheme()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const name =
    destination.status === 'paired' ? destination.name : (job?.targetName ?? destination.name)
  const targetTaskId = handoff.targetTaskId ?? job?.targetTaskId
  const targetProfileId = destination.status === 'paired' ? destination.profileId : undefined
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
        {status.canOpen && targetTaskId && destination.status === 'removed' && (
          <Text style={styles.muted}>
            {destination.wasForgotten
              ? uiText(
                  '{value0} was removed from this phone. Local thread history stays readable. Pair it again to reopen.',
                  { value0: name },
                )
              : uiText('Pair {value0} to open this thread.', { value0: name })}
          </Text>
        )}
      </View>
      {status.canOpen && targetTaskId && targetProfileId && (
        <Action
          secondary
          label={uiText('Open on {value0}', { value0: name })}
          disabled={busy}
          onPress={() => {
            navigate('tasks', targetTaskId, targetProfileId)
          }}
        />
      )}
      {status.canOpen && destination.status === 'removed' && (
        <Action
          secondary
          label={uiText('Pair computer')}
          disabled={busy}
          onPress={() => {
            navigate('settings')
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
