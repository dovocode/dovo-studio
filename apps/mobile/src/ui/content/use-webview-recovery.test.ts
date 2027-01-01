import { describe, expect, it } from 'vite-plus/test'
import { decideWebViewRecovery } from './webview-recovery'

describe('decideWebViewRecovery', () => {
  it('auto-reloads once while foregrounded and stops on a repeated crash', () => {
    const first = decideWebViewRecovery('https://example.test', null, 'active')
    expect(first).toEqual({ action: 'reload', recoveredIdentity: 'https://example.test' })

    const second = decideWebViewRecovery('https://example.test', first.recoveredIdentity, 'active')
    expect(second).toEqual({ action: 'fail', recoveredIdentity: 'https://example.test' })
  })

  it('allows a fresh auto-reload after navigating to a different identity', () => {
    const next = decideWebViewRecovery('https://other.test', 'https://example.test', 'active')
    expect(next).toEqual({ action: 'reload', recoveredIdentity: 'https://other.test' })
  })

  it('does not auto-reload when terminated in the background', () => {
    const background = decideWebViewRecovery('https://example.test', null, 'background')
    expect(background).toEqual({ action: 'fail', recoveredIdentity: null })
  })
})
