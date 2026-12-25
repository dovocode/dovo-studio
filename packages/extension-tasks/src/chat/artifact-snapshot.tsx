import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import {
  artifactOwnerKey,
  artifactSnapshotSchema,
  type ArtifactMetadata,
  type RuntimeProfile,
} from '@dovo/protocol'
import { useSelectedWorkspace } from '../workspace-selector'
import { ArtifactThumbnail } from './artifact-presentation'

export function ArtifactSnapshot({
  profile,
  artifact,
  connected,
  connecting = false,
  refreshKey,
}: {
  profile: RuntimeProfile
  artifact: ArtifactMetadata
  connected: boolean
  connecting?: boolean
  refreshKey: number
}) {
  const uiText = useInterfaceText()

  const readRuntime = useSelectedWorkspace((store) => store.readRuntime, Object.is)
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const identity = JSON.stringify([
    artifactOwnerKey(profile),
    artifact.taskId,
    artifact.id,
    artifact.revision,
  ])
  const [snapshot, setSnapshot] = useState<{
    identity: string
    preview?: typeof artifactSnapshotSchema.Type
    error?: string
  }>()
  const current = snapshot?.identity === identity ? snapshot : undefined
  const preview = current?.preview
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '100px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible || !connected) return
    let stopped = false
    // Keep the same revision visible during refresh; another owner/revision never reuses it.
    setSnapshot((previous) =>
      previous?.identity === identity ? { ...previous, error: undefined } : undefined,
    )
    void readRuntime(
      profile,
      '/api/artifacts/snapshot',
      { taskId: artifact.taskId, id: artifact.id, revision: artifact.revision },
      artifactSnapshotSchema,
    )
      .then((result) => {
        if (!stopped) setSnapshot({ identity, preview: result })
      })
      .catch((cause: unknown) => {
        if (!stopped)
          setSnapshot((previous) => ({
            identity,
            preview: previous?.identity === identity ? previous.preview : undefined,
            error: String(cause),
          }))
      })
    return () => {
      stopped = true
    }
  }, [
    visible,
    connected,
    refreshKey,
    identity,
    readRuntime,
    profile,
    artifact.id,
    artifact.taskId,
    artifact.revision,
  ])
  return (
    <div
      ref={ref}
      className="relative h-40 w-full shrink-0 overflow-hidden border-b border-border-hairline bg-surface-l2"
      aria-hidden="true"
    >
      {preview?.image ? (
        <>
          <img
            src={preview.image}
            alt=""
            className="h-full w-full object-cover object-top motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-[1.02]"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-surface-l3/40 to-transparent" />
        </>
      ) : preview?.excerpt ? (
        <div className="relative h-full w-full bg-surface-l2/80 px-3.5 pt-3.5">
          <div className="relative h-full overflow-hidden rounded-t-[var(--radius-sm)] border border-b-0 border-border-hairline bg-surface-l3 px-3.5 py-3 shadow-2xs">
            <pre
              className={
                artifact.format === 'code'
                  ? 'h-full overflow-hidden whitespace-pre-wrap break-words font-mono text-micro leading-[1.55] text-ink-secondary'
                  : 'h-full overflow-hidden whitespace-pre-wrap break-words font-sans text-micro leading-[1.55] text-ink-secondary'
              }
            >
              {preview.excerpt}
            </pre>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-surface-l3 via-surface-l3/75 to-transparent" />
          </div>
        </div>
      ) : (
        <ArtifactThumbnail format={artifact.format} />
      )}
      {(!connected || current?.error) && (
        <span
          title={connected ? current?.error : undefined}
          className="absolute bottom-2 right-2 rounded-full border border-border-hairline bg-surface-l4/90 px-2 py-0.5 text-micro font-medium text-ink-secondary shadow-2xs backdrop-blur-sm"
        >
          {!connected
            ? connecting
              ? uiText('Connecting…')
              : 'Computer offline'
            : 'Snapshot unavailable'}
        </span>
      )}
    </div>
  )
}
