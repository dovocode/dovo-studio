import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import type {
  CompiledBelief,
  IntentDiffGroup,
  MeshwarePeerGrant,
  RedTeamFinding,
  StackedPrSlice,
  TacticCapsule,
  TacticPeerTrust,
} from '@dovo/protocol'
import { StudioHostProvider } from '@dovo/studio-core'
import { IntentDiffGroups } from './intent-diff'
import { blastRadiusShade, intentSections, stackPrompt } from './intent-model'
import { peerAddress, tacticBundleUrl } from './peer-address'
import { activeGrants, ChannelSync } from './peer-channels'
import { RedTeamFindings } from './red-team'
import { RuleList } from './review-rules'
import { StackSlices } from './stack-preview'
import { TrustedPeers, VerifiedCapsules } from './tactic-commons-review'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))

const group = (updates: Partial<IntentDiffGroup>): IntentDiffGroup => ({
  id: 'contract-0',
  title: 'contract',
  category: 'contract',
  summary: '1 files',
  files: ['packages/protocol/src/a.ts'],
  callerCount: 0,
  blastRadiusScore: 45,
  proofStatus: 'unverified',
  foldedByDefault: false,
  ...updates,
})
const groups = [
  group({}),
  group({
    id: 'tests-0',
    title: 'Login tests',
    category: 'tests',
    files: ['src/login.test.ts', 'src/gone.test.ts'],
    blastRadiusScore: 5,
    proofStatus: 'verified',
    callerCount: 3,
    foldedByDefault: true,
  }),
]
const paths = ['packages/protocol/src/a.ts', 'src/login.test.ts', 'README.md']

describe('changes by intent', () => {
  it('keeps every open file reachable, also when the computer did not group it', () => {
    const { sections, ungrouped } = intentSections(groups, paths)
    expect(sections.map(({ shown }) => shown)).toEqual([
      ['packages/protocol/src/a.ts'],
      ['src/login.test.ts'],
    ])
    expect(ungrouped).toEqual(['README.md'])
    expect(intentSections(groups, ['README.md']).sections).toEqual([])
  })

  const html = renderToStaticMarkup(
    createElement(IntentDiffGroups, {
      groups,
      paths,
      selected: 'src/login.test.ts',
      onOpenFile: () => {},
    }),
  )

  it('gives the blast radius as a number and not only as a shade', () => {
    expect(html).toContain('aria-label="Contracts: blast radius 45 of 100"')
    expect(html).toContain('Blast radius 45')
    expect(blastRadiusShade(0)).not.toBe(blastRadiusShade(100))
  })

  it('shows proof per group, folds cleanup and hides an unmeasured caller count', () => {
    expect(html).toContain('data-proof="unverified"')
    expect(html).toContain('data-proof="verified"')
    expect(html.match(/<details open="">/g)).toHaveLength(1)
    expect(html).toContain('3 callers')
    expect(html).not.toContain('0 callers')
  })
})

describe('pull request stack', () => {
  const slices: StackedPrSlice[] = [
    {
      order: 2,
      branchName: 'dovo/ui',
      title: 'UI',
      files: ['b.tsx'],
      dependsOnOrder: 1,
      compilesCleanly: false,
    },
    {
      order: 1,
      branchName: 'dovo/contract',
      title: 'Contract',
      files: ['a.ts'],
      compilesCleanly: true,
    },
  ]

  it('lists the base first and never claims a build that did not run', () => {
    const html = renderToStaticMarkup(createElement(StackSlices, { slices }))
    expect(html.indexOf('1. Contract')).toBeLessThan(html.indexOf('2. UI'))
    expect(html).toContain('Not built on its own yet')
    expect(html).toContain('This is a preview. No branch or pull request exists yet.')
    expect(html).not.toContain('Add this plan')
  })

  it('asks for the same order and branches in the message', () => {
    expect(stackPrompt(slices)).toContain('2. UI (dovo/ui, on top of 1): b.tsx')
  })
})

describe('recorded failures', () => {
  const finding: RedTeamFinding = {
    id: 'one',
    severity: 'high',
    category: 'race',
    filePath: 'src/store.ts',
    line: 4,
    title: 'Lost update',
    reproSummary: 'Save from two tabs.',
    reviewerModel: 'recorded verification',
    executableExploitVerified: false,
  }
  const render = (findings: RedTeamFinding[]) =>
    renderToStaticMarkup(createElement(RedTeamFindings, { findings, onOpenFile: () => {} }))

  it('names the file, the source and what is not proven', () => {
    const html = render([finding])
    expect(html).toContain('src/store.ts:4')
    expect(html).toContain('Reported by recorded verification.')
    expect(html).toContain('No test reproduces this yet.')
  })

  it('does not call an empty result safe', () => {
    expect(render([])).toContain('This does not replace a full review.')
  })
})

