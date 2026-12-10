import { useEffect, useMemo, type ReactNode } from 'react'
import { WorkerPoolContextProvider, useWorkerPool } from '@pierre/diffs/react'
import type { LineDiffTypes } from '@pierre/diffs'
import { useDiffOptions } from './code-themes'

const MAIN_THREAD_MAX_CHARS = 24 * 1024
const AST_LRU_CACHE_SIZE = 64

const hasBundledWorker =
  typeof Worker !== 'undefined' && Boolean((import.meta as { env?: unknown }).env)

function createPierreDiffWorker() {
  return new Worker(new URL('./pierre-diff.worker.ts', import.meta.url), { type: 'module' })
}

function StudioDiffWorkerSync({
  theme,
  lineDiffType,
  tokenizeMaxLineLength,
  maxLineDiffLength,
}: {
  theme: string
  lineDiffType: LineDiffTypes
  tokenizeMaxLineLength: number
  maxLineDiffLength: number
}) {
  const pool = useWorkerPool()
  useEffect(() => {
    if (!pool) return
    void pool
      .setRenderOptions({
        theme,
        lineDiffType,
        tokenizeMaxLineLength,
        maxLineDiffLength,
      })
      .catch(() => {})
  }, [pool, theme, lineDiffType, tokenizeMaxLineLength, maxLineDiffLength])
  return null
}

/**
 * Shared off-thread `@pierre/highlights` worker pool with an LRU AST cache.
 * Keeps small diffs synchronous on the main thread (<= 24 KB) and offloads large diffs
 * (up to 2 MB+) to background workers so scrolling and navigation stay responsive.
 */
export function StudioDiffWorkerProvider({ children }: { children: ReactNode }) {
  // Register studio & imported themes before the worker pool resolves the active palette.
  const diffs = useDiffOptions()
  const poolOptions = useMemo(
    () => ({
      workerFactory: createPierreDiffWorker,
      poolSize:
        typeof navigator !== 'undefined' && navigator.hardwareConcurrency
          ? Math.min(2, Math.max(1, Math.floor(navigator.hardwareConcurrency / 2)))
          : 2,
      totalASTLRUCacheSize: AST_LRU_CACHE_SIZE,
      mainThreadMaxCharacters: MAIN_THREAD_MAX_CHARS,
    }),
    [],
  )
  const initialHighlighterOptions = useMemo(
    () => ({
      preferredHighlighter: 'highlights' as const,
      theme: diffs.options.theme,
      lineDiffType: diffs.options.lineDiffType,
      tokenizeMaxLineLength: diffs.options.tokenizeMaxLineLength,
      maxLineDiffLength: diffs.options.maxLineDiffLength,
    }),
    // Initialized once when creating the singleton pool; updates flow through StudioDiffWorkerSync.
    [],
  )

  if (!hasBundledWorker) return <>{children}</>
  return (
    <WorkerPoolContextProvider
      poolOptions={poolOptions}
      highlighterOptions={initialHighlighterOptions}
    >
      <StudioDiffWorkerSync
        theme={diffs.options.theme}
        lineDiffType={diffs.options.lineDiffType}
        tokenizeMaxLineLength={diffs.options.tokenizeMaxLineLength}
        maxLineDiffLength={diffs.options.maxLineDiffLength}
      />
      {children}
    </WorkerPoolContextProvider>
  )
}
