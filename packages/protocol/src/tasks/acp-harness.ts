import type { AcpInstallation } from '../auth/acp-registry.js'
import { defaultTaskHarness, type TaskHarness } from '../workspace.js'
import { providerDisplayName } from './agent-presets.js'
import type { HarnessIconProvider } from './harness-icon-data.js'

export const acpHarnessChoiceId = (id: string) => `acp:${id}`

export type HarnessBrandTarget = Pick<TaskHarness, 'provider'> &
  Partial<Pick<TaskHarness, 'acpInstallationId' | 'endpoint' | 'executablePath' | 'args'>> & {
    id?: string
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
