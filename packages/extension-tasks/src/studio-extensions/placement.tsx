import {
  WorkspaceRuntimeScope,
  extensionComponentVersion,
  useStudioExtensions,
  useWorkspace,
} from '@dovo/studio-core'
import type { ExtensionContribution, StudioExtensionEntry } from '@dovo/protocol'
import { fleetFeatureAccess } from '@dovo/studio-core/fleet-capabilities'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { cn } from '@dovo/studio-ui'
import { ExtensionComponents } from './components'

type ViewContribution = Extract<ExtensionContribution, { kind: 'view' }>
export type HostedPlacement = Exclude<ViewContribution['placement'], 'settings' | 'tool' | 'page'>

/** The enabled views that asked for this place, in extension order. */
export const placementViews = (
  entries: readonly StudioExtensionEntry[],
  placement: HostedPlacement,
) =>
  entries.flatMap((entry) =>
    entry.enabled
      ? (entry.installed?.contributions ?? []).flatMap((contribution) =>
          contribution.kind === 'view' && contribution.placement === placement
            ? [{ entry, contribution }]
            : [],
        )
      : [],
  )

/** Shows extension views inside the app. It stays empty on computers without these places. */
export function ExtensionPlacement({
  placement,
  runtimeId,
  className,
}: {
  placement: HostedPlacement
  /** The computer that owns the surrounding item. Defaults to the surrounding scope. */
  runtimeId?: string
  className?: string
}) {
  const { runtimes } = useWorkspace()
  const content = <PlacementContent placement={placement} className={className} />
  return runtimeId && runtimes.some((entry) => entry.profile.id === runtimeId) ? (
    <WorkspaceRuntimeScope runtimeId={runtimeId}>{content}</WorkspaceRuntimeScope>
  ) : (
    content
  )
}

function PlacementContent({
  placement,
  className,
}: {
  placement: HostedPlacement
  className?: string
}) {
  const uiText = useInterfaceText()
  const { request, connected, snapshot } = useWorkspace()
  const { available } = fleetFeatureAccess(snapshot, 'extensions-v2', uiText)
  const state = useStudioExtensions(
    request,
    connected && available,
    null,
    snapshot?.studioExtensionsRevision,
    extensionComponentVersion(snapshot),
  )
  const views = available ? placementViews(state.entries, placement) : []
  if (!views.length) return null
  return (
    <div
      data-extension-placement={placement}
      className={cn(
        placement === 'status-bar'
          ? 'flex min-w-0 items-center gap-2 overflow-hidden'
          : 'grid min-w-0 gap-3',
        className,
      )}
    >
      {views.map(({ entry, contribution }) => (
        <section
          key={`${entry.id}/${contribution.id}`}
          aria-label={`${entry.installed?.name}: ${contribution.title}`}
          className={
            placement === 'status-bar' ? 'min-w-0' : 'rounded-lg border border-border p-3 text-sm'
          }
        >
          {placement !== 'status-bar' && (
            <p className="mb-2 text-xs text-muted-foreground">
              {entry.installed?.name} · {contribution.title}
            </p>
          )}
          <ExtensionComponents
            entry={entry}
            contribution={contribution}
            save={(settings) => state.saveSettings(entry, settings)}
          />
        </section>
      ))}
    </div>
  )
}
