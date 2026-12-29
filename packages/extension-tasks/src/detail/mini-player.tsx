import { lazy, Suspense, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { useStudioHost, WorkspaceScope, type WorkspaceContextValue } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useSelectedWorkspace } from '../workspace-selector'
import { FloatingPreview } from './floating-preview'
import {
  closeMiniPlayer,
  miniPlayerFrame,
  miniPlayerKey,
  returnToMiniPlayerSource,
  useMiniPlayer,
  type MiniPlayerSource,
} from './mini-player-state'
import { createHostSlot, useSingleHost } from './single-host'

const BrowserPane = lazy(() =>
  import('../browser/browser-pane').then((mod) => ({ default: mod.BrowserPane })),
)
const BotDesktop = lazy(async () => ({
  default: (await import('@dovo/extension-runtime/remote-desktop-viewer')).RemoteDesktopViewer,
}))

const slot = createHostSlot()
const threadSlot = createHostSlot()

/** Keeps a popped-out preview or Bot screen visible while the person works in other threads. */
export function MiniPlayerHost({
  shownInThread = false,
}: {
  /** The visible thread already shows this preview itself. */
  shownInThread?: boolean
}) {
  const hosting = useSingleHost(slot)
  const source = useMiniPlayer()
  // Another mounted view can host the player, so the thread tells every host that it shows it.
  useLayoutEffect(
    () => (shownInThread ? threadSlot.attach(Symbol('thread')) : undefined),
    [shownInThread],
  )
  const inThread = !!useSyncExternalStore(threadSlot.subscribe, threadSlot.current) || shownInThread
  if (!source || !hosting || inThread || source.returning) return null
  return <MiniPlayer key={`${source.kind}:${miniPlayerKey(source)}`} source={source} />
}

function MiniPlayer({ source }: { source: MiniPlayerSource }) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const [expanded, setExpanded] = useState(false)
  const { profile, title } = useSelectedWorkspace((store: WorkspaceContextValue) => {
    const active = source.runtimeId === store.activeRuntimeId
    const entry = store.runtimes.find((item) => item.profile.id === source.runtimeId)
    const workspace = active ? store.workspace : entry?.snapshot?.workspace
    return {
      profile: entry?.profile,
      title: workspace?.tasks.find((task) => task.id === source.taskId)?.title,
    }
  })
  // The source thread was deleted, so there is nothing left to show or return to.
  if (title === undefined) return null
  const content =
    source.kind === 'desktop' ? (
      <BotDesktop botId={source.taskId} mini />
    ) : (
      <BrowserPane taskId={source.taskId} />
    )
  return (
    <FloatingPreview
      title={source.kind === 'desktop' ? uiText('Bot computer') : uiText('Browser')}
      displayTitle={title}
      placement={expanded ? 'expanded' : 'floating'}
      expandedReturnPlacement="floating"
      dockOnEscape={false}
      savedFrame={miniPlayerFrame}
      returnLabel={uiText('Return to {value0}', { value0: title })}
      onPlacementChange={(placement) => {
        if (placement === 'inline') returnToMiniPlayerSource(host, source)
        else setExpanded(placement === 'expanded')
      }}
      onClose={closeMiniPlayer}
    >
      <Suspense
        fallback={
          <p role="status" className="p-3 text-xs">
            {uiText('Connecting…')}
          </p>
        }
      >
        {profile ? <WorkspaceScope profile={profile}>{content}</WorkspaceScope> : content}
      </Suspense>
    </FloatingPreview>
  )
}
