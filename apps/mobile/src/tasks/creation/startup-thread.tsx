import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  nextThreadDraft,
  defaultTaskProjectSelection,
  resolveTaskDefaults,
  taskMachineDraft,
  type Task,
} from '@dovo/protocol'
import { RuntimeScope, useRuntime } from '../../runtime/connection/provider'
import { isAwaitingWorkspace } from '../../runtime/connection/runtime-support'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { useTheme } from '../../ui/theme'
import { TaskDetail } from '../detail/task-detail'
import { drafts } from '../draft/runtime-drafts'
import { saveRuntimeDraft } from '../draft/use-draft'
import { runClientEffect } from '@dovo/client-runtime'
import { FolderPicker } from './folder-picker'
import { useNavigation } from '../../shell/navigation'
import { TemporaryTaskRuntime } from './temporary-task-runtime'

export function StartupThread({
  onCommit,
  onDraft,
  onBrowse,
  onNewThread,
  taskId,
  runtimeId: initialRuntimeId,
  initialProject,
  initialDraft,
}: {
  onDraft?: (runtimeId: string, taskId: string) => void
  onCommit: (runtimeId: string, taskId: string) => void
  onBrowse: () => void
  onNewThread: () => void
  taskId: string
  runtimeId: string
  initialProject?: string
  initialDraft?: string
}) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()

  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const { focused } = useNavigation()
  const lifecycle = useRef({ focused, generation: 0 })
  if (lifecycle.current.focused !== focused) {
    lifecycle.current = { focused, generation: lifecycle.current.generation + 1 }
  }
  const backgroundTask = useRef<object | null>(null)
  const backgroundDraft = useRef<{ taskId: string; attemptId: string; next: Task } | null>(null)
  const currentTask = useRef(taskId)
  const runtime = useRuntime()
  const [selection, setSelection] = useState<{ runtimeId: string; task: Task } | null>(() => {
    const task = runtime.overviews
      .find((entry) => entry.profile.id === initialRuntimeId)
      ?.snapshot?.workspace.tasks.find((item) => item.id === taskId)
    return task ? { runtimeId: initialRuntimeId, task } : null
  })
  const selected =
    runtime.overviews.find((entry) => entry.profile.id === initialRuntimeId) ??
    runtime.overviews.find((entry) => entry.connected && entry.profile.id === runtime.activeId) ??
    runtime.overviews.find((entry) => entry.connected)
  const runtimeId = selection?.runtimeId ?? selected?.profile.id ?? ''
  const entry = runtime.overviews.find((item) => item.profile.id === runtimeId)
  const matchedProject = initialProject
    ? entry?.snapshot?.workspace.repositories.find(
        (item) =>
          item.id === initialProject ||
          item.name.toLowerCase() === initialProject.toLowerCase() ||
          item.path === initialProject,
      )
    : undefined
  const repository =
    matchedProject ??
    entry?.snapshot?.workspace.repositories.find((item) => item.kind === 'scratch')
  const [id] = useState(() => taskId)
  const seededDraftRef = useRef(false)
  useEffect(() => {
    if (seededDraftRef.current || !initialDraft || !runtimeId) return
    seededDraftRef.current = true
    void saveRuntimeDraft(runtimeId, id, initialDraft).catch(() => {})
  }, [initialDraft, runtimeId, id])
  const task: Task | null =
    selection?.task ??
    (repository
      ? {
          ...resolveTaskDefaults(entry?.snapshot?.defaults, repository),
          ...(matchedProject ? {} : defaultTaskProjectSelection(entry?.snapshot, repository)),
          id,
          title: uiText('New thread'),
          repositoryId: repository.id,
          agentId: '',
          status: 'draft',
          createdAt: new Date().toISOString(),
          messages: [],
          files: [],
          draft: initialDraft ?? '',
          example: false,
        }
      : null)
  currentTask.current = task?.id ?? taskId
  if (!entry?.snapshot)
    return (
      <View style={styles.content}>
        <Text style={styles.title}>
          {(entry ? [entry] : runtime.overviews).some(isAwaitingWorkspace)
            ? uiText('Connecting to your computers.')
            : uiText('Connect a computer')}
        </Text>
        <Text style={styles.muted}>
          <InterfaceText>{'A computer needs to be online to start a thread.'}</InterfaceText>
        </Text>
        <Action label={uiText('Browse tasks')} secondary onPress={onBrowse} />
      </View>
    )
  return (
    <RuntimeScope runtimeId={runtimeId}>
      {task ? (
        <TemporaryTaskRuntime
          key={`${runtimeId}:${task.id}`}
          task={task}
          onCommit={(created) => {
            if (backgroundTask.current || !mounted.current || !lifecycle.current.focused)
              return false
            onCommit(runtimeId, created.id)
          }}
        >
          {(draft, temporary) => (
            <TaskDetail
              task={draft}
              onBack={onBrowse}
              startup={{
                temporary,
                onStartInBackground: (configuration, attemptId) => {
                  // A retry may observe an already resolved automatic project/model selection.
                  // Keep the choices captured before the first dispatch of this message.
                  if (
                    backgroundDraft.current?.taskId !== draft.id ||
                    backgroundDraft.current.attemptId !== attemptId
                  )
                    backgroundDraft.current = {
                      taskId: draft.id,
                      attemptId,
                      next: nextThreadDraft(configuration, randomUUID()),
                    }
                  const next = backgroundDraft.current.next
                  const token = {}
                  backgroundTask.current = token
                  const generation = lifecycle.current.generation
                  const active = () =>
                    mounted.current &&
                    lifecycle.current.focused &&
                    lifecycle.current.generation === generation &&
                    currentTask.current === draft.id &&
                    backgroundTask.current === token
                  return {
                    confirmed: () => {
                      if (!active()) return
                      currentTask.current = next.id
                      setSelection({ runtimeId, task: next })
                      onDraft?.(runtimeId, next.id)
                    },
                    settled: () => {
                      if (backgroundTask.current === token) backgroundTask.current = null
                    },
                  }
                },
                onNewThread,
                onSelectRemote: async (
                  targetId,
                  target,
                  text,
                  autoProject,
                  autoProjectExecution,
                ) => {
                  const destination = runtime.overviews.find((item) => item.profile.id === targetId)
                  if (!destination?.snapshot)
                    throw new Error('This computer has no saved workspace.')
                  const next = taskMachineDraft(
                    { ...draft, draft: text, autoProject, autoProjectExecution },
                    target,
                    destination.snapshot?.defaults,
                    entry.snapshot?.workspace.agents,
                  )
                  await saveRuntimeDraft(targetId, next.id, text)
                  await runClientEffect(drafts.flushEffect())
                  setSelection({ runtimeId: targetId, task: next })
                  onDraft?.(targetId, next.id)
                },
              }}
            />
          )}
        </TemporaryTaskRuntime>
      ) : (
        <View style={styles.content}>
          <Text style={styles.title}>
            <InterfaceText>{'Choose a folder'}</InterfaceText>
          </Text>
          <FolderPicker
            allowOffline
            repositories={entry.snapshot.workspace.repositories}
            value=""
            onChange={async (_id, target, targetId) => {
              const destination = runtime.overviews.find((item) => item.profile.id === targetId)
              let carriedDraft = ''
              if (targetId !== runtimeId) {
                try {
                  const existing = await runClientEffect(
                    drafts.readRecordEffect(`dovo.draft.${encodeURIComponent(runtimeId)}.${id}`),
                  )
                  if (existing?.text) {
                    carriedDraft = existing.text
                    await saveRuntimeDraft(targetId, id, existing.text)
                  }
                } catch {
                  // Keep folder selection working even if local draft lookup fails.
                }
              }
              setSelection({
                runtimeId: targetId,
                task: {
                  ...resolveTaskDefaults(destination?.snapshot?.defaults, target),
                  id,
                  title: uiText('New thread'),
                  repositoryId: target.id,
                  agentId: '',
                  status: 'draft',
                  createdAt: new Date().toISOString(),
                  messages: [],
                  files: [],
                  draft: carriedDraft,
                  example: false,
                },
              })
            }}
          />
          <Action label={uiText('Browse tasks')} secondary onPress={onBrowse} />
        </View>
      )}
    </RuntimeScope>
  )
}
