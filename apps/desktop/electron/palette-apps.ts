import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { join, basename, extname, isAbsolute } from 'node:path'
import { readdir, readFile } from 'node:fs/promises'
import * as electron from 'electron'
import type { BrowserWindow } from 'electron'
import { evaluatePasteDelivery, type PasteDeliveryResult } from '@dovo/protocol'
import { decodeWindowIdentity, verifyLinuxIdentity } from './launcher-windows.js'

const { app: electronApp, shell } = electron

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
    const wrapped = p + '/WrappedBundle'
    const b = (fm.fileExistsAtPath(wrapped) ? $.NSBundle.bundleWithPath(wrapped) : null) || $.NSBundle.bundleWithPath(p)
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
  const plist =
    (await readFile(join(bundlePath, 'Contents', 'Info.plist'), 'utf8').catch(() => '')) ||
    (await readFile(join(bundlePath, 'WrappedBundle', 'Info.plist'), 'utf8').catch(() => ''))
  if (plist && plist.includes('<plist')) {
    result.bundleDisplayName = parseXmlPlistKey(plist, 'CFBundleDisplayName')
    result.bundleName = parseXmlPlistKey(plist, 'CFBundleName')
  }
  for (const candidate of localeCandidates(locale)) {
    const buf =
      (await readFile(
        join(bundlePath, 'Contents', 'Resources', `${candidate}.lproj`, 'InfoPlist.strings'),
      ).catch(() => undefined)) ??
      (await readFile(
        join(bundlePath, 'WrappedBundle', `${candidate}.lproj`, 'InfoPlist.strings'),
      ).catch(() => undefined))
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

async function getLinuxIconIndex(customBaseDirs?: readonly string[]): Promise<Map<string, string>> {
  const now = Date.now()
  if (
    !customBaseDirs &&
    linuxIconIndexCache &&
    now - linuxIconIndexCache.builtAt < linuxIconIndexTtlMs
  ) {
    return linuxIconIndexCache.index
  }
  const home = homedir()
  const xdgDataDirs = (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share')
    .split(':')
    .filter((root) => root.startsWith('/'))
  const baseDirs = customBaseDirs
    ? [...customBaseDirs]
    : [
        ...new Set([
          join(process.env.XDG_DATA_HOME || join(home, '.local/share'), 'icons'),
          join(home, '.local/share/flatpak/exports/share/icons'),
          '/var/lib/flatpak/exports/share/icons',
          ...xdgDataDirs.map((root) => join(root, 'icons')),
        ]),
      ]
  const themes = ['hicolor', 'Adwaita', 'Papirus', 'breeze', 'Yaru', 'gnome']
  const sizes = [
    '256x256/apps',
    '128x128/apps',
    '64x64/apps',
    '48x48/apps',
    '32x32/apps',
    'scalable/apps',
  ]
  const dirs: string[] = []
  for (const dir of baseDirs) {
    for (const theme of themes) {
      for (const size of sizes) dirs.push(join(dir, theme, size))
    }
    dirs.push(dir)
  }
  if (!customBaseDirs) dirs.push('/usr/share/pixmaps')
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
  if (!customBaseDirs) linuxIconIndexCache = { builtAt: now, index }
  return index
}

/** Resolve a freedesktop .desktop Icon= value to an inline data: URI from the given icon roots. */
export async function resolveLinuxDesktopIcon(
  iconName: string,
  iconDirs?: readonly string[],
): Promise<string | undefined> {
  if (!iconName.trim()) return undefined
  if (isAbsolute(iconName)) return readImageDataUrl(iconName)
  const index = await getLinuxIconIndex(iconDirs)
  const matched = index.get(iconName)
  return matched ? readImageDataUrl(matched) : undefined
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

const MAC_APP_ICON_SCRIPT = `ObjC.import('AppKit')
const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
const text = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)) || '[]'
const paths = JSON.parse(text)
const ws = $.NSWorkspace.sharedWorkspace
const size = 64
const fullRect = $.NSMakeRect(0, 0, size, size)
const zeroRect = $.NSZeroRect
const emptyProps = $.NSDictionary.dictionary
const pngType = $.NSBitmapImageFileTypePNG !== undefined ? $.NSBitmapImageFileTypePNG : 4

function makeRep() {
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
    null,
    size,
    size,
    8,
    4,
    true,
    false,
    $.NSCalibratedRGBColorSpace,
    0,
    0,
  )
  rep.setSize($.NSMakeSize(size, size))
  return rep
}

function alphaAt(rep, x, y) {
  try {
    const color = rep.colorAtXY(x, y)
    return color && !color.isNil() ? Number(color.alphaComponent) : 0
  } catch {
    return 0
  }
}

function isOpaque(rep, x, y) {
  return alphaAt(rep, x, y) > 0.85
}

function renderNormalized(img, clipRadius) {
  const inset = 5.5
  const inner = size - inset * 2
  const innerRect = $.NSMakeRect(inset, inset, inner, inner)
  const iconRep = makeRep()
  $.NSGraphicsContext.saveGraphicsState
  const ictx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(iconRep)
  $.NSGraphicsContext.setCurrentContext(ictx)
  ictx.shouldAntialias = true
  ictx.imageInterpolation = $.NSImageInterpolationHigh
  if (clipRadius > 0) {
    $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius(innerRect, clipRadius, clipRadius).addClip
  }
  img.drawInRectFromRectOperationFraction(innerRect, zeroRect, $.NSCompositingOperationSourceOver, 1.0)
  ictx.flushGraphics
  $.NSGraphicsContext.restoreGraphicsState

  const maskedImg = $.NSImage.alloc.initWithSize($.NSMakeSize(size, size))
  maskedImg.addRepresentation(iconRep)

  const finalRep = makeRep()
  $.NSGraphicsContext.saveGraphicsState
  const sctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(finalRep)
  $.NSGraphicsContext.setCurrentContext(sctx)
  sctx.shouldAntialias = true
  sctx.imageInterpolation = $.NSImageInterpolationHigh
  const shadow = $.NSShadow.alloc.init
  shadow.shadowOffset = $.NSMakeSize(0, -1.25)
  shadow.shadowBlurRadius = 2.5
  shadow.shadowColor = $.NSColor.colorWithCalibratedWhiteAlpha(0, 0.26)
  shadow.set
  maskedImg.drawInRectFromRectOperationFraction(fullRect, zeroRect, $.NSCompositingOperationSourceOver, 1.0)
  sctx.flushGraphics
  $.NSGraphicsContext.restoreGraphicsState
  return finalRep
}

const out = {}
for (const p of paths) {
  try {
    const img = ws.iconForFile(p)
    if (!img || img.isNil()) continue
    img.setSize($.NSMakeSize(size, size))
    let rep = makeRep()
    $.NSGraphicsContext.saveGraphicsState
    const ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep)
    $.NSGraphicsContext.setCurrentContext(ctx)
    ctx.shouldAntialias = true
    ctx.imageInterpolation = $.NSImageInterpolationHigh
    img.drawInRectFromRectOperationFraction(fullRect, zeroRect, $.NSCompositingOperationSourceOver, 1.0)
    ctx.flushGraphics
    $.NSGraphicsContext.restoreGraphicsState

    const fullBleedSquare =
      isOpaque(rep, 1, 1) &&
      isOpaque(rep, size - 2, 1) &&
      isOpaque(rep, 1, size - 2) &&
      isOpaque(rep, size - 2, size - 2)
    const fullBleedEdges =
      !fullBleedSquare &&
      isOpaque(rep, 18, 1) &&
      isOpaque(rep, size - 19, 1) &&
      isOpaque(rep, 18, size - 2) &&
      isOpaque(rep, size - 19, size - 2) &&
      isOpaque(rep, 1, 18) &&
      isOpaque(rep, 1, size - 19) &&
      isOpaque(rep, size - 2, 18) &&
      isOpaque(rep, size - 2, size - 19)

    if (fullBleedSquare || fullBleedEdges) {
      const inner = size - 11
      rep = renderNormalized(img, fullBleedSquare ? inner * 0.225 : 0)
    }

    const png = rep.representationUsingTypeProperties(pngType, emptyProps)
    if (!png || png.isNil()) continue
    const b64 = ObjC.unwrap(png.base64EncodedStringWithOptions(0))
    if (b64) out[p] = 'data:image/png;base64,' + b64
  } catch {}
}
JSON.stringify(out)`

async function readMacAppIconsChunk(paths: string[]): Promise<Record<string, string>> {
  if (process.platform !== 'darwin' || !paths.length) return {}
  return new Promise((resolve) => {
    const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_APP_ICON_SCRIPT], {
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    let stdout = ''
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      resolve({})
    }, 10_000)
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
        if (!parsed || typeof parsed !== 'object') return resolve({})
        const icons: Record<string, string> = {}
        for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof value === 'string' && value.startsWith('data:image/')) {
            icons[key] = value
          }
        }
        resolve(icons)
      } catch {
        resolve({})
      }
    })
    child.stdin?.end(JSON.stringify(paths))
  })
}

