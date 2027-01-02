import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Effect, Schema } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import {
  captainResultSchema,
  confirmedThreadStart,
  decode,
  runtimeComputerName,
  sameRuntimeConnection,
  taskSchema,
  threadStartMessage,
  type CaptainStartIntent,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useRuntime } from '../../runtime/connection/provider'
import { RuntimeValueScope } from '../../runtime/connection/selector'
import { resolveFirstReplyStatus, type FirstReplyStatus } from './first-reply-status'

export type FirstReplyStatusContextValue = {
  readonly status: FirstReplyStatus | null
  readonly refreshing: boolean
  readonly refreshConversation: () => Promise<void>
}

const FirstReplyStatusContext = createContext<FirstReplyStatusContextValue | null>(null)

export function useTemporaryFirstReplyStatus(): FirstReplyStatusContextValue | null {
  return useContext(FirstReplyStatusContext)
}

const taskPatch = Schema.Struct({
  collection: Schema.Literal('tasks'),
  id: Schema.String,
  changes: Schema.Record(
    Schema.String,
    Schema.Struct({ before: Schema.Unknown, after: Schema.Unknown }),
  ),
})
const revision = Schema.Struct({ revision: Schema.Number })

/** Configure a blank composer locally; create its task before the first send or attachment.
 * Runtimes with `threadStartSupported` create it with the first message in one request. */
