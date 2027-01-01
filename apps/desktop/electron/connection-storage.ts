import {
  decode,
  runtimeRegistrySchema,
  settingsWindowTargetSchema,
  threadWindowTargetSchema,
} from '@dovo/protocol'
import { desktopRuntimeDirectory } from './runtime-data-directory.js'
import { readFile, writeFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import {
  decodeRuntimeRegistry,
  mergeRuntimeRegistry,
} from '../../../packages/studio-core/src/workspace/runtime-registry.js'
import { pathToFileURL } from 'node:url'
import { readLocalSettingsSection, writeLocalSettingsSection } from '@dovo/protocol/local-settings'
import {
  decryptDesktopSecret,
  desktopKeyringStatus,
  encryptDesktopSecret,
  lockPassphraseKeystore,
  requireDesktopSecretStore,
  unlockPassphraseKeystore,
} from './linux-keyring-fallback.js'

const APP_SETTINGS_COALESCE_MS = 120

export function registerConnectionStorage(
  rendererPath: string,
  onAppSettingsSaved: (settings: unknown) => void = () => {},
) {
  let writes: Promise<unknown> = Promise.resolve()
  const readers = new Set<Electron.WebContents>()
  const appReaders = new Set<Electron.WebContents>()
  let cachedAppSettings: unknown = undefined
  let appSettingsLoaded = false
  let pendingAppSettings: unknown = undefined
  let hasPendingAppSettings = false
  let appSettingsFlushTimer: ReturnType<typeof setTimeout> | undefined

  const readCachedAppSettings = () => {
    if (!appSettingsLoaded) {
      cachedAppSettings = readLocalSettingsSection('app') ?? null
      appSettingsLoaded = true
    }
    return cachedAppSettings
  }

  const flushPendingAppSettings = () => {
    if (appSettingsFlushTimer) {
      clearTimeout(appSettingsFlushTimer)
      appSettingsFlushTimer = undefined
    }
    if (!hasPendingAppSettings) return
    const next = pendingAppSettings
    hasPendingAppSettings = false
    pendingAppSettings = undefined
    writeLocalSettingsSection('app', () => next)
  }

  const notifyReaders = (
    subscribers: Set<Electron.WebContents>,
    sender: Electron.WebContents,
    channel: string,
  ) => {
    for (const reader of subscribers) {
      if (reader.isDestroyed()) subscribers.delete(reader)
      else if (reader !== sender) {
        // The renderer can close or reload between the check and Electron sending the event.
        try {
          reader.send(channel)
        } catch {
          subscribers.delete(reader)
        }
      }
    }
  }
  const read = async () => {
    try {
      return decryptDesktopSecret(await readFile(path()), 'connections')
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
      throw error
    }
  }
  const trustedFrame = (event: IpcMainEvent | IpcMainInvokeEvent, allowLauncher = false) => {
    if (event.senderFrame !== event.sender.mainFrame)
      throw new Error('Untrusted connection storage request')
    const source = new URL(event.senderFrame.url)
    // The launcher may read appearance settings. Thread windows run the trusted
    // workbench and need its normal settings and connection storage access.
    if (allowLauncher && source.hash === '#task-launcher') source.hash = ''
    const threadHash = ['#thread=', '#thread-share='].find((prefix) =>
      source.hash.startsWith(prefix),
    )
    if (threadHash) {
      decode(
        threadWindowTargetSchema,
        JSON.parse(decodeURIComponent(source.hash.slice(threadHash.length))),
      )
      source.hash = ''
    }
    if (
      /^#browser-window=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        source.hash,
      )
    )
      source.hash = ''
    if (source.hash.startsWith('#settings=')) {
      decode(
        settingsWindowTargetSchema,
        JSON.parse(decodeURIComponent(source.hash.slice('#settings='.length))),
      )
      source.hash = ''
    }
    if (source.hash) throw new Error('Untrusted connection storage request')
    if (
      process.env.VITE_DEV_SERVER_URL
        ? source.origin !== new URL(process.env.VITE_DEV_SERVER_URL).origin
        : source.href !== pathToFileURL(rendererPath).href
    )
      throw new Error('Untrusted connection storage request')
  }
  const trusted = (event: IpcMainInvokeEvent) => {
    trustedFrame(event)
    requireDesktopSecretStore('connections')
  }
  const path = () => join(desktopRuntimeDirectory(), 'runtime-connections.enc')
  const lockedUseKeyPath = () => join(desktopRuntimeDirectory(), 'locked-use-keys.enc')
  let lockedUseKeyWrites: Promise<unknown> = Promise.resolve()
  const readLockedUseKeyMap = async (): Promise<Record<string, string>> => {
    try {
      const parsed: unknown = JSON.parse(
        decryptDesktopSecret(await readFile(lockedUseKeyPath()), 'connections'),
      )
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
      const result: Record<string, string> = Object.create(null) as Record<string, string>
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'string' && value.length > 0 && value.length <= 512)
          result[key] = value
      }
      return result
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
        return Object.create(null) as Record<string, string>
      throw error
    }
  }
  const writeLockedUseKeyMap = async (map: Record<string, string>) => {
    const target = lockedUseKeyPath()
    const temporary = `${target}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, encryptDesktopSecret(JSON.stringify(map), 'connections'), {
        mode: 0o600,
        flag: 'wx',
      })
      await rename(temporary, target)
    } finally {
      await rm(temporary, { force: true })
    }
  }
  const validLockedUseRuntimeId = (value: unknown): string => {
    if (typeof value !== 'string' || !/^[\x21-\x7e]{1,120}$/.test(value))
      throw new Error('Invalid runtime ID')
    return value
  }
  const applyAppSettings = (sender: Electron.WebContents, encoded: unknown, immediate: boolean) => {
    if (typeof encoded !== 'string' || encoded.length > 1024 * 1024)
      throw new Error('Invalid app settings')
    const value: unknown = JSON.parse(encoded)
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid app settings')
    cachedAppSettings = value
    appSettingsLoaded = true
    if (immediate) {
      pendingAppSettings = value
      hasPendingAppSettings = true
      flushPendingAppSettings()
    } else {
      pendingAppSettings = value
      hasPendingAppSettings = true
      if (appSettingsFlushTimer) clearTimeout(appSettingsFlushTimer)
      appSettingsFlushTimer = setTimeout(() => {
        try {
          flushPendingAppSettings()
        } catch (error) {
          console.error('Could not flush app settings:', error)
        }
      }, APP_SETTINGS_COALESCE_MS)
      appSettingsFlushTimer.unref?.()
    }
    onAppSettingsSaved(value)
    notifyReaders(appReaders, sender, 'app:settings-changed')
  }
  ipcMain.on('app:settings-read', (event) => {
    try {
      trustedFrame(event, true)
      appReaders.add(event.sender)
      event.returnValue = { value: readCachedAppSettings() }
    } catch (error) {
      event.returnValue = { error: String(error) }
    }
  })
  ipcMain.handle('app:settings-write-async', (event, encoded: unknown) => {
    trustedFrame(event)
    applyAppSettings(event.sender, encoded, false)
    return { ok: true }
  })
  ipcMain.on('app:settings-write', (event, encoded: unknown) => {
    try {
      trustedFrame(event)
      applyAppSettings(event.sender, encoded, true)
      event.returnValue = { ok: true }
    } catch (error) {
      event.returnValue = { error: String(error) }
    }
  })
  ipcMain.handle('keyring:status', (event) => {
    trustedFrame(event)
    return desktopKeyringStatus()
  })
  ipcMain.handle('keyring:unlock-passphrase', (event, passphrase: unknown) => {
    trustedFrame(event)
    if (typeof passphrase !== 'string') throw new Error('Expected a keystore passphrase.')
    unlockPassphraseKeystore(passphrase)
    return desktopKeyringStatus()
  })
  ipcMain.handle('keyring:lock', (event) => {
    trustedFrame(event)
    lockPassphraseKeystore()
    return desktopKeyringStatus()
  })
  ipcMain.handle('runtime:registry-read', async (event) => {
    trusted(event)
    readers.add(event.sender)
    await writes
    return read()
  })
  ipcMain.handle('runtime:registry-write', async (event, encoded: unknown, previous: unknown) => {
    trusted(event)
    const parse = (value: unknown) => {
      if (typeof value !== 'string' || value.length > 1024 * 1024)
        throw new Error('Invalid runtime registry')
      return decode(runtimeRegistrySchema, JSON.parse(value))
    }
    const next = parse(encoded)
    const before = parse(previous)
    const save = writes.then(async () => {
      const current = decodeRuntimeRegistry(await read(), null)
      const committed = JSON.stringify(mergeRuntimeRegistry(current, before, next))
      const target = path()
      const temporary = `${target}.${randomUUID()}.tmp`
      try {
        await writeFile(temporary, encryptDesktopSecret(committed, 'connections'), {
          mode: 0o600,
          flag: 'wx',
        })
        await rename(temporary, target)
      } finally {
        await rm(temporary, { force: true })
      }
      notifyReaders(readers, event.sender, 'runtime:registry-changed')
      return committed
    })
    // A rejected save must not poison subsequent reads or writes.
    writes = save.catch(() => {})
    return save
  })
  ipcMain.handle('locked-use:key-read', async (event, runtimeId: unknown) => {
    trusted(event)
    const id = validLockedUseRuntimeId(runtimeId)
    await lockedUseKeyWrites
    const keys = await readLockedUseKeyMap()
    return keys[id] ?? null
  })
  ipcMain.handle('locked-use:key-write', async (event, runtimeId: unknown, secretKey: unknown) => {
    trusted(event)
    const id = validLockedUseRuntimeId(runtimeId)
    if (typeof secretKey !== 'string' || secretKey.length < 32 || secretKey.length > 512)
      throw new Error('Invalid locked-use signing key')
    const save = lockedUseKeyWrites.then(async () => {
      const keys = await readLockedUseKeyMap()
      keys[id] = secretKey
      await writeLockedUseKeyMap(keys)
      return true
    })
    lockedUseKeyWrites = save.catch(() => {})
    return save
  })
  ipcMain.handle('locked-use:key-delete', async (event, runtimeId: unknown) => {
    trusted(event)
    const id = validLockedUseRuntimeId(runtimeId)
    const save = lockedUseKeyWrites.then(async () => {
      const keys = await readLockedUseKeyMap()
      if (id in keys) {
        delete keys[id]
        await writeLockedUseKeyMap(keys)
      }
      return true
    })
    lockedUseKeyWrites = save.catch(() => {})
    return save
  })
  return { flushAppSettings: flushPendingAppSettings }
}
