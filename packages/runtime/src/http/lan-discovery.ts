import dgram from 'node:dgram'
import { hostname, networkInterfaces } from 'node:os'
import { RUNTIME_PROTOCOL_VERSION, type LanDiscoveredRuntime } from '@dovo/protocol'

const MDNS_MULTICAST_ADDR = '224.0.0.251'
const MDNS_PORT = 5353
const SERVICE_TYPE = '_dovo-runtime._tcp.local'
const DISCOVERY_TTL_MS = 120_000

function encodeDnsName(name: string): Buffer {
  const labels = name.replace(/\.$/, '').split('.').filter(Boolean)
  const chunks: Buffer[] = []
  for (const label of labels) {
    const buf = Buffer.from(label, 'utf8')
    if (buf.length > 63) continue
    chunks.push(Buffer.from([buf.length]), buf)
  }
  chunks.push(Buffer.from([0]))
  return Buffer.concat(chunks)
}

function decodeDnsName(
  packet: Buffer,
  offset: number,
): { name: string; nextOffset: number } | null {
  const labels: string[] = []
  let pos = offset
  let jumped = false
  let endOffset = offset
  let guard = 0
  while (pos < packet.length && guard++ < 64) {
    const len = packet[pos]!
    if (len === 0) {
      if (!jumped) endOffset = pos + 1
      return { name: labels.join('.'), nextOffset: endOffset }
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= packet.length) return null
      const ptr = ((len & 0x3f) << 8) | packet[pos + 1]!
      if (!jumped) endOffset = pos + 2
      pos = ptr
      jumped = true
      continue
    }
    pos++
    if (pos + len > packet.length) return null
    labels.push(packet.subarray(pos, pos + len).toString('utf8'))
    pos += len
  }
  return null
}

function buildMdnsQuery(serviceType: string): Buffer {
  const header = Buffer.alloc(12)
  header.writeUInt16BE(0, 0) // ID
  header.writeUInt16BE(0, 2) // Standard query
  header.writeUInt16BE(1, 4) // QDCOUNT = 1
  const qname = encodeDnsName(serviceType)
  const qtail = Buffer.alloc(4)
  qtail.writeUInt16BE(12, 0) // PTR
  qtail.writeUInt16BE(1, 2) // IN
  return Buffer.concat([header, qname, qtail])
}

function encodeTxtRecord(pairs: readonly string[]): Buffer {
  const chunks: Buffer[] = []
  for (const pair of pairs) {
    const buf = Buffer.from(pair, 'utf8')
    if (buf.length === 0 || buf.length > 255) continue
    chunks.push(Buffer.from([buf.length]), buf)
  }
  return chunks.length ? Buffer.concat(chunks) : Buffer.from([0])
}

function buildResourceRecord(name: string, type: number, ttl: number, rdata: Buffer): Buffer {
  const encodedName = encodeDnsName(name)
  const header = Buffer.alloc(10)
  header.writeUInt16BE(type, 0)
  header.writeUInt16BE(1, 2) // IN
  header.writeUInt32BE(ttl, 4)
  header.writeUInt16BE(rdata.length, 8)
  return Buffer.concat([encodedName, header, rdata])
}

function localLanIpv4(): string | undefined {
  const nets = networkInterfaces()
  for (const entries of Object.values(nets)) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal && entry.address) return entry.address
    }
  }
  return undefined
}

