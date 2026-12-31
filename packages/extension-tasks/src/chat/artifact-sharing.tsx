import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { useAccount, useAppPreferences, useStudioHost } from '@dovo/studio-core'
import { artifactPublicationInput, type Artifact, type AccountStorage } from '@dovo/protocol'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dovo/studio-ui'
import { Share2 } from 'lucide-react'
import { ArtifactFeedSetup } from './artifact-feed'
import { SharingPanel } from './sharing-panel'

export function ArtifactSharing({ artifact }: { artifact: Artifact }) {
  const host = useStudioHost()
  if (!host.accountStorage || !host.openExternalLink) return null
  return (
    <SignedInArtifactSharing
      artifact={artifact}
      storage={host.accountStorage}
      openUrl={host.openExternalLink}
    />
  )
}
function SignedInArtifactSharing({
  artifact,
  storage,
  openUrl,
}: {
  artifact: Artifact
  storage: AccountStorage
  openUrl: (url: string) => Promise<void>
}) {
  const uiText = useInterfaceText()

  const account = useAccount(storage, openUrl, useAppPreferences())
  const [open, setOpen] = useState(false)
  if (!account.directory || account.deletionPending) return null
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 gap-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 px-2.5 text-xs font-medium text-ink-secondary hover:bg-control-hover hover:text-ink-primary"
        onClick={() => setOpen(true)}
        aria-label="Share artifact"
      >
        <Share2 className="size-3.5" />
        {uiText('Share')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden rounded-[var(--radius-overlay)] border-border-hairline bg-surface-l4 shadow-[var(--skin-shadow-elevation-3)]">
          <DialogTitle className="shrink-0">Share artifact</DialogTitle>
          <DialogDescription className="shrink-0">
            Manage encrypted sharing for “{artifact.title}”, version {artifact.revision}.
          </DialogDescription>
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            {open && <Content artifact={artifact} account={account} />}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
function Content({
  artifact,
  account,
}: {
  artifact: Artifact
  account: ReturnType<typeof useAccount>
}) {
  return (
    <SharingPanel
      key={`${account.client.sessionId()}:${artifact.id}:${artifact.revision}`}
      client={account.client}
      sourceId={`${artifact.id}:${artifact.revision}`}
      kind="artifact"
      renderFeed={(share, origin, update) => (
        <ArtifactFeedSetup
          artifact={artifact}
          publicationId={share.record.id}
          origin={origin}
          client={account.client}
          encryptedShare={share}
          onShareChange={update}
        />
      )}
      content={{ kind: 'artifact', artifact: artifactPublicationInput(artifact) }}
      legacy={account.publications?.filter((item) => item.sourceId === artifact.id) ?? []}
    />
  )
}
