import { describe, expect, it } from 'vite-plus/test'
import { decode } from '@dovo/protocol'
import { formatMcpPoolSummary, mcpPoolStatsSchema } from './runtime-preferences'

describe('MCP connection pooling stats summary (s-unused-files-b2)', () => {
  it('decodes /api/mcp/pool/stats payloads and summarizes pooled and isolated connections', () => {
    const decoded = decode(mcpPoolStatsSchema, {
      pools: [
        { poolKey: 'pooled:linear', serverId: 'linear', activeThreads: 2, lastUsedAt: 1000 },
        { poolKey: 'isolated:github:t1', serverId: 'github', activeThreads: 1, lastUsedAt: 1001 },
      ],
    })
    expect(formatMcpPoolSummary(decoded.pools)).toBe(
      '1 pooled connection, 1 isolated connection across 3 threads.',
    )
    expect(formatMcpPoolSummary([])).toBe('')
  })
})
