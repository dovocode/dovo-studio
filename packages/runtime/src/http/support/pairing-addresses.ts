import { execFile } from 'node:child_process'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import type { AddressInfo } from 'node:net'

export function magicDns(status: string) {
  try {
    const { Self, CurrentTailnet, MagicDNSSuffix } = JSON.parse(status)
    const suffix = (CurrentTailnet?.MagicDNSSuffix ?? MagicDNSSuffix)
      ?.toLowerCase()
      .replace(/\.$/, '')
    const hostname = Self.DNSName?.replace(/\.$/, '').toLowerCase() || Self.HostName?.toLowerCase()
    if (!hostname || !suffix || CurrentTailnet?.MagicDNSEnabled === false) return
    const name = hostname.includes('.') ? hostname : hostname + '.' + suffix
    const host = Self.TailscaleIPs?.find((ip: unknown) => typeof ip === 'string' && isIPv4(ip))
    if (
      host &&
      name.length <= 253 &&
      name.endsWith('.' + suffix) &&
      name.split('.').every((part: string) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
    )
      return { host: String(host), name: String(name) }
  } catch {
    return
  }
}
export function discoverMagicDns() {
  return new Promise<ReturnType<typeof magicDns>>((resolve) => {
    execFile(
      'tailscale',
      ['status', '--json'],
      { windowsHide: true, timeout: 3000, encoding: 'utf8' },
      (error, stdout) => resolve(error ? undefined : magicDns(stdout)),
    )
  })
}
function isHostAddress(address: string, netmask: string) {
  const number = (value: string) =>
    value.split('.').reduce((result, octet) => (result << 8) | Number(octet), 0) >>> 0
  const hostMask = ~number(netmask) >>> 0
  // Point-to-point (/31) and single-host VPN interfaces (/32) have no broadcast address.
  if (hostMask <= 1) return true
  const host = (number(address) & hostMask) >>> 0
  return host !== 0 && host !== hostMask
}
/** Only advertise interfaces on which this listener can accept a phone connection. */
export function pairingAddresses(
  listener: AddressInfo | string | null,
  interfaces = networkInterfaces(),
  dns?: ReturnType<typeof magicDns>,
) {
  if (!listener || typeof listener === 'string') return []
  const wildcard = listener.address === '0.0.0.0' || listener.address === '::'
  const rank = (name: string) =>
    /^(?:en|eth|wl|wi-fi|ethernet)/i.test(name)
      ? 0
      : /tailscale/i.test(name)
        ? 1
        : /^(?:wt\d|netbird)/i.test(name)
          ? 2
          : 3
  return Object.entries(interfaces)
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, 'en'))
    .flatMap(([name, entries]) =>
      (entries ?? [])
        .filter(
          (entry) =>
            !entry.internal &&
            entry.family === 'IPv4' &&
            isHostAddress(entry.address, entry.netmask) &&
            (wildcard || entry.address === listener.address),
        )
        .flatMap((entry) =>
          dns?.host === entry.address ? [entry, { ...entry, address: dns.name }] : [entry],
        )
        .map((entry) => ({ name, address: `http://${entry.address}:${listener.port}` })),
    )
    .filter((entry, i, all) => all.findIndex((other) => other.address === entry.address) === i)
}
