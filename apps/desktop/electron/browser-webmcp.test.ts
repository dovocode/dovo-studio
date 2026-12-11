import { describe, expect, it } from 'vite-plus/test'
import { buildCookieFreeMainFetchInit, normalizeDiscoveredWebMcpTools } from './browser-webmcp.js'

describe('Electron browser WebMCP bridge & cookie-free fetch hardening', () => {
  it('#57 strips ambient cookies on main-process fetch init', () => {
    const init = buildCookieFreeMainFetchInit({ method: 'POST', headers: { 'X-Test': '1' } })
    expect(init.credentials).toBe('omit')
    expect(init.method).toBe('POST')
  })

  it('#29 normalizes navigator.modelContext tools and tags untrusted page origins', () => {
    const tools = normalizeDiscoveredWebMcpTools('http://localhost:5173', [
      { name: 'list_items', description: 'List items', readOnlyHint: true },
      { name: 'delete_all', description: 'Wipe data', destructiveHint: true },
      { invalid: true },
    ])
    expect(tools).toHaveLength(2)
    expect(tools[0]).toMatchObject({
      name: 'list_items',
      requiresApproval: false,
      untrustedOrigin: 'http://localhost:5173',
    })
    expect(tools[1]).toMatchObject({
      name: 'delete_all',
      requiresApproval: true,
      risk: 'high',
      untrustedOrigin: 'http://localhost:5173',
    })
  })
})
