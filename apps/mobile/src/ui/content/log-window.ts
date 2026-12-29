export const logWindowLines = 200
/** One giant line, such as minified output, costs as much to lay out as many short lines. */
const charactersPerLine = 160

/** The last lines of a log. Reads only that end, so the cost does not grow with the log. */
export function logWindow(text: string, lines = logWindowLines) {
  const limit = Math.max(1, lines)
  const earliest = Math.max(0, text.length - limit * charactersPerLine)
  let start = text.endsWith('\n') ? text.length - 1 : text.length
  for (let count = 0; count < limit; count++) {
    const previous = start > 0 ? text.lastIndexOf('\n', start - 1) : -1
    if (previous < earliest) {
      start = earliest
      break
    }
    start = previous
  }
  if (start === 0) return { text, earlier: false }
  // Start after the line break, and never inside a surrogate pair.
  const from = text[start] === '\n' || /[\udc00-\udfff]/.test(text[start] ?? '') ? start + 1 : start
  return { text: text.slice(from), earlier: true }
}
