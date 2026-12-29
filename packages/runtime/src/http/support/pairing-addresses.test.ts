import { expect, it } from 'vite-plus/test'
import { pairingAddresses, magicDns } from './pairing-addresses'
import type { NetworkInterfaceInfo } from 'node:os'
const entry = (address: string, internal = false): NetworkInterfaceInfo => ({
  address,
  internal,
  family: 'IPv4',
  netmask: '255.255.255.0',
  mac: '00:00:00:00:00:00',
  cidr: `${address}/24`,
})
const interfaces = {
  lo: [entry('127.0.0.1', true)],
  en0: [entry('192.168.1.5')],
  vpn: [entry('100.90.80.70')],
}
it('advertises only reachable listener interfaces, retaining HTTP for VPN', () => {
  expect(
    pairingAddresses({ address: '127.0.0.1', family: 'IPv4', port: 8787 }, interfaces),
  ).toEqual([])
  expect(
    pairingAddresses({ address: '100.90.80.70', family: 'IPv4', port: 8787 }, interfaces),
  ).toEqual([{ name: 'vpn', address: 'http://100.90.80.70:8787' }])
  expect(
    pairingAddresses({ address: '0.0.0.0', family: 'IPv4', port: 8787 }, interfaces),
  ).toHaveLength(2)
})

it('excludes bridge subnet and broadcast addresses without rejecting valid VPN hosts', () => {
  const interfaces = {
    bridge: [entry('192.168.97.0'), entry('192.168.97.255')],
    vpn: [
      { ...entry('100.101.60.0'), netmask: '255.0.0.0' },
      { ...entry('10.0.0.0'), netmask: '255.255.255.254' },
      { ...entry('10.0.1.0'), netmask: '255.255.255.255' },
    ],
  }
  expect(pairingAddresses({ address: '0.0.0.0', family: 'IPv4', port: 8787 }, interfaces)).toEqual([
    { name: 'vpn', address: 'http://100.101.60.0:8787' },
    { name: 'vpn', address: 'http://10.0.0.0:8787' },
    { name: 'vpn', address: 'http://10.0.1.0:8787' },
  ])
})

it('prefers LAN regardless of VPN enumeration order', () => {
  const bind = { address: '0.0.0.0', family: 'IPv4', port: 8787 }
  const tunnel = [{ ...entry('100.90.10.1'), netmask: '255.255.255.255' }]
  const expected = pairingAddresses(bind, { en0: interfaces.en0, tailscale0: tunnel })
  expect(pairingAddresses(bind, { tailscale0: tunnel, en0: interfaces.en0 })).toEqual(expected)
  expect(expected[0]?.name).toBe('en0')
})

it('adds a verified custom MagicDNS suffix only on the matching VPN interface', () => {
  const dns = magicDns(
    JSON.stringify({
      CurrentTailnet: { MagicDNSSuffix: 'team.private' },
      Self: { HostName: 'studio', TailscaleIPs: ['100.90.80.70'] },
    }),
  )
  const bind = { address: '100.90.80.70', family: 'IPv4', port: 4317 }
  expect(pairingAddresses(bind, interfaces, dns).map((e) => e.address)).toEqual([
    'http://100.90.80.70:4317',
    'http://studio.team.private:4317',
  ])
  expect(pairingAddresses({ ...bind, address: '192.168.1.5' }, interfaces, dns)).toHaveLength(1)
})
