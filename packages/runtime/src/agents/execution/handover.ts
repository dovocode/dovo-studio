import type { ChatMessage, TaskTurn } from '@dovo/protocol'
import { HttpError, RuntimeOperationError, errorMessage } from '../../errors.js'
import type { AgentAdapter, AgentRun } from './types.js'

/** A foreground request cannot replace a session that still owns native work. */
export class NativeSessionBusyError extends HttpError {
  constructor(message: string) {
    super(409, message)
  }
}
export class NativeForegroundCancelled extends Error {
  constructor() {
    super('Foreground work cancelled')
  }
}
export const preservesNativeSession = (error: unknown): boolean =>
  error instanceof NativeSessionBusyError ||
  error instanceof NativeForegroundCancelled ||
  (error instanceof RuntimeOperationError && preservesNativeSession(error.cause))

// A byte budget is deliberately conservative and independent of a provider's tokenizer.
// Leave native instructions, tools, image inputs and output room to the provider.
export const HANDOVER_BYTES = 64_000
const omittedHistory =
  '[Earlier conversation omitted from this provider handover to leave context space. The full transcript remains saved in Dovo. Use the original request, recent conversation and current files; do not assume omitted work is complete.]'

/** Keep requests intact. Only historical messages may be omitted; stored history is untouched. */
export function handoverHistory(
  messages: readonly ChatMessage[],
  pendingIds: ReadonlySet<string>,
  compose: (messages: readonly ChatMessage[], omitted: boolean) => string,
  budget = HANDOVER_BYTES,
) {
  const fits = (selected: readonly ChatMessage[], omitted: boolean) =>
    Buffer.byteLength(compose(selected, omitted), 'utf8') <= budget
  if (fits(messages, false)) return { messages: [...messages], prompt: compose(messages, false) }
  const firstUser = messages.find((message) => message.role === 'user')
  const lastUser = [...messages].reverse().find((message) => message.role === 'user')
  const required = new Set([firstUser?.id, lastUser?.id, ...pendingIds])
  const selected = new Set(messages.filter((message) => required.has(message.id)).map((m) => m.id))
  const retained = () => messages.filter((message) => selected.has(message.id))
  if (!fits(retained(), true))
    throw new HttpError(
      413,
      'The original request, pending messages and attached context exceed the handover budget. Shorten the pending input or start a new thread with a summary. The saved conversation has not been changed.',
    )
  // Retain a contiguous recent suffix rather than filling gaps with unrelated old fragments.
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (selected.has(message.id)) continue
    selected.add(message.id)
    if (!fits(retained(), true)) {
      selected.delete(message.id)
      break
    }
  }
  const history = retained()
  return { messages: history, prompt: compose(history, true) }
}

export function handoverNotice(omitted: boolean) {
  return omitted ? omittedHistory : ''
}

/** Return message IDs that already belong to completed turns in the transcript. */
export function completedTurnMessageIds(
  messages: readonly ChatMessage[],
  turns: readonly Pick<TaskTurn, 'id' | 'status' | 'assistantId'>[],
): string[] {
  const lastCompleted = turns.map((turn) => turn.status).lastIndexOf('completed')
  if (lastCompleted < 0) return []
  const completedTurns = new Set(turns.slice(0, lastCompleted + 1).map((turn) => turn.id))
  const lastCompletedTurn = turns[lastCompleted]
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (
      (lastCompletedTurn?.assistantId && message.id === lastCompletedTurn.assistantId) ||
      (message.turnId && completedTurns.has(message.turnId))
    ) {
      return messages.slice(0, index + 1).map((entry) => entry.id)
    }
  }
  return []
}

export function isContextRejection(error: unknown) {
  const message = errorMessage(error)
  return (
    /\b(context_length_exceeded|context_window_exceeded|prompt_too_long)\b/i.test(message) ||
    /\b(?:prompt|input)(?: (?:length|size))? (?:is )?too (?:long|large)\b/i.test(message) ||
    /\bcontext (?:window|length)(?: (?:limit|size))?(?: (?:is|was|has been))? (?:full|exceeded|exhausted)\b/i.test(
      message,
    ) ||
    /\bexceed(?:s|ed)? (?:the |your )?(?:model(?:'s)? )?(?:maximum |available )?context (?:window|length)\b/i.test(
      message,
    ) ||
    /\b(?:input|prompt)(?: (?:length|size))? exceed(?:s|ed)? (?:the )?(?:maximum )?token limit\b/i.test(
      message,
    )
  )
}

/** Require the exact resumed identity, so an unrelated tool's missing session cannot replay work. */
export function isMissingProviderSession(error: unknown, sessionId: string) {
  const message = errorMessage(error)
  if (!sessionId) return false
  // Match the ID belonging to the missing-session report. The same diagnostic can
  // name other sessions or a missing resource inside a session that still exists.
  const idFirst =
    /\b(?:session|thread)(?: id)?\s+(?:"([^"]+)"|'([^']+)'|([^\s,;]+?))(?:: | (?:was |is )?)(?:not found|does not exist|no longer exists|missing)\b/gi
  const missingFirst =
    /\b(?:session|thread)(?: id)? (?:not found|missing):\s*(?:"([^"]+)"|'([^']+)'|([^\s,;]+))/gi
  for (const pattern of [idFirst, missingFirst])
    for (const match of message.matchAll(pattern))
      if ((match[1] ?? match[2] ?? match[3]) === sessionId) return true
  return false
}

