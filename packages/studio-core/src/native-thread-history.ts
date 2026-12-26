import { useEffect, useState } from 'react'
import {
  nativeAgentWorking,
  nativeThreadPageSchema,
  type NativeThreadPage,
  type Subagent,
} from '@dovo/protocol'
import type { WorkspaceRequest } from './workspace/context'

export function useNativeThreadHistory(
  request: WorkspaceRequest,
  connected: boolean,
  taskId: string,
  agent: Subagent,
  active = true,
) {
  const [page, setPage] = useState<NativeThreadPage>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [load, setLoad] = useState<{ before?: string; revision: number }>({ revision: 0 })
  const following = agent.forkedSkill === true && nativeAgentWorking(agent)
  const changed = agent.workflowId ? agent.updatedAt : undefined
  useEffect(() => {
    if (!connected || !active) {
      setBusy(false)
      return
    }
    let mounted = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let unchangedPolls = 0
    let lastSignature = ''
    const pageSignature = (value: NativeThreadPage) => {
      const last = value.entries.at(-1)
      return `${value.entries.length}:${last?.id ?? ''}:${last?.text.length ?? 0}`
    }
    const read = async (initial: boolean) => {
      if (initial) {
        setBusy(true)
        setError('')
      }
      try {
        const next = await request(
          '/api/tasks/native-thread',
          {
            taskId,
            id: agent.id,
            provider: agent.provider,
            sessionId: agent.sessionId,
            before: load.before,
          },
          nativeThreadPageSchema,
        )
        if (!mounted) return
        const signature = pageSignature(next)
        if (!initial && signature === lastSignature) {
          unchangedPolls = Math.min(unchangedPolls + 1, 3)
        } else {
          unchangedPolls = 0
          lastSignature = signature
        }
        setError('')
        setPage((previous) => {
          if (!load.before || !previous) return next
          const ids = new Set(next.entries.map((entry) => entry.id))
          return {
            ...next,
            entries: [...next.entries, ...previous.entries.filter((entry) => !ids.has(entry.id))],
          }
        })
      } catch (cause) {
        if (mounted) {
          unchangedPolls = Math.min(unchangedPolls + 1, 3)
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      } finally {
        if (mounted) {
          setBusy(false)
          if (
            following &&
            !load.before &&
            (typeof document === 'undefined' || document.visibilityState !== 'hidden')
          ) {
            const delay = Math.min(6000, 1000 * 2 ** unchangedPolls)
            timer = setTimeout(() => void read(false), delay)
          }
        }
      }
    }
    void read(true)
    return () => {
      mounted = false
      clearTimeout(timer)
    }
  }, [
    active,
    agent.id,
    agent.provider,
    agent.sessionId,
    changed,
    connected,
    following,
    load,
    request,
    taskId,
  ])
  return {
    page,
    error,
    busy,
    refresh: () => setLoad(({ revision }) => ({ revision: revision + 1 })),
    loadBefore: (before: string | undefined) =>
      setLoad(({ revision }) => ({ before, revision: revision + 1 })),
  }
}
