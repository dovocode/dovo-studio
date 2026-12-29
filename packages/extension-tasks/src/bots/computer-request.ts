import { useEffect, useState } from 'react'

/** A Bot screen asked for from the sidebar or Fleet. The Bot's own thread opens it, because
 * only that thread is connected to the right computer. */
type ComputerRequest = { botId: string; takeover: boolean }

let pending: ComputerRequest | undefined
const listeners = new Set<() => void>()

export function requestBotComputer(botId: string, takeover = false) {
  pending = { botId, takeover }
  for (const listener of [...listeners]) listener()
}

export function takeBotComputerRequest(botId: string): ComputerRequest | undefined {
  if (pending?.botId !== botId) return undefined
  const request = pending
  pending = undefined
  return request
}

export function useBotComputerRequest(botId: string, ready: boolean) {
  const [request, setRequest] = useState<ComputerRequest>()
  useEffect(() => {
    if (!ready) return
    const take = () => {
      const next = takeBotComputerRequest(botId)
      if (next) setRequest(next)
    }
    take()
    listeners.add(take)
    return () => {
      listeners.delete(take)
    }
  }, [botId, ready])
  return [request, () => setRequest(undefined)] as const
}
