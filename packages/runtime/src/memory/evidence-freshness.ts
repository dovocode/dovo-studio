import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

export type MemoryEvidenceCitation = {
  relativePath: string
  sha256: string
}

export type MemoryFreshnessResult = {
  status: 'fresh' | 'stale' | 'missing'
  changedFiles: string[]
  missingFiles: string[]
  marker?: string
}

export async function computeFileSha256(filePath: string): Promise<string> {
  const buf = await readFile(filePath)
  return createHash('sha256').update(buf).digest('hex')
}

/**
 * Self-Expiring Bot Memory: re-hash cited repository files against an authorized checkout
 * before injecting a learned note into a worker's context.
 */
export async function verifyMemoryEvidence(
  repoCwd: string,
  citations: readonly MemoryEvidenceCitation[],
): Promise<MemoryFreshnessResult> {
  if (!citations.length) return { status: 'fresh', changedFiles: [], missingFiles: [] }
  const root = resolve(repoCwd)
  const changedFiles: string[] = []
  const missingFiles: string[] = []
  for (const citation of citations) {
    if (citation.relativePath.includes('..') || citation.relativePath.startsWith('/')) {
      missingFiles.push(citation.relativePath)
      continue
    }
    const target = resolve(root, citation.relativePath)
    if (!target.startsWith(root)) {
      missingFiles.push(citation.relativePath)
      continue
    }
    try {
      const current = await computeFileSha256(target)
      if (current !== citation.sha256) changedFiles.push(citation.relativePath)
    } catch {
      missingFiles.push(citation.relativePath)
    }
  }
  if (missingFiles.length) {
    return {
      status: 'missing',
      changedFiles,
      missingFiles,
      marker: `Stale memory: cited file(s) missing (${missingFiles.join(', ')}). Re-verify before relying on this note.`,
    }
  }
  if (changedFiles.length) {
    return {
      status: 'stale',
      changedFiles,
      missingFiles,
      marker: `Stale memory: cited file(s) changed (${changedFiles.join(', ')}). Re-verify before relying on this note.`,
    }
  }
  return { status: 'fresh', changedFiles: [], missingFiles: [] }
}
