import { useEffect, useRef, useState } from 'react'
import {
  canonicalHandoffJson,
  harnessHandoffRetryPayload,
  harnessSwitchQueue,
  randomUUID,
  type ContinueHarnessInput,
  type Task,
  type TaskHarness,
  type continueHarnessSchema,
  type pendingHarnessSchema,
} from '@dovo/protocol'

const MAX_INTERRUPTED_ATTEMPTS = 64
const interruptedAttempts = new Map<string, ContinueHarnessInput>()

function rememberAttempt(identity: string, payload: ContinueHarnessInput) {
  interruptedAttempts.delete(identity)
  interruptedAttempts.set(identity, payload)
  while (interruptedAttempts.size > MAX_INTERRUPTED_ATTEMPTS) {
    const oldest = interruptedAttempts.keys().next().value
    if (oldest === undefined) break
    interruptedAttempts.delete(oldest)
  }
}

/** Keeps retry identity stable across LAN/VPN address changes to the same paired runtime. */
export function normalizeHandoffScope(scope: string): string {
  try {
    const parsed: unknown = JSON.parse(scope)
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      parsed[1] &&
      typeof parsed[1] === 'object' &&
      !Array.isArray(parsed[1])
    ) {
      const runtimeId = Reflect.get(parsed[1], 'runtimeId')
      if (typeof runtimeId === 'string' && runtimeId.length > 0)
        return JSON.stringify([parsed[0], runtimeId])
    }
  } catch {
    // Non-JSON scopes keep their exact value.
  }
  return scope
}

