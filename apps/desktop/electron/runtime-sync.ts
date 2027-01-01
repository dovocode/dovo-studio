import { ipcMain, powerMonitor, type WebContents } from 'electron'
import {
  decode,
  desktopSyncSubscriptionSchema,
  desktopSyncCursorSchema,
  desktopSyncPrepareSchema,
  type DesktopSyncEvent,
  type RuntimeConnection,
} from '@dovo/protocol'
import { requireTrustedRenderer } from './renderer-trust.js'
import { RuntimeConnections } from './runtime-connections.js'
export function registerRuntimeSync(
  rendererPath: string,
  recover?: (connection: RuntimeConnection) => Promise<RuntimeConnection | null>,
  onResumeWake?: () => void,
) {
  const connections = new RuntimeConnections(undefined, undefined, recover, {
    idlePoolMs: 10 * 60_000,
    initialPollDelayMs: 2500,
  })
  const listening = new WeakSet<WebContents>()
  const owners = new Map<WebContents, Set<string>>()
  ipcMain.handle('runtime:sync-watch', (event, value: unknown) => {
    requireTrustedRenderer(event, rendererPath)
    const input = decode(desktopSyncSubscriptionSchema, value)
    const sender = event.sender
    let ids = owners.get(sender)
    if (!ids) {
      ids = new Set()
      owners.set(sender, ids)
      const clear = () => {
        for (const id of owners.get(sender) ?? []) connections.unsubscribe(`${sender.id}:${id}`)
        owners.delete(sender)
      }
      if (!listening.has(sender)) {
        listening.add(sender)
        sender.once('destroyed', clear)
        sender.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
          if (mainFrame && !inPlace) clear()
        })
      }
    }
    connections.subscribe(`${sender.id}:${input.id}`, input, (update: DesktopSyncEvent) => {
      if (!sender.isDestroyed()) sender.send('runtime:sync-event', input.id, update)
    })
    ids.add(input.id)
  })
  ipcMain.handle('runtime:sync-unwatch', (event, id: unknown) => {
    requireTrustedRenderer(event, rendererPath)
    if (typeof id !== 'string') throw new Error('Invalid runtime subscription')
    connections.unsubscribe(`${event.sender.id}:${id}`)
    owners.get(event.sender)?.delete(id)
  })
  ipcMain.handle('runtime:sync-refresh', (event, id: unknown, retry: unknown, cursor: unknown) => {
    requireTrustedRenderer(event, rendererPath)
    if (typeof id !== 'string' || typeof retry !== 'boolean')
      throw new Error('Invalid runtime refresh')
    connections.refresh(
      `${event.sender.id}:${id}`,
      retry,
      cursor === undefined ? undefined : decode(desktopSyncCursorSchema, cursor),
    )
  })
  ipcMain.handle('runtime:sync-prepare', (event, value: unknown) => {
    requireTrustedRenderer(event, rendererPath)
    const input = decode(desktopSyncPrepareSchema, value)
    connections.prepare(input.connection, input.taskId, input.settledLimit)
  })
  const onResume = () => {
    connections.retryAll()
    for (const sender of owners.keys()) {
      if (!sender.isDestroyed()) {
        try {
          sender.send('os:power-resume')
        } catch {
          // Ignore destroyed renderers during wake broadcast.
        }
      }
    }
    onResumeWake?.()
  }
  powerMonitor.on('resume', onResume)
  powerMonitor.on('unlock-screen', onResume)
  return {
    dispose: () => {
      ipcMain.removeHandler?.('runtime:sync-watch')
      ipcMain.removeHandler?.('runtime:sync-unwatch')
      ipcMain.removeHandler?.('runtime:sync-refresh')
      ipcMain.removeHandler?.('runtime:sync-prepare')
      powerMonitor.off('resume', onResume)
      powerMonitor.off('unlock-screen', onResume)
      connections.dispose()
      owners.clear()
    },
  }
}
