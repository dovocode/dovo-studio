import { routineQuietNow } from '@dovo/protocol'
import type Database from 'better-sqlite3'
import { createHash, randomUUID } from 'node:crypto'
import { Effect, Result, Schema } from 'effect'
import { startPolling } from '@dovo/client-runtime'
import {
  ACCOUNT_DIRECTORY_URL,
  notificationTestTaskId,
  connectServiceOrigin,
  decode,
  firstRaceCandidateToReview,
  isViewerPresenceSuppressingPush,
  shouldDeliverMobilePush,
  mutableStruct,
  pushRegistrationSchema,
  relayResultSchema,
  relayNotificationSchema,
  notificationQuestion,
  notificationQuestionBody,
  type QuestionPrompt,
  type RaceComparison,
  type PushRegistration,
  type RelayNotification,
  type RelayMessage,
  type TaskSummary,
  type WorkspaceSummary,
  type ViewerPresenceLease,
} from '@dovo/protocol'
import { captainHasActiveDelegatedCrew } from '../agents/tasks/captain-wake.js'
import type { WorkspaceChange, WorkspaceStore } from '../storage/workspace.js'
import type { Devices } from '../auth/devices.js'
import { RecentTimings } from '../diagnostics/timings.js'
import { HttpError } from '../errors.js'

const record = mutableStruct({ deviceId: Schema.String, value: Schema.String })
const outboxEntrySchema = mutableStruct({
  ...record.fields,
  id: Schema.String,
  attempt: Schema.Number,
})
type OutboxEntry = Schema.Schema.Type<typeof outboxEntrySchema>
const parallelDevices = 4
const defaultPollIntervalMs = 3000
const defaultCoalesceMs = 25
const defaultMaxDeliveriesPerFlush = 20
const maxViewerLeases = 128

export interface PushNotificationOptions {
  /** Periodic reconciliation fallback interval in ms. */
  pollIntervalMs?: number
  /** Coalescing window in ms for event-driven immediate capture. */
  coalesceMs?: number
  /** Maximum due notifications delivered in one flush pass. */
  maxDeliveriesPerFlush?: number
}

function remoteHumanInputKey(task: TaskSummary): string {
  const watches = task.threadWatches
  if (!watches?.length) return ''
  let key = ''
  for (const watch of watches) {
    if (!watch.delegated || watch.status !== 'watching' || watch.paused || watch.offline) continue
    const inputs = watch.snapshot?.humanInputs
    if (!inputs?.length) continue
    for (const input of inputs) {
      const runtimeIdentity = watch.snapshot?.runtimeId ?? input.runtimeId
      key += `${runtimeIdentity}:${input.id}\0`
    }
  }
  return key
}

export function hasRelevantPushWorkspaceChange(
  before: WorkspaceSummary,
  after: WorkspaceSummary,
): boolean {
  if (before.tasks === after.tasks) return false
  if (before.tasks.length !== after.tasks.length) {
    const beforeIds = new Set(before.tasks.map((task) => task.id))
    const afterIds = new Set(after.tasks.map((task) => task.id))
    for (const id of beforeIds) {
      if (!afterIds.has(id)) return true
    }
    for (const task of after.tasks) {
      if (beforeIds.has(task.id)) continue
      if (task.example || task.archived) continue
      if (task.status !== 'draft' || remoteHumanInputKey(task) !== '') return true
    }
  }
  const previous = new Map(before.tasks.map((task) => [task.id, task]))
  for (const next of after.tasks) {
    const prev = previous.get(next.id)
    if (!prev || prev === next) continue
    if (
      prev.status !== next.status ||
      !!prev.archived !== !!next.archived ||
      !!prev.example !== !!next.example ||
      (prev.history.latestTurn?.id ?? '') !== (next.history.latestTurn?.id ?? '') ||
      (prev.history.latestTurn?.status ?? '') !== (next.history.latestTurn?.status ?? '') ||
      Boolean(prev.delegation) !== Boolean(next.delegation) ||
      (prev.delegation?.parentTaskId ?? '') !== (next.delegation?.parentTaskId ?? '') ||
      Boolean(prev.spawnParent) !== Boolean(next.spawnParent) ||
      (prev.threadWatches !== next.threadWatches &&
        remoteHumanInputKey(prev) !== remoteHumanInputKey(next))
    ) {
      return true
    }
  }
  return false
}
const stateSchema = mutableStruct({
  running: Schema.Boolean,
  failed: Schema.Boolean,
  cancelled: Schema.Boolean,
  input: Schema.String,
  turn: Schema.String,
  checks: Schema.String,
  pull: Schema.Number,
})
type State = Schema.Schema.Type<typeof stateSchema>
type PendingInput = {
  id: string
  preview: string
  type?: 'question' | 'approval'
  prompt?: QuestionPrompt
}
type Relay<Message = RelayMessage> = {
  error?: string
  send?: (message: Message) => Promise<{ delivered: boolean; invalidToken: boolean }>
}
export function notificationRelay(env = process.env): Relay {
  if (!env.DOVO_NOTIFICATION_RELAY_URL || !env.DOVO_NOTIFICATION_RELAY_TOKEN) return {}
  let url: URL
  try {
    url = new URL(env.DOVO_NOTIFICATION_RELAY_URL)
    if (
      !/^https?:$/.test(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      env.DOVO_NOTIFICATION_RELAY_TOKEN.length < 32
    )
      throw new Error('Invalid relay configuration')
  } catch {
    return { error: 'Set a valid notification relay URL and a token of at least 32 characters.' }
  }
  return {
    async send(message) {
      const response = await fetch(`${url.href.replace(/\/$/, '')}/v1/notifications`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.DOVO_NOTIFICATION_RELAY_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(message),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) throw new Error('Notification relay could not deliver the message')
      return decode(relayResultSchema, await response.json())
    },
  }
}
export async function managedNotification(
  message: RelayMessage,
  token: string,
  origin = ACCOUNT_DIRECTORY_URL,
) {
  const response = await fetch(
    connectServiceOrigin(origin) +
      ('kind' in message ? '/v1/push/activities/send' : '/v1/push/send'),
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    },
  )
  if (response.status === 410) return { delivered: false, invalidToken: true }
  if (response.status === 401)
    return { delivered: false, invalidToken: false, grantExpired: true as const }
  if (!response.ok) throw new Error('Managed notification delivery failed')
  return decode(relayResultSchema, await response.json()) as {
    delivered: boolean
    invalidToken: boolean
    grantExpired?: true
  }
}
const clipText = (text: string, limit: number) =>
  text.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, '')