export function TemporaryTaskRuntime({
  task,
  onCommit,
  children,
}: {
  task: Task
  onCommit: (task: Task) => void | false
  children: (task: Task, temporary: boolean) => ReactNode
}) {
  const runtime = useRuntime()
  const committedCallback = useRef(onCommit)
  committedCallback.current = onCommit
  const [draft, setDraft] = useState(task)
  const [startPhase, setStartPhase] = useState<{
    postInFlight: boolean
    acceptedByComputer: boolean
  }>({ postInFlight: false, acceptedByComputer: false })
  const [refreshingConversation, setRefreshingConversation] = useState(false)
  const current = useRef(draft)
  const creation = useRef<Promise<unknown> | null>(null)
  const hostedTask = runtime.snapshot?.workspace.tasks.find((item) => item.id === task.id)
  const [temporary, setTemporary] = useState(!hostedTask)
  const committed = useRef(!temporary)
  const notified = useRef(false)
  const threadStart = useRef(false)
  threadStart.current = runtime.snapshot?.threadStartSupported === true
  const hosted = useRef(false)
  hosted.current = !!hostedTask
  // A retry of the same message must carry the same draft, even after the composer cleared it.
  const starts = useRef(new Map<string, Task>())
  // Other thread actions wait for an in-flight start rather than creating the thread twice.
  const starting = useRef<Promise<unknown> | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const commitStart = useCallback((created: Task) => {
    if (committed.current) return
    committed.current = true
    current.current = created
    if (mounted.current) {
      setDraft(created)
      setTemporary(false)
      notified.current = committedCallback.current(created) !== false
    }
  }, [])
  useEffect(() => {
    if (committed.current) return
    const created = confirmedThreadStart(hostedTask, starts.current)
    if (created) commitStart(created)
  }, [hostedTask, commitStart])
  const { readEffect: rootRead, callEffect: rootCall } = runtime
  const requestEffect = useCallback<typeof runtime.readEffect>(
    (path, input, schema, method, options) =>
      Effect.tryPromise({
        try: async () => {
          if (!committed.current && path === '/api/workspace' && method === 'PATCH') {
            const patch = decode(taskPatch, input)
            if (patch.id !== task.id) throw new Error('Cannot update another temporary thread.')
            const fields = Object.fromEntries(
              Object.entries(patch.changes).map(([field, value]) => [
                field,
                value.after === null ? undefined : value.after,
              ]),
            )
            const updated = decode(taskSchema, { ...current.current, ...fields })
            current.current = updated
            setDraft(updated)
            return decode(schema, { revision: 0 })
          }
          const needsTask =
            (path.startsWith('/api/tasks/') &&
              path !== '/api/tasks/title' &&
              path !== '/api/tasks/waiting' &&
              path !== '/api/tasks/queue-templates/list' &&
              path !== '/api/tasks/dictation/cleanup' &&
              path !== '/api/tasks/barriers/list' &&
              path !== '/api/tasks/completion-watch/list') ||
            path.startsWith('/api/attachments/')
          if (needsTask && !committed.current && starting.current)
            await starting.current.catch(() => undefined)
          if (
            !committed.current &&
            !creation.current &&
            threadStart.current &&
            path === '/api/tasks/message'
          ) {
            const id =
              input !== null && typeof input === 'object' && 'messageId' in input
                ? String(input.messageId)
                : ''
            const previous = starts.current.get(id)
            // A thread already on the runtime only starts here when retrying this same message.
            const start =
              previous || !hosted.current
                ? threadStartMessage(input, previous ?? current.current)
                : undefined
            if (start) {
              starts.current.set(id, start.createTask)
              if (mounted.current) {
                setStartPhase({ postInFlight: true, acceptedByComputer: false })
              }
              // A deferred send returns after durable local admission; the outbox then
              // projects the thread until a snapshot contains it.
              const sending = runClientEffect(rootCall(path, start, schema, method, options)).then(
                (result) => {
                  if (mounted.current) {
                    setStartPhase({ postInFlight: false, acceptedByComputer: true })
                  }
                  commitStart(start.createTask)
                  return result
                },
                (error: unknown) => {
                  if (mounted.current) {
                    setStartPhase((prev) => ({ ...prev, postInFlight: false }))
                  }
                  throw error
                },
              )
              starting.current = sending
              return await sending.finally(() => {
                if (starting.current === sending) starting.current = null
              })
            }
          }
          if (needsTask && !committed.current) {
            if (!creation.current)
              creation.current = runClientEffect(
                rootCall(
                  '/api/workspace',
                  { collection: 'tasks', id: task.id, create: current.current, changes: {} },
                  revision,
                  'PATCH',
                  options,
                ),
              ).catch((error: unknown) => {
                creation.current = null
                throw error
              })
            await creation.current
            committed.current = true
            if (mounted.current) setTemporary(false)
          }
          let requestInput: unknown = input
          if (
            path === '/api/tasks/message' &&
            input !== null &&
            typeof input === 'object' &&
            'captain' in input &&
            input.captain
          ) {
            // Early-committed drafts (for example after attachment upload) no longer carry
            // `createTask` on `/api/tasks/message`, so apply Captain mode before sending.
            const { captain, ...messageInput } = input as Record<string, unknown> & {
              captain?: CaptainStartIntent
            }
            requestInput = messageInput
            if (captain?.enabled && !current.current.captain?.enabled) {
              await runClientEffect(
                rootCall(
                  '/api/tasks/captain',
                  {
                    taskId: task.id,
                    enabled: true,
                    ...(captain.rules ? { rules: captain.rules } : {}),
                    ...(captain.wake ? { wake: captain.wake } : {}),
                    ...(captain.briefId ? { briefId: captain.briefId } : {}),
                    ...(captain.missionProgramId
                      ? { missionProgramId: captain.missionProgramId }
                      : {}),
                  },
                  captainResultSchema,
                  undefined,
                  options,
                ),
              )
            }
          }
          const result = await runClientEffect(
            (needsTask || committed.current ? rootCall : rootRead)(
              path,
              requestInput,
              schema,
              method,
              options,
            ),
          )
          // Background watcher reads must not finalize a draft after a failed first action.
          if (
            path !== '/api/tasks/waiting' &&
            path !== '/api/tasks/queue-templates/list' &&
            path !== '/api/tasks/barriers/list' &&
            path !== '/api/tasks/completion-watch/list' &&
            committed.current &&
            !notified.current &&
            mounted.current
          ) {
            notified.current = committedCallback.current(current.current) !== false
          }
          return result
        },
        catch: (error) => (error instanceof Error ? error : new Error(String(error))),
      }),
    [task.id, rootRead, rootCall, commitStart],
  )
  const request = useCallback<typeof runtime.read>(
    (...args) => runClientEffect(requestEffect(...args)),
    [requestEffect],
  )
  const { profile, readRuntimeEffect } = runtime
  const readOnComputer = useCallback<typeof readRuntimeEffect>(
    (owner, path, input, schema, method, options) => {
      // The picker addresses its computer explicitly so an upload survives navigation.
      // Its first draft guard needs the same saved thread as a scoped composer request.
      if (
        path === '/api/attachments/draft-guard' &&
        owner.id === profile?.id &&
        sameRuntimeConnection(owner.connection, profile.connection) &&
        input &&
        typeof input === 'object' &&
        'taskId' in input &&
        input.taskId === task.id
      )
        return requestEffect(path, input, schema, method, options)
      return readRuntimeEffect(owner, path, input, schema, method, options)
    },
    [profile, readRuntimeEffect, requestEffect, task.id],
  )
  const visibleTask = committed.current ? (hostedTask ?? draft) : draft
  const computerName = runtimeComputerName({
    profile: runtime.profile,
    snapshot: runtime.snapshot,
  })
  const visibleMessages = visibleTask.messages ?? []
  const firstReplyStatus = useMemo(
    () =>
      resolveFirstReplyStatus({
        computerName: computerName || runtime.profile?.name || 'your computer',
        hasPendingLocalPrompt: starts.current.size > 0,
        postInFlight: startPhase.postInFlight,
        acceptedByComputer: startPhase.acceptedByComputer,
        hasHostedSummary: Boolean(hostedTask),
        detailLoaded: visibleMessages.length > 0,
        messageCount: visibleMessages.length,
        hasAssistantReply: visibleMessages.some((message) => message.role === 'assistant'),
      }),
    [
      computerName,
      runtime.profile?.name,
      startPhase.postInFlight,
      startPhase.acceptedByComputer,
      hostedTask,
      visibleMessages,
    ],
  )
  // Refreshing missing conversation detail never resends /api/tasks/message (#8).
  const refreshConversation = useCallback(async () => {
    if (!runtime.profile || refreshingConversation) return
    setRefreshingConversation(true)
    try {
      await runtime.refreshRuntime?.(runtime.profile)
    } finally {
      if (mounted.current) setRefreshingConversation(false)
    }
  }, [runtime, refreshingConversation])
  const firstReplyContext = useMemo<FirstReplyStatusContextValue>(
    () => ({
      status: firstReplyStatus,
      refreshing: refreshingConversation,
      refreshConversation,
    }),
    [firstReplyStatus, refreshingConversation, refreshConversation],
  )
  const localAttachmentDraft = useCallback(
    (id: string) =>
      id === task.id &&
      !committed.current &&
      !hosted.current &&
      !starting.current &&
      !creation.current
        ? current.current
        : undefined,
    [task.id],
  )
  const snapshot = useMemo(
    () =>
      runtime.snapshot
        ? {
            ...runtime.snapshot,
            workspace: {
              ...runtime.snapshot.workspace,
              tasks: [
                visibleTask,
                ...runtime.snapshot.workspace.tasks.filter((item) => item.id !== task.id),
              ],
            },
          }
        : null,
    [runtime.snapshot, visibleTask, task.id],
  )
  const value = useMemo(
    () => ({
      ...runtime,
      localAttachmentDraft,
      snapshot,
      readEffect: requestEffect,
      readRuntimeEffect: readOnComputer,
      callEffect: requestEffect,
      read: request,
      call: request,
    }),
    [runtime, localAttachmentDraft, snapshot, requestEffect, readOnComputer, request],
  )
  return (
    <FirstReplyStatusContext.Provider value={firstReplyContext}>
      <RuntimeValueScope mod={runtimeProvider} value={value}>
        {children(visibleTask, temporary)}
      </RuntimeValueScope>
    </FirstReplyStatusContext.Provider>
  )
}
