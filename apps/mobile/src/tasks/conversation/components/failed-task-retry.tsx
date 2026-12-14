import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import type { Task } from '@dovo/protocol'
import { responses, taskFailureVersion } from '@dovo/protocol'
import { useCallback } from 'react'
import { View } from 'react-native'
import * as runtimeProvider from '../../../runtime/connection/provider'
import type { Runtime } from '../../../runtime/connection/context'
import { sameRuntimeSlice, useSelectedRuntime } from '../../../runtime/connection/selector'

import { useAction } from '../../../ui/controls/use-action'
import { Action } from '../../../ui/controls/action'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'

export function FailedTaskRetry({ task }: { task: Task }) {
  const uiText = useInterfaceText()

  const { activeId, connected, callEffect, hasActiveRun } = useSelectedRuntime(
    runtimeProvider,
    useCallback(
      (runtime: Runtime) => ({
        activeId: runtime.activeId,
        connected: runtime.connected,
        callEffect: runtime.callEffect,
        hasActiveRun: !!runtime.snapshot?.runs.some((run) => run.taskIds.includes(task.id)),
      }),
      [task.id],
    ),
    sameRuntimeSlice,
  )
  const { busy, error, act } = useAction(
    task.status === 'failed'
      ? JSON.stringify([activeId, task.id, taskFailureVersion(task)])
      : undefined,
  )
  const { styles } = useTheme()
  return (
    <View style={{ gap: 8 }}>
      {!!task.error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {task.error}
        </Text>
      )}
      {task.status === 'failed' && !task.archived && !task.archivedAt && !task.restartRecovery && (
        <>
          <Action
            secondary
            label={busy ? uiText('Retrying…') : uiText('Retry')}
            disabled={!connected || busy || !!task.activeRunId || hasActiveRun}
            onPress={() =>
              act(() => callEffect('/api/tasks/retry-failed', { id: task.id }, responses.ok))
            }
          />
          <Text style={styles.muted}>
            <InterfaceText>
              {'Continue with the current files. Queued messages stay paused.'}
            </InterfaceText>
          </Text>
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  )
}
