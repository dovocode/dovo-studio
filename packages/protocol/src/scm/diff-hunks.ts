export interface UnifiedDiffHunk {
  index: number
  header: string
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: string[]
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/

/** Parse unified diff hunks for a single file patch. */
export function parseUnifiedHunks(patch: string): UnifiedDiffHunk[] {
  const rawLines = patch.replace(/\r\n/g, '\n').split('\n')
  const hunks: UnifiedDiffHunk[] = []
  let current: UnifiedDiffHunk | null = null
  let oldSeen = 0
  let newSeen = 0

  for (const line of rawLines) {
    const hunkComplete: boolean =
      current !== null && oldSeen >= current.oldLines && newSeen >= current.newLines
    const match: RegExpExecArray | null = !current || hunkComplete ? HUNK_HEADER.exec(line) : null
    if (match) {
      if (current) hunks.push(current)
      current = {
        index: hunks.length,
        header: line,
        oldStart: Number(match[1]),
        oldLines: match[2] === undefined ? 1 : Number(match[2]),
        newStart: Number(match[3]),
        newLines: match[4] === undefined ? 1 : Number(match[4]),
        lines: [],
      }
      oldSeen = 0
      newSeen = 0
      continue
    }
    if (!current) continue
    if (
      hunkComplete &&
      (line.startsWith('diff --git ') || line.startsWith('--- ') || line.startsWith('+++ '))
    ) {
      break
    }
    if (line === '\\ No newline at end of file') {
      current.lines.push(line)
    } else if (line.startsWith(' ')) {
      current.lines.push(line)
      oldSeen++
      newSeen++
    } else if (line.startsWith('-')) {
      current.lines.push(line)
      oldSeen++
    } else if (line.startsWith('+')) {
      current.lines.push(line)
      newSeen++
    }
  }
  if (current) hunks.push(current)
  return hunks
}

/**
 * Revert exactly one hunk from `after` back to its `before` lines while preserving all other hunks.
 * Returns `null` if the hunk cannot be cleanly matched against `after`.
 */
export function discardUnifiedHunk(after: string, hunk: UnifiedDiffHunk): string | null {
  const hadTrailingNewline = after.endsWith('\n')
  const lines = hadTrailingNewline
    ? after.slice(0, -1).split('\n')
    : after === ''
      ? []
      : after.split('\n')

  const expectedNew: string[] = []
  const replacementOld: string[] = []
  let oldNoNewline = false
  let newNoNewline = false
  let lastTag: ' ' | '+' | '-' | null = null

  for (const raw of hunk.lines) {
    if (raw === '\\ No newline at end of file') {
      if (lastTag === '-') oldNoNewline = true
      else if (lastTag === '+') newNoNewline = true
      else {
        oldNoNewline = true
        newNoNewline = true
      }
      continue
    }
    const tag = raw[0] as ' ' | '+' | '-'
    const body = raw.slice(1)
    lastTag = tag
    if (tag === ' ') {
      expectedNew.push(body)
      replacementOld.push(body)
    } else if (tag === '+') {
      expectedNew.push(body)
    } else if (tag === '-') {
      replacementOld.push(body)
    }
  }

  const startIndex = hunk.newStart === 0 ? 0 : hunk.newStart - 1
  if (startIndex < 0 || startIndex + expectedNew.length > lines.length) return null
  for (let i = 0; i < expectedNew.length; i++) {
    if (lines[startIndex + i] !== expectedNew[i]) return null
  }

  const nextLines = [
    ...lines.slice(0, startIndex),
    ...replacementOld,
    ...lines.slice(startIndex + expectedNew.length),
  ]

  if (nextLines.length === 0) return ''
  const trailingNewline = newNoNewline ? !oldNoNewline : oldNoNewline ? false : hadTrailingNewline
  return trailingNewline ? `${nextLines.join('\n')}\n` : nextLines.join('\n')
}

/** Compute unified diff hunks directly from `before` and `after` file contents (3-line context). */
export function buildUnifiedHunksFromTexts(before: string, after: string): UnifiedDiffHunk[] {
  if (before === after) return []
  const oldLines =
    before === '' ? [] : (before.endsWith('\n') ? before.slice(0, -1) : before).split('\n')
  const newLines =
    after === '' ? [] : (after.endsWith('\n') ? after.slice(0, -1) : after).split('\n')

  // Find contiguous changed blocks using prefix/suffix trimming + line-by-line scan.
  let prefix = 0
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++
  }
  let suffix = 0
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++
  }
  const oldEnd = oldLines.length - suffix
  const newEnd = newLines.length - suffix
  const ctxStart = Math.max(0, prefix - 3)
  const ctxOldEnd = Math.min(oldLines.length, oldEnd + 3)
  const ctxNewEnd = Math.min(newLines.length, newEnd + 3)

  const lines: string[] = []
  for (let i = ctxStart; i < prefix; i++) lines.push(` ${oldLines[i]}`)
  for (let i = prefix; i < oldEnd; i++) lines.push(`-${oldLines[i]}`)
  for (let i = prefix; i < newEnd; i++) lines.push(`+${newLines[i]}`)
  for (let i = oldEnd; i < ctxOldEnd; i++) lines.push(` ${oldLines[i]}`)

  const oldCount = ctxOldEnd - ctxStart
  const newCount = ctxNewEnd - ctxStart
  const oldStart = oldCount === 0 ? ctxStart : ctxStart + 1
  const newStart = newCount === 0 ? ctxStart : ctxStart + 1
  return [
    {
      index: 0,
      header: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
      oldStart,
      oldLines: oldCount,
      newStart,
      newLines: newCount,
      lines,
    },
  ]
}

/** Format a concise prompt asking the agent to revise a specific hunk. */
export function formatHunkRevisePrompt(path: string, hunk: UnifiedDiffHunk): string {
  const endLine = hunk.newStart + Math.max(0, hunk.newLines - 1)
  return `Please revise ${path} around lines ${hunk.newStart}-${endLine} (${hunk.header}): `
}
