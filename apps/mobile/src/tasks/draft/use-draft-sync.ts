import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { draftSyncStateSchema, type DraftSyncState, type Task } from '@dovo/protocol'
import type { Runtime } from '../../runtime/connection/context'

type Input = {
  task: Task
  runtime: Pick<Runtime, 'snapshot' | 'connection' | 'activeId' | 'connected' | 'call' | 'read'>
  local: string
  currentText: () => string
  update: (text: string) => void
  ready: boolean
  visible: boolean
  paused: boolean
}
type Session = {
  controller: AbortController
  base?: DraftSyncState
  conflict?: DraftSyncState
  rejected?: boolean
  pending?: Promise<boolean>
}
type Status = 'off' | 'syncing' | 'synced' | 'conflict' | 'error'

/** One explicit sync session per mounted composer. Only acknowledged text becomes a base. */
export function useDraftSync(input: Input) {
  const { task, runtime, local, ready, paused } = input
  const { activeId, connection, snapshot, connected } = runtime
  const supported = !!(
    input.visible &&
    snapshot?.draftTextSyncSupported &&
    connection &&
    activeId &&
    !task.archived &&
    !task.archivedAt &&
    !task.machineHandoff &&
    !task.replica &&
    !task.example
  )
  const [status, setStatus] = useState<Status>('off')
  const session = useRef<Session | undefined>(undefined)
  const latest = useRef(input)
  latest.current = input
  const owner = useMemo(
    () => ({}),
    [activeId, connection?.address, connection?.token, snapshot?.runtimeId, task.id, supported],
  )
  const mounted = useRef<object | undefined>(undefined)
  const rendered = session.current
  useLayoutEffect(() => {
    mounted.current = owner
    setStatus('off')
    return () => {
      mounted.current = undefined
      session.current?.controller.abort()
      session.current = undefined
    }
  }, [owner])

  function stop() {
    if (!rendered || session.current !== rendered) return
    rendered.controller.abort()
    session.current = undefined
    setStatus('off')
  }
  function start() {
    const now = latest.current
    if (
      mounted.current !== owner ||
      !supported ||
      !now.runtime.connected ||
      !now.ready ||
      now.paused ||
      session.current
    )
      return
    session.current = { controller: new AbortController() }
    setStatus('syncing')
  }

  async function exchange(s: Session, text: string, sending: boolean) {
    const current = latest.current
    const base = s.base
    const write = base && text !== base.text ? { version: base.version, text } : undefined
    setStatus('syncing')
    const request = write ? current.runtime.call : current.runtime.read
    const remote = await request(
      '/api/tasks/draft-sync',
      { id: current.task.id, write },
      draftSyncStateSchema,
      'POST',
      { signal: s.controller.signal },
    )
    if (session.current !== s) return
    const now = latest.current
    if (remote.text === text) {
      s.rejected = false
      s.base = remote
      setStatus('synced')
    } else if (
      !sending &&
      !write &&
      base &&
      text === base.text &&
      now.ready &&
      !now.paused &&
      now.currentText() === text
    ) {
      s.base = remote
      now.update(remote.text)
      setStatus('synced')
    } else if (!base && !remote.text && !remote.consumed && !s.rejected) {
      s.base = remote
      if (now.currentText() === text && (sending || !now.paused) && now.ready)
        await exchange(s, text, sending)
    } else {
      s.conflict = remote
      setStatus('conflict')
    }
  }

  function run(s: Session, text: string, sending = false) {
    const pending = exchange(s, text, sending)
      .then(() => !s.conflict)
      .catch(() => {
        if (session.current === s) setStatus('error')
        return false
      })
      .finally(() => {
        if (s.pending === pending) s.pending = undefined
      })
    s.pending = pending
    return pending
  }

  const enabled = status !== 'off'
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    const s = session.current
    if (!s || !enabled || !connected || !ready || paused || s.conflict) return
    let disposed = false
    const timer = setTimeout(
      async () => {
        await s.pending
        if (
          disposed ||
          session.current !== s ||
          s.pending ||
          s.conflict ||
          latest.current.currentText() !== local
        )
          return
        await run(s, local)
      },
      s.base && s.base.text !== local ? 500 : 0,
    )
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [
    enabled,
    connected,
    ready,
    paused,
    local,
    task.draft,
    task.draftConsumption?.messageId,
    task.lastPromptAt,
    refresh,
  ])

  function resolve(useComputer: boolean) {
    const s = session.current
    if (
      !s?.conflict ||
      s !== rendered ||
      !latest.current.ready ||
      latest.current.paused ||
      latest.current.currentText() !== local
    )
      return
    s.rejected = false
    s.base = s.conflict
    s.conflict = undefined
    if (useComputer) latest.current.update(s.base.text)
    setStatus('syncing')
    setRefresh((n) => n + 1)
  }

  async function beforeSend(text: string) {
    const s = session.current
    if (!s || s !== rendered || s.conflict)
      throw new Error('Review the draft before sending or stop draft sync.')
    if (!latest.current.runtime.connected) return s.base?.version
    await s.pending
    // Recheck even unchanged text. The computer may already have sent it.
    if (
      session.current !== s ||
      s.conflict ||
      latest.current.currentText() !== text ||
      !(await run(s, text, true)) ||
      session.current !== s ||
      s.base?.text !== text ||
      latest.current.currentText() !== text
    )
      throw new Error('Review the draft before sending or stop draft sync.')
    return s.base.version
  }

  function rejected(version: string) {
    const s = session.current
    if (!s || s !== rendered || s.base?.version !== version) return
    s.base = undefined
    s.rejected = true
    setRefresh((n) => n + 1)
  }

  return {
    supported,
    enabled,
    status,
    connected,
    start,
    stop,
    beforeSend,
    rejected,
    canStart: supported && ready && connected && !paused,
    canResolve: ready && connected && !paused,
    computerText: session.current?.conflict?.text,
    resolve,
    retry: () => setRefresh((n) => n + 1),
  }
}
