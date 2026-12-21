import { describe, expect, it } from 'vite-plus/test'
import { asSecret } from '../security/secret.js'
import { compareHlc, createHlcClock, formatHlc, parseHlc } from './hlc.js'
import { orderKeyBetween, orderKeysForList } from './order.js'
import {
  deriveSyncKeyHierarchy,
  generateRecoveryPhrase,
  mergeSealedSyncEnvelopes,
  opaqueRecordFilename,
  openSyncRecord,
  sealSyncRecord,
  SYNC_PADDING_BLOCK_BYTES,
  validateRecoveryPhrase,
} from './encrypted-sync-v2.js'

describe('Hybrid Logical Clock & fractional ordering', () => {
  it('maintains monotonic causal order and rejects excessive future clock drift', () => {
    const now = 1_750_000_000_000
    const clockA = createHlcClock('devA', () => now)
    const clockB = createHlcClock('devB', () => now - 500)
    const t1 = clockA.tick()
    const t2 = clockA.tick()
    expect(compareHlc(t1, t2)).toBe(-1)
    const t3 = clockB.receive(formatHlc(t2))
    expect(compareHlc(t2, t3)).toBe(-1)
    expect(parseHlc(formatHlc(t3))).toEqual(t3)

    expect(() => clockA.receive({ wallMs: now + 300_000, counter: 0, nodeId: 'badClock' })).toThrow(
      /future/i,
    )
  })

  it('generates strictly ordered fractional keys across dense insertions', () => {
    const keys = orderKeysForList(5)
    for (let i = 1; i < keys.length; i++) {
      expect(keys[i - 1]! < keys[i]!).toBe(true)
    }
    let left = keys[1]!
    const right = keys[2]!
    for (let i = 0; i < 30; i++) {
      const mid = orderKeyBetween(left, right)
      expect(left < mid && mid < right).toBe(true)
      left = mid
    }
  })
})

describe('Encrypted Sync v2 (zero account, zero server)', () => {
  const fastOpts = { iterations: 1_000 }

  it('generates & validates checksummed recovery phrases and derives domain-separated HKDF keys', async () => {
    const phrase = await generateRecoveryPhrase()
    expect(String(phrase)).toBe('[REDACTED]')
    const keys = await deriveSyncKeyHierarchy(phrase, fastOpts)
    expect(keys.scopeKeyFingerprints.bookmarks).not.toBe(keys.scopeKeyFingerprints.pins)
    expect(keys.scopeKeyFingerprints.pins).not.toBe(keys.scopeKeyFingerprints.groups)
    expect(keys.scopeKeyFingerprints.groups).not.toBe(keys.scopeKeyFingerprints.transfer)
    expect(keys.scopeKeyFingerprints.bookmarks).not.toBe(keys.vaultIdFingerprint)

    expect(
      await validateRecoveryPhrase(
        'abandon ability able about above absent absorb abstract absurd abuse access accident',
      ),
    ).toEqual({ ok: true, kind: 'bip39-compat' })
    expect((await validateRecoveryPhrase('wrong word count')).ok).toBe(false)

    const f1 = await opaqueRecordFilename(keys, 'bookmarks', 'bm-secret-id')
    const f2 = await opaqueRecordFilename(keys, 'pins', 'bm-secret-id')
    expect(f1).not.toContain('bookmarks')
    expect(f1).not.toContain('bm-secret-id')
    expect(f1).not.toBe(f2)
  })

  it('pads ciphertexts to 1 KiB multiples without compression and binds scope/id/kind via structured AAD', async () => {
    const phrase = await generateRecoveryPhrase()
    const keys = await deriveSyncKeyHierarchy(phrase, fastOpts)
    const clock = createHlcClock('mac-1', () => 1_750_000_000_000)
    const hlc = formatHlc(clock.tick())

    const sealed = await sealSyncRecord(keys, {
      scope: 'bookmarks',
      id: 'bm-1',
      kind: 'record',
      hlc,
      deviceId: 'mac-1',
      seq: 1,
      order: orderKeyBetween(null, null),
      data: { url: 'http://100.64.1.2:3000/', title: 'LAN App' },
    })
    const cipherBytes = Buffer.from(sealed.ciphertextBase64, 'base64')
    expect(cipherBytes.length % SYNC_PADDING_BLOCK_BYTES).toBe(0)
    expect(cipherBytes.length).toBeGreaterThanOrEqual(SYNC_PADDING_BLOCK_BYTES)

    const opened = await openSyncRecord(keys, sealed, { scope: 'bookmarks', id: 'bm-1' })
    expect(opened.data).toEqual({ url: 'http://100.64.1.2:3000/', title: 'LAN App' })

    await expect(openSyncRecord(keys, { ...sealed, scope: 'pins' })).rejects.toThrow()
    await expect(openSyncRecord(keys, { ...sealed, id: 'bm-2' })).rejects.toThrow()
    await expect(openSyncRecord(keys, { ...sealed, kind: 'tombstone' })).rejects.toThrow()

    const wrongKeys = await deriveSyncKeyHierarchy(
      asSecret(
        'abandon ability able about above absent absorb abstract absurd abuse access accident',
      ),
      fastOpts,
    )
    await expect(openSyncRecord(wrongKeys, sealed)).rejects.toThrow()
  })

  it('merges live records and encrypted tombstones by HLC while rejecting tampered & rolled-back envelopes', async () => {
    const phrase = await generateRecoveryPhrase()
    const keys = await deriveSyncKeyHierarchy(phrase, fastOpts)
    let now = 1_750_000_000_000
    const clockA = createHlcClock('devA', () => now)
    const clockB = createHlcClock('devB', () => now)

    const liveV1 = await sealSyncRecord(keys, {
      scope: 'pins',
      id: 'pin-1',
      kind: 'record',
      hlc: formatHlc(clockA.tick()),
      deviceId: 'devA',
      seq: 1,
      data: { url: 'https://github.com/dovo/studio' },
    })
    now += 1000
    const liveV2 = await sealSyncRecord(keys, {
      scope: 'pins',
      id: 'pin-1',
      kind: 'record',
      hlc: formatHlc(clockA.tick()),
      deviceId: 'devA',
      seq: 2,
      data: { url: 'https://github.com/dovo/studio/pulls' },
    })
    now += 1000
    const tombstone = await sealSyncRecord(keys, {
      scope: 'pins',
      id: 'pin-1',
      kind: 'tombstone',
      hlc: formatHlc(clockB.tick()),
      deviceId: 'devB',
      seq: 1,
    })

    const step1 = await mergeSealedSyncEnvelopes(keys, new Map(), [liveV2])
    expect(step1.applied).toBe(1)

    const tampered = { ...liveV2, id: 'pin-tampered' }
    const step2 = await mergeSealedSyncEnvelopes(keys, step1.records, [liveV1, tampered])
    expect(step2.rejected.length).toBe(2)
    expect(step2.records.get('pins:pin-1')?.seq).toBe(2)

    const step3 = await mergeSealedSyncEnvelopes(keys, step2.records, [tombstone])
    expect(step3.records.get('pins:pin-1')?.kind).toBe('tombstone')

    const step4 = await mergeSealedSyncEnvelopes(keys, step3.records, [liveV2])
    expect(step4.ignoredStale).toBe(1)
    expect(step4.records.get('pins:pin-1')?.kind).toBe('tombstone')
  })
})
