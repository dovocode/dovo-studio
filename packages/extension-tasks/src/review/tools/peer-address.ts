/** LAN and VPN peers use HTTP, so an address without a scheme stays HTTP. */
export function peerAddress(input: string): string | undefined {
  const text = input.trim()
  if (!text) return undefined
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    return undefined
  return url.href.replace(/\/+$/, '')
}

/** A bare computer address points to its bundle. A mirror keeps the path it was given. */
export function tacticBundleUrl(input: string): string | undefined {
  const address = peerAddress(input)
  if (!address) return undefined
  return new URL(address).pathname === '/' ? `${address}/api/tactic-commons/bundle` : address
}
