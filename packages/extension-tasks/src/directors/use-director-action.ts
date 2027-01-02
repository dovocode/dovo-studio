import { useState } from 'react'
import type { DirectorSetRequest } from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import { setCaptainMode } from '../captains/captain-actions'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import type { useDirectorCrew } from './use-director-crew'
import { followOwnWrite } from './use-setting-draft'

/** Runs one request at a time on the Director's own computer and keeps its error on screen. */
export function useDirectorAction({ active }: Pick<ReturnType<typeof useDirectorCrew>, 'active'>) {
  const store = useTaskActionStore()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const run = async (
    action: string,
    work: (client: ReturnType<typeof taskActionClient>) => Promise<unknown>,
  ): Promise<boolean> => {
    if (busy || !active) return false
    setBusy(action)
    setError('')
    try {
      await work(taskActionClient(store, active))
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
    } finally {
      setBusy('')
    }
  }
  return { busy, error, setError, run, store }
}

export type DirectorAction = ReturnType<typeof useDirectorAction>

/** Settings guard each write with the revision they were read at. */
export const directorRevision = (task: Task) => ({
  taskId: task.id,
  expectedRevision: task.captain?.revision,
})

/** Returns the new revision, or nothing when the save failed and its error is on screen. */
export async function saveDirectorSettings(
  { run }: DirectorAction,
  name: string,
  task: Task,
  patch: Omit<DirectorSetRequest, 'taskId' | 'enabled' | 'expectedRevision'>,
  expectedRevision = task.captain?.revision,
): Promise<string | undefined> {
  let saved: string | undefined
  await run(name, async (client) => {
    try {
      const { revision } = await setCaptainMode(client, {
        taskId: task.id,
        enabled: true,
        expectedRevision,
        ...patch,
      })
      if (expectedRevision) followOwnWrite(expectedRevision, revision)
      saved = revision
    } catch (cause) {
      // A refused save needs the newer settings on screen, so the user can compare them.
      void client.refresh().catch(() => undefined)
      throw cause
    }
  })
  return saved
}
