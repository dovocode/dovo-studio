import { useSyncExternalStore } from 'react'
import {
  directorDrafts,
  emptyDirectorStartDraft,
  type DirectorStartDraft,
} from '@dovo/studio-core/directors'

/** Saved on this device, so a restart or a reload keeps a Director that was not started yet. */
export type CaptainDraftState = DirectorStartDraft

export const getCaptainDraft = directorDrafts.get
export const setCaptainDraft = directorDrafts.set
export const clearCaptainDraft = directorDrafts.clear

let nextStartupDraft: Partial<CaptainDraftState> | undefined

/** The next new thread starts as a Director with these settings. */
export function armNextStartupCaptain(draft: Partial<CaptainDraftState> = {}) {
  nextStartupDraft = draft
}

export function consumeArmedStartupCaptain(): Partial<CaptainDraftState> | undefined {
  const armed = nextStartupDraft
  nextStartupDraft = undefined
  return armed
}

export function useCaptainDraft(taskId: string): CaptainDraftState {
  return useSyncExternalStore(
    directorDrafts.subscribe,
    () => getCaptainDraft(taskId),
    () => emptyDirectorStartDraft,
  )
}
