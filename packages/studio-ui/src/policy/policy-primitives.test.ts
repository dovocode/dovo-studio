import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { BotDvrFrame, EgressPolicy, FileCollisionAlert } from '@dovo/protocol'
import { BotDvrScrubber } from '../bot-replay/dvr-scrubber'
import { dvrIndex, dvrTimeline } from '../bot-replay/dvr-timeline'
import {
  applyEgressDraft,
  domainIssue,
  domainLines,
  egressDraftChanged,
  egressPolicyDraft,
} from './egress-policy-draft'
import { EgressPolicyEditor } from './egress-policy-editor'
import { FileCollisionPill } from '../review/file-collision-pill'
import { CapabilityLeaseBadge } from './lease-badge'
import { formatCountdown, leaseState } from './lease-state'
import { ProofLedgerBadge, proofBadgeState } from '../review/proof-badge'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))

const now = Date.parse('2026-03-02T10:00:00.000Z')
const after = (ms: number) => new Date(now + ms).toISOString()

describe('capability lease badge', () => {
  it.each([
    [60 * 60_000, { kind: 'active', remainingMs: 3_600_000, endingSoon: false }],
    [5 * 60_000, { kind: 'active', remainingMs: 300_000, endingSoon: true }],
    [1, { kind: 'active', remainingMs: 1, endingSoon: true }],
    [0, { kind: 'expired' }],
    [-1, { kind: 'expired' }],
  ])('reads a lease that ends after %i ms', (ms, expected) => {
    expect(leaseState({ expiresAt: after(ms) }, now)).toEqual(expected)
  })

  it('never treats an unreadable or revoked lease as active', () => {
    expect(leaseState({ expiresAt: 'soon' }, now)).toEqual({ kind: 'expired' })
    expect(leaseState({ expiresAt: after(60_000), revokedAt: after(-1) }, now)).toEqual({
      kind: 'revoked',
    })
  })

  it.each([
    [3_600_000, '1:00:00'],
    [3_599_001, '1:00:00'],
    [61_000, '1:01'],
    [400, '0:01'],
    [0, '0:00'],
  ])('formats %i ms as %s', (ms, expected) => {
    expect(formatCountdown(ms)).toBe(expected)
  })

  const render = (lease: { expiresAt: string; revokedAt?: string }) =>
    renderToStaticMarkup(
      createElement(CapabilityLeaseBadge, {
        lease: { label: 'Run tests', ...lease },
        onRevoke: () => {},
        now,
      }),
    )

  it('offers one revoke action while the lease is active', () => {
    const html = render({ expiresAt: after(90_000) })
    expect(html).toContain('role="timer" aria-label="1:30 left"')
    expect(html).toContain('aria-label="Revoke Run tests"')
  })

  it('removes the action once the lease ended', () => {
    expect(render({ expiresAt: after(-1) })).not.toContain('<button')
    expect(render({ expiresAt: after(90_000), revokedAt: after(0) })).toContain('Revoked')
  })
})

describe('proof ledger badge', () => {
  const signed = { valid: true as const, commitSha: 'abcdef0123', checks: 3, failed: 0 }

  it.each([
    [signed, 'verified'],
    [{ ...signed, failed: 1 }, 'checks-failed'],
    [{ ...signed, checks: 0 }, 'checks-failed'],
    [{ valid: false as const, reason: 'Invalid Ed25519 signature' }, 'unverified'],
  ])('reads %o as %s', (verification, expected) => {
    expect(proofBadgeState(verification)).toBe(expected)
  })

  it('shows failed checks even when the signature is valid', () => {
    const html = renderToStaticMarkup(
      createElement(ProofLedgerBadge, { verification: { ...signed, failed: 2 } }),
    )
    expect(html).toContain('Signed · 2 of 3 checks failed')
    expect(html).not.toContain('Signed proof')
  })
})

describe('file collision pill', () => {
  const collision: FileCollisionAlert = {
    filePath: 'src/store.ts',
    ownerTaskId: 'one',
    challengerTaskId: 'two',
    severity: 'warning',
    suggestedResolution: 'worktree_isolate',
  }
  it.each([
    ['warning', 'Also edited by Fix login'],
    ['blocked', 'Locked by Fix login'],
  ] as const)('explains a %s collision', (severity, expected) => {
    const html = renderToStaticMarkup(
      createElement(FileCollisionPill, {
        collision: { ...collision, severity },
        otherThread: 'Fix login',
      }),
    )
    expect(html).toContain(expected)
    expect(html).toContain('Move one thread to its own worktree.')
  })
})

