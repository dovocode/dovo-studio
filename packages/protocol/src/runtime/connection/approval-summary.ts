import { redactWebAddresses } from './approval-details.js'
import type { Approval } from './runtime.js'

/** What an approval lets the agent do, in words a person can act on. */
export type ApprovalSummary =
  | { kind: 'fetch-page' | 'open-site'; heading: string; host: string; reason?: string }
  | { kind: 'run-command'; heading: string; reason?: string }
  | { kind: 'other'; heading: string; reason?: string }

const maxReasonCharacters = 300
const commandFields = ['command', 'commands', 'cmd', 'fullCommandText'] as const
const argumentFields = ['rawInput', 'input', 'toolInput', 'tool_input'] as const
const reasonFields = ['reason', 'justification', 'description', 'prompt'] as const
const commandTitle = /\b(?:bash|shell|terminal|command|exec|execute|powershell)\b/i
const commandKinds = new Set(['execute', 'shell', 'command'])
const fetchTitle = /^(?:web ?fetch|web_fetch|fetch(?: page| url)?|read url|web request)\b/i
const browserTitle =
  /\b(?:open (?:site|page|url|browser)|navigate|browser_(?:open|navigate)|open_browser)\b/i

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function argumentGroups(detail: string): Record<string, unknown>[] {
  try {
    const value: unknown = JSON.parse(detail)
    if (!isRecord(value)) return []
    return [value, ...argumentFields.map((name) => value[name]).filter(isRecord)]
  } catch {
    return []
  }
}

function firstField(groups: readonly Record<string, unknown>[], names: readonly string[]) {
  for (const group of groups)
    for (const name of names) {
      const value = group[name]
      if (typeof value === 'string' && value.trim()) return value.trim()
      if (Array.isArray(value) && value.length) return value.join(' ')
    }
  return undefined
}

function webHost(address: string | undefined) {
  if (!address) return undefined
  try {
    const url = new URL(address)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.host : undefined
  } catch {
    return undefined
  }
}

/** Describes the request only. The provider and runtime keep deciding what an approval grants. */
export function approvalSummary(
  approval: Pick<Approval, 'title' | 'detail'> & Partial<Pick<Approval, 'rememberRule'>>,
): ApprovalSummary {
  const groups = argumentGroups(approval.detail)
  const reasonText = firstField(groups, reasonFields)
  const reason = reasonText
    ? { reason: redactWebAddresses(reasonText).slice(0, maxReasonCharacters) }
    : {}
  const command = firstField(groups, commandFields)
  if (
    command &&
    !groups[0]?.mcpRequest &&
    (approval.rememberRule === 'command' ||
      commandTitle.test(approval.title) ||
      commandKinds.has(String(groups[0]?.kind)) ||
      approval.title.includes(command))
  )
    return { kind: 'run-command', heading: 'Run command', ...reason }

  const network = groups.map((group) => group.networkApprovalContext).find(isRecord)
  if (network && typeof network.host === 'string' && network.host.trim())
    return { kind: 'open-site', heading: 'Open site', host: network.host.trim(), ...reason }

  const host = webHost(firstField(groups, ['url', 'uri', 'Url']))
  const method = firstField(groups, ['method', 'httpMethod'])?.toUpperCase() ?? 'GET'
  if (host && browserTitle.test(approval.title))
    return { kind: 'open-site', heading: 'Open site', host, ...reason }
  if (
    host &&
    (method === 'GET' || method === 'HEAD') &&
    (approval.rememberRule === 'web' || fetchTitle.test(approval.title))
  )
    return { kind: 'fetch-page', heading: 'Fetch page', host, ...reason }
  return { kind: 'other', heading: redactWebAddresses(approval.title), ...reason }
}
