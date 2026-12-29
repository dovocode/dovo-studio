import { useState } from 'react'
import { botResultSchema } from '@dovo/protocol'
import type { TaskEntry } from '../list/task-collection'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import { botWakeupState, pausedUntil } from './wakeup-state'

/** Bot actions that work for any saved computer, not only the active one. */
export function useBotActions() {
  const store = useTaskActionStore()
  const [busyKey, setBusyKey] = useState('')
  const [error, setError] = useState('')
  const run = async (
    entry: TaskEntry,
    action: (client: ReturnType<typeof taskActionClient>) => Promise<unknown>,
  ) => {
    if (busyKey) return
    setBusyKey(entry.key)
    setError('')
    try {
      const client = taskActionClient(store, entry.source)
      await action(client)
      // The change is saved. A failed refresh must not report it as rejected.
      await client.refresh().catch(() => undefined)
    } catch (cause) {
      setError(`${entry.task.title}: ${cause instanceof Error ? cause.message : String(cause)}`)
    } finally {
      setBusyKey('')
    }
  }
  return {
    busyKey,
    error,
    setPaused: (entry: TaskEntry, paused: boolean) =>
      run(entry, (client) =>
        client.request(
          '/api/bots/lifecycle',
          {
            id: entry.task.id,
            action: paused ? 'pause' : 'resume',
            expectedRevision: entry.task.bot?.revision,
          },
          botResultSchema,
        ),
      ),
    setWakeupsPaused: (entry: TaskEntry, paused: boolean) =>
      run(entry, async (client) => {
        const now = Date.now()
        const state = botWakeupState(entry.task.bot, now)
        // One write at a time: each one changes the same Bot record.
        for (const wakeupId of paused ? state.pausable : state.resumable)
          await client.request(
            '/api/bots/wakeup/snooze',
            { id: entry.task.id, wakeupId, snoozedUntil: paused ? pausedUntil(now) : null },
            botResultSchema,
          )
      }),
  }
}
