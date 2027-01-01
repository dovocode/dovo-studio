import { Schema } from 'effect'
import {
  hostUserProfileSchema,
  localNeuralTtsConfigSchema,
  managedHookEntrySchema,
  mutableArray,
  mutableStruct,
  orchestratorPresetSchema,
  otlpExportConfigSchema,
  pluginSourcePolicySchema,
  sidecarConfigSchema,
  sidecarStatusSchema,
  type HostUserProfile,
  type LocalNeuralTtsConfig,
  type OrchestratorPreset,
  type OtlpExportConfig,
  type SidecarConfig,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { createHostSetting } from './host-setting'
import type {
  HostHookSummary,
  HostProfileChange,
  SupervisedSidecar,
} from './competitive-settings-panels'

const presetResponse = mutableStruct({ preset: orchestratorPresetSchema })
const sidecarSchema = mutableStruct({ config: sidecarConfigSchema, status: sidecarStatusSchema })
const sidecarsResponse = mutableStruct({ sidecars: mutableArray(sidecarSchema) })
const profileResponse = mutableStruct({ profile: hostUserProfileSchema })
const ttsResponse = mutableStruct({ config: localNeuralTtsConfigSchema })
const otlpResponse = mutableStruct({ config: otlpExportConfigSchema })
const hooksResponse = mutableStruct({ hooks: mutableArray(managedHookEntrySchema) })
const policyResponse = mutableStruct({ policy: pluginSourcePolicySchema })
export const auditCsvResponse = mutableStruct({ csv: Schema.String })

/** The settings one computer stores for itself. Each loads, fails and saves on its own. */
export function createHostSettings(request: WorkspaceContextValue['request']) {
  return {
    pairing: createHostSetting<OrchestratorPreset>({
      read: async () =>
        (await request('/api/tasks/orchestrator-preset', {}, presetResponse)).preset,
      write: async (preset) =>
        (await request('/api/tasks/orchestrator-preset', { preset }, presetResponse)).preset,
    }),
    sidecars: createHostSetting<readonly SupervisedSidecar[], SidecarConfig>({
      read: async () => (await request('/api/sidecars/list', {}, sidecarsResponse)).sidecars,
      write: async (config, current) => {
        const saved = await request('/api/sidecars/upsert', config, sidecarSchema)
        return current.map((item) => (item.config.id === saved.config.id ? saved : item))
      },
    }),
    profile: createHostSetting<HostUserProfile, HostProfileChange>({
      read: async () => (await request('/api/runtime/user-profile', {}, profileResponse)).profile,
      write: async (change) =>
        (await request('/api/runtime/user-profile', change, profileResponse)).profile,
    }),
    voice: createHostSetting<LocalNeuralTtsConfig>({
      read: async () => (await request('/api/runtime/local-tts', {}, ttsResponse)).config,
      write: async (config) =>
        (await request('/api/runtime/local-tts', { config }, ttsResponse)).config,
    }),
    otlp: createHostSetting<OtlpExportConfig>({
      read: async () => (await request('/api/diagnostics/otlp/config', {}, otlpResponse)).config,
      write: async (config) =>
        (await request('/api/diagnostics/otlp/config', { config }, otlpResponse)).config,
    }),
    hooks: createHostSetting<HostHookSummary, never>({
      read: async () => {
        const [{ hooks }, { policy }] = await Promise.all([
          request('/api/hooks/list', {}, hooksResponse),
          request('/api/plugins/source-policy', {}, policyResponse),
        ])
        return { hooks, policy }
      },
      write: async (_change, current) => current,
    }),
  }
}
