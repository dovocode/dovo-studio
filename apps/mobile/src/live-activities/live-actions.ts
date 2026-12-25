import {
  RuntimeRequestError,
  createRuntimeClient,
  responses,
  runtimeResponseTime,
  runtimeSnapshotPath,
  snapshotSchema,
  type RuntimeConnection,
  type Task,
} from '@dovo/protocol'

const LIFETIME_MS = 5 * 60_000
const gatewayStatuses = new Set([502, 503, 504])

export type LiveAction = {
  action: 'allow' | 'deny' | 'stop'
  runtimeId: string
  /** The thread for Stop, or the approval request for Allow and Deny. */
  targetId: string
  /** The run that Stop was shown for. Activities from older versions do not name one. */
  runId?: string
  createdAt: number
}
export type LiveActionOutcome =
  | { status: 'done' | 'retry' }
  | { status: 'expired' }
  | { status: 'rejected'; message: string }
export type LiveActionProblem = Extract<LiveActionOutcome, { status: 'expired' | 'rejected' }>

type ActionFields = {
  action?: unknown
  runtimeId?: unknown
  taskId?: unknown
  targetId?: unknown
  runId?: unknown
}
function liveAction(fields: ActionFields, createdAt: number): LiveAction | undefined {
  const { action, runtimeId } = fields
  if (action !== 'allow' && action !== 'deny' && action !== 'stop') return
  const ids =
    action === 'stop' ? [fields.taskId, fields.targetId] : [fields.targetId, fields.taskId]
  const targetId = ids.find((id) => typeof id === 'string' && id !== '')
  if (typeof runtimeId !== 'string' || !runtimeId || typeof targetId !== 'string') return
  const runId = action === 'stop' && typeof fields.runId === 'string' ? fields.runId : ''
  return { action, runtimeId, targetId, ...(runId && { runId }), createdAt }
}

/** Reads `dovo://live-action/<action>` links. A link has no time of its own, so it starts now. */
export function parseLiveActionUrl(url: string | null | undefined, now: number) {
  if (!url?.startsWith('dovo://live-action/')) return
  try {
    const { pathname, searchParams } = new URL(url)
    return liveAction(
      {
        action: pathname.replace(/^\/+/, '').split('/')[0],
        runtimeId: searchParams.get('runtimeId'),
        taskId: searchParams.get('taskId'),
        targetId: searchParams.get('targetId'),
        runId: searchParams.get('runId'),
      },
      now,
    )
  } catch {
    return
  }
}

/** Reads the record that `DovoLiveActivityActionIntent` writes while the app is closed. */
export function parseLiveActionFile(content: string) {
  try {
    const value: unknown = JSON.parse(content)
    if (typeof value !== 'object' || value === null) return
    const createdAt = 'createdAt' in value ? Date.parse(String(value.createdAt)) : NaN
    return liveAction(value, createdAt)
  } catch {
    return
  }
}

const isExpired = (action: LiveAction, now: number) =>
  !(Math.abs(now - action.createdAt) <= LIFETIME_MS)

function failure(error: unknown): LiveActionOutcome {
  if (
    error instanceof RuntimeRequestError &&
    (error.kind === 'connection' ||
      error.kind === 'timeout' ||
      (error.status !== undefined && gatewayStatuses.has(error.status)))
  )
    return { status: 'retry' }
  return { status: 'rejected', message: error instanceof Error ? error.message : String(error) }
}

/** Replacement provider attempts keep the run's first start. Setup has no turn yet. */
function runStartedAt(task: Task) {
  const turn = task.turns?.at(-1)
  const run = turn?.status === 'running' ? (turn.runId ?? turn.id) : undefined
  const first = run && task.turns?.find((item) => (item.runId ?? item.id) === run)
  return Date.parse((first ? first.startedAt : task.workerAdmission?.queuedAt) ?? '')
}

/**
 * An older Stop has only the phone's tap time, while the run has the computer's start time. Compare
 * how long ago each happened on its own clock, so a wrong clock on either side does not matter.
 */
function startedAfterTap(task: Task, tappedAt: number, computerNow: number) {
  const tapAge = Date.now() - tappedAt
  const runAge = computerNow - runStartedAt(task)
  return !(runAge >= tapAge)
}

/** Sends one action. Stop names the run it was tapped for, so it cannot end a newer turn. */
export async function sendLiveAction(
  connection: RuntimeConnection,
  { action, targetId, runId, createdAt }: LiveAction,
): Promise<LiveActionOutcome> {
  const client = createRuntimeClient(connection)
  try {
    if (action !== 'stop') {
      await client.request(
        '/api/approvals',
        {
          id: targetId,
          allow: action === 'allow',
          decision: action === 'allow' ? 'approve' : 'deny',
        },
        responses.ok,
      )
      return { status: 'done' }
    }
    const snapshot = await client.request(
      runtimeSnapshotPath(connection),
      undefined,
      snapshotSchema,
      { method: 'GET', timeoutMs: 10_000 },
    )
    const task = snapshot.workspace.tasks.find((item) => item.id === targetId)
    if (!task?.activeRunId) return { status: 'done' }
    const newerRun = runId
      ? task.activeRunId !== runId
      : startedAfterTap(task, createdAt, runtimeResponseTime(snapshot) ?? Date.now())
    if (newerRun) return { status: 'expired' }
    await client.request(
      '/api/tasks/cancel',
      { id: targetId, runId: task.activeRunId },
      responses.ok,
      { mutationId: `live-stop:${task.activeRunId}` },
    )
    return { status: 'done' }
  } catch (error) {
    return failure(error)
  }
}

/**
 * Holds actions until their computer accepts or rejects them. Drains never overlap, so a connect
 * event during a send cannot execute the same action twice.
 */
export function createLiveActionQueue(options: {
  send: (action: LiveAction) => Promise<LiveActionOutcome>
  onProblem: (problem: LiveActionProblem) => void
  file: { read: () => Promise<string | null>; write: (content: string) => Promise<unknown> }
}) {
  let linked: LiveAction[] = []
  let draining: Promise<void> | undefined
  let drainAgain = false

  /** Returns false while the action must stay pending. */
  const settle = async (action: LiveAction) => {
    const outcome: LiveActionOutcome = isExpired(action, Date.now())
      ? { status: 'expired' }
      : await options.send(action)
    if (outcome.status === 'expired' || outcome.status === 'rejected') options.onProblem(outcome)
    return outcome.status !== 'retry'
  }
  const drainLinked = async () => {
    for (const action of linked) {
      if (await settle(action)) linked = linked.filter((item) => item !== action)
    }
  }
  const drainFile = async () => {
    const content = (await options.file.read())?.trim()
    if (!content || content === '{}') return
    const action = parseLiveActionFile(content)
    if (action && !(await settle(action))) return
    // The intent may have replaced the file with a newer action during the request.
    if ((await options.file.read())?.trim() === content) await options.file.write('{}')
    else drainAgain = true
  }
  const drain = (): Promise<void> => {
    if (draining) {
      drainAgain = true
      return draining
    }
    draining = (async () => {
      do {
        drainAgain = false
        await drainLinked()
        // The file does not exist until the first widget action.
        await drainFile().catch(() => {})
      } while (drainAgain)
      draining = undefined
    })()
    return draining
  }
  return {
    add(action: LiveAction) {
      linked = [...linked, action]
      return drain()
    },
    drain,
  }
}
