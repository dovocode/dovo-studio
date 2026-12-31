import { useApplicationState } from '@dovo/studio-core/state'
import { useCallback, type Dispatch, type SetStateAction } from 'react'
import { useSelectedWorkspace } from '../workspace-selector'

/** Small navigation fields and drafts only; never retain mounted views or request closures. */
export function createPullStateCache<T>(limit: number) {
  const entries = new Map<string, T>()
  const listeners = new Set<() => void>()
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    read(key: string) {
      const value = entries.get(key)
      if (value !== undefined) {
        entries.delete(key)
        entries.set(key, value)
      }
      return value
    },
    write(key: string, value: T) {
      entries.delete(key)
      entries.set(key, value)
      while (entries.size > limit) {
        const oldest = entries.keys().next().value
        if (oldest === undefined) break
        entries.delete(oldest)
      }
      for (const listener of listeners) listener()
    },
    delete(key: string) {
      if (entries.delete(key)) {
        for (const listener of listeners) listener()
      }
    },
  }
}

export function useRetainedPullState<T>(
  cache: ReturnType<typeof createPullStateCache<T>>,
  key: string,
  initial: T,
  retain = true,
): readonly [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useApplicationState(() => ({
    key,
    value: retain ? (cache.read(key) ?? initial) : initial,
  }))
  const value = state.key === key ? state.value : retain ? (cache.read(key) ?? initial) : initial
  const set = useCallback<Dispatch<SetStateAction<T>>>(
    (update) => {
      setState((current) => {
        const previous =
          current.key === key ? current.value : retain ? (cache.read(key) ?? initial) : initial
        const next = typeof update === 'function' ? (update as (value: T) => T)(previous) : update
        if (Object.is(next, initial)) cache.delete(key)
        else cache.write(key, next)
        return { key, value: next }
      })
    },
    [cache, key, initial, retain, setState],
  )
  return [value, set]
}

/** The scoped owner and account binding are part of every PR draft's identity. */
export function usePullStateKey(
  repositoryId: string,
  number: number,
  account?: string,
  url?: string,
) {
  return useSelectedWorkspace((store) => {
    const repository = store.workspace.repositories.find((repo) => repo.id === repositoryId)
    return JSON.stringify([
      store.activeRuntimeId,
      store.connection?.address,
      repositoryId,
      repository?.path,
      repository?.forge,
      account,
      url,
      number,
    ])
  }, Object.is)
}
