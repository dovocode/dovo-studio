import type { BrowserTabState } from '@dovo/protocol'
import type { BrowserTab } from './shared-browser-tabs'

export type BrowserSplitPair = {
  left: string
  right: string
}

const SPLIT_STORAGE_PREFIX = 'dovo:browser-split:'
const SPLIT_RATIO_PREFIX = 'dovo:browser-split-ratio:'

function splitStorageKey(scope: string): string {
  return `${SPLIT_STORAGE_PREFIX}${scope}`
}

function splitRatioStorageKey(scope: string): string {
  return `${SPLIT_RATIO_PREFIX}${scope}`
}

export function clampBrowserSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5
  return Math.min(0.8, Math.max(0.2, Math.round(ratio * 1000) / 1000))
}

function safeLocalStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

/** Restore a persisted split-view ratio (left pane fraction, 0.2..0.8) for the given scope. */
export function readPersistedSplitRatio(scope: string): number {
  const storage = scope ? safeLocalStorage() : undefined
  if (!storage) return 0.5
  try {
    const raw = storage.getItem(splitRatioStorageKey(scope))
    if (!raw) return 0.5
    return clampBrowserSplitRatio(Number(raw))
  } catch {
    return 0.5
  }
}

/** Persist the split-view ratio for the given browser scope. */
export function savePersistedSplitRatio(scope: string, ratio: number): void {
  const storage = scope ? safeLocalStorage() : undefined
  if (!storage) return
  try {
    storage.setItem(splitRatioStorageKey(scope), String(clampBrowserSplitRatio(ratio)))
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

/** Restore a persisted split-view tab pair for the given browser scope. */
export function readPersistedSplitPair(scope: string): BrowserSplitPair | undefined {
  const storage = scope ? safeLocalStorage() : undefined
  if (!storage) return undefined
  try {
    const raw = storage.getItem(splitStorageKey(scope))
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<BrowserSplitPair> | null
    if (
      parsed &&
      typeof parsed.left === 'string' &&
      parsed.left.trim() &&
      typeof parsed.right === 'string' &&
      parsed.right.trim() &&
      parsed.left !== parsed.right
    ) {
      return { left: parsed.left, right: parsed.right }
    }
  } catch {
    return undefined
  }
  return undefined
}

/** Persist or clear the split-view tab pair for the given browser scope. */
export function savePersistedSplitPair(scope: string, pair: BrowserSplitPair | undefined): void {
  const storage = scope ? safeLocalStorage() : undefined
  if (!storage) return
  try {
    if (!pair || !pair.left || !pair.right || pair.left === pair.right) {
      storage.removeItem(splitStorageKey(scope))
    } else {
      storage.setItem(splitStorageKey(scope), JSON.stringify(pair))
    }
  } catch {
    // Ignore private-mode or quota storage errors.
  }
}

/** Filter browser tabs by title, URL, host, or live page title. */
export function filterBrowserTabsByQuery(
  tabs: readonly BrowserTab[],
  query: string,
  stateByTabId?: ReadonlyMap<string, BrowserTabState>,
): BrowserTab[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return [...tabs]
  const terms = normalized.split(/\s+/).filter(Boolean)
  return tabs.filter((tab) => {
    const state = stateByTabId?.get(tab.id)
    const haystack = [tab.title, tab.url, state?.title, state?.url]
      .filter((part): part is string => typeof part === 'string' && part.length > 0)
      .join(' ')
      .toLowerCase()
    return terms.every((term) => haystack.includes(term))
  })
}

export type BrowserMemoryBadge = {
  label: string
  level: 'normal' | 'warn' | 'high'
  mb: number
}

/** Format a browser renderer working-set size in KiB as a compact badge. */
export function formatBrowserMemoryBadge(
  workingSetKiB: number | undefined,
): BrowserMemoryBadge | undefined {
  if (typeof workingSetKiB !== 'number' || !Number.isFinite(workingSetKiB) || workingSetKiB <= 0) {
    return undefined
  }
  const mb = workingSetKiB / 1024
  const label = mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`
  const level = mb >= 1024 ? 'high' : mb >= 512 ? 'warn' : 'normal'
  return { label, level, mb }
}
