export type ComputerChange = { id: string; name: string; current: unknown; next: unknown }
/** What one computer has now and what it would get, or why nothing can be written there. */
export type ComputerValue =
  | ({ status: 'ready' } & ComputerChange)
  | { status: 'unavailable'; id: string; name: string; reason: string }
export type ApplyReceipt = {
  applied: ComputerChange[]
  failed: { id: string; name: string; error: string }[]
}

export const changedSinceMessage = 'This setting changed on that computer. Preview it again.'

export const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export const errorText = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause)

/** The computers whose value would really change. */
export function pendingChanges(values: readonly ComputerValue[]): ComputerChange[] {
  return values.flatMap((value) =>
    value.status === 'ready' && !sameValue(value.current, value.next)
      ? [{ id: value.id, name: value.name, current: value.current, next: value.next }]
      : [],
  )
}

/** Writes each computer on its own, so an offline or busy computer never blocks the others. */
export async function applyChanges(
  changes: readonly ComputerChange[],
  write: (change: ComputerChange) => Promise<unknown>,
): Promise<ApplyReceipt> {
  const results = await Promise.allSettled(changes.map((change) => write(change)))
  return changes.reduce<ApplyReceipt>(
    (receipt, change, index) => {
      const result = results[index]!
      return result.status === 'fulfilled'
        ? { ...receipt, applied: [...receipt.applied, change] }
        : {
            ...receipt,
            failed: [
              ...receipt.failed,
              { id: change.id, name: change.name, error: errorText(result.reason) },
            ],
          }
    },
    { applied: [], failed: [] },
  )
}

export const undoOf = (change: ComputerChange): ComputerChange => ({
  ...change,
  current: change.next,
  next: change.current,
})
