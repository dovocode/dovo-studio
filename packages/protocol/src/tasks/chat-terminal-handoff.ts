import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableStruct } from '../shared/schema.js'

export const threadExecutionOwnerSchema = Schema.Union([
  mutableStruct({ kind: Schema.Literal('structured-chat') }),
  mutableStruct({
    kind: Schema.Literal('interactive-pty'),
    terminalId: maxValue(minValue(Schema.String, 1), 200),
    providerSessionId: maxValue(minValue(Schema.String, 1), 300),
    startedAt: isoDateTime(Schema.String),
    transcriptWatermark: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
])
export type ThreadExecutionOwner = Schema.Schema.Type<typeof threadExecutionOwnerSchema>

export type ChatTerminalTransition =
  | { ok: true; nextOwner: ThreadExecutionOwner }
  | { ok: false; reason: string }

/** Mutual-exclusion state machine for Chat <-> Interactive PTY handoff.
 * Mirrors `ChatTerminalHandoff` in Lean 4: never two concurrent writers on one provider session. */
export function canStructuredChatSend(owner: ThreadExecutionOwner): boolean {
  return owner.kind === 'structured-chat'
}

export function transitionChatToPty(input: {
  owner: ThreadExecutionOwner
  threadIdle: boolean
  queueEmptyOrPaused: boolean
  providerSupportsResume: boolean
  terminalId: string
  providerSessionId: string
  transcriptWatermark: number
  nowIso: string
}): ChatTerminalTransition {
  if (input.owner.kind === 'interactive-pty') {
    return { ok: false, reason: 'Thread is already owned by an interactive terminal.' }
  }
  if (!input.providerSupportsResume) {
    return { ok: false, reason: 'This provider does not support interactive CLI --resume handoff.' }
  }
  if (!input.threadIdle) {
    return {
      ok: false,
      reason: 'Wait for or stop the current turn before handing off to terminal.',
    }
  }
  if (!input.queueEmptyOrPaused) {
    return { ok: false, reason: 'Pause or clear the prompt queue before handing off to terminal.' }
  }
  return {
    ok: true,
    nextOwner: {
      kind: 'interactive-pty',
      terminalId: input.terminalId,
      providerSessionId: input.providerSessionId,
      startedAt: input.nowIso,
      transcriptWatermark: input.transcriptWatermark,
    },
  }
}

export function transitionPtyToChat(input: {
  owner: ThreadExecutionOwner
  ptyProcessExited: boolean
  watermarkCommitted: boolean
}): ChatTerminalTransition {
  if (input.owner.kind !== 'interactive-pty') {
    return { ok: false, reason: 'Thread is not currently owned by an interactive terminal.' }
  }
  if (!input.ptyProcessExited) {
    return {
      ok: false,
      reason: 'Exit or detach the interactive CLI process before returning to chat.',
    }
  }
  if (!input.watermarkCommitted) {
    return { ok: false, reason: 'Commit ingested terminal turns before unlocking structured chat.' }
  }
  return { ok: true, nextOwner: { kind: 'structured-chat' } }
}