describe('Bot recording scrubber', () => {
  const frame = (seq: number, extra: Partial<BotDvrFrame> = {}): BotDvrFrame => ({
    seq,
    timestamp: after(seq * 1000),
    actionKind: 'cdp_click',
    label: `Click ${seq}`,
    redactedForTakeover: false,
    ...extra,
  })

  it('orders frames, removes repeats and follows the newest frame', () => {
    const timeline = dvrTimeline([frame(3), frame(1), frame(3), frame(2)])
    expect(timeline.map(({ seq }) => seq)).toEqual([1, 2, 3])
    expect(dvrIndex(timeline, undefined)).toBe(2)
    expect(dvrIndex(timeline, 2)).toBe(1)
  })

  it('moves to the next stored frame after the picked frame expired', () => {
    expect(dvrIndex([frame(5), frame(6)], 2)).toBe(0)
    expect(dvrIndex([frame(5), frame(6)], 9)).toBe(1)
  })

  it('never asks for or shows what happened while a person had control', () => {
    const imageUrl = vi.fn(() => '/frame.png')
    const secret = frame(1, {
      redactedForTakeover: true,
      label: 'typed hunter2',
      url: 'https://bank.example/login',
    })
    const html = renderToStaticMarkup(createElement(BotDvrScrubber, { frames: [secret], imageUrl }))
    expect(imageUrl).not.toHaveBeenCalled()
    expect(html).toContain('Hidden because you had control.')
    expect(html).not.toContain('hunter2')
    expect(html).not.toContain('bank.example')
  })

  it('names the position for assistive technology', () => {
    const html = renderToStaticMarkup(
      createElement(BotDvrScrubber, { frames: [frame(1), frame(2)] }),
    )
    expect(html).toContain('aria-valuetext="Action 2 of 2. Browser click"')
  })
})

describe('network rule editor', () => {
  const policy: EgressPolicy = {
    scopeId: 'repo',
    scopeKind: 'repository',
    mode: 'strict',
    allowedDomains: ['github.com'],
    blockedDomains: [],
    allowLocalNetwork: true,
    credentialInjections: [
      {
        id: 'npm',
        hostPattern: 'registry.npmjs.org',
        headerName: 'Authorization',
        secretRef: 'npm',
      },
    ],
    updatedAt: after(0),
  }

  it('reads one host per line without repeats', () => {
    expect(domainLines(' GitHub.com\n\n*.npmjs.org, github.com ')).toEqual([
      'github.com',
      '*.npmjs.org',
    ])
  })

  it.each(['github.com', '*.npmjs.org', '192.168.1.20', 'nas.local', 'host.ts.net', 'fd7a::1'])(
    'accepts %s',
    (value) => expect(domainIssue(value)).toBeUndefined(),
  )
  it.each(['http://192.168.1.20', 'github.com/dovo', '*', 'a*b.com'])('rejects %s', (value) => {
    expect(domainIssue(value)).toEqual({ kind: 'invalid', entry: value })
  })
  it('limits the number of hosts to what the computer accepts', () => {
    const hosts = (count: number) =>
      Array.from({ length: count }, (_, index) => `h${index}.dev`).join('\n')
    expect(domainIssue(hosts(64))).toBeUndefined()
    expect(domainIssue(hosts(65))).toEqual({ kind: 'too-many' })
  })

  it('keeps credential references and detects only real changes', () => {
    const draft = egressPolicyDraft(policy)
    expect(egressDraftChanged(policy, { ...draft, allowedDomains: 'github.com\n\n' })).toBe(false)
    expect(egressDraftChanged(policy, { ...draft, mode: 'off' })).toBe(true)
    expect(applyEgressDraft(policy, { ...draft, mode: 'off' }).credentialInjections).toEqual(
      policy.credentialInjections,
    )
  })

  it('names the LAN and VPN rule and keeps it on', () => {
    const html = renderToStaticMarkup(
      createElement(EgressPolicyEditor, { policy, connected: false, onSave: async () => {} }),
    )
    expect(html).toContain('Allow LAN and VPN addresses')
    expect(html).toContain('data-state="checked"')
    expect(html).toContain('Reconnect to save them.')
  })
})
