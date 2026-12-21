import { describe, expect, it } from 'vite-plus/test'
import { asSecret } from '@dovo/protocol'
import { signInternalDeepLink, verifyInternalDeepLink } from './signed-deep-link.js'

describe('HMAC-signed internal mobile deep links', () => {
  const key = asSecret(
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    'deep-link-key',
  )

  it('signs and verifies a valid internal deep link including HTTP LAN targets', async () => {
    const now = 1_750_000_000_000
    const seenNonces = new Set<string>()
    const link = await signInternalDeepLink(
      { action: 'open-tab', targetUrl: 'http://100.64.1.2:3000/preview', now },
      key,
    )
    const verified = await verifyInternalDeepLink(link, key, { now: now + 5_000, seenNonces })
    expect(verified).toMatchObject({
      ok: true,
      payload: {
        action: 'open-tab',
        targetUrl: 'http://100.64.1.2:3000/preview',
      },
    })
    expect(await verifyInternalDeepLink(link, key, { now: now + 6_000, seenNonces })).toMatchObject(
      {
        ok: false,
        reason: expect.stringContaining('replay'),
      },
    )
  })

  it('rejects tampered payloads, wrong keys, expired links, and unsafe URLs', async () => {
    const now = 1_750_000_000_000
    const link = await signInternalDeepLink(
      { action: 'open-tab', targetUrl: 'https://example.com/ok', now, ttlMs: 10_000 },
      key,
    )
    const tampered = link.replace('example.com', 'evil.example')
    expect(await verifyInternalDeepLink(tampered, key, { now: now + 1_000 })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('HMAC'),
    })
    const wrongKey = asSecret(
      'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
      'wrong',
    )
    expect((await verifyInternalDeepLink(link, wrongKey, { now: now + 1_000 })).ok).toBe(false)
    expect(await verifyInternalDeepLink(link, key, { now: now + 20_000 })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('expired'),
    })
    await expect(
      signInternalDeepLink({ action: 'open-tab', targetUrl: 'javascript:alert(1)', now }, key),
    ).rejects.toThrow(/unsafe/i)
  })
})
