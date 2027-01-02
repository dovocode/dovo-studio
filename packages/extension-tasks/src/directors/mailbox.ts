import { useEffect } from 'react'
import { useCommittedCallback } from '../detail/use-committed-callback'

/** Holds one value per Director until the component that needs it is on screen. */
export function createMailbox<T>() {
  const waiting = new Map<string, T>()
  const listeners = new Set<() => void>()
  return {
    send: (directorId: string, value: T) => {
      waiting.set(directorId, value)
      for (const listener of listeners) listener()
    },
    take: (directorId: string): { readonly value: T } | undefined => {
      if (!waiting.has(directorId)) return undefined
      const value = waiting.get(directorId) as T
      waiting.delete(directorId)
      return { value }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export function useMailbox<T>(
  mailbox: ReturnType<typeof createMailbox<T>>,
  directorId: string,
  onMail: (value: T) => void,
) {
  const receive = useCommittedCallback(onMail)
  useEffect(() => {
    let frame: number | undefined
    // Siblings start to listen in this same commit. The next frame is after all of them.
    const deliver = () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const mail = mailbox.take(directorId)
        if (mail) receive(mail.value)
      })
    }
    deliver()
    const unsubscribe = mailbox.subscribe(deliver)
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      unsubscribe()
    }
  }, [mailbox, directorId, receive])
}
