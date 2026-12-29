import { Schema } from 'effect'
import type { ComponentProps } from 'react'
import { View } from 'react-native'
import { runClientEffect } from '@dovo/client-runtime'
import {
  RuntimeRequestError,
  canChangeTaskCheckout,
  resolveTaskAgent,
  taskMachineDraft,
  taskMachineDraftState,
  taskSchema,
  type Task,
  type Repository,
} from '@dovo/protocol'
import {
  computerCandidate,
  recheckSelectedComputerBeforeSend,
  suggestedBuildTools,
} from './computer-eligibility'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useRuntime } from '../../runtime/connection/provider'
import { useRuntimeLiveRef } from '../../runtime/connection/selector'
import { useNavigation } from '../../shell/navigation'
import { FolderPicker } from './folder-picker'
import { drafts } from '../draft/runtime-drafts'
import { saveRuntimeDraft } from '../draft/use-draft'

export function TaskMachineSelector({
  task,
  text,
  readText,
  disabled,
  onMoving,
  onProjectChange,
  onAuto,
  onSelectRemote,
  renderControls,
  openServersRef,
  present,
}: {
  task: Task
  text: string
  readText?: () => Promise<string>
  disabled: boolean
  renderControls?: ComponentProps<typeof FolderPicker>['renderControls']
  openServersRef?: ComponentProps<typeof FolderPicker>['openServersRef']
  present?: ComponentProps<typeof FolderPicker>['present']
  onMoving: (moving: boolean) => void
  onAuto: () => Promise<void>
  onProjectChange: (repository: Repository, preserveAuto?: boolean) => Promise<void>
  onSelectRemote?: (
    runtimeId: string,
    repository: Repository,
    text: string,
    autoProject?: boolean,
    autoProjectExecution?: Task['autoProjectExecution'],
  ) => Promise<void>
}) {
  const runtime = useRuntime()
  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const { navigate } = useNavigation()
  const agent = resolveTaskAgent(task, runtime.snapshot?.workspace.agents ?? [])
  const requirements = {
    requiredProvider: agent?.provider,
    requireWriteAccess: !!agent && agent.permission !== 'read-only',
    requiredTools: suggestedBuildTools(text),
  }
  const repository = runtime.snapshot?.workspace.repositories.find(
    (repo) => repo.id === task.repositoryId,
  )
  return (
    <View style={{ gap: 4, width: '100%' }}>
      <FolderPicker
        requirements={requirements}
        allowOffline={!!onSelectRemote}
        stacked
        renderControls={renderControls}
        openServersRef={openServersRef}
        present={present}
        autoProject={task.autoProject}
        onAuto={runtime.snapshot?.autoProjectSelectionEnabled === true ? onAuto : undefined}
        value={task.repositoryId}
        repositories={runtime.snapshot?.workspace.repositories ?? []}
        disabled={
          disabled ||
          !canChangeTaskCheckout(task) ||
          !!task.archivedAt ||
          !!task.draftAttachments?.length ||
          !!task.pullRequest ||
          !!task.workItem
        }
        onMoving={onMoving}
        onChange={async (_id, target, runtimeId, preserveAuto) => {
          if (runtimeId === runtime.activeId) {
            await onProjectChange(target, preserveAuto)
            return
          }
          const currentText = readText ? await readText() : text
          if (onSelectRemote) {
            await onSelectRemote(
              runtimeId,
              target,
              currentText,
              preserveAuto ? task.autoProject : undefined,
              preserveAuto ? task.autoProjectExecution : undefined,
            )
            return
          }
          const live = runtimeRef.current
          const destination = live.overviews.find((entry) => entry.profile.id === runtimeId)
          const origin = live.profile
          if (!origin || !repository)
            throw new Error('This computer or project is unavailable. Your draft stays here.')
          const destinationRepos = destination?.snapshot?.workspace.repositories ?? []
          const matchingProject = destinationRepos.find(
            (item) =>
              item.id === target.id ||
              (!!target.gitIdentity && item.gitIdentity === target.gitIdentity),
          )
          const check = recheckSelectedComputerBeforeSend(
            runtimeId,
            destination ? [computerCandidate(destination, matchingProject)] : [],
            {
              projectName: target.name,
              requireProject: target.kind !== 'scratch',
              requiredProvider: requirements.requiredProvider,
              requireWriteAccess: requirements.requireWriteAccess,
            },
          )
          if (!check.ok) throw new Error(check.diagnosis.message)
          if (!destination) {
            throw new Error('Selected computer is no longer available. Your draft stays here.')
          }
          if (
            live.snapshot?.checkedDraftMoveSupported !== true ||
            destination.snapshot?.checkedDraftMoveSupported !== true
          )
            throw new Error(
              'Update Dovo on both computers before moving drafts. The source draft has been preserved.',
            )
          const originTask =
            live.snapshot.workspace.tasks?.find((item) => item.id === task.id) ?? task
          const next = taskMachineDraft(
            {
              ...originTask,
              draft: currentText,
              autoProject: preserveAuto ? originTask.autoProject : undefined,
            },
            target,
            destination.snapshot?.defaults,
            live.snapshot?.workspace.agents,
          )
          await live.readRuntime(
            destination.profile,
            '/api/tasks/draft-receive',
            { task: next, gitIdentity: target.gitIdentity ?? '', projectKind: target.kind },
            taskSchema,
          )
          await saveRuntimeDraft(runtimeId, task.id, currentText)
          await runClientEffect(drafts.flushEffect())
          const markMoved = (sourceTask: Task) =>
            live.readRuntime(
              origin,
              '/api/tasks/draft-moved',
              {
                id: sourceTask.id,
                repositoryId: sourceTask.repositoryId,
                draft: sourceTask.draft,
                expected: taskMachineDraftState(sourceTask),
                gitIdentity: repository.gitIdentity ?? '',
                projectKind: repository.kind,
              },
              Schema.Struct({ ok: Schema.Boolean }),
            )
          try {
            await markMoved(originTask)
          } catch (cause) {
            // If draft sync updated the origin draft text while the user had text in the composer,
            // refresh once and retry if the thread is still an unsent draft in the same repository.
            if (!(cause instanceof RuntimeRequestError) || cause.status !== 409) throw cause
            await live.refreshRuntime(origin)
            const freshOrigin = runtimeRef.current.snapshot?.workspace.tasks?.find(
              (item) => item.id === task.id,
            )
            if (
              !freshOrigin ||
              freshOrigin.repositoryId !== originTask.repositoryId ||
              !!freshOrigin.draftAttachments?.length ||
              !canChangeTaskCheckout(freshOrigin)
            )
              throw cause
            await markMoved(freshOrigin)
          }
          await live.refreshRuntime(destination.profile)
          navigate('tasks', task.id, runtimeId)
          void live.refreshRuntime(origin).catch((error: unknown) => {
            console.error('Could not refresh the source server after moving the draft', error)
          })
        }}
      />
    </View>
  )
}
