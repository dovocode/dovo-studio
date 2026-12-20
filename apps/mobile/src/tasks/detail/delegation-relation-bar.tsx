import { useState } from 'react'
import { View } from 'react-native'
import { resumeParentResponseSchema, type Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { mobileWorkflow } from '../../runtime/state/native-effect'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { useAction } from '../../ui/controls/use-action'
import { useTheme } from '../../ui/theme'

/**
 * Surfaces delegated parent↔child relationships on mobile and provides a one-tap
 * "Resume" action when a child finished and the parent is idle or paused with unread results.
 */
export function DelegationRelationBar({
  task,
  onOpenParent,
}: {
  task: Task
  onOpenParent: (parentId: string) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { act, busy, error } = useAction()
  const [resumedNotice, setResumedNotice] = useState(false)

  const parentId = task.delegation?.parentTaskId
  const { parent, connected, callEffect, parentChildResumeSupported } = useSelectedRuntime(
    runtimeProvider,
    (runtime: Runtime) => ({
      parent: parentId
        ? runtime.snapshot?.workspace.tasks.find((item) => item.id === parentId)
        : undefined,
      connected: runtime.connected,
      callEffect: runtime.callEffect,
      parentChildResumeSupported: runtime.snapshot?.parentChildResumeSupported === true,
    }),
  )

  const unreadInbox = task.subagentInbox?.length ?? 0
  const showChildBar = Boolean(parentId && parent && !parent.archivedAt)
  const showParentInboxBar = !showChildBar && task.status !== 'running' && unreadInbox > 0

  if (!showChildBar && !showParentInboxBar) return null

  const childFinished = task.status !== 'running' && task.status !== 'draft'
  const parentIdle = parent ? parent.status !== 'running' : false
  const canResume =
    connected &&
    parentChildResumeSupported &&
    (showParentInboxBar ||
      (showChildBar &&
        childFinished &&
        parentIdle &&
        (Boolean(parent?.queuePaused) ||
          (parent?.subagentInbox?.length ?? 0) > 0 ||
          task.delegation?.completion === 'pending' ||
          task.delegation?.completion === 'queued')))

  const summary =
    showChildBar && parent
      ? `${parent.title || parent.id} · ${
          parent.status === 'running'
            ? uiText('Working')
            : parent.queuePaused
              ? uiText('Paused')
              : uiText('Ready')
        }`
      : `${unreadInbox} · ${task.queuePaused ? uiText('Paused') : uiText('Ready')}`

  return (
    <View
      style={{
        marginHorizontal: 16,
        marginBottom: 8,
        padding: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={[styles.muted, { fontSize: 11 }]}>{uiText('Parent thread')}</Text>
          <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
            {summary}
          </Text>
        </View>
        {showChildBar && parent && (
          <Action
            compact
            secondary
            label={uiText('Open')}
            onPress={() => onOpenParent(parent.id)}
          />
        )}
        {canResume && (
          <Action
            compact
            disabled={busy}
            label={resumedNotice ? uiText('Working') : uiText('Resume')}
            onPress={() =>
              act(() =>
                mobileWorkflow(function* () {
                  yield* callEffect(
                    '/api/tasks/resume-parent',
                    { taskId: task.id },
                    resumeParentResponseSchema,
                  )
                  setResumedNotice(true)
                }),
              )
            }
          />
        )}
      </View>
      {error ? <Text style={[styles.error, { fontSize: 12 }]}>{error}</Text> : null}
    </View>
  )
}
