import { inspect } from 'node:util'
import { describe, expect, it } from 'vite-plus/test'
import { HOSTILE_INPUTS, POSITIVE_CONTROLS } from '../../../../scripts/security/hostile-inputs.mjs'
import {
  isAllowedLoopbackHost,
  parseCdpCommand,
} from '../../../../apps/desktop/electron/browser-cdp.js'
import {
  signInternalDeepLink,
  verifyInternalDeepLink,
} from '../../../../apps/mobile/src/browser/signed-deep-link.js'
import { asSecret, isSecret, redactSecretsInText, reveal } from './secret.js'
import { stripOAuthSensitiveParams, validateBrowserUrl } from '../browser/url-safety.js'
import { parseExternalSecretUri } from '../auth/external-secrets.js'
import { a2uiBounded, a2uiCommandSchema } from '../a2ui.js'
import { terminalTextSchema } from '../runtime/connection/runtime.js'
import { decodeResult } from '../shared/schema.js'

describe('hostile-input corpus asserted at real Dovo sinks with positive controls', () => {
  it('blocks line breaks, controls, bidi overrides, lone surrogates, and dangerous URL schemes at URL & terminal sinks', () => {
    for (const bad of [
      ...HOSTILE_INPUTS.lineBreaks,
      ...HOSTILE_INPUTS.controlAndBidi,
      ...HOSTILE_INPUTS.loneSurrogates,
    ]) {
      expect(
        decodeResult(terminalTextSchema, bad).success,
        `terminalTextSchema: ${JSON.stringify(bad)}`,
      ).toBe(false)
      expect(validateBrowserUrl(`https://example.com/${bad}`, 'link').ok).toBe(false)
    }

    for (const badScheme of HOSTILE_INPUTS.dangerousUrlSchemes) {
      expect(validateBrowserUrl(badScheme, 'external').ok, `external URL: ${badScheme}`).toBe(false)
      expect(validateBrowserUrl(badScheme, 'agent').ok, `agent URL: ${badScheme}`).toBe(false)
    }

    for (const overlong of HOSTILE_INPUTS.overlongStrings) {
      expect(validateBrowserUrl(overlong, 'external').ok).toBe(false)
    }

    // Positive controls: valid URLs (including LAN/VPN HTTP) and plain titles MUST pass.
    for (const goodUrl of POSITIVE_CONTROLS.urls) {
      expect(validateBrowserUrl(goodUrl, 'omnibox').ok, `positive URL: ${goodUrl}`).toBe(true)
      expect(validateBrowserUrl(goodUrl, 'external').ok, `positive external URL: ${goodUrl}`).toBe(
        true,
      )
    }
    for (const goodTitle of POSITIVE_CONTROLS.plainTitles) {
      expect(
        decodeResult(terminalTextSchema, goodTitle).success,
        `positive title: ${goodTitle}`,
      ).toBe(true)
    }
  })

  it('blocks prototype-chain keys and hostile Host headers at the local CDP boundary', () => {
    for (const protoKey of HOSTILE_INPUTS.prototypeKeys) {
      const payload = `{"id":1,"method":"Runtime.evaluate","params":{"${protoKey}":{"polluted":true}}}`
      expect(() => parseCdpCommand(payload), `proto key: ${protoKey}`).toThrow(/forbidden key/i)
    }
    for (const badHost of HOSTILE_INPUTS.hostHeaders) {
      expect(isAllowedLoopbackHost(badHost, 9222), `bad Host: ${badHost}`).toBe(false)
    }
    // Positive controls
    expect(isAllowedLoopbackHost('127.0.0.1:9222', 9222)).toBe(true)
    expect(isAllowedLoopbackHost('localhost:9222', 9222)).toBe(true)
    expect(
      parseCdpCommand('{"id":1,"method":"Runtime.evaluate","params":{"expression":"1+1"}}'),
    ).toMatchObject({
      id: 1,
      method: 'Runtime.evaluate',
    })
  })

  it('prevents canary leakage from Secret<T>, OAuth callbacks, and mobile deep links', async () => {
    const canary = 'DOVO_CANARY_TOKEN_9f3c2a1b8e7d6c5a'
    const secret = asSecret(canary, 'oauth-token')
    expect(isSecret(secret)).toBe(true)
    expect(String(secret)).toBe('[REDACTED]')
    expect(`${secret}`).toBe('[REDACTED]')
    expect(JSON.stringify({ token: secret })).toBe('{"token":"[REDACTED]"}')
    expect(inspect(secret)).not.toContain(canary)
    expect(reveal(secret)).toBe(canary)
    expect(redactSecretsInText(`Bearer ${canary} failed`, [secret])).toBe(
      'Bearer [REDACTED] failed',
    )

    const oauthCallback = `https://studio.example/callback?code=${canary}&access_token=${canary}#id_token=${canary}`
    expect(stripOAuthSensitiveParams(oauthCallback)).not.toContain(canary)

    const signingKey = asSecret(
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      'hmac',
    )
    const validLink = await signInternalDeepLink(
      { action: 'focus-tab', tabId: 'tab-1', now: 1000 },
      signingKey,
    )
    expect((await verifyInternalDeepLink(validLink, signingKey, { now: 2000 })).ok).toBe(true)
    for (const traversal of HOSTILE_INPUTS.pathTraversals) {
      expect(
        (
          await verifyInternalDeepLink(`dovo-internal://browser/${traversal}`, signingKey, {
            now: 2000,
          })
        ).ok,
      ).toBe(false)
    }
  })

  it('rejects hostile external secret URIs and A2UI payloads while accepting valid positive controls', () => {
    for (const hostileUri of HOSTILE_INPUTS.externalSecretRefs) {
      expect(
        parseExternalSecretUri(hostileUri),
        `hostile secret URI: ${hostileUri}`,
      ).toBeUndefined()
    }
    for (const goodUri of POSITIVE_CONTROLS.externalSecretUris) {
      expect(parseExternalSecretUri(goodUri), `valid secret URI: ${goodUri}`).toBeDefined()
    }

    for (const payload of HOSTILE_INPUTS.a2uiPayloads) {
      const rejected = (() => {
        try {
          a2uiBounded(payload)
          return !a2uiCommandSchema.safeParse(payload).success
        } catch {
          return true
        }
      })()
      expect(rejected, `hostile A2UI payload: ${JSON.stringify(payload).slice(0, 80)}`).toBe(true)
    }
    expect(a2uiCommandSchema.safeParse({ action: 'catalog' }).success).toBe(true)
  })
})
