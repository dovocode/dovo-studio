import type { AcpInstallation } from '../auth/acp-registry.js'
import { defaultTaskHarness, type TaskHarness, type TurnSettings } from '../workspace.js'
import { builtInAgentDefinition, providerDisplayName } from './agent-presets.js'
import type { HarnessIconProvider } from './harness-icon-data.js'
import { modelDisplayName, reasoningShortLabel } from './model-display-name.js'

export const acpHarnessChoiceId = (id: string) => `acp:${id}`

export type HarnessBrandTarget = Pick<TaskHarness, 'provider'> &
  Partial<Pick<TaskHarness, 'acpInstallationId' | 'endpoint' | 'executablePath' | 'args'>> & {
    id?: string
  }

export function hasAcpLaunch(
  agent: Pick<TaskHarness, 'acpInstallationId' | 'executablePath' | 'endpoint'>,
) {
  return !!agent.acpInstallationId || !!agent.executablePath?.trim() || !!agent.endpoint.trim()
}

export function isAntigravityAcp(
  installationId: string | undefined,
  command: string,
  args: readonly string[],
) {
  return (
    installationId === 'antigravity-acp' ||
    installationId === 'antigravity' ||
    (/^agy(?:\.exe|\.cmd)?$/i.test(command.split(/[\\/]/).at(-1) ?? '') && args.includes('acp'))
  )
}

export function isAntigravityHarness(harness: HarnessBrandTarget | undefined) {
  return (
    harness?.provider === 'acp' &&
    (harness.id === 'dovo:antigravity' ||
      isAntigravityAcp(
        harness.acpInstallationId,
        harness.executablePath || harness.endpoint || '',
        harness.args ?? [],
      ))
  )
}

export function harnessIconProvider(harness: HarnessBrandTarget | undefined): HarnessIconProvider {
  if (!harness) return 'acp'
  return isAntigravityHarness(harness) ? 'antigravity' : harness.provider
}

export function acpInstallationHarness(
  installation: AcpInstallation,
  permission: TaskHarness['permission'] = 'full-access',
): TaskHarness {
  return {
    ...defaultTaskHarness('acp'),
    acpInstallationId: installation.id,
    permission,
  }
}

export function acpInstallationLabel(installation: Pick<AcpInstallation, 'id' | 'name'>) {
  return isAntigravityAcp(installation.id, '', []) ? 'Antigravity' : `${installation.name} · ACP`
}

export function acpHarnessName(
  harness: HarnessBrandTarget,
  installations: readonly AcpInstallation[] = [],
) {
  if (harness.provider !== 'acp') return undefined
  if (isAntigravityHarness(harness)) return 'Antigravity'
  return harness.acpInstallationId
    ? (installations.find((entry) => entry.id === harness.acpInstallationId)?.name ??
        harness.acpInstallationId)
    : undefined
}

export function harnessDisplayName(
  harness: HarnessBrandTarget,
  installations: readonly AcpInstallation[] = [],
) {
  return acpHarnessName(harness, installations) ?? providerDisplayName(harness.provider)
}

const SHORT_PROVIDER_NAMES: Record<TaskHarness['provider'], string> = {
  codex: 'Codex',
  opencode: 'OpenCode',
  claude: 'Claude',
  vibe: 'Vibe',
  hermes: 'Hermes',
  copilot: 'Copilot',
  grok: 'Grok',
  muse: 'Muse',
  cursor: 'Cursor',
  pi: 'Pi',
  acp: 'ACP',
}

/** Short brand name for pills and compact harness rows (Antigravity, Codex, Claude, etc.). */
export function harnessShortName(
  harness: HarnessBrandTarget,
  installations: readonly AcpInstallation[] = [],
) {
  return acpHarnessName(harness, installations) ?? SHORT_PROVIDER_NAMES[harness.provider]
}

/**
 * Clean display name for an agent choice row without duplicating built-in or already-named
 * harness labels (avoids "Claude Code · Claude", "GitHub Copilot · Copilot", etc.).
 */
export function agentChoiceDisplayName(
  agent: HarnessBrandTarget & { name: string },
  installations: readonly AcpInstallation[] = [],
) {
  const harnessLabel = harnessShortName(agent, installations)
  const trimmed = agent.name.trim()
  if (!trimmed) return harnessLabel
  if (agent.id && builtInAgentDefinition(agent.id)) return trimmed
  if (trimmed.toLowerCase().includes(harnessLabel.toLowerCase())) return trimmed
  return `${trimmed} · ${harnessLabel}`
}

export type TurnSettingsBadge = {
  iconProvider: HarnessIconProvider
  harness: HarnessBrandTarget
  harnessName: string
  modelName: string
  reasoningLabel: string
  pillLabel: string
  fullLabel: string
}

/** Structured display details for queued-message harness pills and detail sheets. */
export function turnSettingsBadge(
  settings: TurnSettings,
  installations: readonly AcpInstallation[] = [],
): TurnSettingsBadge {
  const harness: HarnessBrandTarget = settings.harness ?? {
    provider: settings.provider,
    acpInstallationId: settings.acpInstallationId,
  }
  const iconProvider = harnessIconProvider(harness)
  const harnessName = harnessShortName(harness, installations)
  const modelName = settings.model ? modelDisplayName(settings.model) : ''
  const reasoningLabel = settings.reasoning ? reasoningShortLabel(settings.reasoning) : ''
  const pillParts = [modelName || harnessName, reasoningLabel].filter(Boolean)
  const fullParts = [
    harnessName,
    modelName || 'Provider default',
    reasoningLabel || (settings.reasoning ? settings.reasoning : ''),
  ].filter(Boolean)
  return {
    iconProvider,
    harness,
    harnessName,
    modelName,
    reasoningLabel,
    pillLabel: pillParts.join(' · '),
    fullLabel: fullParts.join(' · '),
  }
}
