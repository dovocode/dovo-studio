import {
  agentEnvironmentNameSchema,
  decodeResult,
  executableSourceLabel,
  launchChangedSinceConnection,
  type AgentSecretReference,
  type AgentSecretReferences,
  type McpServerProbeResult,
  type ProviderLaunch,
} from '@dovo/protocol'
import type { ResourceSettings } from '@dovo/studio-core'

const LAST_SECRET_PROVIDER_KEY = 'dovo.agents.lastSecretProvider.v1'

export function readLastSecretProvider(
  storage: Pick<Storage, 'getItem'> | null | undefined,
): AgentSecretReference['provider'] {
  if (!storage) return 'onepassword'
  try {
    const raw = storage.getItem(LAST_SECRET_PROVIDER_KEY)
    if (
      raw === 'onepassword' ||
      raw === 'bitwarden' ||
      raw === 'infisical' ||
      raw === 'environment'
    ) {
      return raw
    }
  } catch {
    // Ignore storage errors.
  }
  return 'onepassword'
}

export function writeLastSecretProvider(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  provider: AgentSecretReference['provider'],
): void {
  if (!storage) return
  try {
    storage.setItem(LAST_SECRET_PROVIDER_KEY, provider)
  } catch {
    // Ignore quota errors.
  }
}

/**
 * Extracts valid unique env variable names from pasted .env text while strictly discarding
 * all literal values so secret values are never stored or echoed back.
 */
export function extractEnvVarNamesFromDotenv(raw: string): {
  validKeys: string[]
  skippedCount: number
} {
  const validSet = new Set<string>()
  let skippedCount = 0
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const normalized = line.startsWith('export ') ? line.slice('export '.length).trim() : line
    const eqIndex = normalized.indexOf('=')
    const candidate = (eqIndex >= 0 ? normalized.slice(0, eqIndex) : normalized).trim()
    if (!candidate) continue
    if (decodeResult(agentEnvironmentNameSchema, candidate).success) {
      validSet.add(candidate)
    } else {
      skippedCount += 1
    }
  }
  return { validKeys: [...validSet], skippedCount }
}

export function analyzeAgentEnvConflicts(
  rawEnv: string,
  envSecrets?: AgentSecretReferences,
): { duplicateKeys: string[]; shadowedBySecrets: string[] } {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  const shadowed = new Set<string>()
  const secretKeys = new Set(Object.keys(envSecrets ?? {}))

  for (const rawLine of rawEnv.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eqIndex = line.indexOf('=')
    if (eqIndex <= 0) continue
    const key = line.slice(0, eqIndex).trim()
    if (!key) continue
    if (seen.has(key)) duplicates.add(key)
    seen.add(key)
    if (secretKeys.has(key)) shadowed.add(key)
  }
  return {
    duplicateKeys: [...duplicates],
    shadowedBySecrets: [...shadowed],
  }
}

export function scopeResourceMatchCount(resources: ResourceSettings, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return 0
  let count = 0
  for (const server of resources.mcpServers) {
    const target = server.transport === 'stdio' ? server.command : server.url
    if (`${server.name} ${target}`.toLowerCase().includes(q)) count += 1
  }
  for (const skill of resources.skills) {
    if (`${skill.name} ${skill.description}`.toLowerCase().includes(q)) count += 1
  }
  for (const hook of resources.hooks ?? []) {
    if (`${hook.name} ${hook.event} ${hook.command}`.toLowerCase().includes(q)) count += 1
  }
  return count
}

export function tallyMcpProbeResults(
  results: Readonly<Record<string, McpServerProbeResult['status'] | 'error'>>,
): { healthy: number; authRequired: number; errors: number; total: number } {
  let healthy = 0
  let authRequired = 0
  let errors = 0
  for (const status of Object.values(results)) {
    if (status === 'healthy') healthy += 1
    else if (status === 'auth-required') authRequired += 1
    else errors += 1
  }
  return { healthy, authRequired, errors, total: healthy + authRequired + errors }
}

export function instructionMetrics(text: string): {
  lines: number
  chars: number
  approxTokens: number
} {
  if (!text) return { lines: 0, chars: 0, approxTokens: 0 }
  return {
    lines: text.split(/\r?\n/).length,
    chars: text.length,
    approxTokens: Math.max(1, Math.ceil(text.length / 4)),
  }
}

export type DiffLineTone = 'add' | 'remove' | 'hunk' | 'meta' | 'context'

export function classifyDiffLine(line: string): DiffLineTone {
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')) return 'meta'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'remove'
  return 'context'
}

export function buildSimpleFileDiffLines(leftText: string, rightText: string): string[] {
  const left = leftText ? leftText.split(/\r?\n/) : []
  const right = rightText ? rightText.split(/\r?\n/) : []
  if (left.length * right.length > 160_000) {
    return [...left.map((l) => `-${l}`), ...right.map((l) => `+${l}`)]
  }
  const rows = left.length + 1
  const cols = right.length + 1
  const dp = new Int32Array(rows * cols)
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      dp[i * cols + j] =
        left[i] === right[j]
          ? dp[(i + 1) * cols + (j + 1)]! + 1
          : Math.max(dp[(i + 1) * cols + j]!, dp[i * cols + (j + 1)]!)
    }
  }
  const out: string[] = []
  let i = 0
  let j = 0
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      out.push(` ${left[i]!}`)
      i++
      j++
    } else if (dp[(i + 1) * cols + j]! >= dp[i * cols + (j + 1)]!) {
      out.push(`-${left[i]!}`)
      i++
    } else {
      out.push(`+${right[j]!}`)
      j++
    }
  }
  while (i < left.length) out.push(`-${left[i++]!}`)
  while (j < right.length) out.push(`+${right[j++]!}`)
  return out
}

export function formatLaunchReportMarkdown(
  agentName: string,
  available: boolean,
  detail: string | undefined,
  launch: ProviderLaunch,
): string {
  const lines = [
    `## Provider launch report: ${agentName}`,
    '',
    `- **Status**: ${available ? 'Ready' : 'Not available'}${detail ? ` (${detail})` : ''}`,
    `- **Computer**: ${launch.computer}`,
    `- **Executable**: ${launch.executable ?? `${launch.command} (not found)`}`,
  ]
  if (launch.version) lines.push(`- **Version**: ${launch.version}`)
  if (launch.source) lines.push(`- **Source**: ${executableSourceLabel(launch.source)}`)
  if (launch.lastConnected) {
    lines.push(`- **Last connected**: ${launch.lastConnected.at} (${launch.lastConnected.by})`)
    if (launchChangedSinceConnection(launch)) {
      lines.push(
        `- **Warning**: Executable changed since last connection (previous: ${launch.lastConnected.executable})`,
      )
    }
  }
  return lines.join('\n') + '\n'
}
