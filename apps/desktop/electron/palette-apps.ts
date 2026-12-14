import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { join, basename, extname, isAbsolute } from 'node:path'
import { readdir, readFile } from 'node:fs/promises'
import { app as electronApp, shell } from 'electron'

const run = promisify(execFile)
const windowsMenu = 'Microsoft/Windows/Start Menu/Programs'

export type DiscoveredApp = { id: string; name: string; aliases?: string[]; icon?: string }

const MACOS_APP_TRANSLATIONS: Record<string, string[]> = {
  'system settings': [
    'System Settings',
    'System Preferences',
    'Preferences',
    'Settings',
    'Systeeminstellingen',
    'Instellingen',
    'Systemeinstellungen',
    'Einstellungen',
    'Réglages Système',
    'Ajustes del Sistema',
    'Impostazioni di Sistema',
  ],
  'system preferences': [
    'System Settings',
    'System Preferences',
    'Preferences',
    'Settings',
    'Systeeminstellingen',
    'Instellingen',
    'Systemeinstellungen',
    'Einstellungen',
    'Réglages Système',
    'Ajustes del Sistema',
    'Impostazioni di Sistema',
  ],
  'activity monitor': [
    'Activity Monitor',
    'Activiteitenweergave',
    'Aktivitätsanzeige',
    "Moniteur d'activité",
    'Monitor de Actividad',
    'Monitoraggio Attività',
    'Task Manager',
  ],
  calculator: [
    'Calculator',
    'Calc',
    'Rekenmachine',
    'Rechner',
    'Calculette',
    'Calculadora',
    'Calcolatrice',
  ],
  calendar: ['Calendar', 'Cal', 'Agenda', 'Kalender', 'Calendrier', 'Calendario'],
  contacts: ['Contacts', 'Contacten', 'Kontakte', 'Contactos', 'Contatti'],
  'disk utility': [
    'Disk Utility',
    'Schijfhulpprogramma',
    'Festplattendienstprogramm',
    'Utilitaire de disque',
    'Utilidad de Discos',
    'Utility Disco',
  ],
  'font book': [
    'Font Book',
    'Lettertypecatalogus',
    'Schriftsammlung',
    'Livre des polices',
    'Catálogo Tipográfico',
    'Libro Font',
  ],
  home: ['Home', 'Woning', 'Zuhause', 'Maison', 'Casa'],
  'image capture': [
    'Image Capture',
    'Fotolader',
    'Digitale Bilder',
    "Transfert d'images",
    'Captura de Imagen',
    'Acquisizione Immagine',
  ],
  'keychain access': [
    'Keychain Access',
    'Sleutelhangertoegang',
    'Schlüsselbundverwaltung',
    "Trousseau d'accès",
    'Acceso a Llaveros',
    'Accesso Portachiavi',
  ],
  mail: ['Mail', 'Email', 'E-mail'],
  maps: ['Maps', 'Kaarten', 'Karten', 'Plans', 'Mapas', 'Mappe'],
  messages: ['Messages', 'iMessage', 'Berichten', 'Nachrichten', 'Mensajes', 'Messaggi'],
  music: ['Music', 'Muziek', 'Musik', 'Musique', 'Música', 'Musica'],
  notes: ['Notes', 'Notities', 'Notizen', 'Notas', 'Note'],
  passwords: ['Passwords', 'Wachtwoorden', 'Passwörter', 'Mots de passe', 'Contraseñas'],
  photos: ['Photos', "Foto's", 'Fotos', 'Foto'],
  preview: ['Preview', 'Voorvertoning', 'Vorschau', 'Aperçu', 'Vista Previa', 'Anteprima'],
  reminders: [
    'Reminders',
    'Herinneringen',
    'Erinnerungen',
    'Rappels',
    'Recordatorios',
    'Promemoria',
  ],
  'screen sharing': [
    'Screen Sharing',
    'Schermdeling',
    'Bildschirmfreigabe',
    "Partage d'écran",
    'Pantalla Compartida',
    'Condivisione Schermo',
  ],
  screenshot: [
    'Screenshot',
    'Schermafbeelding',
    'Bildschirmfoto',
    "Capture d'écran",
    'Captura de Pantalla',
    'Istantanea',
  ],
  shortcuts: ['Shortcuts', 'Opdrachten', 'Kurzbefehle', 'Raccourcis', 'Atajos', 'Comandi Rapidi'],
  stickies: ['Stickies', 'Plaknotities', 'Notizzettel', 'Aide-mémoire', 'Notas Adhesivas'],
  stocks: ['Stocks', 'Aandelen', 'Aktien', 'Bourse', 'Bolsa', 'Borsa'],
  'system information': [
    'System Information',
    'Systeeminformatie',
    'Systeminformationen',
    'Informations système',
    'Información del Sistema',
    'Informazioni di Sistema',
  ],
  terminal: ['Terminal', 'Term', 'Shell'],
  textedit: ['TextEdit', 'Teksteditor'],
  'time machine': ['Time Machine', 'Tijdmachine'],
  'voice memos': [
    'Voice Memos',
    'Dictafoon',
    'Sprachmemos',
    'Dictaphone',
    'Notas de Voz',
    'Memo Vocali',
  ],
  weather: ['Weather', 'Weer', 'Wetter', 'Météo', 'Tiempo', 'Meteo'],
  books: ['Books', 'Boeken', 'Bücher', 'Livres', 'Libros', 'Libri'],
  clock: ['Clock', 'Klok', 'Uhr', 'Horloge', 'Reloj', 'Orologio'],
  console: ['Console', 'Konsole'],
  'visual studio code': ['VS Code', 'VSCode', 'Code'],
}

