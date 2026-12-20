import { LauncherClipsStore } from './launcher-clips.js'
import {
  choicesSchema,
  normalizedQuery,
  recentChoices,
  predictions,
  type Choices,
} from './launcher-learning.js'
import { app, clipboard, globalShortcut, safeStorage, shell } from 'electron'
import { randomUUID, createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { Schema } from 'effect'
import {
  launcherVariables,
  clipboardExchangeSchema,
  clipboardResultSchema,
  createRuntimeClient,
  decode,
  desktopPaletteSettingsSchema,
  deviceSyncKeySchema,
  mutableArray,
  strictStruct,
  uuidSchema,
  type DesktopPaletteSettings,
  type PaletteRequest,
  type PaletteState,
  type LauncherTarget,
  type RuntimeRegistry,
} from '@dovo/protocol'
import { clipSchema, clipboardVault, deriveClipboardKey, type Clip } from './clipboard-vault.js'
import { clipboardSource, discoverApplications, launchApplication } from './palette-apps.js'

const day = 86400000
const storedSchema = strictStruct({
  settings: desktopPaletteSettingsSchema,
  choices: Schema.optional(choicesSchema),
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
export function sensitiveCopy(text: string) {
  return /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-(?:proj-)?)[a-zA-Z0-9_-]{16,}|\bBearer\s+[A-Za-z0-9._~-]{12,}|\b(?:password|passwd|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*\S+|^eyJ[\w-]+\.[\w-]+\.[\w-]+$/i.test(
    text.trim(),
  )
}
export function allowedSource(source: string, excluded: string[]) {
  if (source === '-') return false
  if (!source || !excluded.length) return true
  const lower = source.toLowerCase()
  return !excluded.some((part) => {
    const token = part.trim().toLowerCase()
    return !!token && lower.includes(token)
  })
}
export function webLink(value: string) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Use an HTTP or HTTPS link without credentials.')
  if (
    value.includes('{query}') &&
    (value.split('{query}').length !== 2 || !/[?&][^&=?#]+=\{query\}(?:&|$)/.test(url.search))
  )
    throw new Error('Use {query} once as a query parameter, for example ?q={query}.')
  return url.href
}
const functionKey = /^F(?:[1-9]|1[0-9]|2[0-4])$/
export function bindings(settings: DesktopPaletteSettings) {
  const keys = new Map<string, string>()
  const add = (shortcut: string, id: string) => {
    if (!shortcut) return
    if (
      !/^(?:CommandOrControl\+)?(?:Control\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9]|Space|F(?:[1-9]|1[0-9]|2[0-4]))$/.test(
        shortcut,
      ) ||
      (!functionKey.test(shortcut) && !/^(CommandOrControl|Control|Alt)\+/.test(shortcut))
    )
      throw new Error('Choose a function key or a shortcut with Command/Ctrl or Alt.')
    if (keys.has(shortcut)) throw new Error('Two actions use the same shortcut.')
    keys.set(shortcut, id)
  }
  add(settings.shortcut, 'search')
  add(settings.historyShortcut, 'history')
  add(settings.aiShortcut ?? '', 'ai')
  add(settings.selectionShortcut ?? '', 'selection')
  add(settings.dictationShortcut ?? '', 'dictation')
  for (const item of settings.commands) {
    if (item.workflow && item.kind !== 'ai')
      throw new Error('Only Quick AI commands support follow-ups.')
    if (item.kind === 'link') webLink(item.value)
    add(item.shortcut, item.id)
  }
  for (const item of settings.appKeys)
    if (!settings.hidden.includes(item.id)) add(item.shortcut, item.id)
  return keys
}
function clipboardFingerprint(text: string): string {
  if (text.length > 8000) {
    return `oversize:${text.length}:${createHash('sha256')
      .update(text.slice(0, 256))
      .update('\0')
      .update(text.slice(-256))
      .digest('hex')}`
  }
  return createHash('sha256').update(text).digest('hex')
}

export class DesktopPalette {
  private settings = defaults
  private choices: Choices = []
  private source = ''
  get contextEnabled() {
    return !!this.settings.appContext
  }
  setSource(app: string) {
    this.source =
      app && this.settings.appContext ? createHash('sha256').update(app).digest('hex') : ''
  }
  private local: Clip[] = []
  private shared: Clip[] = []
  private apps: PaletteState['apps'] = []
  private scanned = 0
  private scanning?: Promise<void>
  private started = false
  private disposed = false
  private warning = ''
  private file = ''
  private clips = new LauncherClipsStore()
  savedClips(input: unknown) {
    const result = this.clips.request(input, this.settings.days)
    this.schedule()
    return result
  }
  private keys = new Map<string, string>()
  private timer?: NodeJS.Timeout
  private idlePolls = 0
  private focusWakeAttached = false
  private lastMaintenanceAt = 0
  private choiceSaveTimer?: NodeJS.Timeout
  private checking = false
  private persistenceError = false
  private previous: string | undefined
  private generation = 0
  private locked?: typeof clipboardExchangeSchema.Type
  private sync?: {
    session: string
    machine: string
    runtimeId: string
    vault: ReturnType<typeof clipboardVault>
    pending: Clip[]
    remove: string[]
    cursor?: string
    running: boolean
    status: string
  }
  private targets = new Map<string, { runtimeId: string; autoSync: boolean }>()
  private autoConnecting = false
  constructor(
    private readonly show: (target: LauncherTarget) => void,
    private readonly registry: () => RuntimeRegistry,
  ) {}
  start() {
    if (this.started || this.disposed) return
    this.started = true
    if (
      safeStorage.isEncryptionAvailable() &&
      (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
    ) {
      this.file = join(app.getPath('userData'), 'desktop-palette.bin')
      this.clips = new LauncherClipsStore(this.file + '.clips')
      if (existsSync(this.file)) {
        try {
          const saved = decode(
            storedSchema,
            JSON.parse(safeStorage.decryptString(readFileSync(this.file))),
          )
          this.settings = saved.settings
          if (this.settings.learn) this.choices = saved.choices ?? []
          this.local = saved.local
          this.locked = saved.locked
          this.prune()
          this.register(this.settings, true)
        } catch (error) {
          this.warning =
            error instanceof Error ? error.message : 'Cannot load launcher preferences.'
        }
      }
    } else
      this.warning = 'No secure key store. History and settings are temporary for this session.'
    this.pruneClips()
    this.schedule()
    void this.scan()
  }
  private pruneClips() {
    try {
      this.clips.prune(this.settings.days)
    } catch {
      this.warning = 'Could not read saved clips. The vault was preserved.'
    }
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
        JSON.stringify({
          settings: this.settings,
          local: this.local,
          locked,
          choices: this.choices.length ? this.choices : undefined,
        }),
      )
      writeFileSync(this.file + '.new', data, { mode: 0o600 })
      renameSync(this.file + '.new', this.file)
      this.persistenceError = false
    } catch {
      this.persistenceError = true
    }
  }
  private schedule() {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    if (
      !this.settings.capture &&
      !this.sync &&
      !this.local.length &&
      !this.locked &&
      !this.clips.active
    )
      return
    if (this.settings.capture && !this.focusWakeAttached && typeof app.on === 'function') {
      this.focusWakeAttached = true
      const wake = () => {
        if (!this.settings.capture) return
        this.idlePolls = 0
        void this.capture()
        this.schedule()
      }
      app.on('browser-window-focus', wake)
      app.on('browser-window-blur', wake)
    }
    const nextDelay = !this.settings.capture
      ? 15_000
      : this.idlePolls < 10
        ? 650
        : this.idlePolls < 20
          ? 1500
          : 3000
    this.timer = setTimeout(() => {
      this.timer = undefined
      const now = Date.now()
      const task = this.settings.capture ? this.capture() : Promise.resolve()
      void task.finally(() => {
        if (now - this.lastMaintenanceAt >= 15_000) {
          this.lastMaintenanceAt = now
          this.prune()
          this.pruneClips()
          void this.exchange()
        }
        this.schedule()
      })
    }, nextDelay)
    this.timer.unref()
  }
  setTargets(list: { id: string; runtimeId: string; autoSync?: boolean }[]) {
    this.targets = new Map(
      list.map((t) => [t.id, { runtimeId: t.runtimeId, autoSync: t.autoSync === true }]),
    )
    const autoMachine = this.settings.autoSyncMachine
    if (
      autoMachine &&
      !this.sync &&
      !this.autoConnecting &&
      this.targets.get(autoMachine)?.autoSync
    ) {
      this.autoConnecting = true
      void this.request({ action: 'sync', machine: autoMachine, passphrase: '' })
        .catch(() => {})
        .finally(() => {
          this.autoConnecting = false
        })
    }
  }
  private register(settings: DesktopPaletteSettings, allowPartial = false) {
    const next = bindings(settings)
    const added: string[] = []
    const registered = new Map<string, string>()
    const unavailable: string[] = []
    try {
      for (const [shortcut, id] of next.entries()) {
        if (this.keys.has(shortcut)) {
          registered.set(shortcut, id)
          continue
        }
        if (
          !globalShortcut.register(shortcut, () => {
            const action = this.keys.get(shortcut)
            if (
              action === 'search' ||
              action === 'history' ||
              action === 'ai' ||
              action === 'dictation'
            )
              this.show(action)
            else if (action === 'selection') this.show({ ai: '', selection: true })
            else if (action) void this.run(action).catch(() => this.show('settings'))
          })
        ) {
          if (allowPartial) {
            unavailable.push(shortcut)
            continue
          }
          throw new Error('Shortcut unavailable: ' + shortcut)
        }
        added.push(shortcut)
        registered.set(shortcut, id)
      }
    } catch (error) {
      for (const key of added) globalShortcut.unregister(key)
      throw error
    }
    for (const key of this.keys.keys()) if (!registered.has(key)) globalShortcut.unregister(key)
    this.keys = registered
    if (unavailable.length) this.warning = 'Shortcut unavailable: ' + unavailable.join(', ')
    else if (this.warning.startsWith('Shortcut unavailable:')) this.warning = ''
  }
  private prune() {
    const now = Date.now()
    const remaining = recentChoices(this.choices, now)
    if (remaining.length !== this.choices.length) {
      this.choices = remaining
      this.save()
    }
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
      // Skip reading clipboard text when no plain-text format is present (e.g. large images/files).
      const readFormats = (clipboard as { availableFormats?: () => string[] }).availableFormats
      if (typeof readFormats === 'function') {
        const formats = readFormats.call(clipboard)
        if (
          formats.length > 0 &&
          !formats.some((f: string) => f.includes('text/plain') || f.includes('utf8'))
        ) {
          this.idlePolls++
          return
        }
      }
      const text = await clipboard.readText()
      if (generation !== this.generation) return
      // Size-first check avoids hashing or serializing giant clipboard blobs.
      if (text.length > 8000 || !text.trim()) {
        this.idlePolls++
        return
      }
      const hash = clipboardFingerprint(text)
      const previous = this.previous
      this.previous = hash
      if (
        !previous ||
        hash === previous ||
        (this.settings.skipSensitive !== false && sensitiveCopy(text)) ||
        JSON.stringify(text).length > 30000
      ) {
        this.idlePolls++
        return
      }
      this.idlePolls = 0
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
      if (this.sync && !this.settings.selectiveSync) {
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
      this.targets.get(sync.machine)?.runtimeId !== sync.runtimeId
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
  private scan(force = false): Promise<void> {
    if (!force && this.scanned && Date.now() - this.scanned < 300_000) return Promise.resolve()
    const run = (this.scanning ??= discoverApplications()
      .then((apps) => {
        if (this.disposed) return
        this.apps = apps
        this.scanned = Date.now()
      })
      .catch(() => {})
      .finally(() => {
        if (this.scanning === run) this.scanning = undefined
      }))
    // Once warm, return cached apps immediately and refresh in the background.
    if (!force && this.scanned > 0) return Promise.resolve()
    return run
  }
  async writeClipboard(text: string) {
    await this.copy(text)
  }
  private async copy(text: string) {
    this.generation++
    this.previous = clipboardFingerprint(text)
    await clipboard.writeText(text)
  }
  private async run(id: string) {
    const item = this.settings.commands.find((c) => c.id === id)
    if (item?.kind === 'link') {
      if (item.value.includes('{query}')) return this.show({ link: id })
      return shell.openExternal(webLink(item.value))
    }
    if (item && launcherVariables(item.value).length) return this.show({ template: item.id })
    if (item?.kind === 'snippet') return this.copy(item.value)
    if (item?.kind === 'ai')
      return this.show({ ai: item.value, ...(item.workflow ? { workflow: item.workflow } : {}) })
    if (item?.kind === 'prompt') {
      this.show({ prompt: item.value })
      return
    }
    await this.scan()
    if (!this.apps.some((a) => a.id === id)) await this.scan(true)
    if (this.settings.hidden.includes(id) || !this.apps.some((a) => a.id === id))
      throw new Error('App unavailable or hidden.')
    await launchApplication(id)
  }
  private history() {
    const sync = this.sync
    const removed = new Set(sync?.remove)
    const localSet = new Set(this.local)
    return [...this.local, ...this.shared, ...(sync?.pending ?? [])]
      .filter((c) => !removed.has(c.id) && allowedSource(c.source, this.settings.excluded))
      .sort((a, b) => b.created - a.created)
      .map((c) => ({ ...c, shared: !localSet.has(c) }))
  }
  private scheduleChoiceSave() {
    if (!this.file) return
    if (this.choiceSaveTimer) clearTimeout(this.choiceSaveTimer)
    this.choiceSaveTimer = setTimeout(() => {
      this.choiceSaveTimer = undefined
      if (!this.disposed) this.save()
    }, 450)
    this.choiceSaveTimer.unref?.()
  }
  private flushChoiceSave() {
    if (!this.choiceSaveTimer) return
    clearTimeout(this.choiceSaveTimer)
    this.choiceSaveTimer = undefined
    this.save()
  }
  async request(input: PaletteRequest): Promise<PaletteState> {
    if (input.action === 'read' || input.action === 'run') await this.scan()
    else void this.scan()
    this.prune()
    switch (input.action) {
      case 'choose': {
        if (
          this.settings.learn &&
          (this.apps.some((app) => app.id === input.id) ||
            this.settings.commands.some((c) => c.id === input.id) ||
            [
              'ai',
              'agents',
              'prompt',
              'history',
              'dictation',
              'compare',
              'related',
              'selection',
            ].includes(input.id))
        ) {
          const at = Date.now()
          this.choices = recentChoices(
            [
              ...this.choices,
              { id: input.id, source: this.source, at, query: normalizedQuery(input.query) },
            ],
            at,
          )
          this.scheduleChoiceSave()
        }
        break
      }
      case 'save': {
        const next = input.settings
        this.register(next)
        this.generation++
        if (this.settings.capture !== next.capture) this.previous = undefined
        if (!next.learn) this.choices = []
        else if (!next.appContext && this.settings.appContext)
          this.choices = this.choices.map((c) => ({ ...c, source: '' }))
        if (!next.appContext) this.source = ''
        this.settings = next
        this.pruneClips()
        this.prune()
        this.save()
        this.schedule()
        if (this.settings.capture && this.previous === undefined) await this.capture()
        break
      }
      case 'sync': {
        if (!input.machine) {
          this.sync = undefined
          if (this.settings.autoSyncMachine) {
            this.settings = { ...this.settings, autoSyncMachine: undefined }
          }
        } else {
          if (this.sync) throw new Error('Stop sync before choosing another computer.')
          const target = this.targets.get(input.machine)
          if (!target) throw new Error('Choose a supported paired computer.')
          let secret = input.passphrase
          let isAuto = false
          if (!secret.trim()) {
            if (!target.autoSync)
              throw new Error('This computer requires a manual sync passphrase.')
            const profile = this.registry().profiles.find((p) => p.id === input.machine)
            if (!profile) throw new Error('Paired computer unavailable.')
            const { key: syncKey } = await createRuntimeClient(profile.connection).request(
              '/api/device-sync-key',
              undefined,
              deviceSyncKeySchema,
              { method: 'GET' },
            )
            secret = 'dovo-auto-clipboard:' + syncKey
            isAuto = true
          }
          const key = await deriveClipboardKey(secret, target.runtimeId)
          const vault = clipboardVault(key)
          if (this.locked && this.locked.vault !== vault.vault)
            throw new Error(
              'Unlock the original computer and passphrase to finish pending transfers, or clear history.',
            )
          this.sync = {
            session: randomUUID(),
            machine: input.machine,
            runtimeId: target.runtimeId,
            vault,
            pending: this.locked?.add.map(vault.open) ?? [],
            remove: this.locked?.remove ?? [],
            running: false,
            status: 'Connecting…',
          }
          if (isAuto) {
            this.settings = { ...this.settings, autoSyncMachine: input.machine }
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
      case 'share': {
        const sync = this.sync
        if (!sync || sync.session !== input.session)
          throw new Error('Unlock the same clipboard vault and select the copies again.')
        const shared = new Set([...this.shared, ...sync.pending].map((c) => c.text))
        const copies = [...new Set(input.ids)].flatMap((id) => {
          const item = this.local.find((c) => c.id === id)
          if (
            !item ||
            !allowedSource(item.source, this.settings.excluded) ||
            (this.settings.skipSensitive !== false && sensitiveCopy(item.text))
          )
            throw new Error('A selected copy is no longer available for sharing.')
          if (shared.has(item.text)) return []
          return [
            {
              ...item,
              id: randomUUID(),
              expires: Math.min(item.expires, item.created + this.settings.days * day),
            },
          ]
        })
        if (sync.pending.length + copies.length > 100)
          throw new Error('Wait for pending transfers before sharing more copies.')
        sync.pending = [...sync.pending, ...copies]
        this.save()
        await this.exchange()
        break
      }
      case 'copy':
      case 'paste': {
        const clip = this.history().find((c) => c.id === input.id)
        if (!clip) throw new Error('Clipboard item expired.')
        await this.copy(clip.text)
        break
      }
      case 'clear':
      case 'forget': {
        this.generation++
        if (input.action === 'clear') {
          this.clips.clear()
          this.locked = undefined
        }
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
      case 'search': {
        const link = this.settings.commands.find((c) => c.id === input.id)
        if (link?.kind !== 'link' || !link.value.includes('{query}'))
          throw new Error('Search link unavailable.')
        const url = webLink(link.value).replace('{query}', encodeURIComponent(input.query.trim()))
        await shell.openExternal(url)
        break
      }
      case 'run':
        await this.run(input.id)
        break
    }
    return {
      settings: this.settings,
      predictions: predictions(this.choices, this.source, Date.now()),
      apps: this.apps,
      history: this.history(),
      machines: this.registry()
        .profiles.filter((p) => this.targets.has(p.id))
        .map(({ id, name }) => ({ id, name, autoSync: this.targets.get(id)?.autoSync })),
      canClear: !!(
        this.clips.active ||
        this.local.length ||
        this.shared.length ||
        this.sync?.pending.length ||
        this.locked
      ),
      syncSession: this.sync?.session,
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
  recentClipTexts(limit = 8): Array<{ text: string; label: string }> {
    const now = Date.now()
    const combined = [
      ...this.shared.map((clip) => ({
        text: clip.text,
        created: clip.created,
        expires: clip.expires,
        label: clip.source ? `Synced (${clip.source})` : 'Synced clip',
      })),
      ...this.local.map((clip) => ({
        text: clip.text,
        created: clip.created,
        expires: clip.expires,
        label: clip.source ? clip.source : 'Clipboard history',
      })),
    ]
      .filter((item) => item.expires > now && item.text.trim().length > 0)
      .sort((a, b) => b.created - a.created)
      .slice(0, limit)
    return combined.map(({ text, label }) => ({ text, label }))
  }
  dispose() {
    this.flushChoiceSave()
    this.disposed = true
    this.generation++
    clearInterval(this.timer)
    this.sync = undefined
    for (const key of this.keys.keys()) globalShortcut.unregister(key)
  }
}
