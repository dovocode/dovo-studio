import { useEffect, useState } from 'react'
import {
  BROWSER_AGENT_ACTIVE_WINDOW_MS,
  isBrowserAgentActive,
  type BrowserTabState,
  type RemoteBrowserMessage,
} from '@dovo/protocol'
import type { BrowserTab } from './shared-browser-tabs'

type RemoteBrowserState = Extract<RemoteBrowserMessage, { type: 'state' }>

export type RemotePage = {
  loading: boolean
  loadProgress: number | undefined
  audible: boolean
  muted: boolean
  /** By the clock of the computer that runs the page. */
  agentActiveAt: number | undefined
  /** By this device's clock. Set only while an agent is using the page. */
  agentUntil: number | undefined
}
/** Live pages by tab ID. A page leaves when its connection does. */
export type RemotePages = Readonly<Record<string, RemotePage>>

function agentUntil(
  previous: RemotePage | undefined,
  agentActiveAt: number | undefined,
  now: number,
) {
  if (agentActiveAt === undefined) return undefined
  if (previous && previous.agentActiveAt === agentActiveAt) return previous.agentUntil
  // The two clocks can differ. A report that changes while we watch means the agent acted now.
  return previous || isBrowserAgentActive(agentActiveAt, now)
    ? now + BROWSER_AGENT_ACTIVE_WINDOW_MS
    : undefined
}

export function recordRemotePage(
  pages: RemotePages,
  tabId: string,
  { loading, loadProgress, audible, muted, agentActiveAt }: RemoteBrowserState,
  now: number,
): RemotePages {
  const previous = pages[tabId]
  const page: RemotePage = {
    loading,
    loadProgress,
    audible: audible === true,
    muted: muted === true,
    agentActiveAt,
    agentUntil: agentUntil(previous, agentActiveAt, now),
  }
  const unchanged =
    previous &&
    (Object.keys(page) as (keyof RemotePage)[]).every((key) => previous[key] === page[key])
  return unchanged ? pages : { ...pages, [tabId]: page }
}

export function forgetRemotePage(pages: RemotePages, tabId: string): RemotePages {
  if (!(tabId in pages)) return pages
  return Object.fromEntries(Object.entries(pages).filter(([id]) => id !== tabId))
}

export function expireRemoteAgents(pages: RemotePages, now: number): RemotePages {
  return Object.fromEntries(
    Object.entries(pages).map(([id, page]) => [
      id,
      page.agentUntil !== undefined && page.agentUntil <= now
        ? { ...page, agentUntil: undefined }
        : page,
    ]),
  )
}

export function remoteTabState(
  { id, url, title }: BrowserTab,
  page: RemotePage | undefined,
): BrowserTabState | undefined {
  return (
    page && {
      key: id,
      url,
      title,
      audible: page.audible,
      muted: page.muted,
      camera: false,
      microphone: false,
      screenSharing: false,
      agent: page.agentUntil !== undefined,
      loading: page.loading,
      loadProgress: page.loadProgress,
    }
  )
}

export function useRemotePages() {
  const [pages, setPages] = useState<RemotePages>({})
  const nextExpiry = Math.min(...Object.values(pages).map((page) => page.agentUntil ?? Infinity))
  useEffect(() => {
    if (nextExpiry === Infinity) return
    const timer = setTimeout(
      () => setPages((current) => expireRemoteAgents(current, nextExpiry)),
      nextExpiry - Date.now(),
    )
    return () => clearTimeout(timer)
  }, [nextExpiry])
  return {
    pages,
    record: (tabId: string, state: RemoteBrowserState) => {
      const now = Date.now()
      setPages((current) => recordRemotePage(current, tabId, state, now))
    },
    forget: (tabId: string) => setPages((current) => forgetRemotePage(current, tabId)),
  }
}
