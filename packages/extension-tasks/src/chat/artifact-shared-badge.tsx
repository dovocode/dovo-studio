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
  if (!account.directory || (!latest && !encrypted.shared)) return null
  if (encrypted.shared)
    return (
      <span
        className="inline-flex w-fit items-center gap-1 rounded-full border border-border-focus/30 bg-surface-selection px-2 py-0.5 text-[11px] font-medium leading-none text-ink-primary"
        title="End-to-end encrypted hosted copy"
      >
        <Share2 aria-hidden="true" className="size-3 shrink-0 text-ink-accent" />
        Shared · Encrypted
      </span>
    )
  return (
    <span
      className={`inline-flex w-fit items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none ${current ? 'border-border-focus/30 bg-surface-selection text-ink-primary' : 'border-status-warning/25 bg-status-warning/10 text-status-warning'}`}
      title={
        current
          ? `Version ${artifact.revision} is shared on ${account.publicationOrigin}`
          : `Version ${latest} is shared; this version has not been published`
      }
    >
      <Share2 aria-hidden="true" className="size-3 shrink-0" />
      {current
        ? `Shared · v${artifact.revision}`
        : latest < artifact.revision
          ? `Shared version is older · v${latest}`
          : `Shared v${latest} · This version is local`}
    </span>
  )
}