const preview = (text: string) => clipText(text.replace(/\s+/g, ' ').trim(), 350)
export class PushNotifications {
  private scheduler?: ReturnType<typeof startPolling>
  private coalesceTimer?: ReturnType<typeof setTimeout>
  private pending?: Promise<void>
  private stopped = false
  private workspaceSubscribed = false
  private completionRecorded = false
  private readonly cleanups: Array<() => void> = []
  private readonly pollIntervalMs: number
  private readonly coalesceMs: number
  private readonly maxDeliveriesPerFlush: number
  private error: string | null
  private readonly viewerLeases = new Map<string, ViewerPresenceLease>()
  private muteWhenDesktopFocused = () => true
  /** Configure preference lookup for reversible active-viewer push suppression. */
  setMuteWhenDesktopFocused(read: () => boolean) {
    this.muteWhenDesktopFocused = read
  }
  /** Record or release an ephemeral active-viewer focus lease for a desktop/web client. */
  setViewerPresence(input: {
    clientId: string
    taskId: string | null
    focused: boolean
    surface?: 'desktop' | 'web' | 'mobile'
    ttlMs?: number
    nowMs?: number
  }): { expiresAt?: string } {
    const now = input.nowMs ?? Date.now()
    for (const [clientId, lease] of this.viewerLeases) {
      if (lease.expiresAtMs <= now) this.viewerLeases.delete(clientId)
    }
    if (!input.focused || !input.taskId) {
      this.viewerLeases.delete(input.clientId)
      return {}
    }
    const ttl = Math.max(5_000, Math.min(120_000, input.ttlMs ?? 30_000))
    const expiresAtMs = now + ttl
    this.viewerLeases.delete(input.clientId)
    this.viewerLeases.set(input.clientId, {
      clientId: input.clientId,
      taskId: input.taskId,
      surface: input.surface ?? 'desktop',
      expiresAtMs,
    })
    while (this.viewerLeases.size > maxViewerLeases) {
      const oldest = this.viewerLeases.keys().next().value
      if (oldest === undefined) break
      this.viewerLeases.delete(oldest)
    }
    return { expiresAt: new Date(expiresAtMs).toISOString() }
  }
  /** True when any client currently holds an unexpired active-viewer lease for `taskId`. */
  hasActiveViewer(taskId: string, nowMs = Date.now()): boolean {
    for (const [clientId, lease] of this.viewerLeases) {
      if (lease.expiresAtMs <= nowMs) this.viewerLeases.delete(clientId)
    }
    for (const lease of this.viewerLeases.values()) {
      if (lease.taskId === taskId && lease.expiresAtMs > nowMs) return true
    }
    return false
  }
  /** True when a non-mobile client currently has `taskId` focused and suppression is enabled. */
  isSuppressedByActiveViewer(taskId: string, nowMs = Date.now()): boolean {
    for (const [clientId, lease] of this.viewerLeases) {
      if (lease.expiresAtMs <= nowMs) this.viewerLeases.delete(clientId)
    }
    return isViewerPresenceSuppressingPush(
      [...this.viewerLeases.values()],
      taskId,
      nowMs,
      this.muteWhenDesktopFocused(),
    )
  }
  /** Register an external listener teardown callback to run on dispose. */
  onDispose(cleanup: () => void) {
    if (this.stopped) {
      cleanup()
      return
    }
    this.cleanups.push(cleanup)
  }
  /** Wake immediate coalesced notification capture after an approval/question/secure-input change. */
  notifyInputChange() {
    this.scheduleCapture()
  }
  private scheduleCapture() {
    if (this.stopped || !this.scheduler || this.coalesceTimer) return
    this.coalesceTimer = setTimeout(() => {
      this.coalesceTimer = undefined
      if (this.stopped) return
      this.scheduler?.wake()
    }, this.coalesceMs)
    this.coalesceTimer.unref()
  }
  private clearCoalesceTimer() {
    if (!this.coalesceTimer) return
    clearTimeout(this.coalesceTimer)
    this.coalesceTimer = undefined
  }
  constructor(
    private db: Database.Database,
    private store: WorkspaceStore,
    private devices: Devices,
    private indexInputs: () => (task: TaskSummary) => PendingInput[],
    private relay: Relay<RelayNotification> = notificationRelay(),
    private managedSend: (
      message: RelayNotification,
      token: string,
      origin?: string,
    ) => ReturnType<typeof managedNotification> = managedNotification,
    options: PushNotificationOptions = {},
  ) {
    this.pollIntervalMs = Math.max(50, options.pollIntervalMs ?? defaultPollIntervalMs)
    this.coalesceMs = Math.max(0, options.coalesceMs ?? defaultCoalesceMs)
    this.maxDeliveriesPerFlush = Math.max(
      1,
      options.maxDeliveriesPerFlush ?? defaultMaxDeliveriesPerFlush,
    )
    this.error = relay.error ?? null
    db.exec(`CREATE TABLE IF NOT EXISTS push_devices (device_id TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS push_states (task_id TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS push_completions (task_id TEXT PRIMARY KEY, turn_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS push_outbox (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, value TEXT NOT NULL, expires INTEGER NOT NULL, attempt INTEGER NOT NULL, next INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS push_outbox_retry ON push_outbox(device_id,next) WHERE attempt>0;`)
  }
  /** Called inside the workspace transaction so a short run survives the polling interval. */
  workspace({ before, after }: WorkspaceChange) {
    if (
      this.stopped ||
      before.tasks === after.tasks ||
      !this.db.prepare('SELECT 1 FROM push_devices LIMIT 1').get()
    )
      return
    const running = new Set(
      before.tasks.filter((task) => task.status === 'running').map(({ id }) => id),
    )
    if (!running.size) return
    const save = this.db.prepare('INSERT OR REPLACE INTO push_completions VALUES (?,?)')
    for (const task of after.tasks) {
      if (running.has(task.id) && ['review', 'done', 'failed'].includes(task.status)) {
        save.run(task.id, task.history.latestTurn?.id ?? '')
        this.completionRecorded = true
      }
    }
  }
  private registration(deviceId: string): PushRegistration | undefined {
    const row = this.db.prepare('SELECT value FROM push_devices WHERE device_id=?').get(deviceId)
    if (!row) return
    try {
      return decode(
        pushRegistrationSchema,
        JSON.parse(decode(mutableStruct({ value: Schema.String }), row).value),
      )
    } catch {
      this.error = 'A saved push registration is unreadable. Its record was preserved.'
      return undefined
    }
  }
  status(deviceId: string) {
    const registration = this.registration(deviceId)
    const unreadable = this.db
      .prepare(
        'SELECT 1 FROM push_outbox WHERE device_id=? AND attempt=0 AND next=expires AND expires>? LIMIT 1',
      )
      .get(deviceId, Date.now())
    // Another device's success clears the shared error; this device's own retry still shows.
    const waiting = this.db
      .prepare('SELECT 1 FROM push_outbox WHERE device_id=? AND attempt>0 LIMIT 1')
      .get(deviceId)
    return {
      configured: !!this.relay.send || !!registration?.managedToken,
      registered: !!registration,
      error:
        (unreadable
          ? 'A queued notification is unreadable. Its record was preserved until expiry.'
          : null) ??
        this.error ??
        (waiting
          ? 'Push delivery failed. Check the relay connection and provider credentials.'
          : null),
    }
  }
  async test(deviceId: string) {
    const registration = this.registration(deviceId)
    if (!registration) throw new HttpError(409, 'Enable notifications for this computer first.')
    const value = decode(relayNotificationSchema, {
      platform: registration.platform,
      token: registration.token,
      environment: registration.environment,
      id: createHash('sha256').update(randomUUID()).digest('hex'),
      title: 'Dovo test notification',
      body: 'Notification delivery from your computer is working.',
      data: { runtimeId: registration.runtimeId, taskId: notificationTestTaskId, kind: 'done' },
    })
    const result = registration.managedToken
      ? await this.managedSend(value, registration.managedToken, registration.managedOrigin)
      : await this.relay.send?.(value)
    if (result?.invalidToken) {
      if (!this.removeInvalidRegistration(deviceId, registration))
        throw new HttpError(
          409,
          'This device registered a different push token. Run the test again.',
        )
      throw new HttpError(
        409,
        'This device’s push token expired. Disable and enable notifications to register it again.',
      )
    }
    if (!result?.delivered)
      throw new HttpError(
        502,
        'The notification service did not accept the test. Check delivery settings.',
      )
    return { ok: true }
  }
  register(deviceId: string, value: unknown) {
    const registration = decode(pushRegistrationSchema, value)
    if (!this.relay.send && !registration.managedToken)
      throw new HttpError(409, 'Configure the notification relay on this runtime first')
    const existing = this.registration(deviceId)
    if (
      existing &&
      (existing.token !== registration.token ||
        existing.platform !== registration.platform ||
        existing.environment !== registration.environment ||
        existing.runtimeId !== registration.runtimeId ||
        existing.questionActions !== registration.questionActions)
    )
      this.db.prepare('DELETE FROM push_outbox WHERE device_id=?').run(deviceId)
    this.db
      .prepare('INSERT OR REPLACE INTO push_devices VALUES (?,?)')
      .run(deviceId, JSON.stringify(registration))
    if (registration.managedToken) this.start()
    return this.status(deviceId)
  }
  remove(deviceId: string) {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM push_devices WHERE device_id=?').run(deviceId)
      this.db.prepare('DELETE FROM push_outbox WHERE device_id=?').run(deviceId)
    })()
  }
  private removeInvalidRegistration(deviceId: string, sent: PushRegistration) {
    const current = this.registration(deviceId)
    if (
      !current ||
      current.token !== sent.token ||
      current.platform !== sent.platform ||
      current.environment !== sent.environment ||
      current.managedToken !== sent.managedToken ||
      current.managedOrigin !== sent.managedOrigin
    )
      return false
    this.remove(deviceId)
    return true
  }
  private state(task: TaskSummary, inputs: PendingInput[]): State {
    const turn = task.history.latestTurn
    return {
      running: task.status === 'running',
      failed: task.status === 'failed',
      cancelled:
        task.status === 'cancelled' || task.status === 'draft' || turn?.status === 'cancelled',
      input: JSON.stringify(inputs.map((entry) => entry.id).sort()),
      turn: turn?.id ?? '',
      checks: task.pullStatus?.checks ?? '',
      pull: task.pullStatus?.number ?? 0,
    }
  }
  private readonly deferredRaces = new Set<string>()
  /** Keep completions in SQLite until the initial comparison ends. A restart releases them. */
  deferRaceCompletions(raceId: string) {
    this.deferredRaces.add(raceId)
    return (comparison?: RaceComparison) => {
      if (!this.deferredRaces.delete(raceId) || this.stopped) return
      try {
        if (comparison && this.db.prepare('SELECT 1 FROM push_devices LIMIT 1').get())
          this.capture(comparison)
      } catch {
        this.error = 'Could not prepare the comparison notification.'
      }
      this.scheduleCapture()
    }
  }
  private capture(comparison?: RaceComparison) {
    const trusted = new Set([
      'owner',
      ...this.devices
        .list()
        .filter((device) => !device.revokedAt)
        .map((device) => device.id),
    ])
    const registrations: Array<{ deviceId: string; value: PushRegistration }> = []
    for (const raw of this.db
      .prepare('SELECT device_id AS deviceId,value FROM push_devices')
      .all()) {
      const entry = decode(record, raw)
      if (!trusted.has(entry.deviceId)) {
        this.remove(entry.deviceId)
        continue
      }
      try {
        registrations.push({
          deviceId: entry.deviceId,
          value: decode(pushRegistrationSchema, JSON.parse(entry.value)),
        })
      } catch {
        this.error = 'A saved push registration is unreadable. Its record was preserved.'
      }
    }
    this.db.transaction(() => {
      const completions = new Map(
        this.db
          .prepare('SELECT task_id AS id, turn_id AS turn FROM push_completions')
          .all()
          .map((row) => decode(mutableStruct({ id: Schema.String, turn: Schema.String }), row))
          .map(({ id, turn }) => [id, turn]),
      )
      const states = new Map(
        this.db
          .prepare<[], { id: string; value: string }>('SELECT task_id AS id,value FROM push_states')
          .all()
          .map((row) => [row.id, row.value]),
      )
      const save = this.db.prepare('INSERT OR REPLACE INTO push_states VALUES (?,?)')
      const insertOutbox = this.db.prepare('INSERT OR IGNORE INTO push_outbox VALUES (?,?,?,?,0,0)')
      const workspace = this.store.get()
      const automationsById = new Map(workspace.automations.map((flow) => [flow.id, flow]))
      const repositoriesById = new Map(workspace.repositories.map((repo) => [repo.id, repo]))
      const inputsFor = this.indexInputs()
      const now = Date.now()
      const recommended = comparison && firstRaceCandidateToReview(comparison)
      const target = recommended ?? comparison?.candidates[0]?.taskId
      const held = new Map<string, string>()
      for (const task of workspace.tasks) {
        const inputs = inputsFor(task)
        const current = this.state(task, inputs)
        const completed = completions.get(task.id) === current.turn
        const raw = states.get(task.id)
        states.delete(task.id)
        const serialized = JSON.stringify(current)
        if (!completed && raw === serialized) continue
        let before: State | undefined
        if (raw) {
          try {
            before = decode(stateSchema, JSON.parse(raw))
          } catch {
            // Rebuild this projection. The completion record still carries a real transition.
          }
        }
        save.run(task.id, serialized)
        if (task.example || task.archived) continue
        const kinds: Array<{ kind: RelayNotification['data']['kind']; input?: PendingInput }> = []
        let previousInputs: string[]
        try {
          const parsed: unknown = JSON.parse(before?.input ?? '[]')
          previousInputs = Array.isArray(parsed)
            ? parsed.filter((id): id is string => typeof id === 'string')
            : []
        } catch {
          previousInputs = before?.input ? [before.input] : []
        }
        for (const input of inputs)
          if (!previousInputs.includes(input.id)) kinds.push({ kind: 'input', input })
        const compared = comparison?.candidates.some(
          (c) => c.taskId === task.id && c.turnId === current.turn,
        )
        if (
          !inputs.length &&
          (completed || before?.running) &&
          !current.running &&
          !current.cancelled &&
          (current.failed || (!task.delegation && !task.spawnParent))
        ) {
          if (current.failed) kinds.push({ kind: 'failed' })
          else if (task.raceId && task.history.turns === 1 && this.deferredRaces.has(task.raceId))
            held.set(task.id, current.turn)
          else if (
            task.captain?.enabled &&
            (captainHasActiveDelegatedCrew(workspace.tasks, task, new Set()) ||
              task.history.latestTurn?.settled === false)
          ) {
            // Suppress intermediate Captain wakeup "Finished" pushes while delegated crew are still working.
          } else if (
            (!compared || target === task.id) &&
            !routineQuietNow(
              task.origin ? automationsById.get(task.origin)?.policy?.quietHours : undefined,
              now,
            )
          )
            kinds.push({ kind: 'done' })
        }
        for (const { kind, input } of kinds) {
          if (!registrations.length) break
          if (this.isSuppressedByActiveViewer(task.id, now)) continue
          const ready = kind === 'done' && compared
          const detail =
            kind === 'input'
              ? input?.preview
              : ready
                ? recommended
                  ? 'Only this version passed the failing suite. Open Compare Node tests to review the results.'
                  : 'Open Compare Node tests to review the results for each version.'
                : this.store.latestAssistantText(task.id)
          const project = repositoriesById.get(task.repositoryId)?.name
          for (const registration of registrations) {
            const id = createHash('sha256')
              .update(JSON.stringify([registration.deviceId, task.id, kind, current, input?.id]))
              .digest('hex')
            const question =
              kind === 'input' &&
              input?.type === 'question' &&
              input.prompt &&
              registration.value.questionActions === 1
                ? notificationQuestion(input.prompt)
                : undefined
            const label = {
              input: 'Needs your input',
              done: ready ? 'Comparison ready' : 'Finished',
              failed: 'Failed',
              'checks-passed': 'PR checks passed',
              'checks-failed': 'PR checks failed',
            }[kind]
            const message: RelayNotification = {
              platform: registration.value.platform,
              token: registration.value.token,
              environment: registration.value.environment,
              id,
              title: ready
                ? clipText(`${label} · ${task.title}`, 160)
                : clipText(`${task.title || 'Dovo task'} · ${label}`, 160),
              body:
                question && input?.prompt
                  ? notificationQuestionBody(input.prompt)
                  : preview(detail ?? '') || label,
              data: {
                runtimeId: registration.value.runtimeId,
                taskId: task.id,
                kind,
                ...(current.turn ? { turnId: current.turn } : {}),
                ...(kind === 'input'
                  ? {
                      inputId: input?.id,
                      inputType: input?.type,
                      ...(question ? { question: JSON.stringify(question) } : {}),
                    }
                  : {}),
                project: project === undefined ? undefined : clipText(project, 200),
              },
            }
            // APNs/FCM cap the full UTF-8 payload at 4 KB, including identity and options.
            if (
              message.data.question &&
              Buffer.byteLength(
                JSON.stringify({
                  title: message.title,
                  body: message.body,
                  ...message.data,
                  thread: `${message.data.runtimeId}:${message.data.taskId}`,
                  subtitle: message.data.project,
                }),
              ) > 3500
            ) {
              delete message.data.question
              message.body = preview(detail ?? '') || label
            }
            insertOutbox.run(id, registration.deviceId, JSON.stringify(message), now + 3_600_000)
          }
        }
      }
      this.db.prepare('DELETE FROM push_completions').run()
      if (held.size) {
        const retain = this.db.prepare('INSERT INTO push_completions VALUES (?,?)')
        for (const [id, turn] of held) retain.run(id, turn)
      }
      // Removed tasks cannot leave state or pending notifications behind.
      const remove = this.db.prepare('DELETE FROM push_states WHERE task_id=?')
      for (const id of states.keys()) remove.run(id)
      this.db.prepare('DELETE FROM push_outbox WHERE expires<=?').run(now)
    })()
  }
  private activeRegistrations(): Array<{ deviceId: string; value: PushRegistration }> {
    const trusted = new Set(
      this.devices
        .list()
        .filter((device) => !device.revokedAt)
        .map((device) => device.id),
    )
    const registrations: Array<{ deviceId: string; value: PushRegistration }> = []
    for (const raw of this.db
      .prepare('SELECT device_id AS deviceId,value FROM push_devices')
      .all()) {
      const entry = decode(record, raw)
      if (!trusted.has(entry.deviceId)) continue
      try {
        registrations.push({
          deviceId: entry.deviceId,
          value: decode(pushRegistrationSchema, JSON.parse(entry.value)),
        })
      } catch {
        // Preserve unreadable rows; capture() surfaces the error once.
      }
    }
    return registrations
  }
  enqueueDirectorNews(taskId: string, messageId: string, text: string) {
    if (this.stopped || this.isSuppressedByActiveViewer(taskId)) return
    const task = this.store.taskSummary(taskId)
    const now = Date.now()
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO push_outbox (id,device_id,value,expires,attempt,next) VALUES (?,?,?,?,0,0)',
    )
    for (const { deviceId, value } of this.activeRegistrations()) {
      const id = createHash('sha256')
        .update(JSON.stringify([deviceId, taskId, messageId]))
        .digest('hex')
      const message: RelayNotification = {
        platform: value.platform,
        token: value.token,
        environment: value.environment,
        id,
        title: clipText(task.title, 160),
        body: preview(text),
        data: { runtimeId: value.runtimeId, taskId, kind: 'done' },
      }
      insert.run(id, deviceId, JSON.stringify(message), now + 900_000)
    }
    void this.flush()
  }
  /** Queue a direct thread handoff push notification to registered mobile devices (#26). */
  enqueueThreadHandoff(input: {
    taskId: string
    title: string
    project?: string
    fromDeviceId?: string
    targetDeviceId?: string
    targetLabel?: string
  }): number {
    if (this.stopped) return 0
    const registrations = this.activeRegistrations().filter((reg) => {
      if (input.targetDeviceId) return reg.deviceId === input.targetDeviceId
      if (input.fromDeviceId && reg.deviceId === input.fromDeviceId) return false
      return true
    })
    if (!registrations.length) return 0
    const now = Date.now()
    const insertOutbox = this.db.prepare(
      'INSERT OR IGNORE INTO push_outbox (id,device_id,value,expires,attempt,next) VALUES (?,?,?,?,0,0)',
    )
    let queued = 0
    for (const registration of registrations) {
      const id = createHash('sha256')
        .update(JSON.stringify(['handoff', registration.deviceId, input.taskId, now, randomUUID()]))
        .digest('hex')
      const message: RelayNotification = {
        platform: registration.value.platform,
        token: registration.value.token,
        environment: registration.value.environment,
        id,
        title: clipText(`Continue thread · ${input.title || 'Dovo task'}`, 160),
        body: clipText(
          input.targetLabel
            ? `Sent to ${input.targetLabel}. Tap to open this thread.`
            : 'Sent from your other Dovo device. Tap to open this thread.',
          600,
        ),
        data: {
          runtimeId: registration.value.runtimeId,
          taskId: input.taskId,
          kind: 'done',
          project: input.project === undefined ? undefined : clipText(input.project, 200),
        },
      }
      const res = insertOutbox.run(
        id,
        registration.deviceId,
        JSON.stringify(message),
        now + 900_000,
      )
      if (res.changes > 0) queued += 1
    }
    if (queued > 0) void this.flush()
    return queued
  }
  flush() {
    if (this.stopped) return Promise.resolve()
    if (this.pending) return this.pending
    this.pending = this.deliver().finally(() => {
      this.pending = undefined
    })
    return this.pending
  }
  private readonly preparation = new RecentTimings()
  preparationTimings() {
    return this.preparation.report()
  }
  private async deliver() {
    const started = performance.now()
    this.clearCoalesceTimer()
    this.capture()
    if (this.stopped) return
    const now = Date.now()
    // Give each due device a slot before spending the batch on one device's backlog.
    const rows = this.db
      .prepare(
        `WITH ranked AS (
           SELECT id,device_id AS deviceId,value,attempt,expires,
                  ROW_NUMBER() OVER (PARTITION BY device_id ORDER BY expires,rowid) AS device_rank
           FROM push_outbox AS due
           WHERE next<=? AND NOT EXISTS (
             SELECT 1 FROM push_outbox AS waiting
             WHERE waiting.device_id=due.device_id AND waiting.attempt>0 AND waiting.next>?
           )
         )
         SELECT id,deviceId,value,attempt FROM ranked ORDER BY device_rank,expires,deviceId LIMIT ?`,
      )
      .all(now, now, this.maxDeliveriesPerFlush)
    const devices = new Map<string, OutboxEntry[]>()
    for (const raw of rows) {
      const entry = decode(outboxEntrySchema, raw)
      const batch = devices.get(entry.deviceId)
      if (batch) batch.push(entry)
      else devices.set(entry.deviceId, [entry])
    }
    this.preparation.record(performance.now() - started)
    // Settle every lane before admitting another flush, even if a database operation fails.
    const outcomes = await Effect.runPromise(
      Effect.forEach(
        devices.values(),
        (entries) => Effect.result(Effect.tryPromise(() => this.deliverDevice(entries))),
        { concurrency: parallelDevices },
      ),
    )
    const fault = outcomes.find(Result.isFailure)
    if (fault) throw fault.failure
    if (outcomes.some((outcome) => Result.isSuccess(outcome) && outcome.success === 'failed'))
      this.error = 'Push delivery failed. Check the relay connection and provider credentials.'
    else if (
      outcomes.some((outcome) => Result.isSuccess(outcome) && outcome.success === 'delivered')
    )
      this.error = null
  }
  private async deliverDevice(entries: readonly OutboxEntry[]) {
    let delivered = false
    for (const entry of entries) {
      if (this.stopped) break
      if (
        entry.deviceId !== 'owner' &&
        !this.devices.list().some((device) => device.id === entry.deviceId && !device.revokedAt)
      ) {
        this.remove(entry.deviceId)
        continue
      }
      let value: RelayNotification
      try {
        value = decode(relayNotificationSchema, JSON.parse(entry.value))
      } catch {
        // Keep the record until its normal expiry without imposing backoff on this device.
        this.db.prepare('UPDATE push_outbox SET attempt=0,next=expires WHERE id=?').run(entry.id)
        continue
      }
      const workspace = this.store.get()
      const task = workspace.tasks.find((task) => task.id === value.data.taskId)
      const latest = task?.history.latestTurn
      const staleTurn = value.data.turnId && latest?.id !== value.data.turnId
      const staleCompletion =
        (value.data.kind === 'done' || value.data.kind === 'failed') &&
        (task?.status === 'running' ||
          task?.status === 'cancelled' ||
          task?.status === 'draft' ||
          latest?.status === 'cancelled')
      const quietCompletion =
        value.data.kind === 'done' &&
        !!task?.origin &&
        routineQuietNow(
          workspace.automations.find((flow) => flow.id === task.origin)?.policy?.quietHours,
        )
      if (
        !['input', 'done', 'failed'].includes(value.data.kind) ||
        !task ||
        task.archived ||
        task.example ||
        (value.data.kind === 'done' && !!(task.delegation || task.spawnParent)) ||
        staleTurn ||
        staleCompletion ||
        quietCompletion ||
        this.isSuppressedByActiveViewer(task.id)
      ) {
        this.db.prepare('DELETE FROM push_outbox WHERE id=?').run(entry.id)
        continue
      }
      const registration = this.registration(entry.deviceId)
      if (!registration || registration.token !== value.token) {
        this.db.prepare('DELETE FROM push_outbox WHERE id=?').run(entry.id)
        continue
      }
      if (
        !shouldDeliverMobilePush({
          mode: registration.notifyMode ?? 'all',
          kind: value.data.kind,
          capabilitySupported: true,
          suppressedByActiveViewer: false,
        })
      ) {
        this.db.prepare('DELETE FROM push_outbox WHERE id=?').run(entry.id)
        continue
      }
      if (
        value.data.kind === 'input' &&
        !this.indexInputs()(task).some(
          (input) => !value.data.inputId || input.id === value.data.inputId,
        )
      ) {
        this.db.prepare('DELETE FROM push_outbox WHERE id=?').run(entry.id)
        continue
      }
      try {
        const result = registration.managedToken
          ? registration.managedOrigin
            ? await this.managedSend(value, registration.managedToken, registration.managedOrigin)
            : await this.managedSend(value, registration.managedToken)
          : await this.relay.send?.(value)
        if (!result) throw new Error('Notification relay is not configured')
        if ('grantExpired' in result && result.grantExpired) {
          const current = this.registration(entry.deviceId)
          if (
            current &&
            current.token === registration.token &&
            current.platform === registration.platform &&
            current.environment === registration.environment &&
            current.managedToken !== registration.managedToken
          ) {
            this.db.prepare('UPDATE push_outbox SET next=? WHERE id=?').run(Date.now(), entry.id)
            return 'failed' as const
          }
          if (entry.attempt >= 3) {
            if (!this.removeInvalidRegistration(entry.deviceId, registration))
              this.db.prepare('DELETE FROM push_outbox WHERE id=?').run(entry.id)
          } else {
            throw new Error('Managed push grant expired or rotated; waiting for renewal')
          }
        } else if (result.invalidToken) {
          if (!this.removeInvalidRegistration(entry.deviceId, registration)) {
            const current = this.registration(entry.deviceId)
            const renewedManagedGrant =
              Boolean(registration.managedToken) &&
              current &&
              current.token === registration.token &&
              current.platform === registration.platform &&
              current.environment === registration.environment &&
              current.managedToken !== registration.managedToken
            if (renewedManagedGrant) {
              this.db.prepare('UPDATE push_outbox SET next=? WHERE id=?').run(Date.now(), entry.id)
            } else {
              this.db.prepare('DELETE FROM push_outbox WHERE id=?').run(entry.id)
            }
          }
        } else if (result.delivered)
          this.db.prepare('DELETE FROM push_outbox WHERE id=?').run(entry.id)
        else throw new Error('Notification was not delivered')
        delivered = true
      } catch {
        const attempt = entry.attempt + 1
        const next = Date.now() + Math.min(30_000 * 2 ** Math.min(attempt - 1, 5), 900_000)
        this.db
          .prepare('UPDATE push_outbox SET attempt=?,next=? WHERE id=?')
          .run(attempt, next, entry.id)
        return 'failed' as const
      }
    }
    return delivered ? ('delivered' as const) : ('idle' as const)
  }
  start() {
    if (this.stopped) return
    if (this.db.prepare('SELECT 1 FROM push_devices WHERE NOT json_valid(value) LIMIT 1').get())
      this.error = 'Some saved push registrations are unreadable. Their records were preserved.'
    const managed = this.db
      .prepare(
        "SELECT device_id FROM push_devices WHERE CASE WHEN json_valid(value) THEN json_extract(value,'$.managedToken') END IS NOT NULL LIMIT 1",
      )
      .get()
    if ((this.relay.send || managed) && !this.scheduler && !this.stopped) {
      if (!this.workspaceSubscribed) {
        this.workspaceSubscribed = true
        const unsubscribe = this.store.onCommitted((before, after) => {
          if (this.stopped) return
          const hadCompletion = this.completionRecorded
          this.completionRecorded = false
          if (
            hasRelevantPushWorkspaceChange(before, after) ||
            (hadCompletion && this.db.prepare('SELECT 1 FROM push_completions LIMIT 1').get())
          ) {
            this.scheduleCapture()
          }
        })
        this.cleanups.push(() => {
          this.workspaceSubscribed = false
          unsubscribe()
        })
      }
      this.scheduler = startPolling(
        Effect.tryPromise(() => this.flush()),
        {
          interval: this.pollIntervalMs,
          immediate: true,
          onError: () => {
            this.error = 'Could not process push notifications'
          },
        },
      )
    }
  }
  async dispose() {
    this.stopped = true
    this.clearCoalesceTimer()
    for (const cleanup of this.cleanups.splice(0)) {
      try {
        cleanup()
      } catch {
        // Teardown must complete all cleanups even if one listener fails.
      }
    }
    this.viewerLeases.clear()
    const scheduler = this.scheduler
    this.scheduler = undefined
    await scheduler?.stop()
    await this.pending
  }
}
