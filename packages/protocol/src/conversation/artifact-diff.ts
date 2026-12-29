export interface ArtifactDiffLine {
  kind: 'context' | 'add' | 'remove'
  line: string
  oldLine?: number
  newLine?: number
}

/** Compute a bounded line-level diff between two artifact revisions (#90). */
export function diffArtifactRevisions(
  beforeText: string,
  afterText: string,
  maxLines = 400,
): { added: number; removed: number; lines: ArtifactDiffLine[]; truncated: boolean } {
  const before = beforeText.split('\n')
  const after = afterText.split('\n')
  const m = Math.min(before.length, maxLines)
  const n = Math.min(after.length, maxLines)
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i]![j] =
        before[i] === after[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
    }
  }
  const lines: ArtifactDiffLine[] = []
  let i = 0
  let j = 0
  let added = 0
  let removed = 0
  while (i < m && j < n) {
    if (before[i] === after[j]) {
      lines.push({ kind: 'context', line: before[i]!, oldLine: i + 1, newLine: j + 1 })
      i++
      j++
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      lines.push({ kind: 'remove', line: before[i]!, oldLine: i + 1 })
      removed++
      i++
    } else {
      lines.push({ kind: 'add', line: after[j]!, newLine: j + 1 })
      added++
      j++
    }
  }
  while (i < m) {
    lines.push({ kind: 'remove', line: before[i]!, oldLine: i + 1 })
    removed++
    i++
  }
  while (j < n) {
    lines.push({ kind: 'add', line: after[j]!, newLine: j + 1 })
    added++
    j++
  }
  return {
    added,
    removed,
    lines,
    truncated: before.length > maxLines || after.length > maxLines,
  }
}
