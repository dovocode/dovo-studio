import { toolPresentation } from '@dovo/studio-core'

export type QuestionSummary = { questions: string[]; answer?: string }

const questionTools = /(?:^|__|\.)(?:AskUserQuestion|ask_question|request_user_input)$/
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
const parse = (value: unknown): unknown => {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

/** Each harness wraps the call differently, so look for its name next to its questions. */
function findQuestions(value: unknown, depth = 0): string[] | undefined {
  if (depth > 7) return undefined
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findQuestions(entry, depth + 1)
      if (found) return found
    }
    return undefined
  }
  const node = record(value)
  const name = [node.name, node.tool, node.toolName].find((entry) => typeof entry === 'string')
  if (typeof name === 'string' && questionTools.test(name)) {
    for (const source of [node.input, node.arguments, node.args, node.rawInput]) {
      const list = record(parse(source)).questions
      if (!Array.isArray(list)) continue
      const questions = list.flatMap((entry) => {
        const text = record(entry).question
        return typeof text === 'string' && text.trim() ? [text.trim()] : []
      })
      if (questions.length) return questions
    }
  }
  for (const entry of Object.values(node)) {
    if (entry === null || typeof entry !== 'object') continue
    const found = findQuestions(entry, depth + 1)
    if (found) return found
  }
  return undefined
}

/** Claude reports `"Question"="Answer"` pairs, and Codex reports `{ answers: { id: … } }`. */
export function readAnswer(output: string, questions: readonly string[]) {
  const answers = record(record(parse(output)).answers)
  const structured = Object.values(answers).flatMap((entry) => {
    const values = Array.isArray(entry) ? entry : record(entry).answers
    return Array.isArray(values) ? values.filter((item) => typeof item === 'string') : []
  })
  if (structured.length) return structured.join(', ')
  const quoted = questions.flatMap((question) => {
    const marker = `"${question}"="`
    const start = output.indexOf(marker)
    if (start < 0) return []
    const end = output.indexOf('"', start + marker.length)
    return [output.slice(start + marker.length, end < 0 ? undefined : end)]
  })
  return quoted.filter(Boolean).join(', ') || undefined
}

export function questionSummary(tool: {
  payload: string
  inputPayload?: string
  summary: string
}): QuestionSummary | undefined {
  if (![tool.payload, tool.inputPayload].some((text) => text?.includes('questions')))
    return undefined
  const questions = findQuestions(parse(tool.inputPayload)) ?? findQuestions(parse(tool.payload))
  if (!questions) return undefined
  const { output } = toolPresentation(tool.payload, tool.summary, tool.inputPayload)
  const answer = readAnswer(output, questions)
  return answer ? { questions, answer } : { questions }
}
