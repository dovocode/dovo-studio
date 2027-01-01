import { describe, expect, it } from 'vite-plus/test'
import type { ProviderLaunch } from '@dovo/protocol'
import type { ResourceSettings } from '@dovo/studio-core'
import {
  analyzeAgentEnvConflicts,
  buildSimpleFileDiffLines,
  classifyDiffLine,
  extractEnvVarNamesFromDotenv,
  formatLaunchReportMarkdown,
  instructionMetrics,
  readLastSecretProvider,
  scopeResourceMatchCount,
  tallyMcpProbeResults,
  writeLastSecretProvider,
} from './agents-refinements'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

describe('agents-refinements', () => {
  it('extracts valid .env keys and drops literal values', () => {
    const parsed = extractEnvVarNamesFromDotenv(
      '# comment\nexport OPENAI_API_KEY=sk-super-secret\nDB_URL="postgres://pass"\nOPENAI_API_KEY=dup\n123_BAD=1\n',
    )
    expect(parsed.validKeys).toEqual(['OPENAI_API_KEY', 'DB_URL'])
    expect(parsed.skippedCount).toBe(1)
    expect(JSON.stringify(parsed)).not.toContain('sk-super-secret')
    expect(JSON.stringify(parsed)).not.toContain('postgres://pass')
  })

  it('persists last-selected secret provider', () => {
    const store = memoryStorage()
    expect(readLastSecretProvider(store)).toBe('onepassword')
    writeLastSecretProvider(store, 'infisical')
    expect(readLastSecretProvider(store)).toBe('infisical')
  })

  it('detects duplicate env keys and secret overlaps', () => {
    const res = analyzeAgentEnvConflicts('FOO=1\nBAR=2\nFOO=3\nAPI_KEY=plain', {
      API_KEY: { provider: 'onepassword', reference: 'op://v/i/f' },
    })
    expect(res.duplicateKeys).toEqual(['FOO'])
    expect(res.shadowedBySecrets).toEqual(['API_KEY'])
  })

  it('counts resource matches across MCP servers, skills, and hooks and tallies probe statuses', () => {
    const resources = {
      mcpServers: [
        { name: 'github', transport: 'http', url: 'https://mcp.github.com', enabled: true },
      ],
      skills: [{ name: 'release-notes', description: 'GitHub release notes', enabled: true }],
      hooks: [{ name: 'lint', event: 'pre-tool', command: 'pnpm lint', enabled: true }],
    } as unknown as ResourceSettings
    expect(scopeResourceMatchCount(resources, 'github')).toBe(2)
    expect(scopeResourceMatchCount(resources, 'lint')).toBe(1)
    expect(
      tallyMcpProbeResults({
        a: 'healthy',
        b: 'auth-required',
        c: 'unreachable',
        d: 'error',
      }),
    ).toEqual({ healthy: 1, authRequired: 1, errors: 2, total: 4 })
  })

  it('computes instruction metrics, file diff lines, and launch report markdown', () => {
    expect(instructionMetrics('line1\nline2')).toEqual({
      lines: 2,
      chars: 11,
      approxTokens: 3,
    })
    expect(classifyDiffLine('@@ -1 +1 @@')).toBe('hunk')
    expect(buildSimpleFileDiffLines('a\nb', 'a\nc')).toEqual([' a', '-b', '+c'])
    const md = formatLaunchReportMarkdown('Claude', true, 'ok', {
      computer: 'Mac Studio',
      command: 'claude',
      executable: '/opt/homebrew/bin/claude',
      version: '2.1.0',
      source: 'path',
      lastConnected: {
        at: '2026-04-01T12:00:00Z',
        by: 'turn',
        executable: '/usr/local/bin/claude',
      },
    } as ProviderLaunch)
    expect(md).toContain('## Provider launch report: Claude')
    expect(md).toContain('Executable changed since last connection')
  })
})
