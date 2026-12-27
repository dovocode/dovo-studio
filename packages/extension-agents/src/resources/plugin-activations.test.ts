import { describe, expect, it } from 'vite-plus/test'
import type { InstalledHarnessPlugin, ResourceSettings } from '@dovo/protocol'
import { missingPluginChoices } from './plugin-activations'

const savedSettings: ResourceSettings = {
  mcpServers: [],
  skills: [],
  plugins: [
    { name: 'tracker@market', enabled: true },
    { name: 'lint@market', enabled: false },
  ],
}

describe('missingPluginChoices (032-b1)', () => {
  it('returns no missing plugins while the installed list is still loading or failed to load', () => {
    expect(missingPluginChoices(savedSettings, undefined)).toEqual([])
  })

  it('reports only saved choices that are absent once the installed list is loaded', () => {
    const installed: InstalledHarnessPlugin[] = [
      {
        id: 'tracker@market',
        marketplaceId: 'market',
        repository: 'org/plugins',
        revision: 'abc1234',
        name: 'tracker',
        harness: 'claude',
        enabled: true,
        components: {
          skills: [],
          commands: [],
          agents: [],
          hooks: false,
          mcpServers: [],
        },
        installedAt: '2026-12-20T00:00:00Z',
      },
    ]
    expect(missingPluginChoices(savedSettings, installed)).toEqual(['lint@market'])
    expect(missingPluginChoices(savedSettings, [])).toEqual(['tracker@market', 'lint@market'])
  })
})
