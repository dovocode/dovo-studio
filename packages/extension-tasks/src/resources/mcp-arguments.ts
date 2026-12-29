/** One row is one argv string. The id keeps focus and typing stable while rows move. */
export type ArgumentRow = { id: number; value: string }

const nextId = (rows: readonly ArgumentRow[]) => Math.max(0, ...rows.map((row) => row.id)) + 1

export const argumentRows = (args: readonly string[]): ArgumentRow[] =>
  args.map((value, id) => ({ id, value }))

/** Blank rows are unfinished input. Everything else reaches the server unchanged. */
export const argumentValues = (rows: readonly ArgumentRow[]) =>
  rows.map((row) => row.value).filter(Boolean)

export function insertArguments(
  rows: readonly ArgumentRow[],
  index: number,
  values: readonly string[],
): ArgumentRow[] {
  const first = nextId(rows)
  const added = values.map((value, offset) => ({ id: first + offset, value }))
  return [...rows.slice(0, index), ...added, ...rows.slice(index)]
}

export const setArgument = (rows: readonly ArgumentRow[], id: number, value: string) =>
  rows.map((row) => (row.id === id ? { ...row, value } : row))

export const removeArgument = (rows: readonly ArgumentRow[], id: number) =>
  rows.filter((row) => row.id !== id)

export function moveArgument(rows: readonly ArgumentRow[], id: number, offset: -1 | 1) {
  const from = rows.findIndex((row) => row.id === id)
  const to = from + offset
  const row = rows[from]
  if (!row || to < 0 || to >= rows.length) return [...rows]
  const rest = rows.filter((entry) => entry.id !== id)
  return [...rest.slice(0, to), row, ...rest.slice(to)]
}

/** Replaces one row with several, for a pasted list or a command typed on one line. */
export function replaceArgument(
  rows: readonly ArgumentRow[],
  id: number,
  values: readonly string[],
) {
  const index = rows.findIndex((row) => row.id === id)
  return index < 0 ? [...rows] : insertArguments(removeArgument(rows, id), index, values)
}

/** Reads a command line the way a shell does, without variables or globs. */
export function splitCommandLine(text: string): string[] {
  const parts = text.match(/(?:[^\s"'\\]|\\.|"(?:[^"\\]|\\.)*"|'[^']*'|["'\\])+/g) ?? []
  return parts.map((part) =>
    part.replace(
      /\\(.)|"((?:[^"\\]|\\.)*)"|'([^']*)'/g,
      (_match, escaped?: string, double?: string, single?: string) =>
        escaped ?? double?.replace(/\\(["\\$`])/g, '$1') ?? single ?? '',
    ),
  )
}

/** Suggests a split only for shell syntax. A path with spaces is already one correct argument. */
export function suggestedArguments(value: string): string[] | undefined {
  if (!/^-\S*\s/.test(value) && !/^(["']).*\1$/.test(value)) return undefined
  const parts = splitCommandLine(value)
  return parts.length && (parts.length > 1 || parts[0] !== value) ? parts : undefined
}