/** Match provider rejections caused by a corrupted/unmatched tool-call history in the saved session. */
export function isCorruptedProviderHistory(error: unknown) {
  const message = errorMessage(error)
  return (
    /\binvalid\s+gemini\s+function\s+call\s+history\b/i.test(message) ||
    /\bfunctionCall\s+appears\s+before\s+\d+\s+pending\s+functionResponse\b/i.test(message) ||
    /\bnumber of function response parts\b.*\bequal to number of function call parts\b/i.test(
      message,
    ) ||
    /\bfunction call turn comes immediately after a user turn or after a function response turn\b/i.test(
      message,
    ) ||
    /[`'"]?\btool_use\b[`'"]?\s+ids?\s+were\s+found\s+without\s+[`'"]?\btool_result\b[`'"]?/i.test(
      message,
    ) ||
    /\bassistant message with ['"]?tool_calls['"]? must be followed by tool messages\b/i.test(
      message,
    ) ||
    /\bno tool output found for function call\b/i.test(message) ||
    /\bexpected\s+pending\s+tool\s+step\s+at\s+index\s+\d+,\s*got\s+status\s+CORTEX_STEP_STATUS_[A-Z0-9_]+/i.test(
      message,
    ) ||
    /\bserializer\s+encountered\s+non-tool\s+step\s+\d+\s+of\s+type\s+CORTEX_STEP_TYPE_[A-Z0-9_]+\s+with\s+unexpected\s+status\s+CORTEX_STEP_STATUS_[A-Z0-9_]+/i.test(
      message,
    )
  )
}

/** Only retry a resumed prompt explicitly rejected before acceptance or any interaction. */
export function recoverContext(
  adapter: Pick<AgentAdapter, 'run'>,
  fresh: (run: AgentRun) => Promise<AgentRun>,
  blocked: () => boolean,
): Pick<AgentAdapter, 'run'> {
  return {
    async run(input) {
      let accepted = false
      const mark = () => {
        accepted = true
      }
      try {
        await adapter.run({
          ...input,
          onPromptAccepted: () => {
            mark()
            input.onPromptAccepted?.()
          },
          onText: (text) => {
            if (text) mark()
            input.onText(text)
          },
          onTextReplace: (text, length) => {
            mark()
            input.onTextReplace?.(text, length)
          },
          onEvent: (name, payload, retainedOutput) => {
            // Activity may include tool side effects even if a harness omits acceptance.
            if (/tool|item\/(?:started|completed)|message\/start/i.test(name)) mark()
            input.onEvent?.(name, payload, retainedOutput)
          },
          onSteer: (steer) =>
            input.onSteer?.(
              steer
                ? async (message) => {
                    // Merely publishing the callback is harmless; admitting new input is not.
                    mark()
                    await steer(message)
                  }
                : undefined,
            ),
          ask: (...args) => {
            mark()
            return input.ask(...args)
          },
          approve: (...args) => {
            mark()
            return input.approve(...args)
          },
          onQuestions: (prompt) => {
            mark()
            input.onQuestions?.(prompt)
          },
        })
      } catch (error) {
        if (
          !input.sessionId ||
          input.compact ||
          input.goal ||
          accepted ||
          input.signal.aborted ||
          !(
            isContextRejection(error) ||
            isMissingProviderSession(error, input.sessionId) ||
            isCorruptedProviderHistory(error)
          )
        )
          throw error
        if (blocked())
          throw new NativeSessionBusyError(
            'The provider session needs recovery, but native agents or background commands are still active. Wait for them to finish or stop them before recovering the session.',
          )
        const recovered = await fresh(input)
        input.signal.throwIfAborted()
        // Exactly one fresh attempt. Its errors are surfaced, never retried recursively.
        await adapter.run(recovered)
      }
    },
  }
}
