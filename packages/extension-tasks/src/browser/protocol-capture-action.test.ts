import { describe, expect, it } from 'vite-plus/test'
import { extractProtocolHost, formatLiftedProtocolSummary } from './protocol-capture-action'

describe('protocol capture action helpers', () => {
  it('extracts normalized host for both plain LAN HTTP and HTTPS URLs', () => {
    expect(extractProtocolHost('http://100.64.0.10:3000/projects')).toBe('100.64.0.10:3000')
    expect(extractProtocolHost('https://Portal.Vendor.Example/session')).toBe(
      'portal.vendor.example',
    )
    expect(extractProtocolHost('not-a-url')).toBe('')
  })

  it('formats a lifted Meshware protocol summary with channel, kernel, and byte size', () => {
    expect(
      formatLiftedProtocolSummary({
        channel: {
          id: 'mesh-1',
          name: 'Portal Channel',
          kernelId: 'kernel-1',
          replicaId: 'r-1',
          actorIds: ['owner', 'counterparty'],
          lattice: { channelId: 'mesh-1', defaultDeny: true, rules: [] },
          lenses: [],
          operationCount: 0,
          offlineCapable: true,
          createdAt: '2026-12-29T10:00:00.000Z',
          updatedAt: '2026-12-29T10:00:00.000Z',
        },
        kernel: {
          id: 'kernel-1',
          name: 'Portal Kernel',
          version: 1,
          sourceCode: 'function transition(s){return {accepted:true,nextState:s}}',
          codeHash: 'a'.repeat(64),
          byteSize: 57,
          allowedTransitions: ['GET /projects'],
          signedByPeerId: 'r-1',
          signature: 'sig',
          createdAt: '2026-12-29T10:00:00.000Z',
        },
      }),
    ).toBe('Portal Channel (mesh-1) using signed kernel kernel-1 (57 bytes)')
  })
})
