import { studioContents } from './studio-window.js'
import { extensionOptionsPage } from './browser-options-page.js'
import { readLocalSettingsSection } from '@dovo/protocol/local-settings'
import {
  browserExtensionCommandSchema,
  decode,
  decodeResult,
  mutableArray,
  mutableStruct,
  type BrowserExtension,
  type BrowserExtensionsResult,
  isPrivateBrowserProfile,
} from '@dovo/protocol'
import { ElectronChromeExtensions } from 'electron-chrome-extensions'
import crxPreload from 'electron-chrome-extensions/preload?raw'
import { app, BrowserWindow, dialog, session, webContents, type BaseWindow } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import {
  changedExtensionAccess,
  changedRuntimeGrants,
  compareExtensionVersions,
  extensionVersion,
} from './browser-extension-updates.js'
import { chromeStoreId, downloadStoreExtension, unpackStoreExtension } from './browser-web-store.js'
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { Schema } from 'effect'
import { attachNativeMessaging } from './browser-native-messaging.js'
import { browserPermissions } from './browser-permissions.js'
import {
  attachExtensionPermissionChecks,
  webOriginCovered,
} from './browser-extension-permissions.js'
import { attachExtensionBrowserAPIs } from './browser-extension-browser-apis.js'
import {
  buildExtensionApisPostPreload,
  buildExtensionApisPrePreload,
  type ExtensionOmniboxDisposition,
  type ExtensionOmniboxKeyword,
  type ExtensionOmniboxSuggestion,
  type ExtensionSidePanelRequest,
  type ExtensionTabGroupSummary,
  type TabGroupColor,
} from './browser-extension-extended-apis.js'
import { dismissExtensionPopupOnBlur } from './browser-extension-popup.js'

export type {
  ExtensionOmniboxDisposition,
  ExtensionOmniboxKeyword,
  ExtensionOmniboxSuggestion,
  ExtensionSidePanelRequest,
  ExtensionTabGroupSummary,
  TabGroupColor,
}

/** Shared-browser profiles never share storage with agent-enabled thread previews. */
export const workspacePartition = (profileId: string) =>
  `${isPrivateBrowserProfile(profileId) ? '' : 'persist:'}dovo-browser-workspace:${profileId}`