function stripAppSuffix(value: string) {
  return value.toLowerCase().endsWith('.app') ? value.slice(0, -4) : value
}

function decodePlistString(raw: string) {
  return raw
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .trim()
}

function parseXmlPlistKey(xml: string, key: string) {
  const match = new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`).exec(xml)
  return match?.[1] ? decodePlistString(match[1]) : undefined
}

function decodeStringsBuffer(buffer: Buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe)
    return buffer.subarray(2).toString('utf16le')
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buffer.length - 2)
    for (let i = 2; i + 1 < buffer.length; i += 2) {
      swapped[i - 2] = buffer[i + 1]!
      swapped[i - 1] = buffer[i]!
    }
    return swapped.toString('utf16le')
  }
  return buffer.toString('utf8')
}

function parseStringsFile(content: string, key: string) {
  const match = new RegExp(`(?:"${key}"|\\b${key}\\b)\\s*=\\s*"((?:\\\\.|[^"\\\\])*)"\\s*;`).exec(
    content,
  )
  if (!match?.[1]) return undefined
  return match[1].replace(/\\(.)/g, '$1').trim()
}

function localeCandidates(locale?: string) {
  const raw = locale || Intl.DateTimeFormat().resolvedOptions().locale || 'en'
  const normalized = raw.replace('_', '-')
  const [lang, region] = normalized.split('-')
  const candidates: string[] = []
  if (lang && region) {
    candidates.push(`${lang}-${region}`, `${lang}_${region}`)
  }
  if (lang) candidates.push(lang)
  return [...new Set(candidates)]
}

type BundleMetadata = {
  displayName?: string
  bundleDisplayName?: string
  bundleName?: string
}

async function readMacBundleMetadataBatch(
  paths: string[],
): Promise<Record<string, BundleMetadata>> {
  if (process.platform !== 'darwin' || !paths.length) return {}
  return new Promise((resolve) => {
    const child = spawn(
      '/usr/bin/osascript',
      [
        '-l',
        'JavaScript',
        '-e',
        `ObjC.import('Foundation')
const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
const text = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)) || '[]'
const paths = JSON.parse(text)
const fm = $.NSFileManager.defaultManager
const out = {}
for (const p of paths) {
  try {
    const dn = ObjC.unwrap(fm.displayNameAtPath(p)) || ''
    const b = $.NSBundle.bundleWithPath(p)
    const info = b ? b.infoDictionary : null
    const bdn = info ? (ObjC.unwrap(info.objectForKey('CFBundleDisplayName')) || '') : ''
    const bn = info ? (ObjC.unwrap(info.objectForKey('CFBundleName')) || '') : ''
    out[p] = { displayName: dn, bundleDisplayName: bdn, bundleName: bn }
  } catch {}
}
JSON.stringify(out)`,
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] },
    )
    let stdout = ''
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      resolve({})
    }, 3000)
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve({})
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      if (code !== 0) return resolve({})
      try {
        const parsed: unknown = JSON.parse(stdout.trim())
        resolve(
          parsed && typeof parsed === 'object' ? (parsed as Record<string, BundleMetadata>) : {},
        )
      } catch {
        resolve({})
      }
    })
    child.stdin?.end(JSON.stringify(paths))
  })
}

