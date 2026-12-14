import type { AgentDiscovery } from '@dovo/protocol'
import { acpHarnessName } from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/context'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { harnessNames } from '../tasks/creation/harness-choices'
import { useCachedModelCatalog } from './use-model-catalog'

const selectProfile = (runtime: Runtime) => runtime.profile
const selectHarnessLabelRuntime = (runtime: Runtime) => ({
  profile: runtime.profile,
  acpInstallations: runtime.snapshot?.acpInstallations,
})

export function ModelLabel({ agent }: { agent: AgentDiscovery }) {
  const profile = useSelectedRuntime(runtimeProvider, selectProfile)
  return useCachedModelCatalog(agent, profile ?? undefined).modelName || 'Provider default model'
}

export function HarnessLabel({ agent }: { agent: AgentDiscovery }) {
  const { profile, acpInstallations } = useSelectedRuntime(
    runtimeProvider,
    selectHarnessLabelRuntime,
  )
  const { catalog } = useCachedModelCatalog(agent, profile ?? undefined)
  return (
    acpHarnessName(agent, acpInstallations ?? []) ??
    catalog?.harness?.name ??
    harnessNames[agent.provider]
  )
}
