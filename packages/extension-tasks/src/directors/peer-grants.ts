import type { CaptainPeerInfo } from '../captains/captain-actions'

/** A grant reply can list only computers that hold a grant, so a missing computer lost its grant. */
export function mergePeerGrants(
  known: readonly CaptainPeerInfo[],
  granted: readonly CaptainPeerInfo[],
): readonly CaptainPeerInfo[] {
  const updated = new Map(granted.map((peer) => [peer.runtimeId, peer]))
  const listed = new Set(known.map((peer) => peer.runtimeId))
  return [
    ...known.map((peer) => updated.get(peer.runtimeId) ?? { ...peer, durable: false }),
    ...granted.filter((peer) => !listed.has(peer.runtimeId)),
  ]
}