async function readMacAppIconsBatch(paths: string[]): Promise<Record<string, string>> {
  if (process.platform !== 'darwin' || !paths.length) return {}
  const uncached = paths.filter((path) => !iconCache.has(path))
  const chunks: string[][] = []
  for (let index = 0; index < uncached.length; index += 40) {
    chunks.push(uncached.slice(index, index + 40))
  }
  const chunkResults = await mapLimited(chunks, 2, (chunk) => readMacAppIconsChunk(chunk))
  const result: Record<string, string> = {}
  for (const map of chunkResults) {
    for (const [path, url] of Object.entries(map)) {
      iconCache.set(path, url)
      result[path] = url
    }
  }
  for (const path of paths) {
    const cached = iconCache.get(path)
    if (cached) result[path] = cached
  }
  return result
}

export function nativeFileIconSize(
  platform: NodeJS.Platform = process.platform,
): 'normal' | 'large' {
  // Chromium's chrome/browser/icon_loader_mac.mm only handles SMALL, NORMAL, and ALL; LARGE hits NOTREACHED().
  return platform === 'darwin' ? 'normal' : 'large'
}

async function resolveNativeFileIcon(filePath: string): Promise<string | undefined> {
  if (iconCache.has(filePath)) return iconCache.get(filePath) ?? undefined
  let resolved: string | undefined
  if (electronApp && typeof electronApp.getFileIcon === 'function') {
    try {
      const image = await electronApp.getFileIcon(filePath, { size: nativeFileIconSize() })
      if (image && !image.isEmpty()) {
        const size = typeof image.getSize === 'function' ? image.getSize() : undefined
        const resized =
          typeof image.resize === 'function' && size && (size.width > 64 || size.height > 64)
            ? image.resize(
                size.width >= size.height
                  ? { width: 64, quality: 'best' }
                  : { height: 64, quality: 'best' },
              )
            : image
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
    const entryIds = rawEntries.map((entry) => entry.id)
    const [batch, macIcons] = await Promise.all([
      locale
        ? Promise.resolve<Record<string, BundleMetadata>>({})
        : readMacBundleMetadataBatch(entryIds),
      process.platform === 'darwin'
        ? readMacAppIconsBatch(entryIds)
        : Promise.resolve<Record<string, string>>({}),
    ])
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
      const icon =
        macIcons[entry.id] ??
        (process.platform === 'darwin' ? await resolveNativeFileIcon(entry.id) : undefined)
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

export type PasteTarget = {
  windowId?: string
  dovoWindow?: Pick<BrowserWindow, 'isDestroyed' | 'isMinimized' | 'restore' | 'focus'> & {
    show?: () => void
    isFocused?: () => boolean
    webContents: Pick<Electron.WebContents, 'isDestroyed' | 'paste'> & {
      focus?: () => void
    }
  }
  popupWebContents?: Pick<Electron.WebContents, 'isDestroyed'>
  deactivateApp?: () => void
}

let promptedDarwinAccessibility = false

const DARWIN_PASTE_SCRIPT = `
ObjC.import('AppKit')
ObjC.import('ApplicationServices')
ObjC.import('CoreGraphics')

function unwrapStr(value) {
  if (!value || (typeof value.isNil === 'function' && value.isNil())) return ''
  return String(ObjC.unwrap(value) || '')
}

function frontmostPid() {
  const front = $.NSWorkspace.sharedWorkspace.frontmostApplication
  if (!front || front.isNil()) return 0
  return Number(front.processIdentifier) || 0
}

function isAccessibilityTrusted() {
  try {
    return Boolean($.AXIsProcessTrusted())
  } catch {
    return false
  }
}

function postCommandV() {
  const mask = $.kCGEventFlagMaskCommand !== undefined ? $.kCGEventFlagMaskCommand : 0x00100000
  const tap = $.kCGHIDEventTap !== undefined ? $.kCGHIDEventTap : 0
  const down = $.CGEventCreateKeyboardEvent(null, 9, true)
  $.CGEventSetFlags(down, mask)
  const up = $.CGEventCreateKeyboardEvent(null, 9, false)
  $.CGEventSetFlags(up, mask)
  $.CGEventPost(tap, down)
  $.CGEventPost(tap, up)
}

function run(argv) {
  const req = JSON.parse(argv[0])
  const target = req.target
  const selfPid = Number(req.selfPid) || 0
  const allowSelf = Boolean(req.allowSelf)

  if (target && target.pid && target.pid !== selfPid) {
    const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(target.pid)
    if (app && !app.isNil() && !app.terminated) {
      const bundleId = unwrapStr(app.bundleIdentifier)
      const launchDate = app.launchDate
      const launchTimeMs =
        launchDate && !launchDate.isNil() ? Math.round(launchDate.timeIntervalSince1970 * 1000) : 0
      const bundleMatches = !target.bundleId || bundleId === target.bundleId
      const launchMatches =
        !target.launchTimeMs || !launchTimeMs || Math.abs(launchTimeMs - target.launchTimeMs) <= 2000
      if (bundleMatches && launchMatches) {
        if (app.hidden) app.unhide()
        app.activateWithOptions(2)
        if (frontmostPid() !== target.pid) {
          try {
            const se = Application('System Events')
            const procs = se.processes.whose({ unixId: target.pid })()
            if (procs && procs.length) procs[0].frontmost = true
          } catch {}
        }
        for (let i = 0; i < 30; i++) {
          if (frontmostPid() === target.pid) break
          delay(0.015)
        }
      }
    }
  } else if (!allowSelf && selfPid) {
    for (let i = 0; i < 40; i++) {
      if (frontmostPid() !== selfPid) break
      delay(0.015)
    }
  }

  if (!allowSelf && selfPid && frontmostPid() === selfPid) {
    return JSON.stringify({ ok: false, reason: 'still-self' })
  }

  delay(0.08)
  try {
    const se = Application('System Events')
    se.keystroke('v', { using: ['command down'] })
    return JSON.stringify({ ok: true, method: 'system-events' })
  } catch {
    if (!isAccessibilityTrusted()) {
      return JSON.stringify({ ok: false, reason: 'accessibility-denied' })
    }
    try {
      postCommandV()
      return JSON.stringify({ ok: true, method: 'cgevent' })
    } catch {
      return JSON.stringify({ ok: false, reason: 'failed' })
    }
  }
}
`

const WIN32_FOCUS_AND_PASTE_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
namespace DovoPasteFocus {
  public static class Native {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    public static string GetClassName(IntPtr hwnd) {
      StringBuilder sb = new StringBuilder(256);
      int len = GetClassNameW(hwnd, sb, sb.Capacity);
      return len > 0 ? sb.ToString(0, len) : "";
    }
  }
}
"@
$req = $env:DOVO_PASTE_TARGET | ConvertFrom-Json
if ($req -and $req.hwnd) {
  $hwnd = [IntPtr][Convert]::ToInt64($req.hwnd, 16)
  if ($hwnd -ne [IntPtr]::Zero -and [DovoPasteFocus.Native]::IsWindow($hwnd) -and [DovoPasteFocus.Native]::IsWindowVisible($hwnd)) {
    [uint32]$targetPid = 0
    [void][DovoPasteFocus.Native]::GetWindowThreadProcessId($hwnd, [ref]$targetPid)
    $cls = [DovoPasteFocus.Native]::GetClassName($hwnd)
    $startOk = $true
    if ($req.startTicks) {
      try {
        $ticks = [System.Diagnostics.Process]::GetProcessById([int]$targetPid).StartTime.ToUniversalTime().Ticks.ToString()
        if ($ticks -and $ticks -ne $req.startTicks) { $startOk = $false }
      } catch { $startOk = $false }
    }
    if ($targetPid -eq [uint32]$req.pid -and $startOk -and (-not $req.className -or $cls -eq $req.className)) {
      if ([DovoPasteFocus.Native]::GetForegroundWindow() -ne $hwnd) {
        [void][DovoPasteFocus.Native]::SetForegroundWindow($hwnd)
        for ($i = 0; $i -lt 20; $i++) {
          if ([DovoPasteFocus.Native]::GetForegroundWindow() -eq $hwnd) { break }
          Start-Sleep -Milliseconds 15
        }
      }
    }
  }
}
Start-Sleep -Milliseconds 40
[System.Windows.Forms.SendKeys]::SendWait('^v')
`

async function runDarwinPaste(payload: {
  target: {
    pid: number
    bundleId: string
    launchTimeMs: number
  } | null
  selfPid: number
  allowSelf: boolean
}): Promise<{ ok: boolean; reason?: string }> {
  const { stdout } = await run(
    '/usr/bin/osascript',
    ['-l', 'JavaScript', '-e', DARWIN_PASTE_SCRIPT, '--', JSON.stringify(payload)],
    { timeout: 3000, windowsHide: true },
  )
  try {
    const parsed: unknown = JSON.parse(stdout.trim())
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>
      return {
        ok: Boolean(record.ok),
        reason: typeof record.reason === 'string' ? record.reason : undefined,
      }
    }
  } catch {}
  return { ok: false, reason: 'failed' }
}

export type DirectPasteMode = 'dovo-webcontents' | 'os-paste' | 'deactivate-then-retry' | 'skip'

/** Decides how direct paste dispatches without ever sending an OS Cmd+V while Dovo is frontmost. */
export function resolveDirectPasteMode(input: {
  hasLiveDovoWindow: boolean
  externalTarget: boolean
  frontmostIsSelf: boolean
  allowSelf: boolean
}): DirectPasteMode {
  if (input.hasLiveDovoWindow) return 'dovo-webcontents'
  if (input.frontmostIsSelf && !input.allowSelf) return 'deactivate-then-retry'
  if (input.externalTarget || input.allowSelf) return 'os-paste'
  return 'skip'
}

export async function pasteToActiveApplication(
  target?: PasteTarget & { allowBestEffortFallback?: boolean },
): Promise<PasteDeliveryResult> {
  const dovoWindow = target?.dovoWindow
  const hasVerifiedDovoWindow = Boolean(
    dovoWindow && !dovoWindow.isDestroyed() && !dovoWindow.webContents.isDestroyed(),
  )
  if (hasVerifiedDovoWindow && dovoWindow) {
    try {
      if (dovoWindow.isMinimized()) dovoWindow.restore()
      dovoWindow.show?.()
      dovoWindow.focus()
      dovoWindow.webContents.focus?.()
      if (typeof dovoWindow.isFocused === 'function') {
        for (let i = 0; i < 12; i++) {
          if (dovoWindow.isFocused()) break
          await new Promise((resolve) => setTimeout(resolve, 15))
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 45))
      if (!dovoWindow.isDestroyed() && !dovoWindow.webContents.isDestroyed()) {
        let focusedContents: Electron.WebContents | null = null
        try {
          const wc = (electron as { webContents?: typeof electron.webContents }).webContents
          if (typeof wc?.getFocusedWebContents === 'function') {
            focusedContents = wc.getFocusedWebContents()
          }
        } catch {
          focusedContents = null
        }
        const targetContents =
          focusedContents &&
          !focusedContents.isDestroyed() &&
          focusedContents !== target?.popupWebContents
            ? focusedContents
            : dovoWindow.webContents
        targetContents.paste()
        return { status: 'pasted', reason: 'verified-dovo', targetApp: 'Dovo Studio' }
      }
      return { status: 'copied-only', reason: 'target-verification-failed' }
    } catch {
      return { status: 'copied-only', reason: 'automation-unavailable' }
    }
  }

  const identity = target?.windowId ? decodeWindowIdentity(target.windowId) : null
  // When no Dovo window was focused prior to opening the launcher, a captured self PID means
  // captureWindow() raced with the popup becoming frontmost — never paste back into ourselves.
  const allowBestEffort = target?.allowBestEffortFallback !== false
  const options = { timeout: 2500, windowsHide: true }

  try {
    if (process.platform === 'darwin') {
      const darwinTarget =
        identity?.platform === 'darwin' && identity.pid !== process.pid
          ? {
              pid: identity.pid,
              bundleId: identity.bundleId,
              launchTimeMs: identity.launchTimeMs,
            }
          : null
      if (!darwinTarget) {
        if (!allowBestEffort) return { status: 'copied-only', reason: 'target-missing' }
        target?.deactivateApp?.()
        await new Promise((resolve) => setTimeout(resolve, 60))
      }
      const first = await runDarwinPaste({
        target: darwinTarget,
        selfPid: process.pid,
        allowSelf: false,
      })
      if (first.ok) {
        return {
          status: 'pasted',
          reason: darwinTarget ? 'verified-external' : 'best-effort-allowed',
          targetApp: darwinTarget?.bundleId,
        }
      }
      let reason = first.reason
      if (reason === 'still-self' && target?.deactivateApp) {
        target.deactivateApp()
        await new Promise((resolve) => setTimeout(resolve, 60))
        const second = await runDarwinPaste({
          target: darwinTarget,
          selfPid: process.pid,
          allowSelf: false,
        })
        if (second.ok) {
          return {
            status: 'pasted',
            reason: darwinTarget ? 'verified-external' : 'best-effort-allowed',
            targetApp: darwinTarget?.bundleId,
          }
        }
        reason = second.reason
      }
      if (reason === 'accessibility-denied' && !promptedDarwinAccessibility) {
        promptedDarwinAccessibility = true
        try {
          const sp = (electron as { systemPreferences?: typeof electron.systemPreferences })
            .systemPreferences
          sp?.isTrustedAccessibilityClient?.(true)
        } catch {}
      }
      return {
        status: 'copied-only',
        reason:
          reason === 'accessibility-denied'
            ? 'automation-unavailable'
            : darwinTarget
              ? 'target-verification-failed'
              : 'automation-unavailable',
      }
    }

    if (process.platform === 'win32') {
      const winTarget =
        identity?.platform === 'win32' && identity.pid !== process.pid ? identity : null
      if (winTarget) {
        await run(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', WIN32_FOCUS_AND_PASTE_SCRIPT],
          {
            ...options,
            timeout: 3500,
            env: { ...process.env, DOVO_PASTE_TARGET: JSON.stringify(winTarget) },
          },
        )
        return { status: 'pasted', reason: 'verified-external' }
      }
      const decision = evaluatePasteDelivery({
        hasVerifiedDovoWindow: false,
        hasCapturedExternalTarget: Boolean(target?.windowId),
        externalTargetVerified: false,
        allowBestEffortFallback: allowBestEffort,
      })
      if (decision.dispatch === 'copy-only') {
        return { status: 'copied-only', reason: decision.reason }
      }
      await new Promise((resolve) => setTimeout(resolve, 90))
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
      return { status: 'pasted', reason: 'best-effort-allowed' }
    }

    if (process.env.WAYLAND_DISPLAY) {
      const decision = evaluatePasteDelivery({
        hasVerifiedDovoWindow: false,
        hasCapturedExternalTarget: false,
        externalTargetVerified: false,
        allowBestEffortFallback: allowBestEffort,
      })
      if (decision.dispatch === 'copy-only') {
        return { status: 'copied-only', reason: decision.reason }
      }
      await new Promise((resolve) => setTimeout(resolve, 90))
      try {
        await run('wtype', ['-M', 'ctrl', '-k', 'v', '-m', 'ctrl'], options)
      } catch {
        await run('ydotool', ['key', '29:1', '47:1', '47:0', '29:0'], options)
      }
      return { status: 'pasted', reason: 'best-effort-allowed' }
    }

    if (identity?.platform === 'linux') {
      let verified = false
      try {
        await verifyLinuxIdentity(identity)
        await run('xdotool', ['windowactivate', '--sync', identity.wid], options)
        verified = true
      } catch {
        verified = false
      }
      const decision = evaluatePasteDelivery({
        hasVerifiedDovoWindow: false,
        hasCapturedExternalTarget: true,
        externalTargetVerified: verified,
        allowBestEffortFallback: allowBestEffort,
      })
      if (decision.dispatch !== 'os-paste-verified') {
        return { status: 'copied-only', reason: 'target-verification-failed' }
      }
      await run('xdotool', ['key', '--clearmodifiers', 'ctrl+v'], options)
      return { status: 'pasted', reason: 'verified-external' }
    }

    const fallbackDecision = evaluatePasteDelivery({
      hasVerifiedDovoWindow: false,
      hasCapturedExternalTarget: Boolean(target?.windowId),
      externalTargetVerified: false,
      allowBestEffortFallback: allowBestEffort,
    })
    if (fallbackDecision.dispatch === 'copy-only') {
      return { status: 'copied-only', reason: fallbackDecision.reason }
    }
    await new Promise((resolve) => setTimeout(resolve, 90))
    await run('xdotool', ['key', '--clearmodifiers', 'ctrl+v'], options)
    return { status: 'pasted', reason: 'best-effort-allowed' }
  } catch {
    // The text is already on the clipboard; report copy-only so UI can inform the user.
    return { status: 'copied-only', reason: 'automation-unavailable' }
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