/** UI adapter for the existing checkpointed, idempotent harness handoff endpoint. */
export function useHarnessHandoff({
  task,
  scope,
  supported,
  connected,
  keepsQueue = false,
  request,
  defer,
}: {
  task: Task
  scope: string
  supported: boolean
  connected: boolean
  /** The runtime can hold queued messages as paused drafts while the harness changes. */
  keepsQueue?: boolean
  request: (input: typeof continueHarnessSchema.Type) => Promise<unknown>
  defer?: (input: typeof pendingHarnessSchema.Type) => Promise<unknown>
}) {
  const [pending, setPending] = useState<TaskHarness | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const noticeMessageCount = useRef<number | null>(null)
  const attempt = useRef<ContinueHarnessInput | null>(null)
  const deferredAttempt = useRef<{ key: string; payload: typeof pendingHarnessSchema.Type } | null>(
    null,
  )
  const running = useRef(false)
  const normalizedScope = normalizeHandoffScope(scope)
  const identity = JSON.stringify([normalizedScope, task.id])
  const latest = useRef(identity)
  latest.current = identity
  useEffect(() => {
    attempt.current = interruptedAttempts.get(identity) ?? null
    deferredAttempt.current = null
    setPending(null)
    setError('')
    setNotice('')
    noticeMessageCount.current = null
  }, [identity])
  useEffect(() => {
    if (running.current) return
    const saved = attempt.current ?? interruptedAttempts.get(identity) ?? null
    if (saved && task.harnessHandoff?.id === saved.requestId) {
      interruptedAttempts.delete(identity)
      attempt.current = null
      if (pending || error) {
        setPending(null)
        setError('')
        noticeMessageCount.current = task.messages.length
        setNotice('Harness switched. Your next message continues with the saved conversation.')
      }
    }
    const deferred = deferredAttempt.current?.payload
    if (
      deferred &&
      ((deferred.harness !== null && task.pendingHarness?.id === deferred.requestId) ||
        (deferred.harness === null &&
          deferred.expectedPendingId !== undefined &&
          task.pendingHarness === undefined))
    ) {
      deferredAttempt.current = null
      setPending(null)
      setError('')
    }
  }, [
    identity,
    task.harnessHandoff?.id,
    task.pendingHarness?.id,
    task.messages.length,
    pending,
    error,
  ])
  useEffect(() => {
    if (
      notice &&
      noticeMessageCount.current !== null &&
      task.messages.length > noticeMessageCount.current
    ) {
      setNotice('')
      noticeMessageCount.current = null
    }
  }, [notice, task.messages.length])
  const available =
    supported &&
    // Starting a fresh Bot conversation retains its settings and may retain a provider lock.
    (task.status !== 'draft' || !!task.bot) &&
    !task.archivedAt &&
    !task.archived &&
    !task.machineHandoff &&
    !task.delegation &&
    !task.sideThread &&
    !task.importedCodexSession &&
    !task.importedPiSession
  const submit = async (harness: TaskHarness, stop: boolean) => {
    if (!available || !connected || running.current) return false
    setError('')
    setNotice('')
    setPending(harness)
    if ((task.queue?.length && !keepsQueue) || task.subagentInbox?.length) {
      setError('Send or remove queued messages before switching harnesses.')
      return false
    }
    if (task.draftTurnSettings) {
      setError('Use thread defaults before switching harnesses. Your draft stays saved.')
      return false
    }
    const previous = attempt.current ?? interruptedAttempts.get(identity) ?? null
    const payload = harnessHandoffRetryPayload(
      previous,
      { id: task.id, harness, stop, ...(task.queue?.length ? { keepQueue: true as const } : {}) },
      randomUUID,
    )
    attempt.current = payload
    rememberAttempt(identity, payload)
    const requestIdentity = identity
    running.current = true
    setBusy(true)
    try {
      await request(payload)
      interruptedAttempts.delete(requestIdentity)
      if (latest.current !== requestIdentity) return false
      attempt.current = null
      setPending(null)
      noticeMessageCount.current = task.messages.length
      setNotice('Harness switched. Your next message continues with the saved conversation.')
      return true
    } catch (cause) {
      if (latest.current === requestIdentity)
        setError(cause instanceof Error ? cause.message : String(cause))
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const schedule = async (harness: TaskHarness | null) => {
    if (!available || !connected || running.current || !defer || !task.bot) return false
    const key = canonicalHandoffJson([
      identity,
      harness,
      task.bot.revision,
      task.pendingHarness?.id ?? null,
    ])
    if (deferredAttempt.current?.key !== key)
      deferredAttempt.current = {
        key,
        payload: {
          id: task.id,
          requestId: randomUUID(),
          harness,
          expectedBotRevision: task.bot.revision,
          expectedPendingId: task.pendingHarness?.id,
        },
      }
    const requestIdentity = identity
    running.current = true
    setBusy(true)
    setError('')
    try {
      await defer(deferredAttempt.current.payload)
      if (latest.current !== requestIdentity) return false
      deferredAttempt.current = null
      setPending(null)
      return true
    } catch (cause) {
      if (latest.current === requestIdentity)
        setError(cause instanceof Error ? cause.message : String(cause))
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return {
    available,
    pending,
    /** Queued messages that stay here as paused drafts when the pending switch is confirmed. */
    heldQueue: pending && keepsQueue ? harnessSwitchQueue(task.queue, pending) : [],
    busy,
    error,
    notice,
    dismissNotice: () => {
      noticeMessageCount.current = null
      setNotice('')
    },
    cancelDeferred: () => schedule(null),
    choose: async (harness: TaskHarness) => {
      if (!available || !connected || running.current) return false
      if (defer && task.bot && (task.status === 'running' || task.pendingHarness))
        return schedule(harness)
      setNotice('')
      if (task.status === 'running' || (keepsQueue && task.queue?.length)) {
        setPending(harness)
        setError('')
        return true
      }
      return submit(harness, false)
    },
    confirm: () => (pending ? submit(pending, task.status === 'running') : Promise.resolve(false)),
    cancel: () => {
      if (!running.current) {
        setPending(null)
        setError('')
        attempt.current = null
        interruptedAttempts.delete(identity)
      }
    },
  }
}
