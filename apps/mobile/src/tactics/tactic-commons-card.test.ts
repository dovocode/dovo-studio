import { describe, expect, it } from 'vite-plus/test'
import { summarizeTacticCommons } from './tactic-commons-summary'

describe('tactic commons mobile summary', () => {
  it('counts verified capsules, active forks, auto-retired forks, and passed verdicts', () => {
    const summary = summarizeTacticCommons({
      capsules: [
        {
          id: 't-1',
          contentHash: 'a'.repeat(64),
          language: 'typescript',
          errorClass: 'NULL_MAP',
          preconditionKind: 'null_guard',
          astPattern: '$A.map($B)',
          astRewrite: '($A ?? []).map($B)',
          typedHoles: [{ name: '$A', kind: 'expr' }],
          byteSize: 120,
          verifiedRedOnBase: true,
          verifiedGreenCount: 2,
          privateSuitePassed: true,
          createdAt: '2026-12-29T10:00:00.000Z',
        },
      ],
      forks: [
        {
          id: 'f-1',
          name: 'Draft guard',
          upstreamRef: 'origin/main',
          status: 'auto_retired',
          obligations: [],
          retiredAt: '2026-12-29T10:05:00.000Z',
          updatedAt: '2026-12-29T10:05:00.000Z',
        },
        {
          id: 'f-2',
          name: 'Queue guard',
          upstreamRef: 'origin/main',
          status: 'active',
          obligations: [],
          updatedAt: '2026-12-29T10:05:00.000Z',
        },
      ],
      verdicts: [
        {
          id: 'v-1',
          capsuleId: 't-1',
          proverTokenId: 'p-1',
          passed: true,
          redOnBase: true,
          greenTwice: true,
          verdictHash: 'b'.repeat(64),
          createdAt: '2026-12-29T10:02:00.000Z',
        },
      ],
      trustedPeers: [
        {
          peerId: 'peer-1',
          label: 'Studio Mac',
          publicKeyBase64: 'A'.repeat(60),
          trusted: true,
          maxImportsPerHour: 60,
          importedInWindow: 1,
          windowStartedAt: '2026-12-29T10:00:00.000Z',
          createdAt: '2026-12-29T10:00:00.000Z',
        },
      ],
    })
    expect(summary).toEqual({
      capsuleCount: 1,
      verifiedCapsuleCount: 1,
      activeForkCount: 1,
      retiredForkCount: 1,
      passedVerdictCount: 1,
      trustedPeerCount: 1,
    })
  })
})
