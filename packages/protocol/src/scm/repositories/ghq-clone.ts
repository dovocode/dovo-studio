import { Schema } from 'effect'
import { maxValue, minValue, mutableStruct } from '../../shared/schema.js'

export const ghqClonePreviewSchema = mutableStruct({
  host: maxValue(minValue(Schema.String, 1), 160),
  ownerPath: maxValue(minValue(Schema.String, 1), 240),
  repoName: maxValue(minValue(Schema.String, 1), 160),
  relativePath: maxValue(minValue(Schema.String, 1), 500),
  fullPath: maxValue(minValue(Schema.String, 1), 1200),
})
export type GhqClonePreview = Schema.Schema.Type<typeof ghqClonePreviewSchema>

function sanitizeSegment(segment: string): string | null {
  const cleaned = segment.trim().replace(/\.git$/i, '')
  if (!cleaned || cleaned === '.' || cleaned === '..' || /[\\/\0]/.test(cleaned)) {
    return null
  }
  return cleaned
}

/** Resolve a `ghq`-style deterministic repository path `<root>/<host>/<owner>/<repo>`
 * from HTTPS, HTTP (LAN/VPN Git servers), SSH (`ssh://`), or SCP (`git@host:owner/repo.git`) clone URLs. */
export function resolveGhqClonePath(rootDir: string, cloneUrl: string): GhqClonePreview | null {
  const raw = cloneUrl.trim()
  if (!raw) return null

  let host = ''
  let pathPart = ''

  const scpMatch = /^(?:[^@\s]+@)?([A-Za-z0-9.-]+):([^/\s].+)$/.exec(raw)
  if (scpMatch && !/^[a-z]+:\/\//i.test(raw)) {
    host = scpMatch[1]!.toLowerCase()
    pathPart = scpMatch[2]!
  } else {
    try {
      const parsed = new URL(raw)
      if (!parsed.hostname) return null
      host = parsed.hostname.toLowerCase()
      pathPart = parsed.pathname.replace(/^\/+/, '')
    } catch {
      return null
    }
  }

  const rawSegments = pathPart
    .replace(/\/+$/, '')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)

  if (rawSegments.length < 2) return null
  const sanitized = rawSegments.map(sanitizeSegment)
  if (sanitized.some((s) => s === null)) return null
  const segments = sanitized as string[]
  const repoName = segments[segments.length - 1]!
  const ownerSegments = segments.slice(0, -1)
  const ownerPath = ownerSegments.join('/')
  const relativePath = `${host}/${ownerPath}/${repoName}`
  const trimmedRoot = rootDir.replace(/[\\/]+$/, '')
  const fullPath = trimmedRoot ? `${trimmedRoot}/${relativePath}` : relativePath

  return {
    host,
    ownerPath,
    repoName,
    relativePath,
    fullPath,
  }
}