/** Build a lightweight RFC 6762 mDNS response announcing this runtime's HTTP LAN endpoint (no tokens). */
export function buildLanAnnouncementPacket(info: {
  runtimeId: string
  name: string
  port: number
  hostIp?: string
}): Buffer {
  const safeId = info.runtimeId.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 32) || 'dovo'
  const instance = `dovo-${safeId}.${SERVICE_TYPE}`
  const targetHost = `${safeId}.local`
  const header = Buffer.alloc(12)
  header.writeUInt16BE(0x8400, 2) // QR=1, AA=1
  const hostIp = info.hostIp ?? localLanIpv4()
  const answers: Buffer[] = []

  // PTR record: _dovo-runtime._tcp.local -> instance
  answers.push(buildResourceRecord(SERVICE_TYPE, 12, 120, encodeDnsName(instance)))

  // SRV record: instance -> port + targetHost
  const srvHead = Buffer.alloc(6)
  srvHead.writeUInt16BE(0, 0)
  srvHead.writeUInt16BE(0, 2)
  srvHead.writeUInt16BE(info.port, 4)
  answers.push(
    buildResourceRecord(instance, 33, 120, Buffer.concat([srvHead, encodeDnsName(targetHost)])),
  )

  // TXT record: metadata only (never pairing codes or device tokens)
  const txt = encodeTxtRecord([
    `id=${info.runtimeId}`,
    `name=${info.name.slice(0, 80)}`,
    'scheme=http',
    `proto=${RUNTIME_PROTOCOL_VERSION}`,
    ...(hostIp ? [`ip=${hostIp}`] : []),
  ])
  answers.push(buildResourceRecord(instance, 16, 120, txt))

  // A record for IPv4 if available
  if (hostIp) {
    const octets = hostIp.split('.').map((n) => Number.parseInt(n, 10))
    if (octets.length === 4 && octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      answers.push(buildResourceRecord(targetHost, 1, 120, Buffer.from(octets)))
    }
  }

  header.writeUInt16BE(answers.length, 6) // ANCOUNT
  return Buffer.concat([header, ...answers])
}

/** Parse an incoming mDNS packet and extract any Dovo runtime announcements. */
export function parseLanAnnouncementPacket(
  packet: Buffer,
  remoteIp: string,
  nowIso = new Date().toISOString(),
): LanDiscoveredRuntime | null {
  if (packet.length < 12) return null
  const flags = packet.readUInt16BE(2)
  if ((flags & 0x8000) === 0) return null // Not a response
  const qdcount = packet.readUInt16BE(4)
  const ancount = packet.readUInt16BE(6)
  const nscount = packet.readUInt16BE(8)
  const arcount = packet.readUInt16BE(10)
  let offset = 12

  for (let i = 0; i < qdcount; i++) {
    const decoded = decodeDnsName(packet, offset)
    if (!decoded) return null
    offset = decoded.nextOffset + 4
    if (offset > packet.length) return null
  }

  let matchedService = false
  let port = 0
  let host = ''
  const txt: Record<string, string> = {}
  const totalRecords = ancount + nscount + arcount

  for (let i = 0; i < totalRecords; i++) {
    const decoded = decodeDnsName(packet, offset)
    if (!decoded) break
    offset = decoded.nextOffset
    if (offset + 10 > packet.length) break
    const type = packet.readUInt16BE(offset)
    const rdlen = packet.readUInt16BE(offset + 8)
    const rdataStart = offset + 10
    const rdataEnd = rdataStart + rdlen
    if (rdataEnd > packet.length) break

    if (type === 12 && decoded.name.toLowerCase() === SERVICE_TYPE) {
      matchedService = true
    } else if (type === 33 && decoded.name.toLowerCase().endsWith(SERVICE_TYPE) && rdlen >= 6) {
      matchedService = true
      port = packet.readUInt16BE(rdataStart + 4)
      const target = decodeDnsName(packet, rdataStart + 6)
      if (target) host = target.name
    } else if (type === 16 && decoded.name.toLowerCase().endsWith(SERVICE_TYPE)) {
      matchedService = true
      let p = rdataStart
      while (p < rdataEnd) {
        const len = packet[p++]!
        if (p + len > rdataEnd) break
        const entry = packet.subarray(p, p + len).toString('utf8')
        const eq = entry.indexOf('=')
        if (eq > 0) txt[entry.slice(0, eq)] = entry.slice(eq + 1)
        p += len
      }
    } else if (type === 1 && rdlen === 4 && !txt.ip) {
      txt.ip = `${packet[rdataStart]}.${packet[rdataStart + 1]}.${packet[rdataStart + 2]}.${packet[rdataStart + 3]}`
    }
    offset = rdataEnd
  }

  if (!matchedService || !txt.id || !port || port > 65535) return null
  const resolvedIp = txt.ip || remoteIp
  if (!resolvedIp) return null
  const scheme = txt.scheme === 'https' ? 'https' : 'http'
  const protocolVersion = txt.proto ? Number.parseInt(txt.proto, 10) : undefined
  return {
    runtimeId: txt.id,
    name: txt.name || host || resolvedIp,
    host: host || resolvedIp,
    port,
    address: `${scheme}://${resolvedIp}:${port}`,
    ...(Number.isFinite(protocolVersion) ? { protocolVersion } : {}),
    lastSeenAt: nowIso,
  }
}

