import { requestTaskWaiting } from './task-waiting-reads'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { TaskWaiting, taskWaitingRequestSchema } from '@dovo/protocol'

type Input = typeof taskWaitingRequestSchema.Type
const saved = new Map<string, TaskWaiting>()
function remember(key: string, value: TaskWaiting) {
  saved.delete(key)
  saved.set(key, value)
  while (saved.size > 100) saved.delete(saved.keys().next().value!)
}

type KeySubscriber = {
  active: boolean
  connected: boolean
  refresh: () => Promise<void>
  onValue: (value: TaskWaiting) => void
}
type SharedPoller = {
  subscribers: Set<KeySubscriber>
  timer?: ReturnType<typeof setInterval>
  visibility?: () => void
}
const pollers = new Map<string, SharedPoller>()

function notifyKeySubscribers(key: string, value: TaskWaiting, source?: KeySubscriber) {
  const poller = pollers.get(key)
  if (!poller) return
  for (const subscriber of poller.subscribers) {
    if (subscriber !== source) subscriber.onValue(value)
  }
}

function reconcileSharedPoller(key: string) {
  const poller = pollers.get(key)
  if (!poller) return
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
  const leader = hidden
    ? undefined
    : [...poller.subscribers].find((subscriber) => subscriber.active && subscriber.connected)
  if (!leader) {
    if (poller.timer) {
      clearInterval(poller.timer)
      poller.timer = undefined
    }
    return
  }
  if (!poller.timer) {
    poller.timer = setInterval(() => {
      const currentLeader = [...poller.subscribers].find(
        (subscriber) => subscriber.active && subscriber.connected,
      )
      if (currentLeader) void currentLeader.refresh()
    }, 15000)
  }
}

function joinSharedPoller(key: string, subscriber: KeySubscriber) {
  let poller = pollers.get(key)
  if (!poller) {
    poller = { subscribers: new Set() }
    if (typeof document !== 'undefined') {
      const onVisibility = () => {
        reconcileSharedPoller(key)
        if (document.visibilityState !== 'hidden') {
          const leader = [...poller!.subscribers].find((item) => item.active && item.connected)
          if (leader) void leader.refresh()
        }
      }
      poller.visibility = onVisibility
      document.addEventListener('visibilitychange', onVisibility)
    }
    pollers.set(key, poller)
  }
  const hadActiveLeader = [...poller.subscribers].some((item) => item.active && item.connected)
  poller.subscribers.add(subscriber)
  reconcileSharedPoller(key)
  if (
    subscriber.active &&
    subscriber.connected &&
    !hadActiveLeader &&
    (typeof document === 'undefined' || document.visibilityState !== 'hidden')
  ) {
    void subscriber.refresh()
  }
  return () => {
    const current = pollers.get(key)
    if (!current) return
    current.subscribers.delete(subscriber)
    if (!current.subscribers.size) {
      if (current.timer) clearInterval(current.timer)
      if (current.visibility && typeof document !== 'undefined')
        document.removeEventListener('visibilitychange', current.visibility)
      pollers.delete(key)
      return
    }
    reconcileSharedPoller(key)
  }
}

/** Reads coalesce; confirmed removals wait for the reader rather than being discarded. */
export function useTaskWaiting(
  taskId: string,
  connected: boolean,
  request: (input: Input) => Promise<TaskWaiting>,
  scope?: string,
  active = true,
) {
  const key = scope ? JSON.stringify([scope, taskId]) : undefined
  const [data, setData] = useState<TaskWaiting | null>(() =>
    key ? (saved.get(key) ?? null) : null,
  )
  const [refreshError, setRefreshError] = useState('')
  const [mutationError, setMutationError] = useState('')
  const [busy, setBusy] = useState(false)
  const mounted = useRef(false)
  const inFlight = useRef<Promise<void> | null>(null)
  const generation = useRef(0)
  const online = useRef(connected)
  online.current = connected
  const subscriberRef = useRef<KeySubscriber | undefined>(undefined)
  const refresh = useCallback(
    async (unlink?: Input['unlink']) => {
      const current = generation.current
      if (!online.current) {
        if (unlink && mounted.current)
          setMutationError('Reconnect to stop watching this item. No changes were made.')
        return
      }
      if (!unlink && inFlight.current) return inFlight.current
      while (inFlight.current) await inFlight.current
      if (!mounted.current || current !== generation.current) return
      if (!online.current) {
        if (unlink) setMutationError('Reconnect to stop watching this item. No changes were made.')
        return
      }
      setBusy(true)
      if (unlink) setMutationError('')
      const operation = (async () => {
        try {
          const result = await Promise.resolve().then(() => {
            if (unlink && (!mounted.current || generation.current !== current))
              throw new Error('Watching context changed. No changes were made.')
            if (!online.current)
              throw new Error('Reconnect to update watching items. No changes were made.')
            return requestTaskWaiting(key, { taskId, ...(unlink ? { unlink } : {}) }, request)
          })
          if (mounted.current && generation.current === current) {
            if (key) {
              remember(key, result)
              notifyKeySubscribers(key, result, subscriberRef.current)
            }
            setData(result)
            setRefreshError('')
          }
        } catch (cause) {
          if (mounted.current && generation.current === current)
            (unlink ? setMutationError : setRefreshError)(
              cause instanceof Error ? cause.message : String(cause),
            )
        } finally {
          if (mounted.current && generation.current === current) {
            inFlight.current = null
            setBusy(false)
          }
        }
      })()
      inFlight.current = operation
      await operation
    },
    [taskId, request, key],
  )
  useEffect(() => {
    mounted.current = true
    setBusy(false)
    setData(key ? (saved.get(key) ?? null) : null)
    setRefreshError('')
    setMutationError('')
    return () => {
      mounted.current = false
      generation.current++
      inFlight.current = null
    }
  }, [refresh, key])
  useEffect(() => {
    if (key) {
      const subscriber: KeySubscriber = {
        active,
        connected,
        refresh: () => refresh(),
        onValue: (value) => {
          if (!mounted.current) return
          setData(value)
          setRefreshError('')
        },
      }
      subscriberRef.current = subscriber
      const leave = joinSharedPoller(key, subscriber)
      return () => {
        if (subscriberRef.current === subscriber) subscriberRef.current = undefined
        leave()
      }
    }
    let timer: ReturnType<typeof setInterval> | undefined
    const visibility = () => {
      clearInterval(timer)
      timer = undefined
      if (
        !active ||
        !connected ||
        (typeof document !== 'undefined' && document.visibilityState === 'hidden')
      )
        return
      void refresh()
      timer = setInterval(() => void refresh(), 15000)
    }
    visibility()
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visibility)
    return () => {
      clearInterval(timer)
      if (typeof document !== 'undefined')
        document.removeEventListener('visibilitychange', visibility)
    }
  }, [active, connected, refresh, key])
  return { data, error: mutationError || refreshError, refreshError, mutationError, busy, refresh }
}
