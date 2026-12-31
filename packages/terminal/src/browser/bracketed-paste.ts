const PASTE_START = '\x1b[200~'
const PASTE_END = '\x1b[201~'
/** The same end marker written with the single-byte CSI control. */
const PASTE_END_C1 = '\x9b201~'

/** Wraps pasted text so that nothing inside it can end the paste and run as typed input. */
export function bracketPaste(text: string) {
  return PASTE_START + withoutPasteEnd(text) + PASTE_END
}

function withoutPasteEnd(text: string) {
  if (!text.includes(PASTE_END) && !text.includes(PASTE_END_C1)) return text
  // Removing one marker can join the halves of another, so match against the kept text.
  const kept: string[] = []
  for (const char of text) {
    kept.push(char)
    if (char !== '~') continue
    for (const marker of [PASTE_END, PASTE_END_C1])
      if (kept.slice(-marker.length).join('') === marker) kept.length -= marker.length
  }
  return kept.join('')
}
