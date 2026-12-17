import { randomUUID } from 'node:crypto'
import type {
  BrowserCertBypass,
  BrowserClientCertificateOption,
  BrowserClientCertificateRequest,
  BrowserLoadError,
} from '@dovo/protocol'

export type ElectronCertLike = {
  subjectName?: string
  issuerName?: string
  serialNumber?: string
  fingerprint?: string
  validStart?: number
  validExpiry?: number
}

export function normalizeHost(urlOrHost: string): string {
  const trimmed = urlOrHost.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      if (parsed.host) return parsed.host.toLowerCase()
    } catch {
      // Fall through to raw host normalization.
    }
  }
  return trimmed.replace(/\/.*$/, '').toLowerCase()
}

export function extractElectronCertSummary(
  url: string,
  error: string,
  cert: ElectronCertLike,
): NonNullable<BrowserLoadError['certificate']> {
  const host = normalizeHost(url)
  const subjectName = (cert.subjectName ?? '').trim() || host
  const issuerName = (cert.issuerName ?? '').trim() || 'Unknown issuer'
  const fingerprint = (cert.fingerprint ?? '').trim() || `unknown:${host}:${error}`
  return {
    host,
    error: error.trim() || 'ERR_CERT_AUTHORITY_INVALID',
    subjectName,
    issuerName,
    fingerprint,
    validStart: Number.isFinite(cert.validStart) ? Number(cert.validStart) : 0,
    validExpiry: Number.isFinite(cert.validExpiry) ? Number(cert.validExpiry) : 0,
    selfSigned: subjectName === issuerName || /AUTHORITY_INVALID|SELF_SIGNED/i.test(error),
  }
}

export function classifyBrowserLoadError(
  errorCode: number,
  errorDescription: string,
  url: string,
  certificate?: BrowserLoadError['certificate'],
): BrowserLoadError {
  const desc = errorDescription.trim() || `ERR_${Math.abs(errorCode)}`
  let category: BrowserLoadError['category'] = 'other'
  if (certificate || (errorCode <= -200 && errorCode >= -299) || /ERR_CERT_|ERR_SSL_/i.test(desc))
    category = 'certificate'
  else if (errorCode === -106 || /ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED/i.test(desc))
    category = 'offline'
  else if (errorCode === -105 || errorCode === -137 || /ERR_NAME_NOT_RESOLVED/i.test(desc))
    category = 'dns'
  else if (
    errorCode === -7 ||
    errorCode === -118 ||
    /ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT/i.test(desc)
  )
    category = 'timeout'
  else if (
    (errorCode <= -100 && errorCode >= -199) ||
    /ERR_CONNECTION_|ERR_ADDRESS_UNREACHABLE|ERR_EMPTY_RESPONSE|ERR_PROXY_/i.test(desc)
  )
    category = 'connection'

  return {
    url,
    errorCode,
    errorDescription: desc,
    category,
    ...(certificate ? { certificate } : {}),
  }
}

type PendingClientCert<C extends ElectronCertLike> = {
  id: string
  windowId: number
  key: string
  profileId: string
  url: string
  origin: string
  rawCertificates: C[]
  options: BrowserClientCertificateOption[]
  resolve: (certificate?: C) => void
  settled: boolean
}

