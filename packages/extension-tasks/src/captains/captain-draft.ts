import { useSyncExternalStore } from 'react'
import type { CaptainWakeMode } from '@dovo/protocol'

export type CaptainDraftState = {
  readonly enabled: boolean
  readonly rules: string
  readonly wake: CaptainWakeMode
}

const DEFAULT_DRAFT: CaptainDraftState = {
  enabled: false,
  rules: '',
  wake: 'manual',
}

const drafts = new Map<string, CaptainDraftState>()
const listeners = new Set<() => void>()
let nextStartupCaptainArmed = false

function notify() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getCaptainDraft(taskId: string): CaptainDraftState {
  return drafts.get(taskId) ?? DEFAULT_DRAFT
}

export function setCaptainDraft(
  taskId: string,
  next: Partial<CaptainDraftState>,
): CaptainDraftState {
  const current = drafts.get(taskId) ?? DEFAULT_DRAFT
  const updated: CaptainDraftState = {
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

export function clearCaptainDraft(taskId: string) {
  if (!drafts.has(taskId)) return
  drafts.delete(taskId)
  notify()
}

export function armNextStartupCaptain() {
  nextStartupCaptainArmed = true
}

export function consumeArmedStartupCaptain(): boolean {
  if (!nextStartupCaptainArmed) return false
  nextStartupCaptainArmed = false
  return true
}

export function useCaptainDraft(taskId: string): CaptainDraftState {
  return useSyncExternalStore(
    subscribe,
    () => getCaptainDraft(taskId),
    () => DEFAULT_DRAFT,
  )
}
