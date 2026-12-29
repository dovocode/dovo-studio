/** "4:05" while the code works, and nothing after it expires. */
export function pairingTimeLeft(expiresAt: string, now: number) {
  const seconds = Math.ceil((Date.parse(expiresAt) - now) / 1000)
  if (!(seconds > 0)) return undefined
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** Devices that still have access first, in the order they were paired. */
export function sortClients<T extends { createdAt: string; revokedAt: string | null }>(
  devices: readonly T[],
) {
  return [...devices].sort(
    (a, b) =>
      Number(!!a.revokedAt) - Number(!!b.revokedAt) || a.createdAt.localeCompare(b.createdAt),
  )
}
