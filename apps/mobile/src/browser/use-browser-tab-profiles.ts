import { useCallback, useEffect, useRef, useState } from 'react'
import {
  browserProfilesResultSchema,
  type BrowserProfile,
  type RuntimeProfile,
  type WorkspaceRowPreviewTab,
} from '@dovo/protocol'
import { useRuntime } from '../runtime/connection/context'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'

export type BrowserProfileTab = Pick<WorkspaceRowPreviewTab, 'kind' | 'profileId' | 'runtimeId'>

function profileScope({ id, connection }: RuntimeProfile) {
  return JSON.stringify([id, connection.address, connection.token, connection.runtimeId])
}

/** Load one catalog per computer, even when rows for several of its tabs are visible. */
export function useBrowserTabProfiles(
  tabs: readonly BrowserProfileTab[],
  enabled: boolean,
  selectedOwnerId?: string,
) {
  const { overviews, readRuntime } = useRuntime()
  const { browserProfiles } = useMobilePreferences()
  const [catalogs, setCatalogs] = useState<ReadonlyMap<string, BrowserProfile[]>>(new Map())
  const owners = new Set(
    tabs.flatMap((tab) => (tab.kind === 'remote' && tab.runtimeId ? [tab.runtimeId] : [])),
  )
  const targets = overviews.flatMap(({ profile, connected }) =>
    enabled && connected && owners.has(profile.id) && profile.id !== selectedOwnerId
      ? [{ scope: profileScope(profile), profile }]
      : [],
  )
  const latest = useRef(targets)
  latest.current = targets
  const targetKey = JSON.stringify(targets.map(({ scope }) => scope))
  useEffect(() => {
    let active = true
    for (const { profile, scope } of latest.current)
      void readRuntime(
        profile,
        '/api/previews/browser/profiles/read',
        {},
        browserProfilesResultSchema,
      ).then(
        ({ profiles }) => {
          if (active) setCatalogs((previous) => new Map(previous).set(scope, profiles))
        },
        () => undefined,
      )
    return () => {
      active = false
    }
  }, [targetKey, readRuntime])

  return useCallback(
    (tab: BrowserProfileTab) => {
      if (tab.kind !== 'remote') return browserProfiles?.find(({ id }) => id === tab.profileId)
      const owner = overviews.find(({ profile }) => profile.id === tab.runtimeId)
      return (
        owner && catalogs.get(profileScope(owner.profile))?.find(({ id }) => id === tab.profileId)
      )
    },
    [browserProfiles, catalogs, overviews],
  )
}