async function readMacBundleMetadataFromDisk(
  bundlePath: string,
  locale?: string,
): Promise<BundleMetadata> {
  const result: BundleMetadata = {}
  const plist = await readFile(join(bundlePath, 'Contents', 'Info.plist'), 'utf8').catch(() => '')
  if (plist && plist.includes('<plist')) {
    result.bundleDisplayName = parseXmlPlistKey(plist, 'CFBundleDisplayName')
    result.bundleName = parseXmlPlistKey(plist, 'CFBundleName')
  }
  for (const candidate of localeCandidates(locale)) {
    const buf = await readFile(
      join(bundlePath, 'Contents', 'Resources', `${candidate}.lproj`, 'InfoPlist.strings'),
    ).catch(() => undefined)
    if (!buf) continue
    const text = decodeStringsBuffer(buf)
    const localized =
      parseStringsFile(text, 'CFBundleDisplayName') || parseStringsFile(text, 'CFBundleName')
    if (localized) {
      result.displayName = localized
      break
    }
  }
  return result
}

function buildMacAppAliases(rawName: string, displayName: string, metadata: BundleMetadata) {
  const candidates: string[] = [rawName]
  if (metadata.bundleDisplayName) candidates.push(stripAppSuffix(metadata.bundleDisplayName))
  if (metadata.bundleName) candidates.push(stripAppSuffix(metadata.bundleName))
  const lookupKeys = [rawName, metadata.bundleDisplayName, metadata.bundleName, displayName]
    .filter((v): v is string => !!v)
    .map((v) => stripAppSuffix(v).toLowerCase())
  for (const key of lookupKeys) {
    const translations = MACOS_APP_TRANSLATIONS[key]
    if (translations) candidates.push(...translations)
  }
  const seen = new Set<string>([displayName.toLowerCase()])
  const aliases: string[] = []
  for (const item of candidates) {
    const cleaned = item.trim()
    if (!cleaned) continue
    const lower = cleaned.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    aliases.push(cleaned)
  }
  return aliases.length ? aliases : undefined
}

const iconCache = new Map<string, string | null>()
let linuxIconIndexCache: { builtAt: number; index: Map<string, string> } | undefined
const linuxIconIndexTtlMs = 60_000

async function getLinuxIconIndex(): Promise<Map<string, string>> {
  const now = Date.now()
  if (linuxIconIndexCache && now - linuxIconIndexCache.builtAt < linuxIconIndexTtlMs) {
    return linuxIconIndexCache.index
  }
  const home = homedir()
  const baseDirs = [
    join(process.env.XDG_DATA_HOME || join(home, '.local/share'), 'icons'),
    join(home, '.local/share/flatpak/exports/share/icons'),
    '/var/lib/flatpak/exports/share/icons',
    '/usr/local/share/icons',
    '/usr/share/icons',
  ]
  const subdirs = [
    'hicolor/48x48/apps',
    'hicolor/64x64/apps',
    'hicolor/128x128/apps',
    'hicolor/32x32/apps',
    'hicolor/scalable/apps',
  ]
  const dirs: string[] = []
  for (const dir of baseDirs) {
    for (const sub of subdirs) dirs.push(join(dir, sub))
  }
  dirs.push('/usr/share/pixmaps')
  const listed = await Promise.all(
    dirs.map(async (dir) => ({ dir, files: await readdir(dir).catch(() => [] as string[]) })),
  )
  const index = new Map<string, string>()
  for (const { dir, files } of listed) {
    // Prefer raster PNG/WebP over SVG in the same directory when both exist.
    const ordered = files.slice().sort((a, b) => {
      const rank = (f: string) => (f.endsWith('.png') ? 0 : f.endsWith('.webp') ? 1 : 2)
      return rank(a) - rank(b)
    })
    for (const file of ordered) {
      if (!/\.(png|svg|webp|jpe?g)$/i.test(file)) continue
      const fullPath = join(dir, file)
      if (!index.has(file)) index.set(file, fullPath)
      const stem = file.slice(0, -extname(file).length)
      if (stem && !index.has(stem)) index.set(stem, fullPath)
    }
  }
  linuxIconIndexCache = { builtAt: now, index }
  return index
}

