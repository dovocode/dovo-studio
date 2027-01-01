import { classifyTerminalPasteRisk } from '@dovo/protocol'

/** A terminal that receives input typed or pasted into another one. */
export interface TerminalPeer {
  send: (text: string, paste: boolean) => void
  hasBracketedPaste: () => boolean
  /** False while the terminal is disconnected, hidden or read-only. */
  canReceive: () => boolean
}

/** Where a paste goes. The scope changes each time the source loses or regains its input. */
export interface PasteDestination {
  scope: number
  receivers: readonly TerminalPeer[]
}

export function isSameDestination(
  confirmed: PasteDestination,
  current: PasteDestination | null,
): boolean {
  return (
    current !== null &&
    current.scope === confirmed.scope &&
    current.receivers.length === confirmed.receivers.length &&
    current.receivers.every((receiver) => confirmed.receivers.includes(receiver))
  )
}

export interface PasteWarning {
  /** `runs-lines` when a program can run each line at once, `large` when only the size is unusual. */
  reason: 'runs-lines' | 'large'
  lineCount: number
}

/**
 * The warning to confirm, or null when the paste may go ahead. A program without bracketed paste
 * runs each line at once, so one such receiver is enough to ask. "Do not ask again" covers the
 * terminal it was chosen in, never the other terminals in a broadcast.
 */
export function pasteWarning(
  text: string,
  terminal: { hasBracketedPaste: boolean; skipConfirmation: boolean },
  receivers: readonly Pick<TerminalPeer, 'hasBracketedPaste'>[],
): PasteWarning | null {
  if (terminal.skipConfirmation && !receivers.length) return null
  const bracketed =
    (terminal.hasBracketedPaste || terminal.skipConfirmation) &&
    receivers.every((receiver) => receiver.hasBracketedPaste())
  const { needsConfirmation, lineCount } = classifyTerminalPasteRisk(text, bracketed)
  return needsConfirmation ? { reason: bracketed ? 'large' : 'runs-lines', lineCount } : null
}