export function createBrowserTlsController<C extends ElectronCertLike = Electron.Certificate>() {
  // profileId -> Map<host, BrowserCertBypass>
  const bypasses = new Map<string, Map<string, BrowserCertBypass>>()
  // profileId -> Map<origin, fingerprint>
  const rememberedClientCerts = new Map<string, Map<string, string>>()
  const pendingClientCerts = new Map<string, PendingClientCert<C>>()

  const isBypassed = (profileId: string, urlOrHost: string, fingerprint: string): boolean => {
    const host = normalizeHost(urlOrHost)
    const entry = bypasses.get(profileId)?.get(host)
    return !!entry && !!fingerprint && entry.fingerprint === fingerprint
  }

  const setBypass = (
    profileId: string,
    urlOrHost: string,
    fingerprint: string,
    subjectName: string,
    allow: boolean,
  ): BrowserCertBypass[] => {
    const host = normalizeHost(urlOrHost)
    if (!host) return listBypasses(profileId)
    let profileMap = bypasses.get(profileId)
    if (allow) {
      if (!profileMap) {
        profileMap = new Map()
        bypasses.set(profileId, profileMap)
      }
      profileMap.set(host, {
        host,
        fingerprint: fingerprint.trim(),
        subjectName: subjectName.trim() || host,
      })
    } else if (profileMap) {
      profileMap.delete(host)
      if (!profileMap.size) bypasses.delete(profileId)
    }
    return listBypasses(profileId)
  }

  const listBypasses = (profileId: string): BrowserCertBypass[] => {
    const profileMap = bypasses.get(profileId)
    return profileMap ? [...profileMap.values()] : []
  }

  const clearProfile = (profileId: string) => {
    bypasses.delete(profileId)
    rememberedClientCerts.delete(profileId)
  }

  const settle = (pending: PendingClientCert<C>, certificate?: C) => {
    if (pending.settled) return
    pending.settled = true
    pendingClientCerts.delete(pending.id)
    try {
      pending.resolve(certificate)
    } catch {
      // Tab may already have closed while waiting for the certificate choice.
    }
  }

  const requestClientCertificate = (
    windowId: number,
    key: string,
    profileId: string,
    url: string,
    certificates: readonly C[],
    callback: (certificate?: C) => void,
  ): string | undefined => {
    if (!certificates.length) {
      callback(undefined)
      return undefined
    }
    let origin = url
    try {
      origin = new URL(url).origin
    } catch {
      // Keep raw URL string as fallback origin.
    }
    const remembered = rememberedClientCerts.get(profileId)?.get(origin)
    if (remembered) {
      const matched = certificates.find((cert) => cert.fingerprint === remembered)
      if (matched) {
        callback(matched)
        return undefined
      }
    }
    // Cancel any stale pending prompt for the same tab before queueing the new one.
    cancelForTab(windowId, key)
    const id = randomUUID()
    const options: BrowserClientCertificateOption[] = certificates.map((cert) => ({
      fingerprint: (cert.fingerprint ?? '').trim() || randomUUID(),
      subjectName: (cert.subjectName ?? '').trim() || 'Client certificate',
      issuerName: (cert.issuerName ?? '').trim() || 'Unknown issuer',
      serialNumber: (cert.serialNumber ?? '').trim(),
      validStart: Number.isFinite(cert.validStart) ? Number(cert.validStart) : 0,
      validExpiry: Number.isFinite(cert.validExpiry) ? Number(cert.validExpiry) : 0,
    }))
    pendingClientCerts.set(id, {
      id,
      windowId,
      key,
      profileId,
      url,
      origin,
      rawCertificates: [...certificates],
      options,
      resolve: callback,
      settled: false,
    })
    return id
  }

  const respondClientCertificate = (
    id: string,
    fingerprint?: string,
    remember = false,
  ): boolean => {
    const pending = pendingClientCerts.get(id)
    if (!pending) return false
    if (!fingerprint) {
      settle(pending, undefined)
      return true
    }
    const index = pending.options.findIndex((item) => item.fingerprint === fingerprint)
    const chosen = index >= 0 ? pending.rawCertificates[index] : undefined
    if (chosen && remember && chosen.fingerprint) {
      let profileMap = rememberedClientCerts.get(pending.profileId)
      if (!profileMap) {
        profileMap = new Map()
        rememberedClientCerts.set(pending.profileId, profileMap)
      }
      profileMap.set(pending.origin, chosen.fingerprint)
    }
    settle(pending, chosen)
    return true
  }

  const listClientCertRequests = (windowId: number): BrowserClientCertificateRequest[] =>
    [...pendingClientCerts.values()]
      .filter((item) => item.windowId === windowId && !item.settled)
      .map((item) => ({
        id: item.id,
        key: item.key,
        url: item.url,
        origin: item.origin,
        certificates: item.options,
      }))

  const cancelForTab = (windowId: number, key: string) => {
    for (const item of [...pendingClientCerts.values()]) {
      if (item.windowId === windowId && item.key === key) settle(item, undefined)
    }
  }

  const cancelForWindow = (windowId: number) => {
    for (const item of [...pendingClientCerts.values()]) {
      if (item.windowId === windowId) settle(item, undefined)
    }
  }

  return {
    isBypassed,
    setBypass,
    listBypasses,
    clearProfile,
    requestClientCertificate,
    respondClientCertificate,
    listClientCertRequests,
    cancelForTab,
    cancelForWindow,
  }
}
