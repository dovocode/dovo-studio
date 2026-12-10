import { useEffect, useInsertionEffect, useRef, useState, type ReactNode } from 'react'
import { WorkerPoolContext } from '@pierre/diffs/react'
import {
  getOrCreateWorkerPoolSingleton,
  terminateWorkerPoolSingleton,
  type WorkerPoolManager,
} from '@pierre/diffs/worker'
import type { LineDiffTypes } from '@pierre/diffs'
import { onStudioDiffWorkerNeeded, useDiffOptions } from './code-themes'

const MAIN_THREAD_MAX_CHARS = 24 * 1024
const AST_LRU_CACHE_SIZE = 64

const hasBundledWorker =
  typeof Worker !== 'undefined' && Boolean((import.meta as { env?: unknown }).env)

let mountedProviders = 0

function createPierreDiffWorker() {
  return new Worker(new URL('./pierre-diff.worker.ts', import.meta.url), { type: 'module' })
}

type SyncedOptions = {
  theme: string
  lineDiffType: LineDiffTypes
  tokenizeMaxLineLength: number
  maxLineDiffLength: number
}

/**
 * Shared off-thread `@pierre/highlights` worker pool with an LRU AST cache.
 * Stays idle at startup (zero worker bundle downloads or threads) until a diff or file
 * over 24 KB requests off-thread highlighting, then shares the singleton pool across views.
 */
export function StudioDiffWorkerProvider({ children }: { children: ReactNode }) {
  const diffs = useDiffOptions()
  const [pool, setPool] = useState<WorkerPoolManager | undefined>(undefined)
  const latestOptions = useRef<SyncedOptions>({
    theme: diffs.options.theme,
    lineDiffType: diffs.options.lineDiffType,
    tokenizeMaxLineLength: diffs.options.tokenizeMaxLineLength,
    maxLineDiffLength: diffs.options.maxLineDiffLength,
  })
  latestOptions.current = {
    theme: diffs.options.theme,
    lineDiffType: diffs.options.lineDiffType,
    tokenizeMaxLineLength: diffs.options.tokenizeMaxLineLength,
    maxLineDiffLength: diffs.options.maxLineDiffLength,
  }
  const syncedOptions = useRef<SyncedOptions | null>(null)

  useInsertionEffect(() => {
    mountedProviders++
    return () => {
      mountedProviders--
    }
  }, [])

  useEffect(() => {
    if (!hasBundledWorker) return
    return onStudioDiffWorkerNeeded(() => {
      setPool((current) => {
        if (current) return current
        const initial = { ...latestOptions.current }
        syncedOptions.current = initial
        return getOrCreateWorkerPoolSingleton({
          poolOptions: {
            workerFactory: createPierreDiffWorker,
            poolSize:
              typeof navigator !== 'undefined' && navigator.hardwareConcurrency
                ? Math.min(2, Math.max(1, Math.floor(navigator.hardwareConcurrency / 2)))
                : 2,
            totalASTLRUCacheSize: AST_LRU_CACHE_SIZE,
            mainThreadMaxCharacters: MAIN_THREAD_MAX_CHARS,
          },
          highlighterOptions: {
            preferredHighlighter: 'highlights',
            ...initial,
          },
        })
      })
    })
  }, [])

  useEffect(() => {
    if (!pool) return
    const next = latestOptions.current
    const prev = syncedOptions.current
    if (
      prev &&
      prev.theme === next.theme &&
      prev.lineDiffType === next.lineDiffType &&
      prev.tokenizeMaxLineLength === next.tokenizeMaxLineLength &&
      prev.maxLineDiffLength === next.maxLineDiffLength
    ) {
      return
    }
    syncedOptions.current = { ...next }
    void pool.setRenderOptions(next).catch(() => {})
  }, [
    pool,
    diffs.options.theme,
    diffs.options.lineDiffType,
    diffs.options.tokenizeMaxLineLength,
    diffs.options.maxLineDiffLength,
  ])

  useEffect(() => {
    return () => {
      if (mountedProviders === 0) terminateWorkerPoolSingleton()
    }
  }, [])

  return <WorkerPoolContext.Provider value={pool}>{children}</WorkerPoolContext.Provider>
}
