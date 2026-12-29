import { harnessAvailabilitySchema, type RuntimeOverview } from '@dovo/protocol'
import { useEffect, useMemo, useState } from 'react'
import { startableProviders } from '../usage-providers'
import { useSelectedWorkspace } from '../workspace-selector'

/** What each computer can start now. Undefined for a computer that did not answer. */
export function useStartableProviders(hosts: readonly RuntimeOverview[], enabled: boolean) {
  const readRuntime = useSelectedWorkspace((store) => store.readRuntime)
  const [answers, setAnswers] = useState<Record<string, ReadonlySet<string>>>({})
  const connected = hosts.filter((entry) => entry.connected && entry.snapshot)
  const scope = JSON.stringify(
    connected.map(({ profile, snapshot }) => [
      profile.id,
      profile.connection,
      snapshot?.catalogGenerations,
    ]),
  )
  useEffect(() => {
    if (!enabled) return
    let active = true
    setAnswers({})
    for (const { profile, snapshot } of connected)
      readRuntime(profile, '/api/agents/availability', {}, harnessAvailabilitySchema, 'POST').then(
        (availability) =>
          active &&
          setAnswers((previous) => ({
            ...previous,
            [profile.id]: startableProviders(availability, snapshot?.workspace.agents ?? []),
          })),
        // Without an answer the history simply has no tag.
        () => undefined,
      )
    return () => {
      active = false
    }
    // `scope` covers the computers. The entries themselves change with each thread update.
  }, [enabled, scope, readRuntime])
  return useMemo(
    () => hosts.map((entry) => (entry.connected ? answers[entry.profile.id] : undefined)),
    [hosts, answers],
  )
}
