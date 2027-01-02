import { useSyncExternalStore } from 'react'
import type { CaptainWakeMode } from '@dovo/protocol'

export type MobileCaptainDraft = {
  readonly enabled: boolean
  readonly rules: string
  readonly wake: CaptainWakeMode
}

const DEFAULT_DRAFT: MobileCaptainDraft = {
  enabled: false,
  rules: '',
  wake: 'manual',
}

const drafts = new Map<string, MobileCaptainDraft>()
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getMobileCaptainDraft(taskId: string): MobileCaptainDraft {
  return drafts.get(taskId) ?? DEFAULT_DRAFT
}

export function setMobileCaptainDraft(
  taskId: string,
  next: Partial<MobileCaptainDraft>,
): MobileCaptainDraft {
  const current = drafts.get(taskId) ?? DEFAULT_DRAFT
  const updated: MobileCaptainDraft = {
    enabled: next.enabled ?? current.enabled,
    rules: next.rules ?? current.rules,
    wake: next.wake ?? current.wake,
  }
  if (!updated.enabled && !updated.rules.trim() && updated.wake === 'manual') {
    drafts.delete(taskId)
  } else {
    drafts.set(taskId, updated)
    if (drafts.size > 100) {
      const oldest = drafts.keys().next().value
      if (oldest) drafts.delete(oldest)
    }
  }
  notify()
  return updated
}

export function clearMobileCaptainDraft(taskId: string) {
  if (!drafts.has(taskId)) return
  drafts.delete(taskId)
  notify()
}

export function useMobileCaptainDraft(taskId: string): MobileCaptainDraft {
  return useSyncExternalStore(
    subscribe,
    () => getMobileCaptainDraft(taskId),
    () => DEFAULT_DRAFT,
  )
}
