import { useCallback, useEffect, useRef, useState } from 'react'
import { createRuntimeClient } from '@dovo/protocol'
import type { Schema } from 'effect'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { subscribeClock } from '@dovo/studio-core/clock'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  botComputerAppsSchema,
  botComputerClipboardSchema,
  botComputerExportSchema,
  botComputerFilesSchema,
  botComputerPhase,
  botComputerRefreshSchema,
  botComputerStatusSchema,
  type BotComputerResolution,
  type BotComputerStatus,
} from './model'

const selectComputer = (store: WorkspaceContextValue) => ({
  request: store.request,
  connection: store.connection,
  connected: store.connected,
  supported: store.snapshot?.botDesktopLifecycleSupported === true,
})

/** Image builds and package installs outlast the normal request limit. */
const buildTimeoutMs = 26 * 60_000
const exportTimeoutMs = 2 * 60_000

export type BotComputerAction =
  | 'start'
  | 'stop'
  | 'restart'
  | 'extend-idle'
  | 'reset-chrome'
  | 'refresh-image'

const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/** Re-render every second only while something on screen counts. */
export function useSecondClock(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    return subscribeClock(1000, () => setNow(Date.now()))
  }, [active])
  return now
}

/** Runtime calls for one Bot computer, with room for slow builds and exports. */
export function useBotComputerClient(botId: string) {
  const { request, connection, connected, supported } = useSelectedWorkspace(selectComputer)
  const call = useCallback(
    <T extends Schema.Codec<unknown, unknown>>(
      action: string,
      input: Record<string, unknown>,
      schema: T,
      timeoutMs?: number,
    ) => {
      const path = `/api/bots/desktop/${action}`
      return timeoutMs && connection
        ? createRuntimeClient(connection).request(path, { botId, ...input }, schema, { timeoutMs })
        : request(path, { botId, ...input }, schema)
    },
    [botId, connection, request],
  )
  return {
    connected,
    supported,
    status: useCallback(() => call('status', {}, botComputerStatusSchema), [call]),
    lifecycle: useCallback(
      async (
        action: BotComputerAction,
        options: { resolution?: BotComputerResolution; extraMinutes?: number } = {},
      ) => {
        const input = { action, ...options }
        if (action !== 'refresh-image')
          return {
            status: await call('lifecycle', input, botComputerStatusSchema, buildTimeoutMs),
            logs: [] as readonly string[],
          }
        const { status, logs } = await call(
          'lifecycle',
          input,
          botComputerRefreshSchema,
          buildTimeoutMs,
        )
        return { status, logs }
      },
      [call],
    ),
    apps: useCallback(
      (action: 'list' | 'apply' | 'clear', packages?: readonly string[]) =>
        call(
          'apps',
          { action, ...(packages ? { packages } : {}) },
          botComputerAppsSchema,
          buildTimeoutMs,
        ),
      [call],
    ),
    files: useCallback(
      (input: { action: 'list' | 'upload' | 'delete'; name?: string; dataBase64?: string }) =>
        call('files', input, botComputerFilesSchema, exportTimeoutMs),
      [call],
    ),
    clipboard: useCallback(
      (input: { action: 'send' | 'read'; text?: string }) =>
        call('clipboard', input, botComputerClipboardSchema),
      [call],
    ),
    exportHome: useCallback(
      () => call('export', {}, botComputerExportSchema, exportTimeoutMs),
      [call],
    ),
  }
}
export type BotComputerClient = ReturnType<typeof useBotComputerClient>

/** Live status plus one action at a time. Status reads run container tools, so they stay slow
 * unless an image is being built. */
export function useBotComputer(botId: string, enabled: boolean) {
  const client = useBotComputerClient(botId)
  const { connected, supported, status: readStatus } = client
  const active = enabled && connected && supported
  const [reading, setReading] = useState<{ status: BotComputerStatus; readAt: number }>()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState('')
  const [logs, setLogs] = useState<readonly string[]>([])
  const lock = useRef(false)
  const phase = busy && isBuild(busy) ? 'building' : botComputerPhase(reading?.status)
  const accept = useCallback((status: BotComputerStatus) => {
    setReading({ status, readAt: Date.now() })
    if (status.logs?.length) setLogs(status.logs)
  }, [])
  const reload = useCallback(async () => {
    try {
      accept(await readStatus())
    } catch (cause) {
      setError(errorText(cause))
    }
  }, [accept, readStatus])
  useEffect(() => {
    setReading(undefined)
    setLogs([])
    setError('')
  }, [botId])
  useEffect(() => {
    if (!active) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      if (!document.hidden)
        await readStatus()
          .then((status) => {
            if (!stopped) accept(status)
          })
          // A missed reading keeps the last known state. The next one replaces it.
          .catch(() => {})
      if (!stopped) timer = setTimeout(() => void poll(), phase === 'building' ? 2000 : 10_000)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [active, accept, phase === 'building', readStatus])
  const run = useCallback(async <T>(kind: string, action: () => Promise<T>) => {
    if (lock.current) return undefined
    lock.current = true
    setBusy(kind)
    setError('')
    if (isBuild(kind)) setLogs([])
    try {
      return await action()
    } catch (cause) {
      setError(errorText(cause))
      return undefined
    } finally {
      lock.current = false
      setBusy(undefined)
    }
  }, [])
  const control = useCallback(
    (action: BotComputerAction, options?: Parameters<BotComputerClient['lifecycle']>[1]) =>
      run(action, async () => {
        const result = await client.lifecycle(action, options)
        accept(result.status)
        if (result.logs.length) setLogs(result.logs)
        return result.status
      }),
    [accept, client.lifecycle, run],
  )
  return {
    client,
    supported,
    connected,
    status: reading?.status,
    readAt: reading?.readAt ?? 0,
    phase,
    busy,
    error,
    logs,
    run,
    reload,
    control,
  }
}
export type BotComputer = ReturnType<typeof useBotComputer>

const isBuild = (kind: string) => ['start', 'restart', 'refresh-image', 'apply-apps'].includes(kind)

/** One reading for another saved computer, through that computer's own request function. */
export const readBotComputerPhase = async (
  request: WorkspaceContextValue['request'],
  botId: string,
) => botComputerPhase(await request('/api/bots/desktop/status', { botId }, botComputerStatusSchema))
