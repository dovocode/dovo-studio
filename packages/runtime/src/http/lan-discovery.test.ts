import { describe, expect, it } from 'vite-plus/test'
import { buildLanAnnouncementPacket, parseLanAnnouncementPacket } from './lan-discovery.js'

describe('LAN mDNS discovery packets', () => {
  it('round-trips HTTP runtime metadata without ever embedding tokens', () => {
    const packet = buildLanAnnouncementPacket({
      runtimeId: 'rt-office-mac-01',
      name: 'Office Mac Studio',
      port: 8787,
      hostIp: '192.168.1.42',
    })
    const parsed = parseLanAnnouncementPacket(packet, '192.168.1.42', '2026-12-31T12:00:00.000Z')
    expect(parsed).toEqual({
      runtimeId: 'rt-office-mac-01',
      name: 'Office Mac Studio',
      host: 'rt-office-mac-01.local',
      port: 8787,
      address: 'http://192.168.1.42:8787',
      protocolVersion: expect.any(Number),
      lastSeenAt: '2026-12-31T12:00:00.000Z',
    })
    const ascii = packet.toString('utf8')
    expect(ascii).not.toContain('token')
    expect(ascii).not.toContain('pairing')
    expect(parsed?.address.startsWith('http://')).toBe(true)
  })

  it('ignores non-response DNS query packets', () => {
    const query = Buffer.alloc(12)
    query.writeUInt16BE(0x0000, 2)
    expect(parseLanAnnouncementPacket(query, '192.168.1.10')).toBeNull()
  })
})
