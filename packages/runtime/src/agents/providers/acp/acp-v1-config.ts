import {
  methods,
  type NewSessionResponse,
  type SessionConfigOption,
} from '@agentclientprotocol/sdk/unstable'
import { acpControl, type openAcpConnection } from './acp-connection.js'
import type { PermissionPolicy } from '@dovo/protocol'
import {
  acpPermissionModeOption,
  acpReadOnlyMode,
  antigravityPermissionMode,
} from './acp-permissions.js'

type Connection = ReturnType<typeof openAcpConnection>

export function acpV1ModeOption(options: readonly SessionConfigOption[] | null | undefined) {
  return options?.find((option) => option.category === 'mode' && option.type === 'select')
}

export function acpV1OptionValues(option: SessionConfigOption): string[] {
  if (option.type === 'boolean') return ['true', 'false']
  return option.options
    .flatMap((item) => ('options' in item ? item.options : [item]))
    .map((item) => item.value)
}

export function acpV1OptionOffers(option: SessionConfigOption, value: string) {
  return acpV1OptionValues(option).includes(value)
}

const COMPOUND_REASONING_SUFFIXES = new Set([
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
])

const ACP_MODEL_ALIASES: Readonly<Record<string, readonly string[]>> = {
  'gemini-4-helium': ['gemini-helium'],
  'gemini-helium': ['gemini-4-helium'],
}

export function resolveAcpModelAlias(
  offered: readonly string[],
  requestedModel: string,
): string | undefined {
  if (!requestedModel) return undefined
  if (offered.includes(requestedModel)) return requestedModel
  const aliases = ACP_MODEL_ALIASES[requestedModel.toLowerCase()]
  return aliases?.find((candidate) => offered.includes(candidate))
}

/**
 * Resolve documented ACP model aliases (e.g. `gemini-4-helium` <-> `gemini-helium`) and split
 * `<model>-<effort>` (e.g. `gemini-4-neon-high` or `gemini-4-helium-xhigh`) when the base model
 * or its alias is explicitly offered.
 */
export function splitAcpModelAndReasoningFromValues(
  offered: readonly string[],
  requestedModel: string,
  requestedReasoning: string | undefined,
): { model: string; reasoning: string | undefined } {
  if (!requestedModel) return { model: requestedModel, reasoning: requestedReasoning }
  const direct = resolveAcpModelAlias(offered, requestedModel)
  if (direct) {
    return { model: direct, reasoning: requestedReasoning }
  }
  const dash = requestedModel.lastIndexOf('-')
  if (dash > 0 && !requestedReasoning) {
    const base = requestedModel.slice(0, dash)
    const suffix = requestedModel.slice(dash + 1).toLowerCase()
    const resolvedBase = COMPOUND_REASONING_SUFFIXES.has(suffix)
      ? resolveAcpModelAlias(offered, base)
      : undefined
    if (resolvedBase) {
      return { model: resolvedBase, reasoning: suffix }
    }
  }
  return { model: requestedModel, reasoning: requestedReasoning }
}

export function splitAcpModelAndReasoning(
  option: SessionConfigOption,
  requestedModel: string,
  requestedReasoning: string | undefined,
): { model: string; reasoning: string | undefined } {
  return splitAcpModelAndReasoningFromValues(
    acpV1OptionValues(option),
    requestedModel,
    requestedReasoning,
  )
}

export async function applyAcpV1Option(
  connection: Connection,
  sessionId: string,
  options: SessionConfigOption[],
  option: SessionConfigOption,
  value: string,
  phase = 'configuration',
) {
  if (String(option.currentValue) === value) return options
  if (!acpV1OptionOffers(option, value)) {
    const offered = acpV1OptionValues(option)
    const hint =
      option.type === 'boolean'
        ? ''
        : offered.length > 0
          ? ` (offered: ${offered.slice(0, 12).join(', ')}${offered.length > 12 ? ', …' : ''})`
          : ''
    throw new Error(
      option.type === 'boolean'
        ? `ACP configuration ${option.id} must be true or false`
        : `ACP configuration ${option.id} does not offer ${value}${hint}`,
    )
  }
  const { configOptions } = await acpControl(
    connection,
    connection.rpc.request(methods.agent.session.setConfigOption, {
      sessionId,
      configId: option.id,
      ...(option.type === 'boolean'
        ? { type: 'boolean' as const, value: value === 'true' }
        : { value }),
    }),
    phase,
  )
  const applied = configOptions.find((updated) => updated.id === option.id)
  if (!applied || String(applied.currentValue) !== value)
    throw new Error(`ACP did not apply ${option.name}: ${value}`)
  return configOptions
}

export async function setAcpV1Mode(
  connection: Connection,
  sessionId: string,
  session: Pick<NewSessionResponse, 'modes' | 'configOptions'>,
  mode: string | undefined,
  restrictive = false,
  antigravity?: PermissionPolicy,
) {
  const option =
    acpV1ModeOption(session.configOptions) ??
    (antigravity
      ? session.configOptions?.find(
          (item) => item.type === 'select' && acpPermissionModeOption(item, item.id),
        )
      : undefined)
  const choices =
    option?.type === 'select'
      ? option.options
          .flatMap((item) => ('options' in item ? item.options : [item]))
          .map(({ value }) => value)
      : session.modes?.availableModes.map(({ id }) => id)
  const selected = antigravity
    ? antigravityPermissionMode(choices ?? [], mode, antigravity, restrictive)
    : restrictive
      ? acpReadOnlyMode(choices ?? [])
      : choices?.find((id) => id === mode)
  if (!selected)
    throw new Error(
      restrictive
        ? 'This ACP agent does not advertise a read-only mode'
        : antigravity
          ? 'Antigravity does not advertise a mode that can apply this thread’s permissions'
          : 'This ACP agent does not advertise the selected mode',
    )
  if (option && session.configOptions)
    return applyAcpV1Option(
      connection,
      sessionId,
      session.configOptions,
      option,
      selected,
      'mode selection',
    )
  if (session.modes?.currentModeId !== selected)
    await acpControl(
      connection,
      connection.rpc.request(methods.agent.session.setMode, { sessionId, modeId: selected }),
      'mode selection',
    )
  return undefined
}
