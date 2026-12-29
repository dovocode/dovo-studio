export type PastedPart = { kind: 'text' | 'diff'; text: string }

const hunkHeader = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/
const fileHeader =
  /^(?:diff --git |diff -|index [0-9a-f]+\.\.[0-9a-f]+|--- |\+\+\+ |new file mode |deleted file mode |old mode |new mode |similarity index |rename from |rename to |copy from |copy to |Binary files )/

/** Where a hunk ends, from the line counts in its header. Returns undefined if the body disagrees. */
function hunkEnd(lines: readonly string[], start: number) {
  const header = hunkHeader.exec(lines[start])
  if (!header) return undefined
  let before = header[1] === undefined ? 1 : Number(header[1])
  let after = header[2] === undefined ? 1 : Number(header[2])
  let at = start + 1
  while (at < lines.length && (before > 0 || after > 0)) {
    const marker = lines[at][0]
    if (marker === '-') before--
    else if (marker === '+') after--
    // Some tools already dropped the space from an empty context line.
    else if (marker === ' ' || lines[at] === '') {
      before--
      after--
    } else if (marker !== '\\') return undefined
    at++
  }
  if (before !== 0 || after !== 0) return undefined
  while (at < lines.length && lines[at].startsWith('\\ ')) at++
  return at
}

/**
 * Splits a paste into prose and unified diffs. Diff text is returned verbatim, including context
 * lines that contain a single space, because a patch without them no longer applies.
 */
export function splitUnifiedDiffPaste(input: string): PastedPart[] {
  const lines = input.replace(/\r\n?/g, '\n').split('\n')
  const parts: PastedPart[] = []
  const append = (kind: PastedPart['kind'], from: number, to: number) => {
    if (from >= to) return
    const text = lines.slice(from, to).join('\n')
    if (kind === 'text' && !text.trim()) return
    parts.push({ kind, text })
  }
  let copied = 0
  let at = 0
  while (at < lines.length) {
    const start = at
    while (at < lines.length && fileHeader.test(lines[at])) at++
    let end: number | undefined
    for (let next = hunkEnd(lines, at); next !== undefined; next = hunkEnd(lines, end)) {
      end = next
      if (end >= lines.length) break
    }
    if (end === undefined) {
      at = Math.max(at, start + 1)
      continue
    }
    append('text', copied, start)
    // Several files in one patch stay together, including the blank lines Git never adds.
    const previous = parts.at(-1)
    if (previous?.kind === 'diff' && copied === start)
      previous.text += `\n${lines.slice(start, end).join('\n')}`
    else append('diff', start, end)
    copied = end
    at = end
  }
  append('text', copied, lines.length)
  return parts
}
