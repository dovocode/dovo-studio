import { randomUUID } from '@dovo/protocol'

export type ClipKind = 'color' | 'url' | 'json' | 'code' | 'text'

export type ClipAnalysis = {
  kind: ClipKind
  color?: string
  hostname?: string
  prettyJson?: string
  lines: number
  words: number
  chars: number
}

export function extractCssColor(text: string): string | undefined {
  const value = text.trim()
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return value
  if (/^(?:rgb|rgba|hsl|hsla|oklch)\([^)]+\)$/i.test(value)) return value
  return undefined
}

export function classifyClip(text: string): ClipAnalysis {
  const trimmed = text.trim()
  const lines = text ? text.split(/\r?\n/).length : 0
  const words = trimmed ? trimmed.split(/\s+/).length : 0
  const chars = text.length

  const color = extractCssColor(trimmed)
  if (color) {
    return { kind: 'color', color, lines, words, chars }
  }

  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    const parsed = URL.parse(trimmed)
    if (parsed && !parsed.username && !parsed.password) {
      return { kind: 'url', hostname: parsed.hostname, lines, words, chars }
    }
  }

  if (
    trimmed.length <= 24_000 &&
    ((trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']')))
  ) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (typeof parsed === 'object' && parsed !== null) {
        return {
          kind: 'json',
          prettyJson: JSON.stringify(parsed, null, 2),
          lines,
          words,
          chars,
        }
      }
    } catch {
      // fall through to code/text detection
    }
  }

  if (
    lines >= 2 &&
    /(?:function\s+\w+|const\s+\w+\s*=|import\s+.+from|export\s+(?:default|const|function|type|interface)|=>|\{\s*$|\bSELECT\b.+\bFROM\b|^\s*at\s+\S+\s+\(.+:\d+)/im.test(
      trimmed,
    )
  ) {
    return { kind: 'code', lines, words, chars }
  }

  return { kind: 'text', lines, words, chars }
}

export type ClipTimeGroup = 'Pinned' | 'Today' | 'Yesterday' | 'Earlier'

export function formatClipLabel(kind: ClipKind): string {
  switch (kind) {
    case 'color':
      return 'Color'
    case 'url':
      return 'URL'
    case 'json':
      return 'JSON'
    case 'code':
      return 'Code'
    case 'text':
      return 'Text'
  }
}

export function clipSummaryTitle(text: string): string {
  const collapsed = text.trim().replace(/\s+/g, ' ')
  return collapsed || text
}

export function clipTimeGroup(timestamp: number, pinned: boolean, now = Date.now()): ClipTimeGroup {
  if (pinned) return 'Pinned'
  const current = new Date(now)
  const startOfToday = new Date(
    current.getFullYear(),
    current.getMonth(),
    current.getDate(),
  ).getTime()
  if (timestamp >= startOfToday) return 'Today'
  const startOfYesterday = new Date(
    current.getFullYear(),
    current.getMonth(),
    current.getDate() - 1,
  ).getTime()
  if (timestamp >= startOfYesterday) return 'Yesterday'
  return 'Earlier'
}

export function formatClipSize(analysis: Pick<ClipAnalysis, 'chars' | 'words' | 'lines'>): string {
  const parts = [
    `${analysis.chars} ${analysis.chars === 1 ? 'char' : 'chars'}`,
    `${analysis.words} ${analysis.words === 1 ? 'word' : 'words'}`,
  ]
  if (analysis.lines > 1) {
    parts.push(`${analysis.lines} lines`)
  }
  return parts.join(' · ')
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const diff = Math.max(0, now - timestamp)
  const seconds = Math.floor(diff / 1000)
  if (seconds < 45) return 'Just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days === 1) return 'Yesterday'
  if (days < 7) return `${days}d ago`
  return new Date(timestamp).toLocaleDateString()
}

export function generateLauncherValue(kind: 'uuid' | 'password' | 'timestamp', now = Date.now()) {
  if (kind === 'uuid') return randomUUID()
  if (kind === 'timestamp') return new Date(now).toISOString()
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*'
  const bytes = new Uint8Array(24)
  globalThis.crypto.getRandomValues(bytes)
  let out = ''
  for (const byte of bytes) out += alphabet[byte % alphabet.length]!
  return out
}