const PROFILE = /^[a-zA-Z0-9_-]{1,100}$/
const EXTENSION = /^[a-p]{32}$/
const DIRECTORY = /^[0-9a-f-]{36}$/
const UPDATE_INTERVAL = 6 * 60 * 60_000
const UPDATE_SWEEP_INTERVAL = 15 * 60_000
const MAX_ENTRIES = 10_000
const MAX_BYTES = 256 * 1024 * 1024
const MAX_MANIFEST_BYTES = 1024 * 1024
const MAX_ICON_BYTES = 256 * 1024
/** Chrome match patterns for web pages only; `file:` and other schemes are never granted. */
const MATCH_PATTERN = /^(?:<all_urls>|(?:\*|https?):\/\/(?:\*|(?:\*\.)?[^/*:]+)(?::\d{1,5})?\/.*)$/
/** Provided by Electron or electron-chrome-extensions 4.10.0; everything else is reported. */
const SUPPORTED_PERMISSIONS = new Set([
  'activeTab',
  'alarms',
  'bookmarks',
  'browsingData',
  'commands',
  'contextMenus',
  'cookies',
  'downloads',
  'downloads.open',
  'fontSettings',
  'history',
  'identity',
  'idle',
  'management',
  'notifications',
  'nativeMessaging',
  'offscreen',
  'pageCapture',
  'power',
  'readingList',
  'scripting',
  'search',
  'sessions',
  'sidePanel',
  'storage',
  'system.cpu',
  'system.display',
  'system.memory',
  'system.storage',
  'tabGroups',
  'tabs',
  'topSites',
  'unlimitedStorage',
  'webNavigation',
  'webRequest',
])
const CAPABILITIES = {
  unpackedFolders: true,
  nativeMessaging: true,
  chromeWebStore: true,
  remoteRuntimes: false,
} as const
/**
 * Preload scripts for extension frames and service workers:
 * - PRE_APIS_PRELOAD runs before electron-chrome-extensions defines & freezes `chrome`,
 *   exposing new top-level namespaces (`tabGroups`, `sidePanel`, `pageCapture`, `omnibox`).
 * - ALIAS_PRELOAD runs after electron-chrome-extensions to augment unfrozen namespaces
 *   (`tabs`, `browsingData`, `sessions`, `management`, `power`, `i18n`) and alias `browser`
 *   to `chrome` for extensions such as 1Password.
 */
const PRE_APIS_PRELOAD = buildExtensionApisPrePreload()
const ALIAS_PRELOAD = buildExtensionApisPostPreload()
const registrySchema = mutableStruct({
  version: Schema.Literal(1),
  extensions: mutableArray(
    mutableStruct({
      id: Schema.String.pipe(Schema.check(Schema.isPattern(EXTENSION))),
      directory: Schema.String.pipe(Schema.check(Schema.isPattern(DIRECTORY))),
      enabled: Schema.Boolean,
      pinned: Schema.optional(Schema.Boolean),
      removedPermissions: mutableArray(Schema.String),
      // Only a verified Store install may create this field. Old records and folders
      // can have the very same public key and therefore cannot be enrolled by ID.
      storeUpdates: Schema.optional(
        mutableStruct({
          automatic: Schema.Boolean,
          checkedAt: Schema.optional(Schema.Number),
          pendingVersion: Schema.optional(Schema.String),
          error: Schema.optional(Schema.String),
        }),
      ),
    }),
  ),
})
type Registry = Schema.Schema.Type<typeof registrySchema>
type Installed = Registry['extensions'][number]
type Profile = {
  id: string
  session: Electron.Session
  extensions: ElectronChromeExtensions
  registry: Registry
  errors: Map<string, string>
  queue: Promise<unknown>
  grants: ReturnType<typeof attachExtensionPermissionChecks>
  native: ReturnType<typeof attachNativeMessaging>
  browserAPIs: ReturnType<typeof attachExtensionBrowserAPIs>
  actionPopups: Map<string, BrowserWindow>
}
type ActionClick = (details: {
  eventType: 'click'
  extensionId: string
  tabId: number
  anchorRect: { x: number; y: number; width: number; height: number }
}) => void
/** The only library version whose internals `clickAction` was checked against. */
export const ACTION_LIBRARY_VERSION = '4.10.0'
/**
 * electron-chrome-extensions has no main-process API for clicking an action. Its documented
 * `<browser-action-list>` element would run library code in the Studio renderer and reach the
 * same `browserAction.activateClick` over IPC. Call that internal through a runtime-checked shape
 * instead; tests pin the installed version and signature, so an upgrade fails until re-verified.
 */
const actionInternals = Schema.Struct({
  api: Schema.Struct({
    browserAction: Schema.Struct({
      activateClick: Schema.declare(
        (value: unknown): value is ActionClick => typeof value === 'function',
      ),
    }),
  }),
})
const hasActionInternals = Schema.is(actionInternals)
const popupInternals = Schema.Struct({
  extensionId: Schema.String,
  browserWindow: Schema.declare(
    (value: unknown): value is BrowserWindow => value instanceof BrowserWindow,
  ),
  parent: Schema.declare(
    (value: unknown): value is BrowserWindow => value instanceof BrowserWindow,
  ),
})
function clickAction(library: unknown, details: Parameters<ActionClick>[0]) {
  if (!hasActionInternals(library))
    throw new Error('Extension popups are unavailable in this build.')
  library.api.browserAction.activateClick(details)
}
export type ExtensionTabHost = {
  /** Open a hidden shared-browser tab for an extension; the renderer adopts it by key. */
  create(
    profileId: string,
    details: { url?: string; active?: boolean; windowId?: number },
  ): Promise<[Electron.WebContents, BaseWindow]>
  /** Select an existing shared-browser tab at an extension's request. */
  select(profileId: string, contents: Electron.WebContents): void
  /** Close a tab because its extension called `chrome.tabs.remove`. */
  close(contents: Electron.WebContents): void
  /** Resolve the renderer's tab key to its native page in that profile. */
  find(window: BrowserWindow, key: string, profileId: string): Electron.WebContents | undefined
  /** The Studio window showing this profile, to parent permission prompts. */
  window(profileId: string): BrowserWindow | undefined
  /** Optional: render an extension side panel in Studio's browser side-panel UI. */
  openSidePanel?(request: ExtensionSidePanelRequest): Promise<void> | void
  /** Optional: reorder a tab in Studio's tab strip after `chrome.tabs.move`. */
  moveTab?(
    profileId: string,
    contents: Electron.WebContents,
    details: { windowId: number; index: number },
  ): void
  /** Optional: suspend/snooze a tab in Studio after `chrome.tabs.discard`. */
  discardTab?(profileId: string, contents: Electron.WebContents): Promise<void> | void
  /** Optional: sync Studio tab-strip group badges when `chrome.tabGroups` changes. */
  onTabGroupsChanged?(profileId: string, groups: ExtensionTabGroupSummary[]): void
}

const enabled = () => {
  const settings = readLocalSettingsSection('app')
  if (!settings || typeof settings !== 'object') return true
  const browserEnabled =
    !('browserWorkspaceEnabled' in settings) || settings.browserWorkspaceEnabled !== false
  const unifiedEnabled =
    'unifiedWorkspaceEnabled' in settings && settings.unifiedWorkspaceEnabled === true
  return browserEnabled || unifiedEnabled
}
const requireEnabled = () => {
  if (!enabled())
    throw new Error('Enable experimental Browser in Settings → General before adding extensions.')
}
const profileName = (id: string) => {
  const settings = readLocalSettingsSection('app')
  const schema = Schema.Struct({
    browserProfiles: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  })
  return (
    (Schema.is(schema)(settings)
      ? settings.browserProfiles.find((profile) => profile.id === id)?.name
      : undefined) ?? (id === 'default' ? 'Default' : 'Unavailable profile')
  )
}
const inside = (root: string, path: string) => {
  const target = resolve(root, path)
  return target.startsWith(root + sep) ? target : undefined
}
/** Chromium derives a packed extension's ID from its public key. */
const keyId = (key: string) =>
  createHash('sha256')
    .update(Buffer.from(key, 'base64'))
    .digest('hex')
    .slice(0, 32)
    .split('')
    .map((digit) => String.fromCharCode(97 + parseInt(digit, 16)))
    .join('')
const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** Copy only regular files and folders; symbolic links could reach outside the chosen folder. */
async function copyTree(
  source: string,
  target: string,
  budget: { entries: number; bytes: number },
) {
  await mkdir(target)
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (++budget.entries > MAX_ENTRIES) throw new Error('This extension has too many files.')
    const from = join(source, entry.name)
    const to = join(target, entry.name)
    if (entry.isDirectory()) await copyTree(from, to, budget)
    else if (entry.isFile()) {
      budget.bytes += (await lstat(from)).size
      if (budget.bytes > MAX_BYTES) throw new Error('This extension is larger than 256 MB.')
      await copyFile(from, to)
    } else throw new Error('Extension folders can only contain regular files and folders.')
  }
}
async function readManifest(directory: string) {
  const path = join(directory, 'manifest.json')
  const info = await lstat(path).catch(() => undefined)
  if (!info?.isFile() || info.size > MAX_MANIFEST_BYTES)
    throw new Error('Choose an unpacked extension folder that contains a manifest.json file.')
  let manifest: unknown
  try {
    manifest = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    throw new Error('The extension manifest.json is not valid JSON.')
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
    throw new Error('The extension manifest.json is not valid.')
  const fields: { [key: string]: unknown } = Object.fromEntries(Object.entries(manifest))
  return fields
}
async function readIcon(directory: string, manifest: { [key: string]: unknown }) {
  const action: unknown = manifest.action
  const icons = [
    action && typeof action === 'object' ? Reflect.get(action, 'default_icon') : undefined,
    manifest.icons,
  ].flatMap((value) =>
    typeof value === 'string'
      ? [[32, value] as const]
      : value && typeof value === 'object'
        ? Object.entries(value).flatMap(([size, path]) =>
            typeof path === 'string' ? [[Number(size) || 0, path] as const] : [],
          )
        : [],
  )
  // Prefer the smallest icon that still looks sharp at toolbar size.
  icons.sort(([a], [b]) => (a >= 32 ? a : 1000 + a) - (b >= 32 ? b : 1000 + b))
  for (const [, path] of icons) {
    const file = inside(directory, path)
    if (!file || extname(file).toLowerCase() !== '.png') continue
    const info = await lstat(file).catch(() => undefined)
    if (!info?.isFile() || info.size > MAX_ICON_BYTES) continue
    return `data:image/png;base64,${(await readFile(file)).toString('base64')}`
  }
}

/** Resolve `__MSG_name__` from the default locale so the review names the real extension. */
async function displayName(directory: string, manifest: { [key: string]: unknown }) {
  const name = typeof manifest.name === 'string' ? manifest.name : 'this extension'
  const key = /^__MSG_(\w+)__$/.exec(name)?.[1]
  const locale = typeof manifest.default_locale === 'string' ? manifest.default_locale : ''
  if (!key || !/^[\w-]{1,20}$/.test(locale)) return name
  try {
    const path = join(directory, '_locales', locale, 'messages.json')
    const info = await lstat(path)
    if (!info.isFile() || info.size > MAX_MANIFEST_BYTES) return name
    const messages: unknown = JSON.parse(await readFile(path, 'utf8'))
    const entry =
      messages && typeof messages === 'object'
        ? Object.entries(messages).find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1]
        : undefined
    return entry &&
      typeof entry === 'object' &&
      'message' in entry &&
      typeof entry.message === 'string'
      ? entry.message
      : name
  } catch {
    return name
  }
}

export function createBrowserExtensions(tabs: ExtensionTabHost) {
  const root = join(app.getPath('userData'), 'browser-extensions')
  const runtime = join(root, 'runtime')
  const profiles = new Map<string, Promise<Profile>>()
  /** Profiles whose extensions are loaded; tab hooks run synchronously against these only. */
  const ready = new Map<string, Profile>()
  let disposed = false
  let updateTimer: NodeJS.Timeout | undefined
  let updateController = new AbortController()
  let sweeping = false
  let preloads: Promise<{ pre: string; alias: string }> | undefined
  const profileRoot = (profileId: string) => join(root, 'profiles', profileId)
  const installed = (profileId: string, directory: string) =>
    join(profileRoot(profileId), 'installed', directory)

  /** The library resolves its preload from `modulePath/dist`; Vite inlines it into main.js. */
  const writePreloads = () =>
    (preloads ??= (async () => {
      await mkdir(join(runtime, 'dist'), { recursive: true })
      await writeFile(join(runtime, 'dist', 'chrome-extension-api.preload.js'), crxPreload)
      const pre = join(runtime, 'browser-extension-apis-pre.preload.js')
      await writeFile(pre, PRE_APIS_PRELOAD)
      const alias = join(runtime, 'browser-alias.preload.js')
      await writeFile(alias, ALIAS_PRELOAD)
      return { pre, alias }
    })().catch((error: unknown) => {
      preloads = undefined
      throw error
    }))
  const readRegistry = async (profileId: string): Promise<Registry> => {
    const raw = await readFile(join(profileRoot(profileId), 'registry.json'), 'utf8').catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined
        throw error
      },
    )
    if (raw === undefined) return { version: 1, extensions: [] }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new Error('The browser extension list for this profile is damaged.')
    }
    const result = decodeResult(registrySchema, parsed)
    if (!result.success) throw new Error('The browser extension list for this profile is damaged.')
    return result.data
  }
  /** Persist first, then adopt `next`; callers change running extensions only after this. */
  const saveRegistry = async (profile: Profile, next: Registry) => {
    const path = join(profileRoot(profile.id), 'registry.json')
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, JSON.stringify(next, null, 2))
      await rename(temporary, path)
    } catch (error) {
      await rm(temporary, { force: true })
      console.error('Browser extension list could not be saved.', error)
      throw new Error('Dovo could not save the extension list, so nothing changed.')
    }
    profile.registry = next
    scheduleUpdates()
  }
  const withRecords = (records: Installed[]): Registry => ({ version: 1, extensions: records })
  const load = async (profile: Profile, record: Installed) => {
    profile.errors.delete(record.id)
    try {
      const extension = await profile.session.extensions.loadExtension(
        installed(profile.id, record.directory),
      )
      if (extension.id !== record.id) {
        profile.session.extensions.removeExtension(extension.id)
        throw new Error('The managed extension copy changed its identity.')
      }
      // Browser may have been turned off while Electron was loading it.
      if (!enabled() || disposed) profile.session.extensions.removeExtension(extension.id)
    } catch (error) {
      profile.errors.set(
        record.id,
        error instanceof Error ? error.message.slice(0, 500) : 'The extension could not load.',
      )
    }
  }
  const unload = (profile: Profile, id: string) => {
    const popup = profile.actionPopups.get(id)
    if (popup && !popup.isDestroyed()) popup.destroy()
    profile.native.close(id)
    profile.browserAPIs.close(id)
    if (profile.session.extensions.getExtension(id)) profile.session.extensions.removeExtension(id)
  }

  const open = (profileId: string) => {
    if (isPrivateBrowserProfile(profileId))
      throw new Error('Private profiles do not run browser extensions.')
    if (!PROFILE.test(profileId)) throw new Error('Invalid browser profile.')
    let pending = profiles.get(profileId)
    if (!pending) {
      pending = (async () => {
        const { pre, alias } = await writePreloads()
        await mkdir(join(profileRoot(profileId), 'installed'), { recursive: true })
        const registry = await readRegistry(profileId)
        const browserSession = session.fromPartition(workspacePartition(profileId))
        for (const type of ['frame', 'service-worker'] as const)
          browserSession.registerPreloadScript({
            id: `dovo-extension-apis-pre-${type}`,
            type,
            filePath: pre,
          })
        let assignTabDetails:
          | ((details: Record<string, unknown>, contents: Electron.WebContents) => void)
          | undefined
        const extensions = new ElectronChromeExtensions({
          session: browserSession,
          modulePath: runtime,
          createTab: (details) => tabs.create(profileId, details),
          selectTab: (contents) => tabs.select(profileId, contents),
          removeTab: (contents) => tabs.close(contents),
          assignTabDetails: (details, contents) =>
            assignTabDetails?.(details as unknown as Record<string, unknown>, contents),
          createWindow: async () => {
            throw new Error('Dovo does not support extension windows yet.')
          },
          requestPermissions: (extension, request) =>
            requestPermissions(profileId, extension, request),
        })
        const grants = attachExtensionPermissionChecks(extensions)
        const actionPopups = new Map<string, BrowserWindow>()
        // The library's native child window is the overlay: keep it anchored and within Studio.
        extensions.on('browser-action-popup-created', (raw: unknown) => {
          if (!Schema.is(popupInternals)(raw)) return
          const { browserWindow: popup, parent, extensionId } = raw
          actionPopups.set(extensionId, popup)
          dismissExtensionPopupOnBlur(popup, parent)
          const fit = () => {
            if (popup.isDestroyed() || parent.isDestroyed()) return
            const area = parent.getContentBounds()
            const bounds = popup.getBounds()
            const width = Math.min(bounds.width, area.width - 16)
            const height = Math.min(bounds.height, area.height - 16)
            const next = {
              width,
              height,
              x: Math.max(area.x + 8, Math.min(bounds.x, area.x + area.width - width - 8)),
              y: Math.max(area.y + 8, Math.min(bounds.y, area.y + area.height - height - 8)),
            }
            if (
              Object.keys(next).some((key) => Reflect.get(next, key) !== Reflect.get(bounds, key))
            )
              popup.setBounds(next)
          }
          popup.setHasShadow(true)
          popup.on('show', fit)
          popup.on('resize', fit)
          parent.on('resize', fit)
          popup.once('closed', () => {
            if (actionPopups.get(extensionId) === popup) actionPopups.delete(extensionId)
            parent.off('resize', fit)
          })
        })
        for (const type of ['frame', 'service-worker'] as const)
          browserSession.registerPreloadScript({
            id: `dovo-browser-alias-${type}`,
            type,
            filePath: alias,
          })
        const permissions = browserPermissions(profileId)
        const helperPrompts = new Map<string, Promise<boolean>>()
        const native = attachNativeMessaging(extensions, {
          session: browserSession,
          enabled,
          allow: async (extension, host, executable) => {
            const key = `${extension.id}:${host}:${executable}`
            if (permissions.helper(key)) return true
            const waiting = helperPrompts.get(key)
            if (waiting) return waiting
            const review = (async () => {
              const options: Electron.MessageBoxOptions = {
                type: 'warning',
                title: 'Connect desktop application',
                message: `Allow “${extension.name}” to connect to a desktop app?`,
                detail: `Desktop helper: ${host}\nExecutable: ${executable}\nBrowser profile: ${profileName(profileId)}\n\nConnect remembers this approval for this browser profile. The extension can exchange data with this installed application. Your desktop app may also ask you to trust Dovo Studio.`,
                buttons: ['Connect', 'Cancel'],
                defaultId: 1,
                cancelId: 1,
                noLink: true,
              }
              const parent = tabs.window(profileId)
              const { response } = await (parent
                ? dialog.showMessageBox(parent, options)
                : dialog.showMessageBox(options))
              if (
                response !== 0 ||
                !enabled() ||
                browserSession.extensions.getExtension(extension.id)?.path !== extension.path
              )
                return false
              permissions.allowHelper(key)
              return true
            })()
            helperPrompts.set(key, review)
            try {
              return await review
            } finally {
              helperPrompts.delete(key)
            }
          },
        })
        const browserAPIs = attachExtensionBrowserAPIs(extensions, {
          session: browserSession,
          profileId,
          window: () => tabs.window(profileId),
          host: tabs,
        })
        assignTabDetails = browserAPIs.assignTabDetails
        const profile: Profile = {
          grants,
          native,
          browserAPIs,
          id: profileId,
          session: browserSession,
          extensions,
          actionPopups,
          registry,
          errors: new Map(),
          queue: Promise.resolve(),
        }
        if (enabled() && !disposed)
          for (const record of registry.extensions) if (record.enabled) await load(profile, record)
        ready.set(profileId, profile)
        scheduleUpdates()
        return profile
      })()
      profiles.set(profileId, pending)
      pending.catch(() => {
        if (profiles.get(profileId) === pending) profiles.delete(profileId)
      })
    }
    return pending
  }
  /** Every profile that finished or is still opening; failed opens are skipped. */
  const opened = async () =>
    (await Promise.all([...profiles.values()].map((p) => p.catch(() => undefined)))).filter(
      (profile) => profile !== undefined,
    )
  const unloadAll = (profile: Profile) => {
    for (const extension of profile.session.extensions.getAllExtensions())
      unload(profile, extension.id)
    profile.errors.clear()
  }
  /** Serialize changes per profile so installs, removals and toggles never interleave. */
  const change = async <T>(profile: Profile, work: () => Promise<T>) => {
    const next = profile.queue.then(work, work)
    profile.queue = next.catch(() => undefined)
    return next
  }
  const describe = async (profile: Profile, record: Installed): Promise<BrowserExtension> => {
    const directory = installed(profile.id, record.directory)
    const loaded = profile.session.extensions.getExtension(record.id)
    const manifest = await readManifest(directory).catch(() => undefined)
    const action: unknown = manifest?.action
    const actionField = (name: string): unknown =>
      action && typeof action === 'object' ? Reflect.get(action, name) : undefined
    const defaultTitle = actionField('default_title')
    const defaultPopup = actionField('default_popup')
    const icon = manifest && (await readIcon(directory, manifest).catch(() => undefined))
    const title = typeof defaultTitle === 'string' ? defaultTitle : undefined
    const name = loaded?.name ?? (typeof manifest?.name === 'string' ? manifest.name : record.id)
    const version =
      loaded?.version ?? (typeof manifest?.version === 'string' ? manifest.version : '')
    const error =
      profile.errors.get(record.id) ??
      (manifest ? undefined : 'The managed extension copy is missing or damaged.')
    return {
      id: record.id,
      name: name.slice(0, 200),
      version: version.slice(0, 50),
      enabled: record.enabled,
      ...(record.storeUpdates ? { storeUpdates: record.storeUpdates } : {}),
      pinned: !!record.pinned,
      loaded: !!loaded,
      ...(title ? { title: title.slice(0, 200) } : {}),
      ...(icon ? { icon } : {}),
      popup: typeof defaultPopup === 'string' && defaultPopup !== '',
      ...(loaded && manifest && extensionOptionsPage(record.id, manifest)
        ? { hasOptions: true }
        : {}),
      unsupportedPermissions: strings(manifest?.permissions)
        .filter((permission) => !SUPPORTED_PERMISSIONS.has(permission))
        .slice(0, 50),
      removedPermissions: record.removedPermissions,
      ...(error ? { error } : {}),
    }
  }
  const result = async (profile: Profile, installedId?: string) => ({
    extensions: await Promise.all(profile.registry.extensions.map((r) => describe(profile, r))),
    ...(installedId ? { installed: installedId } : {}),
    capabilities: CAPABILITIES,
  })
  const remove = async (profile: Profile, record: Installed) => {
    await saveRegistry(
      profile,
      withRecords(profile.registry.extensions.filter((r) => r !== record)),
    )
    browserPermissions(profile.id).revokeHelpers(record.id)
    unload(profile, record.id)
    profile.errors.delete(record.id)
    await rm(installed(profile.id, record.directory), { recursive: true, force: true })
  }
  const toggle = async (profile: Profile, record: Installed, on: boolean) => {
    const next = { ...record, enabled: on }
    await saveRegistry(
      profile,
      withRecords(profile.registry.extensions.map((r) => (r === record ? next : r))),
    )
    if (!on) {
      unload(profile, record.id)
      profile.errors.delete(record.id)
    } else if (!profile.session.extensions.getExtension(record.id)) await load(profile, next)
  }
  /**
   * `chrome.permissions.request` from a running extension. The library refuses undeclared
   * permissions but records any origin, so origins must fit inside declared web match patterns too. Nothing
   * is granted without the user's answer to a prompt naming the extension and profile.
   */
  const requestPermissions = async (
    profileId: string,
    extension: Electron.Extension,
    request: unknown,
  ) => {
    if (!enabled() || !request || typeof request !== 'object') return false
    const field = (key: string) => {
      const value: unknown = Reflect.get(request, key)
      if (value === undefined) return []
      if (!Array.isArray(value) || value.length > 50) return undefined
      const values = strings(value)
      return values.length === value.length && values.every((v) => v.length <= 500)
        ? values
        : undefined
    }
    const permissions = field('permissions')
    const origins = field('origins')
    if (!permissions || !origins || (!permissions.length && !origins.length)) return false
    const manifest: unknown = extension.manifest
    const declared = (key: string) =>
      manifest && typeof manifest === 'object' ? strings(Reflect.get(manifest, key)) : []
    const declaredPermissions = [...declared('permissions'), ...declared('optional_permissions')]
    const declaredOrigins = [
      ...declared('host_permissions'),
      ...declared('optional_host_permissions'),
    ]
    if (!permissions.every((p) => declaredPermissions.includes(p))) return false
    if (
      !origins.every(
        (o) => MATCH_PATTERN.test(o) && declaredOrigins.some((grant) => webOriginCovered(grant, o)),
      )
    )
      return false
    const name = (extension.name || extension.id).slice(0, 100)
    const detail = [
      ...(permissions.length ? [`Permissions: ${permissions.join(', ')}`] : []),
      ...(origins.length ? [`Site access: ${origins.join(', ')}`] : []),
      `This only applies to the browser profile “${profileName(profileId)}”.`,
    ].join('\n\n')
    const options: Electron.MessageBoxOptions = {
      type: 'warning',
      title: 'Extension permission request',
      message: `Allow “${name}” more access in browser profile “${profileName(profileId)}”?`,
      detail: detail.slice(0, 4000),
      buttons: ['Allow', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    }
    const parent = tabs.window(profileId)
    const { response } = await (parent
      ? dialog.showMessageBox(parent, options)
      : dialog.showMessageBox(options))
    // The prompt can stay open while Browser is turned off or the extension is removed.
    return (
      response === 0 &&
      enabled() &&
      !!ready.get(profileId)?.session.extensions.getExtension(extension.id)
    )
  }
  /** Nothing from the copy runs until the user accepts what it can access. */
  const review = async (
    window: BrowserWindow,
    directory: string,
    manifest: { [key: string]: unknown },
    changes?: string[],
  ) => {
    const permissions = strings(manifest.permissions)
    const optional = strings(manifest.optional_permissions)
    const scripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : []
    const sites = [
      ...new Set([
        ...strings(manifest.host_permissions),
        ...strings(manifest.optional_host_permissions),
        ...scripts.flatMap((script: unknown) =>
          script && typeof script === 'object' && 'matches' in script
            ? strings(script.matches)
            : [],
        ),
      ]),
    ]
    const unsupported = permissions.filter((p) => !SUPPORTED_PERMISSIONS.has(p))
    const list = (values: string[]) =>
      values.length > 20
        ? `${values.slice(0, 20).join(', ')} and ${values.length - 20} more`
        : values.join(', ')
    const detail = [
      ...(changes ? [`Changed access:\n${changes.join('\n')}`] : []),
      `Permissions: ${list(permissions) || 'none'}`,
      ...(optional.length ? [`Optional permissions: ${list(optional)}`] : []),
      `Site access: ${list(sites) || 'none'}`,
      ...(unsupported.length ? [`Not available in Dovo: ${list(unsupported)}`] : []),
      ...([permissions, optional].some((list) => list.includes('nativeMessaging'))
        ? [
            'Desktop app access: can connect to installed Chrome native helpers after you approve the connection.',
          ]
        : []),
      'It runs only in this browser profile and can read and change the pages it can access there.',
    ].join('\n\n')
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning',
      title: 'Review browser extension',
      message: changes
        ? `Update “${(await displayName(directory, manifest)).slice(0, 100)}” and allow the changed access?`
        : `Add “${(await displayName(directory, manifest)).slice(0, 100)}” to this browser profile?`,
      detail: detail.slice(0, 4000),
      buttons: [changes ? 'Update extension' : 'Add extension', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    })
    return response === 0
  }
  const installFolder = async (
    profile: Profile,
    source: string,
    options: {
      reviewWindow?: BrowserWindow
      storeId?: string
      signal?: AbortSignal
      beforeReplace?: () => Promise<boolean>
    },
  ) => {
    const { reviewWindow, storeId, signal } = options
    const requireActive = () => {
      signal?.throwIfAborted()
      if (disposed) throw new Error('Browser extensions have stopped.')
      requireEnabled()
    }
    requireActive()
    const directory = randomUUID()
    const staging = join(profileRoot(profile.id), 'installed', `.${directory}.staging`)
    const target = installed(profile.id, directory)
    let committed = false
    try {
      await copyTree(source, staging, { entries: 0, bytes: 0 })
      const copy = await readManifest(staging)
      if (copy.manifest_version !== 3) throw new Error('Dovo supports Manifest V3 extensions only.')
      const removedPermissions: string[] = []
      if (storeId) extensionVersion(copy.version)
      if (reviewWindow && !(await review(reviewWindow, staging, copy))) return
      // Browser can be turned off while the folder picker or review is open.
      requireActive()
      await rename(staging, target)
      // A manifest key keeps one identity across installs: replace that copy, keeping its storage.
      const key = copy.key
      const previous =
        typeof key === 'string'
          ? profile.registry.extensions.find((r) => r.id === keyId(key))
          : undefined
      const activate = previous?.enabled ?? true
      if (storeId && previous?.storeUpdates) {
        // An explicit reinstall can repair a missing or damaged managed copy.
        const current =
          profile.session.extensions.getExtension(previous.id)?.version ??
          (await readManifest(installed(profile.id, previous.directory))
            .then((manifest) => extensionVersion(manifest.version))
            .catch((error: unknown) => {
              if (!reviewWindow) throw error
              return undefined
            }))
        if (current && compareExtensionVersions(copy.version, current) < 0)
          throw new Error('The Store returned an older version of this extension.')
      }
      if (options.beforeReplace && !(await options.beforeReplace())) return
      requireActive()
      if (previous) unload(profile, previous.id)
      let id = previous?.id
      let loaded: Electron.Extension | undefined
      try {
        if (activate) {
          try {
            loaded = await profile.session.extensions.loadExtension(target)
          } catch (error) {
            throw new Error(
              `This extension could not be loaded: ${error instanceof Error ? error.message.slice(0, 300) : 'unknown error'}`,
            )
          }
          id = loaded.id
        }
        requireActive()
        if (!id || (storeId && id !== storeId) || (previous && previous.id !== id))
          throw new Error('The managed extension copy changed its identity.')
        if (!previous && profile.registry.extensions.some((record) => record.id === id))
          throw new Error('This extension is already installed in this browser profile.')
        await saveRegistry(
          profile,
          withRecords([
            ...profile.registry.extensions.filter((r) => r !== previous),
            {
              id,
              directory,
              enabled: activate,
              removedPermissions,
              pinned: previous?.pinned,
              ...(storeId
                ? {
                    storeUpdates: {
                      automatic: previous?.storeUpdates?.automatic ?? true,
                      checkedAt: Date.now(),
                    },
                  }
                : {}),
            },
          ]),
        )
      } catch (error) {
        if (loaded) unload(profile, loaded.id)
        if (previous?.enabled && enabled() && !disposed) await load(profile, previous)
        throw error
      }
      committed = true
      if (previous)
        await rm(installed(profile.id, previous.directory), { recursive: true, force: true })
      return id
    } finally {
      await rm(staging, { recursive: true, force: true })
      if (!committed) await rm(target, { recursive: true, force: true })
    }
  }

  const install = async (profile: Profile, window: BrowserWindow, storeUrl?: string) => {
    requireEnabled()
    if (storeUrl === undefined) {
      const choice = await dialog.showOpenDialog(window, {
        title: 'Add an unpacked browser extension',
        buttonLabel: 'Choose folder',
        properties: ['openDirectory'],
      })
      if (choice.canceled || !choice.filePaths[0]) return
      return installFolder(profile, choice.filePaths[0], { reviewWindow: window })
    }
    const id = chromeStoreId(storeUrl)
    const bytes = await downloadStoreExtension(id, process.versions.chrome)
    return withStorePackage(id, bytes, (source) =>
      installFolder(profile, source, { reviewWindow: window, storeId: id }),
    )
  }

  async function withStorePackage<T>(
    id: string,
    bytes: Buffer,
    use: (source: string) => Promise<T>,
  ) {
    const source = await mkdtemp(join(tmpdir(), 'dovo-web-store-'))
    try {
      const key = await unpackStoreExtension(bytes, id, source)
      const manifest = await readManifest(source)
      // Packed IDs come from the verified developer key, not the temporary extraction path.
      manifest.key = key
      await writeFile(join(source, 'manifest.json'), JSON.stringify(manifest, null, 2))
      return await use(source)
    } finally {
      await rm(source, { recursive: true, force: true })
    }
  }

  async function saveUpdateState(
    profile: Profile,
    current: Installed,
    state: NonNullable<Installed['storeUpdates']>,
  ) {
    await saveRegistry(
      profile,
      withRecords(
        profile.registry.extensions.map((record) =>
          record === current ? { ...current, storeUpdates: state } : record,
        ),
      ),
    )
  }

  function inUse(profile: Profile, id: string) {
    if (
      profile.actionPopups.has(id) ||
      profile.native.connected(id) ||
      profile.browserAPIs.signingIn(id)
    )
      return true
    return webContents
      .getAllWebContents()
      .some(
        (contents) =>
          !contents.isDestroyed() &&
          contents.session === profile.session &&
          ['window', 'browserView', 'webview'].includes(contents.getType()) &&
          contents.getURL().startsWith(`chrome-extension://${id}/`),
      )
  }

  async function checkUpdate(profile: Profile, record: Installed, window?: BrowserWindow) {
    if (!record.storeUpdates)
      throw new Error('Only verified Chrome Web Store installs can check for updates.')
    if (!record.enabled) throw new Error('Enable this extension before checking for updates.')
    const signal = updateController.signal
    // A user can remove, disable, replace or opt out while the network request runs.
    const currentRecord = () => {
      const current = profile.registry.extensions.find((r) => r.id === record.id)
      if (
        !disposed &&
        !signal.aborted &&
        enabled() &&
        current?.directory === record.directory &&
        current.enabled &&
        current.storeUpdates &&
        (window || current.storeUpdates.automatic)
      )
        return current
    }
    const remember = async (error?: string) => {
      await change(profile, async () => {
        const current = currentRecord()
        if (current?.storeUpdates)
          await saveUpdateState(profile, current, {
            ...current.storeUpdates,
            checkedAt: Date.now(),
            // A manual probe uses the installed version. A background probe can
            // instead ask for something newer than the release awaiting review.
            pendingVersion: window && !error ? undefined : current.storeUpdates.pendingVersion,
            error,
          })
      })
    }
    try {
      const previous = await readManifest(installed(profile.id, record.directory))
      const version = extensionVersion(previous.version)
      const requestedVersion = (!window && record.storeUpdates.pendingVersion) || version
      const bytes = await downloadStoreExtension(
        record.id,
        process.versions.chrome,
        requestedVersion,
        signal,
      )
      if (!bytes) {
        await remember()
        return
      }
      if (!currentRecord()) return
      await withStorePackage(record.id, bytes, async (source) => {
        const next = await readManifest(source)
        if (next.manifest_version !== 3)
          throw new Error('Dovo supports Manifest V3 extensions only.')
        if (compareExtensionVersions(next.version, requestedVersion) <= 0) {
          await remember()
          return
        }
        const changes = changedExtensionAccess(previous, next)
        await change(profile, async () => {
          const current = currentRecord()
          const settings = current?.storeUpdates
          if (!current || !settings) return
          await installFolder(profile, source, {
            storeId: record.id,
            signal,
            beforeReplace: async () => {
              // Read live grants after staging, immediately before unloading. An
              // extension may request or revoke access while the package downloads.
              const runtimeChanges = () =>
                changedRuntimeGrants(previous, next, profile.grants(record.id))
              const effective = runtimeChanges()
              const reviewChanges = [...changes, ...effective]
              if (
                reviewChanges.length &&
                (!window ||
                  !(await review(window, source, next, reviewChanges)) ||
                  JSON.stringify(runtimeChanges()) !== JSON.stringify(effective))
              ) {
                if (currentRecord())
                  await saveUpdateState(profile, current, {
                    automatic: settings.automatic,
                    checkedAt: Date.now(),
                    pendingVersion: extensionVersion(next.version),
                  })
                return false
              }
              return !!currentRecord() && (!!window || !inUse(profile, record.id))
            },
          })
        })
      })
    } catch (error) {
      if (signal.aborted || disposed) return
      await remember(
        error instanceof Error ? error.message.slice(0, 500) : 'The extension update failed.',
      )
    }
  }

  function scheduleUpdates(delay = 60_000) {
    if (
      disposed ||
      sweeping ||
      updateTimer ||
      !enabled() ||
      ![...ready.values()].some((p) =>
        p.registry.extensions.some((r) => r.enabled && r.storeUpdates?.automatic),
      )
    )
      return
    updateTimer = setTimeout(() => {
      updateTimer = undefined
      void sweepUpdates().catch((error) =>
        console.error('Browser extension update check failed.', error),
      )
    }, delay)
    updateTimer.unref()
  }

  async function sweepUpdates() {
    sweeping = true
    const signal = updateController.signal
    try {
      for (const profile of ready.values()) {
        for (const id of profile.registry.extensions.map((record) => record.id)) {
          if (disposed || signal.aborted || !enabled()) return
          const record = profile.registry.extensions.find((item) => item.id === id)
          if (
            record?.enabled &&
            record.storeUpdates?.automatic &&
            Date.now() - (record.storeUpdates.checkedAt ?? 0) >= UPDATE_INTERVAL &&
            !inUse(profile, record.id)
          )
            await checkUpdate(profile, record).catch((error) =>
              console.error('Could not save the extension update status.', error),
            )
        }
      }
    } finally {
      sweeping = false
      scheduleUpdates(UPDATE_SWEEP_INTERVAL)
    }
  }

  function stopUpdates() {
    clearTimeout(updateTimer)
    updateTimer = undefined
    updateController.abort()
    updateController = new AbortController()
  }

  return {
    /** Load a profile's enabled extensions before its first shared-browser page. */
    prepare: async (profileId: string) => {
      if (!enabled() || isPrivateBrowserProfile(profileId)) return
      await open(profileId)
    },
    /**
     * Apply the saved Browser setting: while it is off no extension or background worker runs.
     * Each extension's own enabled flag stays saved for the next opt-in.
     */
    sync: async () => {
      const on = enabled()
      if (!on) stopUpdates()
      else scheduleUpdates()
      const profiles = await opened()
      // Stopping never waits behind a queued install or its open dialogs.
      if (!on) for (const profile of profiles) unloadAll(profile)
      if (on)
        for (const profile of profiles)
          await change(profile, async () => {
            if (!enabled()) return
            for (const record of profile.registry.extensions)
              if (record.enabled && !profile.session.extensions.getExtension(record.id))
                await load(profile, record)
          })
      return on
    },
    dispose: async () => {
      disposed = true
      stopUpdates()
      for (const profile of await opened()) {
        unloadAll(profile)
        profile.browserAPIs.dispose()
      }
    },
    /** Whether a URL is a page of an extension running in this profile. */
    ownsUrl: (profileId: string, url: string) => {
      const profile = ready.get(profileId)
      if (!profile) return false
      try {
        const parsed = new URL(url)
        return (
          parsed.protocol === 'chrome-extension:' &&
          EXTENSION.test(parsed.host) &&
          !!profile.session.extensions.getExtension(parsed.host)
        )
      } catch {
        return false
      }
    },
    addTab: (profileId: string, contents: Electron.WebContents, window: BaseWindow) => {
      if (!contents.isDestroyed()) {
        const profile = ready.get(profileId)
        profile?.extensions.addTab(contents, window)
        profile?.browserAPIs.attachTab(contents)
      }
    },
    selectTab: (profileId: string, contents: Electron.WebContents) => {
      if (!contents.isDestroyed()) {
        const profile = ready.get(profileId)
        profile?.browserAPIs.selectTab(contents)
        profile?.extensions.selectTab(contents)
      }
    },
    /** Omnibox keyword controller for wiring address-bar suggestions (undefined for private profiles). */
    omnibox: (profileId: string) =>
      isPrivateBrowserProfile(profileId) ? undefined : ready.get(profileId)?.browserAPIs.omnibox,
    /** Current tab groups in this profile (empty for private or unopened profiles). */
    tabGroups: (profileId: string) =>
      isPrivateBrowserProfile(profileId)
        ? []
        : (ready.get(profileId)?.browserAPIs.tabGroups() ?? []),
    /** Effective side-panel options for an extension in this profile. */
    sidePanelOptions: (profileId: string, extensionId: string, tabId?: number) =>
      isPrivateBrowserProfile(profileId)
        ? undefined
        : ready.get(profileId)?.browserAPIs.sidePanelOptions(extensionId, tabId),
    /** Call before closing; the library also forgets tabs whose contents are destroyed. */
    removeTab: (profileId: string, contents: Electron.WebContents) => {
      ready.get(profileId)?.browserAPIs.removeTab(contents)
      if (!contents.isDestroyed()) ready.get(profileId)?.extensions.removeTab(contents)
    },
    handle: async (
      window: BrowserWindow,
      raw: unknown,
    ): Promise<BrowserExtensionsResult | undefined> => {
      requireEnabled()
      const command = decode(browserExtensionCommandSchema, raw)
      const profile = await open(command.profileId)
      if (!('id' in command))
        return command.action === 'list'
          ? result(profile)
          : change(profile, async () =>
              result(
                profile,
                await install(
                  profile,
                  window,
                  command.action === 'installStore' ? command.url : undefined,
                ),
              ),
            )
      const record = profile.registry.extensions.find((r) => r.id === command.id)
      if (!record) throw new Error('This extension is not installed in this browser profile.')
      if (command.action === 'checkUpdate') {
        await checkUpdate(profile, record, window)
        return result(profile)
      }
      if (command.action === 'openOptions') {
        const manifest = await readManifest(installed(profile.id, record.directory))
        requireEnabled()
        if (window.isDestroyed() || !tabs.find(window, command.key, command.profileId))
          throw new Error('Open a page in this browser profile first.')
        const current = profile.registry.extensions.find((r) => r.id === record.id)
        const url = extensionOptionsPage(record.id, manifest)
        if (
          !url ||
          current?.directory !== record.directory ||
          !current.enabled ||
          !profile.session.extensions.getExtension(record.id)
        )
          throw new Error('This extension has no available settings page.')
        await tabs.create(profile.id, { url, active: true, windowId: window.id })
        return
      }
      if (command.action === 'open') {
        const contents = tabs.find(window, command.key, command.profileId)
        if (!contents) throw new Error('Open a page in this browser profile first.')
        if (!profile.session.extensions.getExtension(record.id))
          throw new Error('Enable this extension before opening it.')
        if (!profile.browserAPIs.isActionEnabled(record.id, contents.id)) return
        if (await profile.browserAPIs.openSidePanelOnActionClick(record.id, contents.id)) return
        const [width, height] = window.getContentSize()
        const zoom = studioContents(window).getZoomFactor()
        const anchor = {
          x: Math.round(command.anchor.x * zoom),
          y: Math.round(command.anchor.y * zoom),
          width: Math.max(1, Math.round(command.anchor.width * zoom)),
          height: Math.max(1, Math.round(command.anchor.height * zoom)),
        }
        if (anchor.x >= width || anchor.y >= height) throw new Error('Invalid toolbar position.')
        clickAction(profile.extensions, {
          eventType: 'click',
          extensionId: record.id,
          tabId: contents.id,
          anchorRect: anchor,
        })
        return
      }
      return change(profile, async () => {
        // Queued work runs later: Browser may be off now, and records may have been replaced.
        requireEnabled()
        const current = profile.registry.extensions.find((r) => r.id === command.id)
        if (!current) throw new Error('This extension is not installed in this browser profile.')
        if (command.action === 'pin' || command.action === 'unpin')
          await saveRegistry(
            profile,
            withRecords(
              profile.registry.extensions.map((item) =>
                item.id === current.id ? { ...item, pinned: command.action === 'pin' } : item,
              ),
            ),
          )
        else if (
          command.action === 'enableAutoUpdates' ||
          command.action === 'disableAutoUpdates'
        ) {
          if (!current.storeUpdates)
            throw new Error('Only verified Store installs support automatic updates.')
          await saveUpdateState(profile, current, {
            ...current.storeUpdates,
            automatic: command.action === 'enableAutoUpdates',
          })
        } else if (command.action === 'remove') await remove(profile, current)
        else await toggle(profile, current, command.action === 'enable')
        return result(profile)
      })
    },
  }
}
