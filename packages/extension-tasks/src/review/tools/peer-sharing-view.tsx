import { useWorkspaceSelector } from '@dovo/studio-core'
import { PeerChannelsReview } from './peer-channels'

/** Settings shows this below the background sync of one computer. */
export default function PeerSharingView() {
  const { runtimeId, revision } = useWorkspaceSelector((store) => ({
    runtimeId: store.activeRuntimeId,
    revision: store.snapshot?.revision,
  }))
  // One-time tokens and typed peer details must not follow a switch to another computer.
  return <PeerChannelsReview key={runtimeId} revision={String(revision ?? '')} />
}
