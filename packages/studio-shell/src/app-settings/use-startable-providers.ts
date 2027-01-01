import {
  harnessAvailabilitySchema,
  modelDiscoveryInput,
  peerDigest,
  resolveScopedAgents,
  type RuntimeOverview,
} from '@dovo/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { startableProviders } from '../usage-providers'
import { useSelectedWorkspace } from '../workspace-selector'

/** What each computer can start now. Undefined for a computer that did not answer. */
export function useStartableProviders(hosts: readonly RuntimeOverview[], enabled: boolean) {
  const readRuntime = useSelectedWorkspace((store) => store.readRuntime)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const requestedRefresh = useRef(0)
  const [answers, setAnswers] = useState<{
    scope: string
    byHost: Record<string, ReadonlySet<string>>
  }>({ scope: '', byHost: {} })
  const connected = useMemo(
    () =>
      hosts.flatMap(({ profile, connected, snapshot }) => {
        if (!enabled || !connected || !snapshot) return []
        const agents = resolveScopedAgents(
          snapshot.defaults,
          undefined,
          snapshot.workspace.agents ?? [],
        )
        const fingerprint = peerDigest(
          JSON.stringify([
            profile.id,
            profile.connection.address,
            profile.connection.token,
            profile.connection.runtimeId,
            snapshot.runtimeId,
            snapshot.runtimeInstanceId,
            snapshot.catalogGenerations,
            agents.map((agent) => [agent.id, modelDiscoveryInput(agent)]),
          ]),
        )
        return [{ profile, agents, fingerprint }]
      }),
    [enabled, hosts],
  )
  const scope = JSON.stringify([refreshVersion, connected.map((entry) => entry.fingerprint)])
  useEffect(() => {
    if (!enabled) return
    let active = true
    const refresh = requestedRefresh.current !== refreshVersion
    requestedRefresh.current = refreshVersion
    setAnswers({ scope, byHost: {} })
    for (const { profile, agents } of connected)
      readRuntime(
        profile,
        '/api/agents/availability',
        refresh ? { refresh: true } : {},
        harnessAvailabilitySchema,
        'POST',
      ).then(
        (availability) => {
          if (!active) return
          const startable = startableProviders(availability, agents)
          setAnswers((previous) =>
            previous.scope === scope
              ? { scope, byHost: { ...previous.byHost, [profile.id]: startable } }
              : previous,
          )
        },
        // Without an answer the history simply has no tag.
        () => undefined,
      )
    return () => {
      active = false
    }
    // `scope` covers the computers. The entries themselves change with each thread update.
  }, [enabled, scope, refreshVersion, readRuntime])
  const providers = useMemo(
    () =>
      hosts.map((entry) =>
        entry.connected && answers.scope === scope ? answers.byHost[entry.profile.id] : undefined,
      ),
    [hosts, answers, scope],
  )
  return { providers, refresh: () => setRefreshVersion((version) => version + 1) }
}
