export type PastedSecret = {
  id: string
  name: string
  value: string
  provider: string
  sourceLine: string
}

type SecretPattern = {
  provider: string
  defaultName: string
  regex: RegExp
}

const KNOWN_KEY_PATTERNS: readonly SecretPattern[] = [
  {
    provider: 'Anthropic',
    defaultName: 'ANTHROPIC_API_KEY',
    regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/,
  },
  {
    provider: 'OpenAI',
    defaultName: 'OPENAI_API_KEY',
    regex: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b/,
  },
  {
    provider: 'GitHub',
    defaultName: 'GITHUB_TOKEN',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b/,
  },
  { provider: 'GitLab', defaultName: 'GITLAB_TOKEN', regex: /\bglpat-[A-Za-z0-9_-]{20,}\b/ },
  { provider: 'Google', defaultName: 'GOOGLE_API_KEY', regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { provider: 'AWS', defaultName: 'AWS_ACCESS_KEY_ID', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { provider: 'Slack', defaultName: 'SLACK_TOKEN', regex: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/ },
  {
    provider: 'Stripe',
    defaultName: 'STRIPE_API_KEY',
    regex: /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}\b/,
  },
  { provider: 'npm', defaultName: 'NPM_TOKEN', regex: /\bnpm_[A-Za-z0-9]{24,}\b/ },
  { provider: 'Hugging Face', defaultName: 'HF_TOKEN', regex: /\bhf_[A-Za-z0-9]{20,}\b/ },
  { provider: 'Groq', defaultName: 'GROQ_API_KEY', regex: /\bgsk_[A-Za-z0-9]{24,}\b/ },
  { provider: 'xAI', defaultName: 'XAI_API_KEY', regex: /\bxai-[A-Za-z0-9]{24,}\b/ },
]

const ENV_LINE_PATTERN = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{1,63})\s*=\s*(.+?)\s*$/
const PUBLIC_ENV_PREFIX = /^(?:NEXT_PUBLIC|VITE|PUBLIC|EXPO_PUBLIC|REACT_APP|NUXT_PUBLIC)_/i
const SECRET_ENV_NAME = /(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY|AUTH_KEY)$/i
const PLACEHOLDER_VALUE =
  /^(?:your[-_]|replace[-_]|changeme|example|placeholder|dummy|test|fake|xxx+|redacted|\*+|<[^>]+>|\$\{[^}]+\})/i

let nextSecretId = 1

function stripQuotes(raw: string): string {
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  )
    return trimmed.slice(1, -1)
  return trimmed
}

function looksLikeUrlOrProse(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return true
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true
  if (/^dovo:\/\/\S+$/i.test(trimmed)) return true
  // Multi-word prose sentences that aren't env assignments are skipped to avoid false positives.
  if (!ENV_LINE_PATTERN.test(trimmed) && trimmed.split(/\s+/).length > 2) return true
  return false
}

/**
 * Scan pasted text line-by-line for recognized API keys or `.env` secret assignments.
 * Ordinary text, URLs, public env vars, and placeholders stay in `remainingText`.
 */
export function detectPastedSecrets(text: string): {
  secrets: PastedSecret[]
  remainingText: string
} {
  if (!text || text.length > 100_000) return { secrets: [], remainingText: text }
  const lines = text.split(/\r?\n/)
  const secrets: PastedSecret[] = []
  const kept: string[] = []

  for (const line of lines) {
    if (looksLikeUrlOrProse(line)) {
      kept.push(line)
      continue
    }
    const envMatch = line.match(ENV_LINE_PATTERN)
    if (envMatch) {
      const envName = envMatch[1]!
      const envVal = stripQuotes(envMatch[2]!)
      if (
        PUBLIC_ENV_PREFIX.test(envName) ||
        !envVal ||
        envVal.length < 12 ||
        PLACEHOLDER_VALUE.test(envVal)
      ) {
        kept.push(line)
        continue
      }
      const matchedPattern = KNOWN_KEY_PATTERNS.find((pattern) => pattern.regex.test(envVal))
      if (matchedPattern || (SECRET_ENV_NAME.test(envName) && !/\s/.test(envVal))) {
        secrets.push({
          id: `secret-${nextSecretId++}`,
          name: envName,
          value: envVal,
          provider: matchedPattern?.provider ?? 'Environment',
          sourceLine: line,
        })
        continue
      }
      kept.push(line)
      continue
    }

    const trimmed = line.trim()
    const known = KNOWN_KEY_PATTERNS.find((pattern) => {
      const match = trimmed.match(pattern.regex)
      return match && match[0] === trimmed
    })
    if (known) {
      secrets.push({
        id: `secret-${nextSecretId++}`,
        name: known.defaultName,
        value: trimmed,
        provider: known.provider,
        sourceLine: line,
      })
      continue
    }
    kept.push(line)
  }

  return {
    secrets,
    remainingText: secrets.length ? kept.join('\n').trim() : text,
  }
}

export function duplicateSecretNames(secrets: readonly PastedSecret[]): Set<string> {
  const counts = new Map<string, number>()
  for (const item of secrets) {
    const key = item.name.trim().toLowerCase()
    if (!key) continue
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([name]) => name))
}

export function maskSecretValue(value: string): string {
  if (value.length <= 8) return '••••••••'
  return `${value.slice(0, 4)}••••${value.slice(-4)}`
}