/** Perform a bounded active mDNS query on the local LAN and return discovered Dovo runtimes.
 * Always keeps HTTP LAN addresses untouched and never exchanges tokens; pairing codes stay required. */
export async function discoverLanRuntimes(options: {
  selfRuntimeId?: string
  timeoutMs?: number
}): Promise<LanDiscoveredRuntime[]> {
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 1200, 250), 3000)
  const found = new Map<string, LanDiscoveredRuntime>()

  return new Promise((resolve) => {
    let closed = false
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    const finish = () => {
      if (closed) return
      closed = true
      try {
        socket.close()
      } catch {
        // Ignore close errors.
      }
      resolve(
        [...found.values()]
          .filter((item) => item.runtimeId !== options.selfRuntimeId)
          .sort((a, b) => a.name.localeCompare(b.name)),
      )
    }

    const timer = setTimeout(finish, timeoutMs)
    socket.on('error', () => {
      clearTimeout(timer)
      finish()
    })
    socket.on('message', (msg, rinfo) => {
      const parsed = parseLanAnnouncementPacket(msg, rinfo.address)
      if (!parsed) return
      if (Date.now() - Date.parse(parsed.lastSeenAt) > DISCOVERY_TTL_MS) return
      found.set(parsed.runtimeId, parsed)
    })
    socket.bind(0, () => {
      try {
        socket.setMulticastTTL(255)
        const query = buildMdnsQuery(SERVICE_TYPE)
        socket.send(query, 0, query.length, MDNS_PORT, MDNS_MULTICAST_ADDR)
      } catch {
        clearTimeout(timer)
        finish()
      }
    })
  })
}

/** Optional background mDNS responder that answers `_dovo-runtime._tcp.local` queries while enabled. */
export class LanDiscoveryResponder {
  private socket?: dgram.Socket
  constructor(
    private readonly info: () => {
      enabled: boolean
      runtimeId: string
      name?: string
      port: number
    },
  ) {}

  start(): void {
    if (this.socket) return
    try {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      this.socket = socket
      socket.on('error', () => {
        this.stop()
      })
      socket.on('message', (msg, rinfo) => {
        const current = this.info()
        if (!current.enabled || !current.port) return
        if (msg.length < 12 || (msg.readUInt16BE(2) & 0x8000) !== 0) return
        if (!msg.includes(Buffer.from('_dovo-runtime', 'utf8'))) return
        const response = buildLanAnnouncementPacket({
          runtimeId: current.runtimeId,
          name: current.name || hostname(),
          port: current.port,
        })
        socket.send(response, 0, response.length, rinfo.port || MDNS_PORT, MDNS_MULTICAST_ADDR)
      })
      socket.bind(MDNS_PORT, () => {
        try {
          socket.addMembership(MDNS_MULTICAST_ADDR)
        } catch {
          // Multicast unavailable in restricted environments; stay silent.
        }
      })
    } catch {
      this.stop()
    }
  }

  stop(): void {
    if (!this.socket) return
    try {
      this.socket.close()
    } catch {
      // Ignore close errors.
    }
    this.socket = undefined
  }
}
