import { useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { responses } from '@dovo/protocol'
import { useNavigation } from '../shell/navigation'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../runtime/connection/selector'

export function useTerminalViewed(id: string, visible: boolean, covered: boolean) {
  const { focused } = useNavigation()
  const { call, connection, connected, activeId, profileId, turn, revision, unread, supported } =
    useSelectedRuntime(
      runtimeProvider,
      (runtime) => {
        const terminal = runtime.snapshot?.terminals.find((entry) => entry.id === id)
        const nextTurn = terminal?.turn ?? 0
        return {
          call: runtime.call,
          connection: runtime.connection,
          connected: runtime.connected,
          activeId: runtime.activeId,
          profileId: runtime.profile?.id,
          turn: nextTurn,
          revision: terminal?.seenRevision ?? 0,
          unread: nextTurn > (terminal?.seenTurn ?? 0),
          supported: runtime.snapshot?.terminalTurnsSupported,
        }
      },
      sameRuntimeSlice,
    )
  const [active, setActive] = useState(AppState.currentState === 'active')
  const [error, setError] = useState('')
  const attempted = useRef('')
  const key = JSON.stringify([connection?.address, connection?.token, activeId, id, turn])
  const viewing = active && focused && visible && connected && !!activeId && activeId === profileId
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => setActive(state === 'active'))
    return () => listener.remove()
  }, [])
  useEffect(() => {
    if (!viewing) {
      attempted.current = ''
      setError('')
      return
    }
    if (covered || !turn || !supported || attempted.current === key) return
    attempted.current = key
    setError('')
    if (!unread) return
    let current = true
    void call(
      '/api/terminals/update',
      { id, view: { turn, expectedRevision: revision, seen: true } },
      responses.terminal,
    ).catch((cause: unknown) => {
      if (current) setError(String(cause))
    })
    return () => {
      current = false
    }
  }, [viewing, covered, key, turn, unread, revision, id, call, supported])
  return error
}
