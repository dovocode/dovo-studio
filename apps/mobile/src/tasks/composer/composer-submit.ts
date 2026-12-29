export type ComposerSubmitPreference = 'newline' | 'send'

export type ComposerSubmitTextProps = {
  readonly submitBehavior: 'newline' | 'submit'
  readonly blurOnSubmit: false
  readonly returnKeyType: 'default' | 'send'
}

export type ComposerSelection = {
  readonly start: number
  readonly end: number
}

export type ComposerSubmitOutcome =
  | {
      readonly kind: 'newline'
      readonly text: string
      readonly selection: ComposerSelection
      readonly retainFocus: true
    }
  | {
      readonly kind: 'send'
      readonly retainFocus: true
    }
  | {
      readonly kind: 'noop'
      readonly retainFocus: true
    }

/** Maps send preference to consistent Android/TalkBack braille submit props that never blur focus (#53). */
export function resolveComposerSubmitProps(
  preference: ComposerSubmitPreference,
): ComposerSubmitTextProps {
  if (preference === 'send') {
    return {
      submitBehavior: 'submit',
      blurOnSubmit: false,
      returnKeyType: 'send',
    }
  }
  return {
    submitBehavior: 'newline',
    blurOnSubmit: false,
    returnKeyType: 'default',
  }
}

/**
 * Handles a keyboard or Android TalkBack braille submit event consistently across both send preferences (#53).
 * Always keeps focus on the composer for the next message.
 */
export function handleComposerSubmitEvent(input: {
  readonly preference: ComposerSubmitPreference
  readonly text: string
  readonly selection?: ComposerSelection
  readonly canSend: boolean
  readonly nativeInsertedNewline?: boolean
}): ComposerSubmitOutcome {
  if (input.preference === 'send') {
    return input.canSend ? { kind: 'send', retainFocus: true } : { kind: 'noop', retainFocus: true }
  }

  if (input.nativeInsertedNewline) {
    return { kind: 'noop', retainFocus: true }
  }

  const start = Math.max(
    0,
    Math.min(input.text.length, input.selection?.start ?? input.text.length),
  )
  const end = Math.max(start, Math.min(input.text.length, input.selection?.end ?? start))
  const nextText = `${input.text.slice(0, start)}\n${input.text.slice(end)}`
  const caret = start + 1
  return {
    kind: 'newline',
    text: nextText,
    selection: { start: caret, end: caret },
    retainFocus: true,
  }
}
