import { detectPastedSecrets, maskSecretValue, randomUUID } from '@dovo/protocol'

export type ClipKind = 'color' | 'url' | 'json' | 'code' | 'text'

export type ClipSecretSummary = {
  provider: string
  count: number
  maskedPreview: string
}

export type ClipAnalysis = {
  kind: ClipKind
  color?: string
  hostname?: string
  prettyJson?: string
  secret?: ClipSecretSummary
  lines: number
  words: number
  chars: number
}

export const DEFAULT_EXCLUDED_PASSWORD_MANAGERS = [
  '1Password',
  'Bitwarden',
  'KeePassXC',
  'Dashlane',
  'LastPass',
  'Keychain Access',
  'Proton Pass',
] as const

export type ClipboardPrivacyPrefs = {
  maskSecrets: boolean
  autoExpireMinutes: number | null
  excludedApps: string[]
}

const PRIVACY_PREFS_KEY = 'dovo:launcher:clipboard-privacy'

export function readClipboardPrivacyPrefs(): ClipboardPrivacyPrefs {
  const fallback: ClipboardPrivacyPrefs = {
    maskSecrets: true,
    autoExpireMinutes: null,
    excludedApps: [...DEFAULT_EXCLUDED_PASSWORD_MANAGERS],
  }
  try {
    const raw = localStorage.getItem(PRIVACY_PREFS_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<ClipboardPrivacyPrefs>
    return {
      maskSecrets: typeof parsed.maskSecrets === 'boolean' ? parsed.maskSecrets : true,
      autoExpireMinutes:
        typeof parsed.autoExpireMinutes === 'number' && parsed.autoExpireMinutes > 0
          ? parsed.autoExpireMinutes
          : null,
      excludedApps: Array.isArray(parsed.excludedApps)
        ? parsed.excludedApps.filter((item): item is string => typeof item === 'string')
        : [...DEFAULT_EXCLUDED_PASSWORD_MANAGERS],
    }
  } catch {
    return fallback
  }
}

export function writeClipboardPrivacyPrefs(prefs: ClipboardPrivacyPrefs): void {
  try {
    localStorage.setItem(PRIVACY_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // ignore storage errors
  }
}

export function isExcludedClipboardSource(
  source: string,
  excludedApps: readonly string[],
): boolean {
  const normalized = source.trim().toLowerCase()
  if (!normalized) return false
  return excludedApps.some((app) => {
    const token = app.trim().toLowerCase()
    return token.length > 0 && normalized.includes(token)
  })
}

export function isClipboardEntryExpired(
  createdAt: number,
  pinned: boolean,
  autoExpireMinutes: number | null,
  now = Date.now(),
): boolean {
  if (pinned || !autoExpireMinutes || autoExpireMinutes <= 0) return false
  return now - createdAt >= autoExpireMinutes * 60_000
}

export function maskSecretClip(text: string): string {
  const { secrets } = detectPastedSecrets(text)
  if (!secrets.length) return maskSecretValue(text.trim())
  let masked = text
  for (const secret of secrets) {
    if (secret.value) masked = masked.split(secret.value).join(maskSecretValue(secret.value))
  }
  return masked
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
  const detectedSecrets = detectPastedSecrets(text).secrets
  const secret: ClipSecretSummary | undefined = detectedSecrets.length
    ? {
        provider: detectedSecrets[0]!.provider,
        count: detectedSecrets.length,
        maskedPreview: maskSecretValue(detectedSecrets[0]!.value),
      }
    : undefined

  const color = extractCssColor(trimmed)
  if (color) {
    return { kind: 'color', color, secret, lines, words, chars }
  }

  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    const parsed = URL.parse(trimmed)
    if (parsed && !parsed.username && !parsed.password) {
      return { kind: 'url', hostname: parsed.hostname, secret, lines, words, chars }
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
          secret,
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
    return { kind: 'code', secret, lines, words, chars }
  }

  return { kind: 'text', secret, lines, words, chars }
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
