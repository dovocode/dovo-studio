import { sortDecisionDeckItems, type DecisionDeckItem } from '@dovo/protocol'
import type { KeyboardDecisionDeckItem } from './keyboard-store'

export type WatchPanicKillSwitchState = 'idle' | 'armed' | 'executing' | 'paused'
export type WatchPanicKillSwitchEvent =
  | 'tap_arm'
  | 'tap_cancel'
  | 'tap_confirm'
  | 'completed'
  | 'failed'
  | 'reset'

/** Format a keyboard or Share Sheet "Query repo" prompt matching KeyboardRuntimeClient.swift. */
export function buildCopilotRepoQueryPrompt(input: {
  question?: string
  context: string
  projectName?: string
}): string {
  const project = input.projectName?.trim()
  const scoped =
    project && project !== 'No Project' && project !== 'Auto Scope'
      ? `Query repository ${project}: `
      : 'Query repository: '
  const question =
    input.question?.trim() || 'Explain what in the repository relates to the provided context.'
  const context = input.context.trim()
  return context ? `${scoped}${question}\n\n${context}` : `${scoped}${question}`
}

/** Format a keyboard or Share Sheet "Start fix" prompt matching KeyboardRuntimeClient.swift. */
export function buildCopilotStartFixPrompt(input: {
  context: string
  projectName?: string
}): string {
  const project = input.projectName?.trim()
  const header =
    project && project !== 'No Project' && project !== 'Auto Scope'
      ? `Start fix in ${project}:`
      : 'Start fix:'
  const clean = input.context.trim()
  return clean ? `${header}\n${clean}` : header
}

/** Project protocol DecisionDeckItem records into compact Watch catalog cards without tokens. */
export function projectWatchDecisionDeckCatalog(
  items: readonly DecisionDeckItem[],
  limit = 12,
): KeyboardDecisionDeckItem[] {
  return sortDecisionDeckItems(items)
    .slice(0, Math.max(1, limit))
    .map((item) => ({
      id: item.id,
      kind: item.kind,
      runtimeId: item.runtimeId,
      machineName: item.runtimeName,
      ...(item.taskId ? { taskId: item.taskId } : {}),
      title: item.title.slice(0, 80),
      summary: item.summary.slice(0, 140),
      urgency: item.urgency,
      actionChoices: item.actionChoices,
      createdAt: item.createdAt,
    }))
}

/**
 * Deterministic 2-tap reversible state machine for Apple Watch "Pause All Agents & Relock".
 * First tap arms confirmation (can always be cancelled); second tap triggers execution.
 */
export function reduceWatchPanicKillSwitchState(
  state: WatchPanicKillSwitchState,
  event: WatchPanicKillSwitchEvent,
): WatchPanicKillSwitchState {
  switch (state) {
    case 'idle':
      return event === 'tap_arm' ? 'armed' : 'idle'
    case 'armed':
      if (event === 'tap_cancel' || event === 'reset') return 'idle'
      if (event === 'tap_confirm') return 'executing'
      return 'armed'
    case 'executing':
      if (event === 'completed') return 'paused'
      if (event === 'failed' || event === 'reset') return 'idle'
      return 'executing'
    case 'paused':
      return event === 'reset' || event === 'tap_cancel' ? 'idle' : 'paused'
  }
}
