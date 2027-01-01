import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import type { RuntimeConnection, RuntimeSnapshot } from '../runtime/connection/runtime.js'
import { decode } from '../shared/schema.js'
import {
  isFastServiceTier,
  modelCatalogSchema,
  modelDiscoveryInput,
  type AgentDiscovery,
  type ModelCatalog,
} from './models.js'

/** Display metadata is never evidence of authentication, permissions or account entitlements. */
export function modelCatalogPresentation(catalog: ModelCatalog): ModelCatalog {
  return decode(modelCatalogSchema, {
    models: catalog.codex?.fastModeBlocked
      ? catalog.models.map((model) =>
          model.serviceTiers
            ? {
                ...model,
                serviceTiers: model.serviceTiers.filter(({ id }) => !isFastServiceTier(id)),
              }
            : model,
        )
      : catalog.models,
    reasoning: catalog.reasoning,
    ...(catalog.harness ? { harness: catalog.harness } : {}),
  })
}

export function modelCatalogAccountScope(
  snapshot: RuntimeSnapshot | null | undefined,
  provider: AgentDiscovery['provider'],
) {
  const ids = new Set<string>()
  for (const limit of snapshot?.workspace?.planLimits ?? []) {
    if (limit.provider !== provider) continue
    const id = limit.account?.id?.trim()
    if (id) ids.add(id)
  }
  return ids.size ? JSON.stringify([...ids].sort()) : undefined
}

/** Pure SHA256 also works on HTTP LAN/VPN connections without secure-context WebCrypto. */
export function modelCatalogCacheScope(
  runtimeId: string | undefined | null,
  connection: RuntimeConnection | undefined | null,
  snapshot: RuntimeSnapshot | undefined | null,
  agent: AgentDiscovery,
): { key: string; presentationKey: string; accountScoped?: true } {
  const verifiedRuntimeId = snapshot?.runtimeId || connection?.runtimeId
  const runtime = verifiedRuntimeId
    ? ['runtime', verifiedRuntimeId]
    : ['legacy', runtimeId, connection?.address, connection?.token]
  const installation =
    agent.provider === 'acp'
      ? snapshot?.acpInstallations?.find((item) => item.id === agent.acpInstallationId)
      : undefined
  const generationId =
    agent.provider === 'acp' && agent.acpInstallationId
      ? `acp:${agent.acpInstallationId}`
      : agent.provider
  const discovery = modelDiscoveryInput(agent)
  const digest = (value: unknown) => bytesToHex(sha256(utf8ToBytes(JSON.stringify(value))))
  const accounts = modelCatalogAccountScope(snapshot, agent.provider)
  const presentationKey = digest([
    'model-catalog-v1',
    runtime,
    discovery,
    snapshot?.catalogGenerations?.[generationId],
    ...(accounts ? [accounts] : []),
    installation
      ? [installation.version, installation.installedAt, !!installation.needsRepair]
      : null,
  ])
  return {
    presentationKey,
    key: digest([presentationKey, snapshot?.runtimeInstanceId]),
    ...(accounts ? { accountScoped: true as const } : {}),
  }
}
