import { describe, expect, it } from 'vite-plus/test'
import {
  isLocalOrLanHostname,
  stripOAuthSensitiveParams,
  validateBrowserUrl,
} from './url-safety.js'

describe('validateBrowserUrl (UrlSource provenance)', () => {
  it('preserves HTTP for LAN, loopback, Tailscale, and NetBird addresses without upgrading to HTTPS', () => {
    for (const url of [
      'http://127.0.0.1:3000/app',
      'http://localhost:5173/',
      'http://100.64.12.34:8080/status',
      'http://192.168.1.42:9000/',
      'http://devbox.ts.net:4000/',
      'http://studio.local:3001/',
    ]) {
      const result = validateBrowserUrl(url, 'omnibox')
      expect(result).toMatchObject({ ok: true, protocol: 'http:', isLocalOrLan: true, url })
      expect(validateBrowserUrl(url, 'external')).toMatchObject({ ok: true, protocol: 'http:' })
    }
    expect(isLocalOrLanHostname('github.com')).toBe(false)
  })

  it('rejects dangerous schemes, control/bidi characters, lone surrogates, and credential smuggling', () => {
    expect(validateBrowserUrl('javascript:alert(1)', 'omnibox').ok).toBe(false)
    expect(validateBrowserUrl('data:text/html,<script>alert(1)</script>', 'link').ok).toBe(false)
    expect(validateBrowserUrl('file:///etc/passwd', 'external').ok).toBe(false)
    expect(validateBrowserUrl('file:///etc/passwd', 'agent').ok).toBe(false)
    expect(validateBrowserUrl('file:///tmp/report.pdf', 'omnibox').ok).toBe(true)
    expect(validateBrowserUrl('about:srcdoc', 'omnibox').ok).toBe(false)
    expect(validateBrowserUrl('about:blank', 'omnibox').ok).toBe(true)
    expect(validateBrowserUrl('https://example.com/\u202eevil', 'link').ok).toBe(false)
    expect(validateBrowserUrl('https://example.com/\nX-Header: 1', 'link').ok).toBe(false)
    expect(validateBrowserUrl(`https://example.com/\uD800`, 'link').ok).toBe(false)
    expect(validateBrowserUrl('https://user:pass@example.com/', 'external').ok).toBe(false)
    expect(validateBrowserUrl('https://user:pass@example.com/', 'agent').ok).toBe(false)
    expect(validateBrowserUrl(`https://example.com/${'a'.repeat(5000)}`, 'external').ok).toBe(false)
  })

  it('flags punycode IDN hostnames for display awareness', () => {
    const res = validateBrowserUrl('https://xn--pple-43d.com/login', 'link')
    expect(res).toMatchObject({ ok: true, hasIdnPunycode: true })
  })
})

describe('stripOAuthSensitiveParams', () => {
  it('strips OAuth query tokens, authorization codes, fragment tokens, and embedded credentials', () => {
    const callback =
      'https://user:secret@app.example.com/auth/callback?code=CANARY_CODE_123&state=ok&access_token=CANARY_AT_456#id_token=CANARY_ID_789&section=done'
    const cleaned = stripOAuthSensitiveParams(callback)
    expect(cleaned).not.toContain('CANARY_')
    expect(cleaned).not.toContain('user:secret')
    expect(cleaned).toBe('https://app.example.com/auth/callback?state=ok#section=done')
  })
})
