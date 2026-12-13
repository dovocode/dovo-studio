import { app, clipboard, globalShortcut, safeStorage, shell } from 'electron'
import { randomUUID, createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { Schema } from 'effect'
import {
  clipboardExchangeSchema,
  clipboardResultSchema,
  createRuntimeClient,
  decode,
  desktopPaletteSettingsSchema,
  mutableArray,
  strictStruct,
  uuidSchema,
  type DesktopPaletteSettings,
  type PaletteRequest,
  type PaletteState,
  type PaletteTarget,
  type RuntimeRegistry,
} from '@dovo/protocol'
import { clipSchema, clipboardVault, deriveClipboardKey, type Clip } from './clipboard-vault.js'
import { clipboardSource, discoverApplications, launchApplication } from './palette-apps.js'

type Target = PaletteTarget | { prompt: string }
const day = 86400000
const storedSchema = strictStruct({
  settings: desktopPaletteSettingsSchema,
  locked: Schema.optional(clipboardExchangeSchema),
  local: mutableArray(strictStruct({ ...clipSchema.fields, id: uuidSchema, expires: Schema.Int })),
})
const defaults: DesktopPaletteSettings = {
  shortcut: '',
  historyShortcut: '',
  capture: false,
  days: 7,
  excluded: ['1password', 'bitwarden', 'keepass', 'keychain', 'lastpass', 'dashlane', 'passwords'],
  hidden: [],
  commands: [],
  appKeys: [],
}
export function allowedSource(source: string, excluded: string[]) {
  return (
    source !== '-' &&
    (!excluded.length ||
      (!!source &&
        !excluded.some((part) => source.toLowerCase().includes(part.trim().toLowerCase()))))
  )
}
export function webLink(value: string) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Use an HTTP or HTTPS link without credentials.')
  return url.href
}
export function bindings(settings: DesktopPaletteSettings) {
  const keys = new Map<string, string>()
  const add = (shortcut: string, id: string) => {
    if (!shortcut) return
    if (
      !/^(?:CommandOrControl\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9]|Space|F(?:[1-9]|1[0-9]|2[0-4]))$/.test(
        shortcut,
      ) ||
      !/^(CommandOrControl|Alt)\+/.test(shortcut)
    )
      throw new Error('Choose a shortcut with Command/Ctrl or Alt.')
    if (keys.has(shortcut)) throw new Error('Two actions use the same shortcut.')
    keys.set(shortcut, id)
  }
  add(settings.shortcut, 'search')
  add(settings.historyShortcut, 'history')
  for (const item of settings.commands) {
    if (item.kind === 'link') webLink(item.value)
    add(item.shortcut, item.id)
  }
  for (const item of settings.appKeys)
    if (!settings.hidden.includes(item.id)) add(item.shortcut, item.id)
  return keys
}
export class DesktopPalette {
  private settings = defaults
  private local: Clip[] = []
  private shared: Clip[] = []
  private apps: PaletteState['apps'] = []
  private scanned = 0
  private warning = ''
  private file = ''
  private keys = new Map<string, string>()
  private timer?: NodeJS.Timeout
  private checking = false
  private persistenceError = false
  private previous: string | undefined
  private generation = 0
  private locked?: typeof clipboardExchangeSchema.Type
  private sync?: {
    machine: string
    runtimeId: string
    vault: ReturnType<typeof clipboardVault>
    pending: Clip[]
    remove: string[]
    cursor?: string
    running: boolean
    status: string
  }
  private targets = new Map<string, string>()
  constructor(
    private readonly show: (target: Target) => void,
    private readonly registry: () => RuntimeRegistry,
  ) {}
  start() {
    if (
      safeStorage.isEncryptionAvailable() &&
      (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
    ) {
      this.file = join(app.getPath('userData'), 'desktop-palette.bin')
      if (existsSync(this.file)) {
        try {
          const saved = decode(
            storedSchema,
            JSON.parse(safeStorage.decryptString(readFileSync(this.file))),
          )
          this.settings = saved.settings
          this.local = saved.local
          this.locked = saved.locked
          this.prune()
          this.register(this.settings)
        } catch (error) {
          this.warning =
            error instanceof Error ? error.message : 'Cannot load launcher preferences.'
        }
      }
    } else
      this.warning = 'No secure key store. History and settings are temporary for this session.'
    this.schedule()
  }
  private save() {
    if (!this.file) return
    try {
      const sync = this.sync
      const locked =
        sync && (sync.pending.length || sync.remove.length)
          ? {
              vault: sync.vault.vault,
              add: sync.pending.map(sync.vault.seal),
              remove: sync.remove,
            }
          : this.locked
      const data = safeStorage.encryptString(
        JSON.stringify({ settings: this.settings, local: this.local, locked }),
      )
      writeFileSync(this.file + '.new', data, { mode: 0o600 })
      renameSync(this.file + '.new', this.file)
      this.persistenceError = false
    } catch {
      this.persistenceError = true
    }
  }
  private schedule() {
    clearInterval(this.timer)
    if (!this.settings.capture && !this.sync && !this.local.length && !this.locked) return
    let last = 0
    this.timer = setInterval(
      () => {
        if (this.settings.capture) void this.capture()
        if (Date.now() - last >= 15000) {
          last = Date.now()
          this.prune()
          void this.exchange()
        }
      },
      this.settings.capture ? 650 : 15000,
    )
    this.timer.unref()
  }
  setTargets(list: { id: string; runtimeId: string }[]) {
    this.targets = new Map(list.map((t) => [t.id, t.runtimeId]))
  }
  private register(settings: DesktopPaletteSettings) {
    const next = bindings(settings)
    const added: string[] = []
    try {
      for (const shortcut of next.keys()) {
        if (this.keys.has(shortcut)) continue
        if (
          !globalShortcut.register(shortcut, () => {
            const id = this.keys.get(shortcut)
            if (id === 'search' || id === 'history') this.show(id)
            else if (id) void this.run(id).catch(() => this.show('settings'))
          })
        )
          throw new Error('Shortcut unavailable: ' + shortcut)
        added.push(shortcut)
      }
    } catch (error) {
      for (const key of added) globalShortcut.unregister(key)
      throw error
    }
    for (const key of this.keys.keys()) if (!next.has(key)) globalShortcut.unregister(key)
    this.keys = next
  }
  private prune() {
    const now = Date.now()
    const keep = (clip: Clip) => clip.expires > now && clip.created + this.settings.days * day > now
    const local = this.local.filter(keep)
    if (local.length !== this.local.length) {
      this.local = local
      this.save()
    }
    this.shared = this.shared.filter(keep)
    if (this.sync) {
      const pending = this.sync.pending.filter(keep)
      if (pending.length !== this.sync.pending.length) {
        this.sync.pending = pending
        this.save()
      }
    }
    if (this.locked) {
      const add = this.locked.add.filter((c) => c.expires > now)
      if (add.length !== this.locked.add.length) {
        this.locked = add.length || this.locked.remove.length ? { ...this.locked, add } : undefined
        this.save()
      }
    }
  }
  private async capture() {
    if (this.checking) return
    this.checking = true
    const generation = this.generation
    try {
      const text = await clipboard.readText()
      if (generation !== this.generation) return
      const hash = createHash('sha256').update(text).digest('hex')
      const previous = this.previous
      this.previous = hash
      if (
        !previous ||
        hash === previous ||
        !text.trim() ||
        text.length > 8000 ||
        JSON.stringify(text).length > 30000
      )
        return
      const source = await clipboardSource()
      if (
        !allowedSource(source, this.settings.excluded) ||
        text !== (await clipboard.readText()) ||
        generation !== this.generation
      )
        return
      const created = Date.now()
      const clip = {
        text,
        id: randomUUID(),
        source: source.slice(0, 256) || 'Unknown',
        created,
        expires: created + this.settings.days * day,
      }
      if (this.sync) {
        this.sync.pending = [...this.sync.pending, clip].slice(-100)
        this.save()
        void this.exchange()
      } else {
        this.local = [clip, ...this.local.filter((c) => c.text !== text)].slice(0, 100)
        this.save()
      }
    } catch {
      this.warning = 'Could not read or save clipboard history.'
    } finally {
      this.checking = false
    }
  }
  private async exchange() {
    const sync = this.sync
    if (!sync || sync.running) return
    const profile = this.registry().profiles.find((p) => p.id === sync.machine)
    if (
      !profile ||
      (profile.connection.runtimeId && profile.connection.runtimeId !== sync.runtimeId) ||
      this.targets.get(sync.machine) !== sync.runtimeId
    ) {
      sync.status = 'Waiting for the paired computer with clipboard support.'
      return
    }
    sync.running = true
    const pending = sync.pending
    const remove = sync.remove.slice(0, 200)
    try {
      const result = await createRuntimeClient(profile.connection).request(
        '/api/desktop/clipboard',
        {
          vault: sync.vault.vault,
          cursor: sync.cursor,
          add: pending.map(sync.vault.seal),
          remove,
        },
        clipboardResultSchema,
        { timeoutMs: 10000 },
      )
      if (sync !== this.sync) return
      if (result.entries) this.shared = result.entries.map(sync.vault.open)
      sync.cursor = result.cursor
      sync.pending = sync.pending.filter((c) => !pending.includes(c))
      sync.remove = sync.remove.filter((id) => !remove.includes(id))
      if (pending.length || remove.length) this.save()
      this.prune()
      sync.status = 'Connected · ' + profile.name + ' · Vault ' + sync.vault.vault.slice(0, 8)
    } catch {
      sync.status = 'Sync unavailable. Check the computer and passphrase. Retrying.'
    } finally {
      sync.running = false
    }
  }
  private async scan() {
    if (this.scanned && Date.now() - this.scanned < 60000) return
    this.apps = await discoverApplications()
    this.scanned = Date.now()
  }
  private async run(id: string) {
    const item = this.settings.commands.find((c) => c.id === id)
    if (item?.kind === 'link') return shell.openExternal(webLink(item.value))
    if (item?.kind === 'prompt') {
      this.show({ prompt: item.value })
      return
    }
    await this.scan()
    if (this.settings.hidden.includes(id) || !this.apps.some((a) => a.id === id))
      throw new Error('App unavailable or hidden.')
    await launchApplication(id)
  }
  private history() {
    const sync = this.sync
    const removed = new Set(sync?.remove)
    return [...this.local, ...this.shared, ...(sync?.pending ?? [])]
      .filter((c) => !removed.has(c.id) && allowedSource(c.source, this.settings.excluded))
      .sort((a, b) => b.created - a.created)
      .map((c) => ({ ...c, shared: !this.local.includes(c) }))
  }
  async request(input: PaletteRequest): Promise<PaletteState> {
    await this.scan()
    this.prune()
    switch (input.action) {
      case 'save': {
        const next = input.settings
        this.register(next)
        this.generation++
        if (this.settings.capture !== next.capture) this.previous = undefined
        this.settings = next
        this.prune()
        this.save()
        this.schedule()
        if (this.settings.capture && this.previous === undefined) await this.capture()
        break
      }
      case 'sync': {
        if (!input.machine) {
          this.sync = undefined
        } else {
          if (this.sync) throw new Error('Stop sync before choosing another computer.')
          const runtimeId = this.targets.get(input.machine)
          if (!runtimeId) throw new Error('Choose a supported paired computer.')
          const key = await deriveClipboardKey(input.passphrase, runtimeId)
          const vault = clipboardVault(key)
          if (this.locked && this.locked.vault !== vault.vault)
            throw new Error(
              'Unlock the original computer and passphrase to finish pending transfers, or clear history.',
            )
          this.sync = {
            machine: input.machine,
            runtimeId,
            vault,
            pending: this.locked?.add.map(vault.open) ?? [],
            remove: this.locked?.remove ?? [],
            running: false,
            status: 'Connecting…',
          }
        }
        this.locked = undefined
        this.save()
        this.shared = []
        this.generation++
        this.previous = undefined
        this.schedule()
        if (this.settings.capture) await this.capture()
        await this.exchange()
        break
      }
      case 'copy': {
        const clip = this.history().find((c) => c.id === input.id)
        if (!clip) throw new Error('Clipboard item expired.')
        this.generation++
        this.previous = createHash('sha256').update(clip.text).digest('hex')
        await clipboard.writeText(clip.text)
        break
      }
      case 'clear':
      case 'forget': {
        this.generation++
        if (input.action === 'clear') this.locked = undefined
        const drop = (c: Clip) => input.action === 'clear' || input.id === c.id
        this.local = this.local.filter((c) => !drop(c))
        if (this.sync) {
          const sync = this.sync
          const ids = [...this.shared, ...sync.pending].filter(drop).map((c) => c.id)
          sync.remove = [...new Set([...sync.remove, ...ids])]
          sync.pending = sync.pending.filter((c) => !drop(c))
          this.shared = this.shared.filter((c) => !drop(c))
          this.save()
          await this.exchange()
        }
        this.save()
        break
      }
      case 'run':
        await this.run(input.id)
        break
    }
    return {
      settings: this.settings,
      apps: this.apps,
      history: this.history(),
      machines: this.registry()
        .profiles.filter((p) => this.targets.has(p.id))
        .map(({ id, name }) => ({ id, name })),
      canClear: !!(
        this.local.length ||
        this.shared.length ||
        this.sync?.pending.length ||
        this.locked
      ),
      syncId: this.sync?.machine ?? '',
      status: [
        this.warning,
        this.persistenceError ? 'Could not save changes to encrypted storage.' : '',
        this.locked ? 'Unlock clipboard sync to resume pending transfers.' : '',
        this.sync?.status,
        this.sync && (this.sync.pending.length || this.sync.remove.length)
          ? 'Changes pending.'
          : '',
      ]
        .filter(Boolean)
        .join(' '),
    }
  }
  dispose() {
    this.generation++
    clearInterval(this.timer)
    this.sync = undefined
    for (const key of this.keys.keys()) globalShortcut.unregister(key)
  }
}
