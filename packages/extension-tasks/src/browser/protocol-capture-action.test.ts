import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  ProtocolCaptureAction,
  canProbe,
  extractProtocolHost,
  formatLiftedProtocolSummary,
  protocolHosts,
} from './protocol-capture-action'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
// A closed dialog renders nothing, so this stand-in keeps its content on the page.
vi.mock('@dovo/studio-ui', async (original) => {
  const Pass = ({ children }: { children?: ReactNode }) => children
  return {
    ...(await original<typeof import('@dovo/studio-ui')>()),
    Dialog: Pass,
    DialogContent: Pass,
    DialogTitle: Pass,
    DialogDescription: Pass,
    IconButton: ({ label }: { label: string }) => createElement('button', { 'aria-label': label }),
  }
})

it('names the action after what it captures', () => {
  const html = renderToStaticMarkup(
    createElement(ProtocolCaptureAction, {
      owner: { request: async () => ({}), snapshot: null } as never,
      url: 'http://100.64.0.10:3000/',
      enabled: true,
    }),
  )
  expect(html).toContain('aria-label="API &amp; protocol capture"')
  expect(html).not.toContain('Protocol compiler')
})

describe('protocol capture action helpers', () => {
  it('extracts normalized host for both plain LAN HTTP and HTTPS URLs', () => {
    expect(extractProtocolHost('http://100.64.0.10:3000/projects')).toBe('100.64.0.10:3000')
    expect(extractProtocolHost('https://Portal.Vendor.Example/session')).toBe(
      'portal.vendor.example',
    )
    expect(extractProtocolHost('not-a-url')).toBe('')
  })

  it('reads traces for the port and for the host name that probes use', () => {
    expect(protocolHosts('http://localhost:3000/projects')).toEqual(['localhost:3000', 'localhost'])
    expect(protocolHosts('https://portal.example/')).toEqual(['portal.example'])
    expect(protocolHosts('about:blank')).toEqual([])
  })

  it('allows a probe only for the leased host while the lease has budget and time', () => {
    const lease = {
      id: 'probe-1',
      host: 'localhost',
      allowedMethods: ['GET' as const, 'HEAD' as const],
      maxRequests: 30,
      usedRequests: 0,
      createdAt: '2026-12-29T10:00:00.000Z',
      expiresAt: '2026-12-29T10:15:00.000Z',
      grantedByDeviceId: 'device-1',
      signature: 'sig',
    }
    const now = Date.parse('2026-12-29T10:05:00.000Z')
    expect(canProbe(lease, 'http://localhost:3000', now)).toBe(true)
    expect(canProbe(lease, 'http://portal.example', now)).toBe(false)
    expect(canProbe(lease, 'not a url', now)).toBe(false)
    expect(canProbe({ ...lease, usedRequests: 30 }, 'http://localhost:3000', now)).toBe(false)
    expect(canProbe({ ...lease, host: 'localhost:3000' }, 'http://localhost:3000', now)).toBe(false)
    expect(canProbe(lease, 'http://localhost:3000', Date.parse(lease.expiresAt))).toBe(false)
  })

  it('formats a lifted Meshware protocol summary with channel, kernel, and byte size', () => {
    expect(
      formatLiftedProtocolSummary({
        channel: {
          id: 'mesh-1',
          name: 'Portal Channel',
          kernelId: 'kernel-1',
          replicaId: 'r-1',
          actorIds: ['owner', 'counterparty'],
          lattice: { channelId: 'mesh-1', defaultDeny: true, rules: [] },
          lenses: [],
          operationCount: 0,
          offlineCapable: true,
          createdAt: '2026-12-29T10:00:00.000Z',
          updatedAt: '2026-12-29T10:00:00.000Z',
        },
        kernel: {
          id: 'kernel-1',
          name: 'Portal Kernel',
          version: 1,
          sourceCode: 'function transition(s){return {accepted:true,nextState:s}}',
          codeHash: 'a'.repeat(64),
          byteSize: 57,
          allowedTransitions: ['GET /projects'],
          signedByPeerId: 'r-1',
          signature: 'sig',
          createdAt: '2026-12-29T10:00:00.000Z',
        },
      }),
    ).toBe('Portal Channel (mesh-1) using signed kernel kernel-1 (57 bytes)')
  })
})
