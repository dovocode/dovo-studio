import { describe, expect, it } from 'vite-plus/test'
import { extractUriCredentialSubstrings, scrubSecretsFromText } from './secret-scrubbing.js'

describe('secret scrubbing hardened encodings', () => {
  it('scrubs raw, URL-encoded, double-URL-encoded, unpadded base64, and base64url variants', () => {
    const raw = 'sk-test-secret+value/with=chars'
    const urlOnce = encodeURIComponent(raw)
    const urlTwice = encodeURIComponent(urlOnce)
    const b64 = Buffer.from(raw, 'utf8').toString('base64')
    const b64Unpadded = b64.replace(/=+$/, '')
    const b64Url = b64Unpadded.replace(/\+/g, '-').replace(/\//g, '_')
    const sample = [raw, urlOnce, urlTwice, b64, b64Unpadded, b64Url].join(' | ')
    const scrubbed = scrubSecretsFromText(sample, [raw])
    expect(scrubbed).not.toContain(raw)
    expect(scrubbed).not.toContain(urlOnce)
    expect(scrubbed).not.toContain(urlTwice)
    expect(scrubbed).not.toContain(b64)
    expect(scrubbed).not.toContain(b64Unpadded)
    expect(scrubbed).not.toContain(b64Url)
  })

  it('extracts password portions from URI credentials and scrubs them', () => {
    const uri = 'postgres://admin:SuperSecretPass99!@db.internal:5432/app'
    const extracted = extractUriCredentialSubstrings(uri)
    expect(extracted).toContain('SuperSecretPass99!')
    const scrubbed = scrubSecretsFromText('leaked SuperSecretPass99! in log', [uri])
    expect(scrubbed).not.toContain('SuperSecretPass99!')
  })
})
