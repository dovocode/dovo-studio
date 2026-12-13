import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { ArtifactReference } from '@dovo/protocol'
import {
  useAccount,
  useAppPreferences,
  useStudioHost,
  useEncryptedPublication,
} from '@dovo/studio-core'
import { Share2 } from 'lucide-react'

export function ArtifactSharedBadge({
  artifact,
}: {
  artifact: Pick<ArtifactReference, 'id' | 'revision'>
}) {
  const host = useStudioHost()
  if (!host.accountStorage || !host.openExternalLink) return null
  return (
    <BadgeContent artifact={artifact} storage={host.accountStorage} open={host.openExternalLink} />
  )
}
function BadgeContent({
  artifact,
  storage,
  open,
}: {
  artifact: Pick<ArtifactReference, 'id' | 'revision'>
  storage: NonNullable<ReturnType<typeof useStudioHost>['accountStorage']>
  open: (url: string) => Promise<void>
}) {
  const uiText = useInterfaceText()
  const services = useAppPreferences()
  const account = useAccount(storage, open, services)
  const encrypted = useEncryptedPublication(
    account.client,
    `${artifact.id}:${artifact.revision}`,
    !!account.directory,
  )
  const versions = account.publications?.filter((item) => item.sourceId === artifact.id) ?? []
  const current = versions.find((item) => item.revision === artifact.revision)
  const latest = versions.reduce((max, item) => Math.max(max, item.revision), 0)
  if (!account.directory) return null
  return (
    <>
      {encrypted.error && (
        <span role="alert" className="text-xs text-status-warning">
          {encrypted.error}
        </span>
      )}
      {encrypted.shared && (
        <span className="inline-flex w-fit items-center gap-1 rounded-full border border-border-focus/30 bg-surface-selection px-2 py-0.5 text-[11px] text-ink-primary">
          <Share2 aria-hidden="true" className="size-3 shrink-0 text-ink-accent" />
          {uiText('Encrypted copy · v{version}', { version: artifact.revision })}
        </span>
      )}
      {latest > 0 && (
        <span
          className="inline-flex w-fit items-center gap-1 rounded-full border border-status-warning/25 bg-status-warning/10 px-2 py-0.5 text-[11px] text-status-warning"
          title={account.publicationOrigin}
        >
          <Share2 aria-hidden="true" className="size-3 shrink-0" />
          {uiText('Unencrypted copy · v{version}', { version: current?.revision ?? latest })}
        </span>
      )}
    </>
  )
}