async function readImageDataUrl(path: string): Promise<string | undefined> {
  const ext = extname(path).toLowerCase()
  const mime =
    ext === '.png'
      ? 'image/png'
      : ext === '.svg'
        ? 'image/svg+xml'
        : ext === '.webp'
          ? 'image/webp'
          : ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : undefined
  if (!mime) return undefined
  const data = await readFile(path).catch(() => undefined)
  if (!data || !data.length || data.length > 256 * 1024) return undefined
  return `data:${mime};base64,${data.toString('base64')}`
}

async function resolveLinuxIcon(
  iconName: string,
  indexPromise?: Promise<Map<string, string>>,
): Promise<string | undefined> {
  const key = `linux:${iconName}`
  if (iconCache.has(key)) return iconCache.get(key) ?? undefined
  let resolved: string | undefined
  if (isAbsolute(iconName)) {
    resolved = await readImageDataUrl(iconName)
  } else {
    const index = await (indexPromise ?? getLinuxIconIndex())
    const matched = index.get(iconName)
    if (matched) resolved = await readImageDataUrl(matched)
  }
  iconCache.set(key, resolved ?? null)
  return resolved
}

async function resolveNativeFileIcon(filePath: string): Promise<string | undefined> {
  if (iconCache.has(filePath)) return iconCache.get(filePath) ?? undefined
  let resolved: string | undefined
  if (electronApp && typeof electronApp.getFileIcon === 'function') {
    try {
      const image = await electronApp.getFileIcon(filePath, { size: 'normal' })
      if (image && !image.isEmpty()) {
        const resized =
          typeof image.resize === 'function' ? image.resize({ width: 32, height: 32 }) : image
        const url = resized.toDataURL()
        if (url.startsWith('data:image/')) resolved = url
      }
    } catch {
      // Ignore icon lookup failures and fall back to vector icons.
    }
  }
  iconCache.set(filePath, resolved ?? null)
  return resolved
}

async function mapLimited<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let index = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++
      results[current] = await fn(items[current]!)
    }
  })
  await Promise.all(workers)
  return results
}

