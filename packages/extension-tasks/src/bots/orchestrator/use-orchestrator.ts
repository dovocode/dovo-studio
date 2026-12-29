import { useMemo, useState } from 'react'
import { Schema } from 'effect'
import { botResultSchema, randomUUID, responses, type RuntimeSnapshot } from '@dovo/protocol'
import type { Task, WorkspaceContextValue } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { taskSources, type TaskSource } from '../../list/task-collection'
import { taskActionClient, useTaskActionStore } from '../../list/task-row-actions'
import { useSelectedWorkspace } from '../../workspace-selector'
import { followedWorkers, type AttachTarget, nextFollowed, type Worker } from './workers'

const selectFleet = (store: WorkspaceContextValue) => ({
  workspace: store.workspace,
  snapshot: store.snapshot,
  connected: store.connected,
  connection: store.connection,
  runtimes: store.runtimes,
  activeRuntimeId: store.activeRuntimeId,
})

export function useFleetSources() {
  const fleet = useSelectedWorkspace(selectFleet)
  const { workspace, snapshot, connected, connection, runtimes, activeRuntimeId } = fleet
  const sources = useMemo(
    () =>
      taskSources({
        workspace,
        snapshot,
        connected,
        connection,
        runtimes: runtimes ?? [],
        activeRuntimeId,
      }),
    [workspace, snapshot, connected, connection, runtimes, activeRuntimeId],
  )
  return { ...fleet, sources }
}

const preflightSchema = Schema.Struct({
  ok: Schema.Boolean,
  compatible: Schema.Boolean,
  warnings: Schema.Array(
    Schema.Struct({
      code: Schema.String,
      message: Schema.String,
      fixable: Schema.optional(Schema.Boolean),
    }),
  ),
})
export type OrchestratorPreflight = typeof preflightSchema.Type

export const orchestratorSupported = (snapshot: RuntimeSnapshot | null) =>
  snapshot?.botOrchestratorSupported === true

const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export type OrchestratorBusy = 'follow' | 'preflight' | 'summary' | 'pause' | 'resume'

export function useOrchestrator(bot: Task) {
  const uiText = useInterfaceText()
  const store = useTaskActionStore()
  const { sources, snapshot, connected, activeRuntimeId } = useFleetSources()
  const [busy, setBusy] = useState<OrchestratorBusy>()
  const [error, setError] = useState('')
  const [preflight, setPreflight] = useState<OrchestratorPreflight>()
  const workers = useMemo(
    () => followedWorkers(bot, sources, activeRuntimeId),
    [bot, sources, activeRuntimeId],
  )
  const run = async (kind: OrchestratorBusy, action: () => Promise<unknown>) => {
    if (busy) return
    setBusy(kind)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(undefined)
    }
  }
  const save = async (followedThreadIds: readonly string[] | null) => {
    if (!bot.bot) return
    await store.request(
      '/api/bots/update',
      { id: bot.id, expectedRevision: bot.bot.revision, followedThreadIds },
      botResultSchema,
    )
  }
  const send = (text: string) =>
    store.request(
      '/api/tasks/message',
      { id: bot.id, messageId: randomUUID(), text, attachmentIds: [] },
      responses.ok,
    )
  const clientFor = (source: TaskSource) => taskActionClient(store, source)
  /** Report every computer that refused, after trying them all. */
  const forEachWorker = async (
    targets: readonly Worker[],
    action: (client: ReturnType<typeof clientFor>, task: Task) => Promise<unknown>,
  ) => {
    const results = await Promise.allSettled(
      targets.map(async ({ source, task }) => {
        if (source && task) await action(clientFor(source), task)
      }),
    )
    const failures = results.flatMap((result, index) =>
      result.status === 'rejected' ? [`${targets[index]!.title}: ${errorText(result.reason)}`] : [],
    )
    if (failures.length)
      throw new Error(
        uiText('{value0} of {value1} threads did not change. {value2}', {
          value0: failures.length,
          value1: targets.length,
          value2: failures.join(' '),
        }),
      )
  }
  return {
    workers,
    sources,
    snapshot,
    connected,
    activeRuntimeId,
    busy,
    error,
    preflight,
    clientFor,
    follow: (ids: readonly string[] | null) => run('follow', () => save(ids)),
    /** Older computers cannot check first, so they enable at once as before. */
    enable: () =>
      snapshot?.orchestratorPreflightSupported
        ? run('preflight', async () => {
            const result = await store.request(
              '/api/bots/orchestrator/preflight',
              { botId: bot.id },
              preflightSchema,
            )
            if (result.compatible && !result.warnings.length) await save([])
            else setPreflight(result)
          })
        : run('follow', () => save([])),
    closePreflight: () => setPreflight(undefined),
    confirmPreflight: () =>
      run('follow', async () => {
        await save([])
        setPreflight(undefined)
      }),
    requestSummary: () =>
      run('summary', () => send('Summarize the last turn and any worker decisions still needed.')),
    summarizeBlocked: (blocked: readonly Worker[]) =>
      run('summary', () =>
        send(
          `Summarize what these followed threads wait for and what I must decide:\n${blocked
            .map((worker) => `- ${worker.title} (${worker.id})`)
            .join('\n')}`,
        ),
      ),
    pause: (targets: readonly Worker[]) =>
      run('pause', () =>
        forEachWorker(targets, (client, task) =>
          client.request(
            '/api/tasks/cancel',
            { id: task.id, runId: task.activeRunId },
            responses.ok,
          ),
        ),
      ),
    resume: (targets: readonly Worker[]) =>
      run('resume', () =>
        forEachWorker(targets, (client, task) =>
          client.request(
            '/api/tasks/message',
            {
              id: task.id,
              messageId: randomUUID(),
              text: 'Continue from where you stopped.',
              attachmentIds: [],
            },
            responses.ok,
          ),
        ),
      ),
  }
}
export type Orchestrator = ReturnType<typeof useOrchestrator>

/** Attach or detach a thread from any Orchestrator that can follow it. */
export function useAttachTarget() {
  const store = useTaskActionStore()
  return async (target: AttachTarget) => {
    const client = taskActionClient(store, target.source)
    await client.request(
      '/api/bots/update',
      {
        id: target.bot.id,
        expectedRevision: target.bot.bot?.revision,
        followedThreadIds: nextFollowed(target),
      },
      botResultSchema,
    )
    // The change is saved. A failed refresh must not report it as rejected.
    await client.refresh().catch(() => undefined)
  }
}
