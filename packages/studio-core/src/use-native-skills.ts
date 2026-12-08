import { useEffect, useState } from 'react'
import { runClientEffect } from '@dovo/client-runtime'
import { nativeSkillsSchema, type NativeSkill, type RuntimeConnection } from '@dovo/protocol'
import type { WorkspaceRequestEffect } from './workspace/context'

const STEADY_POLL_MS = 30_000
const RETRY_POLL_MS = 5_000

export function useNativeSkills(
  source: 'opencode' | 'antigravity' | false,
  taskId: string,
  connection: RuntimeConnection | null,
  request: WorkspaceRequestEffect,
) {
  const [lookup, setLookup] = useState<{
    taskId: string
    connection: RuntimeConnection
    source: Exclude<typeof source, false>
    skills: NativeSkill[]
  }>()
  useEffect(() => {
    setLookup(undefined)
    if (!source || !connection) return
    const controller = new AbortController()
    let next: ReturnType<typeof setTimeout> | undefined
    let inFlight = false
    const clearScheduled = () => {
      if (next !== undefined) {
        clearTimeout(next)
        next = undefined
      }
    }
    const isHidden = () =>
      typeof document !== 'undefined' && document.visibilityState === 'hidden'
    const refresh = async () => {
      if (controller.signal.aborted || inFlight || isHidden()) return
      clearScheduled()
      inFlight = true
      let ok = false
      try {
        const skills = await runClientEffect(
          request('/api/tasks/native-skills', { id: taskId }, nativeSkillsSchema),
          controller.signal,
        )
        ok = true
        if (!controller.signal.aborted) setLookup({ taskId, connection, source, skills })
      } catch {
        // Keep the last catalog through a transient provider error and retry while visible.
      } finally {
        inFlight = false
      }
      if (!controller.signal.aborted && !isHidden()) {
        next = setTimeout(refresh, ok ? STEADY_POLL_MS : RETRY_POLL_MS)
      }
    }
    const onVisibilityChange = () => {
      if (isHidden()) {
        clearScheduled()
      } else if (!inFlight) {
        void refresh()
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange)
    }
    void refresh()
    return () => {
      controller.abort()
      clearScheduled()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
    }
  }, [source, taskId, connection, request])
  return source &&
    lookup?.source === source &&
    lookup.taskId === taskId &&
    lookup.connection === connection
    ? lookup.skills
    : undefined
}
