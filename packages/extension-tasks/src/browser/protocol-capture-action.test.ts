import { describe, expect, it } from 'vite-plus/test'
import { extractProtocolHost } from './protocol-capture-action'

describe('protocol capture action helpers', () => {
  it('extracts normalized host for both plain LAN HTTP and HTTPS URLs', () => {
    expect(extractProtocolHost('http://100.64.0.10:3000/invoices')).toBe('100.64.0.10:3000')
    expect(extractProtocolHost('https://Portal.Vendor.Example/session')).toBe(
      'portal.vendor.example',
    )
    expect(extractProtocolHost('not-a-url')).toBe('')
  })
})
