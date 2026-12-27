import { useState } from 'react'
import { resumeParentResponseSchema, type Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { mobileWorkflow } from '../../runtime/state/native-effect'
import { useAction } from '../../ui/controls/use-action'
import { childAccessLabel } from './agent-rows'
import { ThreadNotice, type ThreadNoticeAction } from './thread-notice'

type PromoteRun = Parameters<ReturnType<typeof useAction>['act']>[0]

/**
 * The one place that names a thread's parent. It opens the parent, offers "Resume" when a child
 * finished and the parent is idle or paused with unread results, and can promote the child.
 */
export function DelegationRelationBar({
  task,
  link,
  promote,
  onOpenParent,
}: {
  task: Task
  /** The saved parent link. `title` is missing while this computer does not list the parent. */
  link?: { id: string; title?: string; label?: string }
  promote?: { label: string; disabled: boolean; run: PromoteRun }
  onOpenParent: (parentId: string) => void
}) {
  const uiText = useInterfaceText()
  const { act, busy, error } = useAction()
  const [resumedNotice, setResumedNotice] = useState(false)

  const parentId = task.delegation?.parentTaskId
  const { parent, agents, connected, callEffect, parentChildResumeSupported } = useSelectedRuntime(
    runtimeProvider,
    (runtime: Runtime) => ({
      parent: parentId
        ? runtime.snapshot?.workspace.tasks.find((item) => item.id === parentId)
        : undefined,
      agents: runtime.snapshot?.workspace.agents,
      connected: runtime.connected,
      callEffect: runtime.callEffect,
      parentChildResumeSupported: runtime.snapshot?.parentChildResumeSupported === true,
    }),
  )

  const unreadInbox = task.subagentInbox?.length ?? 0
  const showChildBar = Boolean(parentId && parent && !parent.archivedAt)
  const showParentInboxBar = !showChildBar && task.status !== 'running' && unreadInbox > 0

  if (!showChildBar && !showParentInboxBar && !link) return null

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

  const resume: ThreadNoticeAction[] = canResume
    ? [
        {
          label: resumedNotice ? uiText('Working') : uiText('Resume'),
          disabled: busy || resumedNotice,
          onPress: () =>
            act(() =>
              mobileWorkflow(function* () {
                yield* callEffect(
                  '/api/tasks/resume-parent',
                  { taskId: task.id },
                  resumeParentResponseSchema,
                )
                setResumedNotice(true)
              }),
            ),
        },
      ]
    : []
  const delegator = showChildBar ? parent : undefined
  const access = delegator ? childAccessLabel(task, agents ?? []) : undefined
  const parentTitle = delegator ? delegator.title || delegator.id : (link?.title ?? link?.id)
  const openId = delegator?.id ?? (link?.title ? link.id : undefined)
  const state = delegator
    ? delegator.status === 'running'
      ? uiText('Working')
      : delegator.queuePaused
        ? uiText('Paused')
        : uiText('Ready')
    : undefined

  return (
    <>
      {parentTitle && (
        <ThreadNotice
          icon="stack"
          message={[
            uiText('Parent thread'),
            parentTitle,
            link?.label,
            state,
            access && `${uiText('Access')}: ${uiText(access)}`,
          ]
            .filter(Boolean)
            .join(' · ')}
          messageLines={2}
          messageAction={
            openId
              ? {
                  label: uiText('Open {value0}', { value0: parentTitle }),
                  onPress: () => onOpenParent(openId),
                }
              : undefined
          }
          actions={[
            ...(delegator ? resume : []),
            ...(link && promote
              ? [
                  {
                    label: promote.label,
                    disabled: busy || promote.disabled,
                    onPress: () => act(promote.run),
                  },
                ]
              : []),
          ]}
          error={showParentInboxBar ? undefined : error}
        />
      )}
      {showParentInboxBar && (
        <ThreadNotice
          icon="agents"
          message={`${uiText('Agents')} · ${unreadInbox} · ${
            task.queuePaused ? uiText('Paused') : uiText('Ready')
          }`}
          actions={resume}
          error={error}
        />
      )}
    </>
  )
}