describe('rules', () => {
  const rule = (id: string, active: boolean) =>
    ({
      id,
      label: `Rule ${id}`,
      effect: 'deny',
      matcherKind: 'command',
      pattern: 'rm',
      active,
    }) as unknown as CompiledBelief

  it('lists active rules first and lets a person resume a paused one', () => {
    const html = renderToStaticMarkup(
      createElement(RuleList, {
        rules: [rule('paused', false), rule('active', true)],
        disabled: false,
        onToggle: () => {},
        onRemove: () => {},
      }),
    )
    expect(html.indexOf('Rule active')).toBeLessThan(html.indexOf('Rule paused'))
    expect(html.match(/>Resume</g)).toHaveLength(1)
    expect(html.match(/>Pause</g)).toHaveLength(1)
  })
})

describe('peer sharing', () => {
  it('keeps LAN and VPN peers on HTTP and refuses other schemes', () => {
    expect(peerAddress('100.64.0.10:4319')).toBe('http://100.64.0.10:4319')
    expect(peerAddress('http://studio.local:4319/')).toBe('http://studio.local:4319')
    expect(peerAddress('https://peer.example')).toBe('https://peer.example')
    expect(peerAddress('ftp://peer.example')).toBeUndefined()
    expect(peerAddress('http://user:secret@peer.example')).toBeUndefined()
  })

  it('completes a computer address but keeps the path of a mirror', () => {
    expect(tacticBundleUrl('100.64.0.10:4319')).toBe(
      'http://100.64.0.10:4319/api/tactic-commons/bundle',
    )
    expect(tacticBundleUrl('https://mirror.example/team.json')).toBe(
      'https://mirror.example/team.json',
    )
  })

  it('shows only the grants of one channel that still work', () => {
    const grant = (id: string, changes: Partial<MeshwarePeerGrant> = {}) =>
      ({
        id,
        channelId: 'one',
        expiresAt: '2026-12-29T12:00:00.000Z',
        ...changes,
      }) as MeshwarePeerGrant
    const grants = [
      grant('active'),
      grant('revoked', { revokedAt: '2026-12-29T10:00:00.000Z' }),
      grant('expired', { expiresAt: '2026-12-29T11:00:00.000Z' }),
      grant('other-channel', { channelId: 'two' }),
    ]
    const now = Date.parse('2026-12-29T11:00:00.000Z')
    expect(activeGrants(grants, 'one', now).map(({ id }) => id)).toEqual(['active'])
  })

  it('lists the subscriptions of one channel and hides what a person types as a token', () => {
    const subscription = (channelId: string, peerUrl: string) => ({
      channelId,
      peerUrl,
      actorId: 'owner',
    })
    const html = renderToStaticMarkup(
      createElement(StudioHostProvider, {
        api: { navigate: () => {}, registerCommand: () => () => {} },
        children: createElement(ChannelSync, {
          channel: { id: 'one', actorIds: ['owner'] },
          status: {
            config: {
              enabled: false,
              intervalSeconds: 120,
              autoDiscoverPairedPeers: true,
              syncTactics: true,
              meshwareSubscriptions: [
                subscription('one', 'http://nas.local:4319'),
                subscription('two', 'http://other.local:4319'),
              ],
              updatedAt: '2026-12-29T10:00:00.000Z',
            },
            discoveredPeers: [],
          },
          disabled: false,
          onSubscribe: async () => true,
          onUnsubscribe: () => {},
        }),
      }),
    )
    expect(html).toContain('http://nas.local:4319')
    expect(html).not.toContain('http://other.local:4319')
    expect(html).toContain('Background sync is off')
    expect(html).toContain('type="password"')
  })

  it('counts only tactics that this computer verified', () => {
    const capsule = (id: string, verifiedGreenCount: number) =>
      ({
        id,
        errorClass: `Error ${id}`,
        language: 'typescript',
        verifiedRedOnBase: true,
        verifiedGreenCount,
        privateSuitePassed: true,
      }) as TacticCapsule
    const html = renderToStaticMarkup(
      createElement(VerifiedCapsules, { capsules: [capsule('one', 2), capsule('two', 0)] }),
    )
    expect(html).toContain('Error one')
    expect(html).not.toContain('Error two')
    expect(html).toContain('1 fixes are not verified on this computer yet.')
  })

  it('lets a person trust a revoked peer again', () => {
    const peer = (peerId: string, trusted: boolean) =>
      ({ peerId, label: peerId, trusted, publicKeyBase64: 'key' }) as TacticPeerTrust
    const html = renderToStaticMarkup(
      createElement(TrustedPeers, {
        peers: [peer('nas', true), peer('old', false)],
        disabled: false,
        onTrust: async () => true,
        onRevoke: () => {},
      }),
    )
    expect(html.match(/Trust again/g)).toHaveLength(1)
    expect(html.match(/>Revoke</g)).toHaveLength(1)
  })
})