function folders(platform: NodeJS.Platform) {
  switch (platform) {
    case 'darwin':
      return ['/System/Applications', '/Applications', join(homedir(), 'Applications')]
    case 'win32':
      return [process.env.ProgramData, process.env.APPDATA].flatMap((root) =>
        root ? [join(root, windowsMenu)] : [],
      )
    default: {
      const home = homedir()
      return [
        ...new Set([
          join(process.env.XDG_DATA_HOME || join(home, '.local/share'), 'applications'),
          join(home, '.local/share/flatpak/exports/share/applications'),
          '/var/lib/flatpak/exports/share/applications',
          '/var/lib/snapd/desktop/applications',
          ...(process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share')
            .split(':')
            .filter((root) => root.startsWith('/'))
            .map((root) => join(root, 'applications')),
        ]),
      ]
    }
  }
}

export async function discoverApplications(
  platform = process.platform,
  roots = folders(platform),
  locale?: string,
): Promise<DiscoveredApp[]> {
  const apps = new Map<string, DiscoveredApp>()
  const suffix = platform === 'darwin' ? '.app' : platform === 'win32' ? '.lnk' : '.desktop'
  const rawEntries: Array<{ id: string; rawName: string; aliases?: string[]; iconName?: string }> =
    []
  async function visit(root: string, depth: number) {
    const children = await readdir(root, { withFileTypes: true }).catch(() => [])
    for (const entry of children) {
      if (entry.name.startsWith('.')) continue
      const id = join(root, entry.name)
      if (!entry.name.toLowerCase().endsWith(suffix)) {
        if (entry.isDirectory() && depth < 3 && suffix !== '.desktop') await visit(id, depth + 1)
        continue
      }
      let rawName = basename(id).slice(0, -suffix.length)
      let aliases: string[] | undefined
      let iconName: string | undefined
      if (suffix === '.desktop') {
        const section = (await readFile(id, 'utf8').catch(() => ''))
          .split('[Desktop Entry]')[1]
          ?.split(/^\[/m)[0]
        if (
          !section ||
          !/^Type=Application\s*$/m.test(section) ||
          /^(Hidden|NoDisplay)=true\s*$/im.test(section)
        )
          continue
        const baseName = section.match(/^Name=(.+)$/m)?.[1]?.trim() || rawName
        let localizedName = baseName
        for (const candidate of localeCandidates(locale)) {
          const escaped = candidate.replace('-', '[_-]')
          const match = section.match(new RegExp(`^Name\\[${escaped}\\]=(.+)$`, 'm'))
          if (match?.[1]?.trim()) {
            localizedName = match[1].trim()
            break
          }
        }
        rawName = localizedName
        iconName = section.match(/^Icon=(.+)$/m)?.[1]?.trim()
        const aliasSet = new Set<string>([localizedName.toLowerCase()])
        const collected: string[] = []
        const addAlias = (value?: string) => {
          const cleaned = value?.trim()
          if (!cleaned) return
          const lower = cleaned.toLowerCase()
          if (aliasSet.has(lower)) return
          aliasSet.add(lower)
          collected.push(cleaned)
        }
        addAlias(baseName)
        addAlias(section.match(/^GenericName=(.+)$/m)?.[1])
        const keywords = section.match(/^Keywords=(.+)$/m)?.[1]
        if (keywords) {
          for (const kw of keywords.split(';').slice(0, 6)) addAlias(kw)
        }
        if (collected.length) aliases = collected
      }
      rawEntries.push({ id, rawName, aliases, iconName })
    }
  }
  for (const folder of roots) await visit(folder, 0)

  if (platform === 'darwin') {
    const batch = locale
      ? {}
      : await readMacBundleMetadataBatch(rawEntries.map((entry) => entry.id))
    const resolved = await mapLimited(rawEntries, 8, async (entry) => {
      const nativeMeta = batch[entry.id]
      const diskMeta =
        nativeMeta?.displayName || nativeMeta?.bundleDisplayName || nativeMeta?.bundleName
          ? undefined
          : await readMacBundleMetadataFromDisk(entry.id, locale)
      const meta: BundleMetadata = {
        displayName: nativeMeta?.displayName || diskMeta?.displayName,
        bundleDisplayName: nativeMeta?.bundleDisplayName || diskMeta?.bundleDisplayName,
        bundleName: nativeMeta?.bundleName || diskMeta?.bundleName,
      }
      const niceName = stripAppSuffix(
        meta.displayName || meta.bundleDisplayName || meta.bundleName || entry.rawName,
      ).trim()
      const name = niceName || entry.rawName
      const aliases = buildMacAppAliases(entry.rawName, name, meta)
      const icon = process.platform === 'darwin' ? await resolveNativeFileIcon(entry.id) : undefined
      return {
        id: entry.id,
        name,
        ...(aliases ? { aliases } : {}),
        ...(icon ? { icon } : {}),
      }
    })
    for (const app of resolved) {
      if (app.name && !apps.has(app.name)) apps.set(app.name, app)
    }
  } else if (platform === 'win32') {
    const resolved = await mapLimited(rawEntries, 8, async (entry) => {
      const icon = process.platform === 'win32' ? await resolveNativeFileIcon(entry.id) : undefined
      return {
        id: entry.id,
        name: entry.rawName,
        ...(entry.aliases ? { aliases: entry.aliases } : {}),
        ...(icon ? { icon } : {}),
      }
    })
    for (const app of resolved) {
      if (app.name && !apps.has(app.name)) apps.set(app.name, app)
    }
  } else {
    const needsIndex = rawEntries.some((entry) => entry.iconName && !isAbsolute(entry.iconName))
    const indexPromise = needsIndex ? getLinuxIconIndex() : undefined
    const resolved = await mapLimited(rawEntries, 8, async (entry) => {
      const icon = entry.iconName ? await resolveLinuxIcon(entry.iconName, indexPromise) : undefined
      return {
        id: entry.id,
        name: entry.rawName,
        ...(entry.aliases ? { aliases: entry.aliases } : {}),
        ...(icon ? { icon } : {}),
      }
    })
    for (const app of resolved) {
      if (app.name && !apps.has(app.name)) apps.set(app.name, app)
    }
  }
  return Array.from(apps.values()).sort((a, b) => a.name.localeCompare(b.name))
}
export async function launchApplication(id: string) {
  if (process.platform === 'linux') {
    try {
      await run('gio', ['launch', id], { timeout: 5000 })
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        await run('gtk-launch', [basename(id, '.desktop')], { timeout: 5000 })
      } else {
        throw error
      }
    }
  } else if (process.platform === 'darwin') await run('/usr/bin/open', [id])
  else {
    const error = await shell.openPath(id)
    if (error) throw new Error(error)
  }
}

export async function pasteToActiveApplication() {
  // Let the OS restore focus to the previous window after hiding the launcher.
  await new Promise((resolve) => setTimeout(resolve, 90))
  const options = { timeout: 2500, windowsHide: true }
  try {
    if (process.platform === 'darwin') {
      await run(
        '/usr/bin/osascript',
        ['-e', 'tell application "System Events" to keystroke "v" using command down'],
        options,
      )
      return
    }
    if (process.platform === 'win32') {
      await run(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('^v')",
        ],
        options,
      )
      return
    }
    if (process.env.WAYLAND_DISPLAY) {
      try {
        await run('wtype', ['-M', 'ctrl', '-k', 'v', '-m', 'ctrl'], options)
      } catch {
        await run('ydotool', ['key', '29:1', '47:1', '47:0', '29:0'], options)
      }
      return
    }
    await run('xdotool', ['key', '--clearmodifiers', 'ctrl+v'], options)
  } catch {
    // The text is already on the clipboard; degrade gracefully if automation is unavailable.
  }
}

