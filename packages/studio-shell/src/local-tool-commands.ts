import type {
  KnowledgeSearchHit,
  PinnedSovereignAppLink,
  RuntimeOverview,
  RuntimeSnapshot,
} from '@dovo/protocol'
import type { StudioCommand, StudioNavigation, StudioView } from '@dovo/studio-core'
import type { InterfaceValues } from '@dovo/studio-core/interface-language'

type PinnedPage = StudioNavigation & { entityId: string; title: string }

export function desktopPinnedApps(
  snapshot: Pick<RuntimeSnapshot, 'pinnedSovereignApps'> | null | undefined,
): PinnedSovereignAppLink[] {
  return (snapshot?.pinnedSovereignApps ?? []).filter((app) => app.pinnedDesktop)
}

/** The Decision Deck lists every online computer, so its count covers the same computers. */
export function pendingDecisionTotal({
  runtimes,
  snapshot,
  activeRuntimeId,
  connected,
}: {
  runtimes: readonly Pick<RuntimeOverview, 'profile' | 'connected' | 'snapshot'>[]
  snapshot: RuntimeSnapshot | null
  activeRuntimeId: string | null
  connected: boolean
}): number {
  const others = runtimes.filter(
    (runtime) => runtime.connected && runtime.profile.id !== activeRuntimeId,
  )
  return [connected ? snapshot : null, ...others.map((runtime) => runtime.snapshot)].reduce(
    (sum, source) => sum + (source?.pendingDecisionCount ?? 0),
    0,
  )
}

/** Launcher and command palette entries for tools that have no place in the sidebar. */
export function localToolCommands({
  views,
  pinnedApps,
  pendingDecisions,
  navigate,
  uiText,
}: {
  views: readonly (StudioView & { extensionId: string })[]
  pinnedApps: readonly PinnedPage[]
  /** Undefined when no computer supports the Decision Deck. */
  pendingDecisions: number | undefined
  navigate: (target: StudioNavigation) => unknown
  uiText: (text: string, values?: InterfaceValues) => string
}): StudioCommand[] {
  const governance = views.find((view) => view.id === 'governance-tools')
  return [
    ...(pendingDecisions === undefined
      ? []
      : [
          {
            id: 'dovo.open.decision-deck',
            title: uiText('Decision deck'),
            category: uiText('Inbox'),
            ...(pendingDecisions > 0
              ? { subtitle: uiText('{count} waiting', { count: pendingDecisions }) }
              : {}),
            aliases: ['approvals', 'decide', 'questions', 'needs you', 'triage'],
            run: () => void navigate({ viewId: 'decision-deck' }),
          },
        ]),
    ...(governance
      ? [
          {
            // The same ID replaces the generic settings entry, so the palette lists it once.
            id: `${governance.extensionId}.open.${governance.id}`,
            title: uiText('Governance & local tools'),
            category: uiText('Settings'),
            aliases: ['open settings', ...(governance.keywords ? [governance.keywords] : [])],
            run: () => void navigate({ viewId: governance.id }),
          },
        ]
      : []),
    ...pinnedApps.map((app) => ({
      id: `dovo.open.sovereign-app.${app.entityId}`,
      title: app.title,
      category: uiText('App'),
      aliases: ['sovereign app', 'local app', 'pinned'],
      run: () => void navigate({ viewId: app.viewId, entityId: app.entityId }),
    })),
  ]
}

/** A summary names its thread as its source. Every other record has only its text to offer. */
export function knowledgeCommands(
  hits: readonly KnowledgeSearchHit[],
  {
    runtimeId,
    threadIds,
    openThread,
    copy,
    uiText,
  }: {
    runtimeId: string | null
    threadIds: ReadonlySet<string>
    openThread: (threadId: string) => unknown
    copy: (text: string) => unknown
    uiText: (text: string, values?: InterfaceValues) => string
  },
): StudioCommand[] {
  return hits.map((hit, index) => {
    const threadId = hit.sourceRef && threadIds.has(hit.sourceRef) ? hit.sourceRef : undefined
    const copySnippet = () => void copy(hit.snippet)
    return {
      // Two computers, or two passages of one document, can give the same document ID.
      id: `knowledge:${runtimeId}:${hit.documentId}:${index}`,
      category: uiText('Memory'),
      title: threadId ? hit.title : uiText('Copy {title}', { title: hit.title }),
      subtitle: hit.snippet.replace(/\s+/g, ' ').slice(0, 160),
      ...(threadId
        ? {
            run: () => void openThread(threadId),
            runSecondary: copySnippet,
            secondaryHint: uiText('Copy'),
          }
        : { run: copySnippet }),
    }
  })
}
