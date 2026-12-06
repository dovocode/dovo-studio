import { expect, it } from 'vite-plus/test'
import { builtInAgentPresets } from './agent-presets.js'
import {
  acpHarnessName,
  acpInstallationLabel,
  harnessDisplayName,
  harnessIconProvider,
  isAntigravityHarness,
} from './acp-harness.js'
import { harnessIconData } from './harness-icon-data.js'

it('displays agy acp and antigravity-acp as Antigravity with its own icon', () => {
  const antigravity = builtInAgentPresets().find((agent) => agent.id === 'dovo:antigravity')!
  expect(isAntigravityHarness(antigravity)).toBe(true)
  expect(acpHarnessName(antigravity, [])).toBe('Antigravity')
  expect(harnessDisplayName(antigravity, [])).toBe('Antigravity')
  expect(harnessIconProvider(antigravity)).toBe('antigravity')
  expect(harnessIconData.antigravity.paths.length).toBeGreaterThan(0)

  const registryAntigravity = { provider: 'acp' as const, acpInstallationId: 'antigravity-acp' }
  expect(acpHarnessName(registryAntigravity, [])).toBe('Antigravity')
  expect(harnessDisplayName(registryAntigravity, [])).toBe('Antigravity')
  expect(harnessIconProvider(registryAntigravity)).toBe('antigravity')
  expect(acpInstallationLabel({ id: 'antigravity-acp', name: 'Antigravity' })).toBe('Antigravity')

  const idOnlyAntigravity = { id: 'dovo:antigravity', provider: 'acp' as const }
  expect(acpHarnessName(idOnlyAntigravity, [])).toBe('Antigravity')
  expect(harnessDisplayName(idOnlyAntigravity, [])).toBe('Antigravity')
  expect(harnessIconProvider(idOnlyAntigravity)).toBe('antigravity')

  const kiro = { provider: 'acp' as const, acpInstallationId: 'kiro' }
  expect(acpHarnessName(kiro, [{ id: 'kiro', name: 'Kiro' } as never])).toBe('Kiro')
  expect(harnessDisplayName(kiro, [{ id: 'kiro', name: 'Kiro' } as never])).toBe('Kiro')
  expect(harnessDisplayName({ provider: 'codex' })).toBe('Codex')
  expect(harnessIconProvider(kiro)).toBe('acp')
  expect(acpInstallationLabel({ id: 'kiro', name: 'Kiro' })).toBe('Kiro · ACP')
})