export async function clipboardSource() {
  const options = { timeout: 2500, windowsHide: true }
  try {
    if (process.platform === 'darwin') {
      const { stdout } = await run(
        '/usr/bin/osascript',
        [
          '-l',
          'JavaScript',
          '-e',
          `ObjC.import('AppKit')
 const a=$.NSWorkspace.sharedWorkspace.frontmostApplication
 const p=$.NSPasteboard.generalPasteboard
 const origin=p.stringForType('org.nspasteboard.source')
 const types=ObjC.deepUnwrap(p.types)||[]
 types.some(t=>/concealed|transient|password/i.test(t)) ? '-' : [ObjC.unwrap(a.localizedName),ObjC.unwrap(a.bundleIdentifier),ObjC.unwrap(origin)].filter(Boolean).join(' · ')`,
        ],
        options,
      )
      return stdout.trim()
    }
    if (process.platform === 'win32') {
      const { stdout } = await run(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `
 Add-Type -Namespace Dovo -Name ClipboardOwner -MemberDefinition '
 [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetClipboardOwner();
 [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
 [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint RegisterClipboardFormat(string name);
 [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsClipboardFormatAvailable(uint format);
 [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr hwnd, out uint pid);'
 if([Dovo.ClipboardOwner]::IsClipboardFormatAvailable([Dovo.ClipboardOwner]::RegisterClipboardFormat('ExcludeClipboardContentFromMonitorProcessing'))){Write-Output '-';exit}
 $hwnd = [Dovo.ClipboardOwner]::GetClipboardOwner()
 if ($hwnd -eq [System.IntPtr]::Zero) { $hwnd = [Dovo.ClipboardOwner]::GetForegroundWindow() }
 [uint32]$owner=0
 if ($hwnd -ne [System.IntPtr]::Zero) { [void][Dovo.ClipboardOwner]::GetWindowThreadProcessId($hwnd,[ref]$owner) }
 if ($owner) { (Get-Process -Id $owner).ProcessName }`,
        ],
        options,
      )
      return stdout.trim()
    }
    if (process.env.WAYLAND_DISPLAY) return ''
    const { stdout } = await run('xprop', ['-root', '_NET_ACTIVE_WINDOW'], options)
    const id = stdout.match(/0x[\da-f]+/i)?.[0]
    if (!id) return ''
    const info = await run('xprop', ['-id', id, 'WM_CLASS'], options)
    return [...new Set([...info.stdout.matchAll(/"([^"]+)"/g)].map((m) => m[1]))].join(' · ')
  } catch {
    return ''
  }
}
