import { describe, expect, it, vi } from 'vite-plus/test'
import {
  classifyBrowserLoadError,
  createBrowserTlsController,
  extractElectronCertSummary,
  type ElectronCertLike,
} from './browser-tls.js'

describe('browser-tls', () => {
  it('classifies Chromium load errors into actionable categories', () => {
    expect(
      classifyBrowserLoadError(-105, 'ERR_NAME_NOT_RESOLVED', 'https://missing.local/').category,
    ).toBe('dns')
    expect(
      classifyBrowserLoadError(-106, 'ERR_INTERNET_DISCONNECTED', 'https://example.com/').category,
    ).toBe('offline')
    expect(
      classifyBrowserLoadError(-118, 'ERR_CONNECTION_TIMED_OUT', 'https://slow.local/').category,
    ).toBe('timeout')
    expect(
      classifyBrowserLoadError(-102, 'ERR_CONNECTION_REFUSED', 'http://localhost:3000/').category,
    ).toBe('connection')
    const cert = extractElectronCertSummary(
      'https://localhost:8443/app',
      'net::ERR_CERT_AUTHORITY_INVALID',
      {
        subjectName: 'localhost',
        issuerName: 'localhost',
        fingerprint: 'sha256/abc123',
        validStart: 1700000000,
        validExpiry: 1800000000,
      },
    )
    const classified = classifyBrowserLoadError(
      -202,
      'ERR_CERT_AUTHORITY_INVALID',
      'https://localhost:8443/app',
      cert,
    )
    expect(classified.category).toBe('certificate')
    expect(classified.certificate?.selfSigned).toBe(true)
    expect(classified.certificate?.host).toBe('localhost:8443')
  })

  it('scopes TLS bypasses by profile, host, and exact certificate fingerprint, and allows revoking', () => {
    const tls = createBrowserTlsController()
    expect(tls.isBypassed('default', 'https://localhost:8443/a', 'sha256/fp1')).toBe(false)

    tls.setBypass('default', 'https://localhost:8443/a', 'sha256/fp1', 'localhost', true)
    expect(tls.isBypassed('default', 'https://localhost:8443/b', 'sha256/fp1')).toBe(true)
    // Different fingerprint on the same host must NOT inherit the bypass.
    expect(tls.isBypassed('default', 'https://localhost:8443/b', 'sha256/fp2')).toBe(false)
    // Different profile must NOT inherit the bypass.
    expect(tls.isBypassed('work', 'https://localhost:8443/b', 'sha256/fp1')).toBe(false)

    // Reversible removal.
    expect(
      tls.setBypass('default', 'localhost:8443', 'sha256/fp1', 'localhost', false),
    ).toHaveLength(0)
    expect(tls.isBypassed('default', 'https://localhost:8443/b', 'sha256/fp1')).toBe(false)
  })

  it('queues mTLS client-certificate selection, remembers when asked, and cancels safely on close', () => {
    const tls = createBrowserTlsController<ElectronCertLike>()
    const certA = {
      subjectName: 'Alice Corp',
      issuerName: 'Corp Root CA',
      serialNumber: '01AB',
      fingerprint: 'sha256/client-a',
      validStart: 1700000000,
      validExpiry: 1800000000,
    }
    const cb1 = vi.fn<(cert?: ElectronCertLike) => void>()
    const id = tls.requestClientCertificate(
      1,
      'tab-1',
      'default',
      'https://internal.corp/admin',
      [certA],
      cb1,
    )
    expect(id).toBeTruthy()
    expect(tls.listClientCertRequests(1)).toHaveLength(1)

    expect(tls.respondClientCertificate(id!, 'sha256/client-a', true)).toBe(true)
    expect(cb1).toHaveBeenCalledWith(certA)
    expect(tls.listClientCertRequests(1)).toHaveLength(0)

    // Subsequent request on the same profile & origin auto-selects remembered cert.
    const cb2 = vi.fn<(cert?: ElectronCertLike) => void>()
    const id2 = tls.requestClientCertificate(
      1,
      'tab-1',
      'default',
      'https://internal.corp/settings',
      [certA],
      cb2,
    )
    expect(id2).toBeUndefined()
    expect(cb2).toHaveBeenCalledWith(certA)

    // Closing tab cancels any pending request cleanly without hanging.
    const cb3 = vi.fn<(cert?: ElectronCertLike) => void>()
    tls.requestClientCertificate(1, 'tab-2', 'work', 'https://other.corp/', [certA], cb3)
    tls.cancelForTab(1, 'tab-2')
    expect(cb3).toHaveBeenCalledWith(undefined)
    expect(tls.listClientCertRequests(1)).toHaveLength(0)
  })
})
