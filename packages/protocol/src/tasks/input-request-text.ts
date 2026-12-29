import type { PendingQuestion } from '../conversation/workflow/questions.js'
import {
  approvalVisibleText,
  redactAddressValues,
  redactWebAddresses,
} from '../runtime/connection/approval-details.js'
import type { Approval } from '../runtime/connection/runtime.js'

const maxRequestText = 300
/** Provider fields that name the action itself, most specific first. */
const actionFields = ['command', 'fullCommandText', 'url', 'query'] as const
const fileFields = ['file_path', 'filePath', 'path'] as const
/** Some providers wrap the tool arguments one level deep. */
const argumentFields = ['rawInput', 'input', 'toolInput', 'tool_input'] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** One bounded line of visible text for a list row. */
export const singleLineText = (text: string) => {
  const line = approvalVisibleText(text.replace(/\s+/g, ' ').trim())
  return line.length > maxRequestText ? `${line.slice(0, maxRequestText - 1)}…` : line
}

function fieldText(fields: Record<string, unknown>, names: readonly string[]) {
  for (const name of names) {
    const value = fields[name]
    if (typeof value === 'string' && value.trim()) return value
    if (Array.isArray(value) && value.length && value.every((part) => typeof part === 'string'))
      return value.join(' ')
  }
  return undefined
}

function approvalArguments(detail: string): Record<string, unknown>[] {
  let value: unknown
  try {
    value = JSON.parse(detail)
  } catch {
    return []
  }
  if (!isRecord(value)) return []
  const outer = value
  return [outer, ...argumentFields.map((name) => outer[name]).filter(isRecord)]
}

/** One line for a list row: the command, address or file an agent asks permission for. */
export function approvalRequestText(approval: Pick<Approval, 'title' | 'detail'>): string {
  const approvalTitle = redactWebAddresses(approval.title)
  const title = singleLineText(approvalTitle)
  const detail = redactAddressValues(approval.detail)
  const fields = approvalArguments(detail)
  for (const group of fields) {
    const action = fieldText(group, actionFields)
    if (action) return singleLineText(action)
  }
  for (const group of fields) {
    const file = fieldText(group, fileFields)
    if (file) return title.includes(file) ? title : singleLineText(`${approvalTitle}: ${file}`)
  }
  const plainDetail = fields.length || /^\s*[[{]/.test(detail) ? '' : detail
  if (!plainDetail.trim() || title.includes(plainDetail.trim())) return title
  return singleLineText(title ? `${approvalTitle}: ${plainDetail}` : plainDetail)
}

/** One line for a list row: the first question an agent asks. Answers never appear here. */
export function questionRequestText(question: Pick<PendingQuestion, 'prompt'>): string {
  return singleLineText(question.prompt.questions[0]?.question || question.prompt.title)
}
