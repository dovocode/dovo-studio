import { describe, expect, it } from 'vite-plus/test'
import {
  classifyHostPressure,
  computeThreadGroupDifferences,
  evaluateRoutineConditionSample,
  formatCitedMessagePrompt,
  normalizeMcpGatewayId,
  parsePreviewTunnelPort,
  REDACTED_SECRET_PLACEHOLDER,
  scrubSecretsFromText,
} from '../index.js'

describe('tier protocol pure helpers', () => {
  it('validates loopback preview tunnel ports', () => {
    expect(parsePreviewTunnelPort(3000)).toBe(3000)
    expect(parsePreviewTunnelPort('5173')).toBe(5173)
    expect(parsePreviewTunnelPort(0)).toBeUndefined()
    expect(parsePreviewTunnelPort(70000)).toBeUndefined()
    expect(parsePreviewTunnelPort('abc')).toBeUndefined()
    expect(parsePreviewTunnelPort(3000.5)).toBeUndefined()
  })

  it('normalizes MCP gateway server IDs into safe route slugs', () => {
    expect(normalizeMcpGatewayId('Linear Production MCP')).toBe('linear-production-mcp')
    expect(normalizeMcpGatewayId('  /../../weird!  ')).toBe('weird')
    expect(normalizeMcpGatewayId('   ')).toBe('mcp-server')
  })

  it('classifies host resource pressure levels cleanly', () => {
    expect(
      classifyHostPressure({
        cpuPercent: 25,
        cpuCores: 8,
        loadAvg1m: 1.5,
        memoryPercent: 52,
        diskFreeBytes: 80 * 1024 ** 3,
        diskUsedPercent: 45,
      }).pressure,
    ).toBe('normal')

    const elevated = classifyHostPressure({
      cpuPercent: 85,
      cpuCores: 8,
      loadAvg1m: 10.5,
      memoryPercent: 84,
      diskFreeBytes: 6 * 1024 ** 3,
      diskUsedPercent: 91,
    })
    expect(elevated.pressure).toBe('elevated')
    expect(elevated.reasons.length).toBe(3)

    const critical = classifyHostPressure({
      cpuPercent: 97,
      cpuCores: 4,
      loadAvg1m: 9.0,
      memoryPercent: 95,
      diskFreeBytes: 1 * 1024 ** 3,
      diskUsedPercent: 98,
    })
    expect(critical.pressure).toBe('critical')
    expect(critical.reasons.some((r) => r.includes('critical'))).toBe(true)
  })

  it('formats reply-to and citations cleanly for older runtimes and prompts', () => {
    const formatted = formatCitedMessagePrompt(
      'Please change step 2 to use SQLite.',
      [
        {
          id: 'c1',
          sourceMessageId: 'm1',
          sourceKind: 'plan',
          quote: 'Step 2: Store state in JSON files',
          label: 'Proposed plan',
        },
      ],
      { messageId: 'm1', excerpt: 'Here is the migration plan.' },
    )
    expect(formatted).toContain('[Replying to earlier response m1]')
    expect(formatted).toContain('> Here is the migration plan.')
    expect(formatted).toContain('[Cited from proposed plan — Proposed plan]')
    expect(formatted).toContain('> Step 2: Store state in JSON files')
    expect(formatted).toContain('Please change step 2 to use SQLite.')
  })

  it('detects sibling differences in cross-project / cross-machine thread groups', () => {
    const same = computeThreadGroupDifferences([
      {
        taskId: '1',
        runtimeId: 'mac',
        repositoryId: 'repo-a',
        provider: 'claude',
        model: 'sonnet',
      },
      {
        taskId: '2',
        runtimeId: 'mac',
        repositoryId: 'repo-a',
        provider: 'claude',
        model: 'sonnet',
      },
    ])
    expect(same).toEqual({
      showRuntime: false,
      showProject: false,
      showProvider: false,
      showModel: false,
    })

    const mixed = computeThreadGroupDifferences([
      {
        taskId: '1',
        runtimeId: 'mac',
        repositoryId: 'repo-a',
        provider: 'claude',
        model: 'sonnet',
      },
      {
        taskId: '2',
        runtimeId: 'linux',
        repositoryId: 'repo-b',
        provider: 'codex',
        model: 'gpt-5',
      },
    ])
    expect(mixed).toEqual({
      showRuntime: true,
      showProject: true,
      showProvider: true,
      showModel: true,
    })
  })

  it('evaluates routine event conditions read-only against real sample items', () => {
    const matchInvoice = evaluateRoutineConditionSample(
      'only if invoice over $1,000 not internal',
      { id: '1', title: 'Invoice #42 from Acme', text: 'Amount due: $2,450 for Q4 hosting' },
    )
    expect(matchInvoice.matched).toBe(true)

    const belowThreshold = evaluateRoutineConditionSample(
      'only if invoice over $1,000 not internal',
      { id: '2', title: 'Invoice #43', text: 'Amount due: $250 for stickers' },
    )
    expect(belowThreshold.matched).toBe(false)

    const excluded = evaluateRoutineConditionSample('only if invoice over $1,000 not internal', {
      id: '3',
      title: 'Internal invoice #44',
      text: 'Amount due: $5,000',
    })
    expect(excluded.matched).toBe(false)
    expect(excluded.reason).toContain('internal')
  })

  it('scrubs raw, URL-encoded, and base64 secrets while leaving short strings intact', () => {
    const token = 'sk-live-secret987654321'
    const encoded = encodeURIComponent(token)
    const b64 = Buffer.from(token, 'utf8').toString('base64')
    const input = `raw=${token} url=${encoded} b64=${b64} short=abc`
    const scrubbed = scrubSecretsFromText(input, [token, 'abc'])
    expect(scrubbed).not.toContain(token)
    expect(scrubbed).not.toContain(encoded)
    expect(scrubbed).not.toContain(b64)
    expect(scrubbed).toContain('short=abc')
    expect(scrubbed.split(REDACTED_SECRET_PLACEHOLDER).length).toBe(4)
  })
})
