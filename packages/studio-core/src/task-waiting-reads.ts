import type { TaskWaiting, taskWaitingRequestSchema } from '@dovo/protocol'
type Input = typeof taskWaitingRequestSchema.Type
const pending = new Map<string, Promise<TaskWaiting>>()

/** Only identical reads share a response. Mutations queue behind any preceding read. */
export function requestTaskWaiting(
  key: string | undefined,
  input: Input,
  request: (input: Input) => Promise<TaskWaiting>,
): Promise<TaskWaiting> {
  if (!key) return request(input)
  const existing = pending.get(key)
  if (existing && !input.unlink) return existing
  const start = () => request(input)
  const result = (existing ? existing.then(start, start) : Promise.resolve().then(start)).finally(
    () => {
      if (pending.get(key) === result) pending.delete(key)
    },
  )
  pending.set(key, result)
  return result
}
