import { describe, expect, it } from 'vite-plus/test'
import { summarizeMeshwareChannels } from './meshware-channel-summary'

describe('meshware mobile channel summary', () => {
  it('aggregates channels, signed kernels, schema lenses, and passed blinded oracle gates', () => {
    const summary = summarizeMeshwareChannels({
      channels: [
        {
          id: 'ch-1',
          name: 'Orders',
          kernelId: 'k-1',
          replicaId: 'r-1',
          actorIds: ['owner', 'vendor'],
          lattice: { channelId: 'ch-1', defaultDeny: true, rules: [] },
          lenses: [
            { id: 'l-1', appName: 'VendorPortal', version: 1, mappings: [] },
            { id: 'l-2', appName: 'OwnerLedger', version: 1, mappings: [] },
          ],
          operationCount: 7,
          offlineCapable: true,
          createdAt: '2026-12-29T10:00:00.000Z',
          updatedAt: '2026-12-29T10:05:00.000Z',
        },
      ],
      kernels: [
        {
          id: 'k-1',
          name: 'Order Kernel',
          version: 1,
          sourceCode: 'function transition(s){return s}',
          codeHash: 'a'.repeat(64),
          byteSize: 32,
          allowedTransitions: ['update'],
          signedByPeerId: 'r-1',
          signature: 'sig',
          createdAt: '2026-12-29T10:00:00.000Z',
        },
      ],
      oracleGates: [
        {
          id: 'o-1',
          channelId: 'ch-1',
          patchDigest: 'a'.repeat(64),
          testDigest: 'b'.repeat(64),
          passed: true,
          proverId: 'r-1',
          proofHash: 'c'.repeat(64),
          repoExposed: false,
          verifiedAt: '2026-12-29T10:06:00.000Z',
        },
      ],
    })
    expect(summary).toEqual({
      channelCount: 1,
      kernelCount: 1,
      totalOperations: 7,
      totalLenses: 2,
      passedOracleGates: 1,
    })
  })
})
