import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../shared/schema.js'
import { defaultTaskHarness, providerSchema, type Agent, type TaskHarness } from '../workspace.js'
import { acpHarnessChoiceId, acpInstallationHarness } from './acp-harness.js'
import { harnessSandboxSupportSchema } from './container-sandbox.js'
import type { AcpInstallation } from '../auth/acp-registry.js'

export const claudeAutoRestrictionSchema = Schema.Literals(['managed', 'user', 'project'])
export type ClaudeAutoRestriction = Schema.Schema.Type<typeof claudeAutoRestrictionSchema>
export const claudeAutoRestrictionText = {
  managed: 'Managed Claude settings disable Auto. Claude uses Supervised access.',
  user: 'Your Claude settings disable Auto. Claude uses Supervised access.',
  project: 'This checkout’s Claude settings disable Auto. Claude uses Supervised access.',
} satisfies Record<ClaudeAutoRestriction, string>

export const harnessAvailabilitySchema = mutableArray(
  mutableStruct({
    id: Schema.String,
    available: Schema.Boolean,
    /** Present on runtimes with container sandboxes. */
    sandbox: Schema.optional(harnessSandboxSupportSchema),
    claudeAutoDisabledBy: Schema.optional(claudeAutoRestrictionSchema),
  }),
)
export type HarnessAvailability = Schema.Schema.Type<typeof harnessAvailabilitySchema>

export function harnessChoiceId(harness: Pick<TaskHarness, 'provider' | 'acpInstallationId'>) {
  return harness.provider === 'acp' && harness.acpInstallationId
    ? acpHarnessChoiceId(harness.acpInstallationId)
    : `harness:${harness.provider}`
}

export function harnessAvailabilityCandidates(
  agents: readonly Agent[],
  installations: readonly AcpInstallation[],
) {
  return [
    ...providerSchema.literals.map((provider) => ({
      id: `harness:${provider}`,
      agent: { ...defaultTaskHarness(provider), id: 'availability', name: provider },
    })),
    ...installations.map((installation) => ({
      id: acpHarnessChoiceId(installation.id),
      agent: {
        ...acpInstallationHarness(installation),
        id: 'availability',
        name: installation.name,
      },
    })),
    ...agents.map((agent) => ({ id: `agent:${agent.id}`, agent })),
  ]
}

export function isHarnessAvailabilityCacheable(choices: readonly HarnessAvailability[number][]) {
  return choices.length > 0 && choices.some((item) => item.available)
}

export type HarnessAvailabilityProbeState = {
  readonly key: string
  readonly loading: boolean
  readonly error: string
}

export type HarnessAvailabilityResolutionInput = {
  readonly connected: boolean
  readonly active: boolean
  readonly key: string
  readonly fallbackKey: string
  readonly exactChoices: HarnessAvailability | null
  readonly fallbackChoices: HarnessAvailability | null
  readonly exactFresh: boolean
  readonly fallbackFresh: boolean
  readonly state: HarnessAvailabilityProbeState
  readonly sandboxed?: boolean
}

export function resolveHarnessAvailability({
  connected,
  active,
  key,
  fallbackKey,
  exactChoices,
  fallbackChoices,
  exactFresh,
  fallbackFresh,
  state,
  sandboxed = false,
}: HarnessAvailabilityResolutionInput) {
  const choices = exactChoices ?? fallbackChoices
  const settled = state.key === key && !state.loading && !state.error
  const hasAvailable = choices !== null && isHarnessAvailabilityCacheable(choices)
  const usable =
    connected &&
    choices !== null &&
    (exactFresh ||
      (fallbackKey !== key && exactChoices === null && fallbackFresh) ||
      settled ||
      hasAvailable)
  const ready = (usable ? choices : []).filter((item) => item.available)
  return {
    claudeAutoLimits: new Map(
      ready.flatMap(({ id, claudeAutoDisabledBy }) =>
        claudeAutoDisabledBy && !sandboxed ? [[id, claudeAutoDisabledBy] as const] : [],
      ),
    ),
    available: new Set(
      ready
        .filter((item) => !sandboxed || item.sandbox?.supported !== false)
        .map((item) => item.id),
    ),
    /** Why a harness cannot run in the sandbox, or what it needs there. */
    sandboxNotes: sandboxed
      ? ready.flatMap((item) => (item.sandbox?.note ? [{ id: item.id, ...item.sandbox }] : []))
      : [],
    loading: active && connected && !usable && (state.key !== key || state.loading),
    loaded: usable,
    error: state.key === key ? state.error : '',
  }
}
