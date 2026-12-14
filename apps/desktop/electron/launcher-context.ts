import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  decodeWindowIdentity,
  verifyLinuxIdentity,
  WindowManagementError,
} from './launcher-windows.js'

export interface ApplicationContext {
  app: string
  title?: string
  url?: string
  file?: string
}

export type ApplicationContextErrorCode =
  | 'unsupported'
  | 'permission-denied'
  | 'stale'
  | 'private'
  | 'failed'

export class ApplicationContextError extends Error {
  readonly code: ApplicationContextErrorCode

  constructor(code: ApplicationContextErrorCode, message: string) {
    super(message)
    this.name = 'ApplicationContextError'
    this.code = code
  }
}

const X11_TIMEOUT_MS = 5000
const DARWIN_TIMEOUT_MS = 6000
const WIN32_TIMEOUT_MS = 8000
const MAX_BUFFER_BYTES = 256 * 1024
const MAX_APP_LENGTH = 128
const MAX_TITLE_LENGTH = 256
const MAX_URL_LENGTH = 512
const MAX_FILE_LENGTH = 1024

const EMBEDDED_HTTP_URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi
const SCHEMELESS_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d{1,5})?(?:[/?#]\S*)?$/i
const SENSITIVE_FILE_EXT_RE = /\.(?:kdbx|1pux|keychain|keychain-db)$/i

const PRIVATE_BROWSER_TITLE_RE =
  /\b(?:incognito|inprivate|private\s+browsing|private\s+window|private\s+tab|tor\s+browser|privates?\s+(?:fenster|browsen|surfen)|inkognito|navigation\s+priv[ée]e|navegaci[óo]n\s+privada|ventana\s+privada)\b/i

const PRIVATE_WINDOW_SUFFIX_RE =
  /\s(?:[-–—]\s*(?:inprivate|incognito|private\s+browsing|tor\s+browser)|[[(](?:incognito|inprivate|private\s+browsing)[\])])$/i

const DARWIN_SENSITIVE_BUNDLE_PREFIXES = [
  'com.apple.keychainaccess',
  'com.apple.passwords',
  'com.apple.securityagent',
  'com.agilebits.onepassword',
  'com.1password.',
  'com.bitwarden.',
  'org.keepassxc.',
  'com.dashlane.',
  'com.lastpass.',
  'in.sinew.enpass',
  'com.nordpass.',
  'ch.protonmail.pass',
  'me.proton.pass',
  'org.torproject.torbrowser',
]

const SENSITIVE_APP_NAMES = new Set([
  '1password',
  'bitwarden',
  'keepass',
  'keepass2',
  'keepassxc',
  'dashlane',
  'lastpass',
  'enpass',
  'nordpass',
  'protonpass',
  'proton-pass',
  'proton pass',
  'keychain access',
  'passwords',
  'seahorse',
  'org.gnome.seahorse',
  'kwalletmanager',
  'pinentry',
  'pinentry-gtk',
  'pinentry-gtk-2',
  'pinentry-qt',
  'pinentry-gnome3',
  'gcr-prompter',
  'ssh-askpass',
  'ksshaskpass',
  'polkit-gnome-authentication-agent-1',
  'polkit-kde-authentication-agent-1',
  'credentialuibroker',
  'consent',
  'tor',
  'torbrowser',
  'tor browser',
])

const DARWIN_BROWSER_BUNDLES = new Set([
  'com.apple.safari',
  'com.apple.safaritechnologypreview',
  'com.google.chrome',
  'com.google.chrome.beta',
  'com.google.chrome.canary',
  'com.google.chrome.dev',
  'org.chromium.chromium',
  'com.microsoft.edgemac',
  'com.microsoft.edgemac.beta',
  'com.microsoft.edgemac.dev',
  'com.microsoft.edgemac.canary',
  'com.brave.browser',
  'com.brave.browser.beta',
  'com.brave.browser.nightly',
  'company.thebrowser.browser',
  'com.vivaldi.vivaldi',
  'com.operasoftware.opera',
  'com.operasoftware.operagx',
  'org.mozilla.firefox',
  'org.mozilla.firefoxdeveloperedition',
  'org.mozilla.nightly',
  'app.zen-browser.zen',
  'net.waterfox.waterfox',
  'io.gitlab.librewolf-community.librewolf',
  'com.kagi.kagimacos',
])

const WIN32_BROWSER_PROCESSES = new Set([
  'chrome',
  'msedge',
  'brave',
  'firefox',
  'vivaldi',
  'opera',
  'arc',
  'chromium',
  'zen',
  'waterfox',
  'librewolf',
  'floorp',
])

const SENSITIVE_DOT_SEGMENTS = new Set([
  '1password',
  'onepassword',
  'bitwarden',
  'keepass',
  'keepass2',
  'keepassxc',
  'dashlane',
  'lastpass',
  'enpass',
  'nordpass',
  'protonpass',
  'proton-pass',
  'seahorse',
  'kwalletmanager',
  'pinentry',
  'torbrowser',
])

const LINUX_BROWSER_CLASSES = new Set([
  'firefox',
  'firefox-esr',
  'navigator',
  'google-chrome',
  'chromium',
  'chromium-browser',
  'brave-browser',
  'microsoft-edge',
  'vivaldi-stable',
  'opera',
  'zen',
  'librewolf',
  'epiphany',
  'org.mozilla.firefox',
  'com.google.chrome',
  'com.brave.browser',
  'com.microsoft.edge',
])

function isErrnoCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === code
  )
}

function normalizeToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\.exe$/i, '')
}

function isSensitiveDarwinBundle(bundleId: string): boolean {
  const lower = bundleId.trim().toLowerCase()
  if (!lower) return false
  return DARWIN_SENSITIVE_BUNDLE_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(prefix),
  )
}

function isSensitiveAppCandidate(...candidates: readonly (string | undefined)[]): boolean {
  for (const candidate of candidates) {
    if (!candidate) continue
    const normalized = normalizeToken(candidate)
    if (!normalized) continue
    if (SENSITIVE_APP_NAMES.has(normalized)) return true
    for (const part of normalized.split(/[\s,/]+/)) {
      if (!part) continue
      if (SENSITIVE_APP_NAMES.has(part)) return true
      for (const seg of part.split('.')) {
        if (seg && SENSITIVE_DOT_SEGMENTS.has(seg)) return true
      }
    }
  }
  return false
}

function isKnownBrowser(
  platform: 'darwin' | 'win32' | 'linux',
  ...candidates: readonly (string | undefined)[]
): boolean {
  for (const candidate of candidates) {
    if (!candidate) continue
    const lower = normalizeToken(candidate)
    if (!lower) continue
    if (platform === 'darwin' && DARWIN_BROWSER_BUNDLES.has(lower)) return true
    if (platform === 'win32' && WIN32_BROWSER_PROCESSES.has(lower)) return true
    if (platform === 'linux') {
      if (LINUX_BROWSER_CLASSES.has(lower)) return true
      for (const part of lower.split(/\s+/)) {
        if (LINUX_BROWSER_CLASSES.has(part)) return true
      }
    }
  }
  return false
}

function isPrivateTitle(title: string, isBrowser: boolean): boolean {
  if (!title) return false
  if (isBrowser) return PRIVATE_BROWSER_TITLE_RE.test(title)
  return PRIVATE_WINDOW_SUFFIX_RE.test(title)
}

function isControlOrBidiCode(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  )
}

function hasAsciiControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function stripControlAndBidi(raw: string, replacement: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    out += isControlOrBidiCode(raw.charCodeAt(i)) ? replacement : raw[i]
  }
  return out
}

function cleanSingleLine(raw: string): string {
  return stripControlAndBidi(raw, ' ').replace(/\s+/g, ' ').trim()
}

function sanitizeAppName(raw: string): string {
  return cleanSingleLine(raw).slice(0, MAX_APP_LENGTH).trim()
}

function sanitizeBrowserUrl(raw: unknown, allowSchemeless = false): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = stripControlAndBidi(raw, '').trim()
  if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) return undefined

  let candidate = trimmed
  if (!/^https?:\/\//i.test(candidate)) {
    if (!allowSchemeless || candidate.includes('@') || !SCHEMELESS_HOST_RE.test(candidate)) {
      return undefined
    }
    candidate = 'https://' + candidate
  }

  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
  if (!parsed.hostname) return undefined

  parsed.username = ''
  parsed.password = ''
  parsed.search = ''
  parsed.hash = ''

  const stripped = parsed.toString()
  return stripped.length <= MAX_URL_LENGTH ? stripped : stripped.slice(0, MAX_URL_LENGTH)
}

function sanitizeTitle(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  let cleaned = cleanSingleLine(raw)
  if (!cleaned) return undefined

  cleaned = cleaned.replace(EMBEDDED_HTTP_URL_RE, (match) => {
    const trailing = /[),.;:!?]+$/.exec(match)?.[0] ?? ''
    const core = trailing ? match.slice(0, -trailing.length) : match
    const stripped = sanitizeBrowserUrl(core, false)
    return stripped ? stripped + trailing : match
  })

  if (cleaned.length > MAX_TITLE_LENGTH) {
    cleaned = cleaned.slice(0, MAX_TITLE_LENGTH).trimEnd()
  }
  return cleaned || undefined
}

function sanitizeFilePath(
  raw: unknown,
  platform: 'darwin' | 'win32' | 'linux',
): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 2048 || hasAsciiControlChar(trimmed)) return undefined

  let resolved: string
  if (/^file:\/\//i.test(trimmed)) {
    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch {
      return undefined
    }
    if (parsed.protocol !== 'file:') return undefined
    if (parsed.hostname && parsed.hostname.toLowerCase() !== 'localhost') return undefined
    parsed.search = ''
    parsed.hash = ''
    try {
      resolved = fileURLToPath(parsed, { windows: platform === 'win32' })
    } catch {
      return undefined
    }
  } else if (platform === 'win32') {
    if (!/^[A-Za-z]:[\\/]/.test(trimmed)) return undefined
    resolved = win32.normalize(trimmed)
  } else {
    if (!trimmed.startsWith('/')) return undefined
    resolved = trimmed
  }

  if (
    !resolved ||
    resolved.length > MAX_FILE_LENGTH ||
    hasAsciiControlChar(resolved) ||
    SENSITIVE_FILE_EXT_RE.test(resolved)
  ) {
    return undefined
  }
  return resolved
}

function execCommand(
  file: string,
  args: string[],
  options: { timeout: number; stdin?: string },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        timeout: options.timeout,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER_BYTES,
      },
      (error, stdout) => {
        if (error) {
          reject(error)
          return
        }
        resolve(stdout)
      },
    )
    if (options.stdin !== undefined) {
      child.stdin?.on('error', () => {})
      child.stdin?.end(options.stdin)
    }
  })
}

function parseJsonResponse(stdout: string): Record<string, unknown> {
  const cleaned = stdout.replace(/^\uFEFF/, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    throw new ApplicationContextError(
      'failed',
      'Received an invalid response from the OS context API.',
    )
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApplicationContextError(
      'failed',
      'Received an invalid response from the OS context API.',
    )
  }
  return parsed as Record<string, unknown>
}

function throwScriptError(response: Record<string, unknown>): never {
  const code = response.code
  const message =
    typeof response.message === 'string' && response.message.trim()
      ? response.message.trim()
      : 'Could not read active application context.'
  if (
    code === 'unsupported' ||
    code === 'permission-denied' ||
    code === 'stale' ||
    code === 'private'
  ) {
    throw new ApplicationContextError(code, message)
  }
  throw new ApplicationContextError('failed', message)
}

// --- Linux X11 driver ---

function assertLinuxX11Supported() {
  if (
    process.env.WAYLAND_DISPLAY ||
    (process.env.XDG_SESSION_TYPE?.toLowerCase() === 'wayland' && !process.env.DISPLAY)
  ) {
    throw new ApplicationContextError(
      'unsupported',
      'Application context is not supported on Wayland sessions. Use an X11 session instead.',
    )
  }
  if (!process.env.DISPLAY) {
    throw new ApplicationContextError('unsupported', 'No X11 display is available.')
  }
}

function decodeXpropQuotedString(raw: string): string {
  const bytes: number[] = []
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1]
      if (/^[0-7]$/.test(next)) {
        const octal = raw.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? next
        bytes.push(Number.parseInt(octal, 8) & 0xff)
        i += octal.length
        continue
      }
      if (next === 'n') bytes.push(0x0a)
      else if (next === 'r') bytes.push(0x0d)
      else if (next === 't') bytes.push(0x09)
      else bytes.push(...Buffer.from(next, 'utf8'))
      i++
      continue
    }
    bytes.push(...Buffer.from(raw[i], 'utf8'))
  }
  return Buffer.from(bytes).toString('utf8')
}

function parseXpropQuotedValues(lineValue: string): string[] {
  return [...lineValue.matchAll(/"((?:\\.|[^"\\])*)"/g)].map((match) =>
    decodeXpropQuotedString(match[1]),
  )
}

function parseLinuxContextProps(stdout: string) {
  const netNameMatch = /^_NET_WM_NAME\([^)]*\)\s*=\s*(.+)$/m.exec(stdout)
  const wmNameMatch = /^WM_NAME\([^)]*\)\s*=\s*(.+)$/m.exec(stdout)
  const classMatch = /^WM_CLASS\([^)]*\)\s*=\s*(.+)$/m.exec(stdout)

  const netName = netNameMatch ? parseXpropQuotedValues(netNameMatch[1])[0] : undefined
  const wmName = wmNameMatch ? parseXpropQuotedValues(wmNameMatch[1])[0] : undefined
  const wmClassParts = classMatch ? parseXpropQuotedValues(classMatch[1]) : []

  return {
    title: netName ?? wmName,
    wmClassParts,
  }
}

async function readLinuxContext(
  identity: Extract<NonNullable<ReturnType<typeof decodeWindowIdentity>>, { platform: 'linux' }>,
): Promise<ApplicationContext> {
  if (isSensitiveAppCandidate(identity.wmClass)) {
    throw new ApplicationContextError(
      'private',
      'Password managers and credential dialogs are excluded from application context.',
    )
  }

  let verifiedProps: Awaited<ReturnType<typeof verifyLinuxIdentity>>
  try {
    verifiedProps = await verifyLinuxIdentity(identity)
  } catch (error) {
    if (error instanceof WindowManagementError) {
      const code: ApplicationContextErrorCode =
        error.code === 'no-saved-geometry' ? 'failed' : error.code
      throw new ApplicationContextError(code, error.message)
    }
    throw error
  }

  let stdout: string
  try {
    stdout = await execCommand(
      'xprop',
      ['-id', identity.wid, '_NET_WM_NAME', 'WM_NAME', 'WM_CLASS'],
      { timeout: X11_TIMEOUT_MS },
    )
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) {
      throw new ApplicationContextError(
        'unsupported',
        'Linux X11 application context requires xprop to be installed.',
      )
    }
    throw new ApplicationContextError('stale', 'The target window is no longer available.')
  }

  const parsed = parseLinuxContextProps(stdout)
  if (identity.wmClass !== '' && parsed.wmClassParts.join(' ').slice(0, 512) !== identity.wmClass) {
    throw new ApplicationContextError('stale', 'The target window is no longer available.')
  }
  const appCandidate =
    parsed.wmClassParts[1] || parsed.wmClassParts[0] || verifiedProps.wmClass || identity.wmClass

  if (isSensitiveAppCandidate(...parsed.wmClassParts, verifiedProps.wmClass, appCandidate)) {
    throw new ApplicationContextError(
      'private',
      'Password managers and credential dialogs are excluded from application context.',
    )
  }

  const rawTitle = parsed.title ?? ''
  const browser = isKnownBrowser(
    'linux',
    ...parsed.wmClassParts,
    verifiedProps.wmClass,
    appCandidate,
  )
  if (isPrivateTitle(rawTitle, browser)) {
    throw new ApplicationContextError(
      'private',
      'Private browsing windows are excluded from application context.',
    )
  }

  const app = sanitizeAppName(appCandidate)
  if (!app) {
    throw new ApplicationContextError('failed', 'Could not determine the active application name.')
  }

  const title = sanitizeTitle(rawTitle)
  return title ? { app, title } : { app }
}

// --- macOS JXA driver ---

const DARWIN_CONTEXT_SCRIPT = String.raw`
ObjC.import('AppKit')
ObjC.import('ApplicationServices')
ObjC.import('CoreGraphics')
ObjC.import('Foundation')

function unwrapStr(value) {
  if (!value || (typeof value.isNil === 'function' && value.isNil())) return ''
  return String(ObjC.unwrap(value) || '')
}

function safe(fn) {
  try { return fn() } catch (e) { return null }
}

function safeAttr(el, name) {
  return safe(function () { return el.attributes.byName(name).value() })
}

function listOnScreenWindows() {
  const raw = $.CGWindowListCopyWindowInfo(
    $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements,
    $.kCGNullWindowID
  )
  if (!raw || raw.isNil()) return []
  return ObjC.deepUnwrap(raw) || []
}

function verifyTarget(req) {
  const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(req.pid)
  if (!app || app.isNil() || app.terminated) return null
  if (unwrapStr(app.bundleIdentifier) !== req.bundleId) return null
  const launchDate = app.launchDate
  const launchTimeMs =
    launchDate && !launchDate.isNil() ? Math.round(launchDate.timeIntervalSince1970 * 1000) : 0
  if (req.launchTimeMs && launchTimeMs && Math.abs(launchTimeMs - req.launchTimeMs) > 2000) {
    return null
  }
  const windows = listOnScreenWindows()
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i]
    if (
      w.kCGWindowOwnerPID === req.pid &&
      w.kCGWindowNumber === req.windowNumber &&
      w.kCGWindowLayer === 0 &&
      w.kCGWindowBounds &&
      w.kCGWindowBounds.Width > 0 &&
      w.kCGWindowBounds.Height > 0
    ) {
      return {
        appName: unwrapStr(app.localizedName),
        bounds: {
          x: Math.round(w.kCGWindowBounds.X),
          y: Math.round(w.kCGWindowBounds.Y),
          width: Math.round(w.kCGWindowBounds.Width),
          height: Math.round(w.kCGWindowBounds.Height),
        },
      }
    }
  }
  return null
}

function findAccessibilityWindow(proc, cgBounds) {
  const wins = safe(function () { return proc.windows() }) || []
  let best = null
  let bestDist = Infinity
  for (let i = 0; i < wins.length; i++) {
    try {
      const pos = wins[i].position()
      const sz = wins[i].size()
      const dist =
        Math.abs(pos[0] - cgBounds.x) +
        Math.abs(pos[1] - cgBounds.y) +
        Math.abs(sz[0] - cgBounds.width) +
        Math.abs(sz[1] - cgBounds.height)
      if (dist < bestDist) {
        bestDist = dist
        best = wins[i]
      }
    } catch (e) {}
  }
  return bestDist <= 12 ? best : null
}

function toStringValue(value) {
  if (typeof value === 'string') return value
  if (!value) return ''
  if (typeof value.absoluteString !== 'undefined') return unwrapStr(value.absoluteString)
  if (typeof value.isNil === 'function') return unwrapStr(value)
  return String(value)
}

function run() {
  const stdinData = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  const reqText = unwrapStr($.NSString.alloc.initWithDataEncoding(stdinData, $.NSUTF8StringEncoding))
  const req = JSON.parse(reqText)

  if (!$.AXIsProcessTrusted()) {
    return JSON.stringify({
      ok: false,
      code: 'permission-denied',
      message:
        'Accessibility permission is required to read active application context on macOS. Enable it in System Settings > Privacy & Security > Accessibility.',
    })
  }

  const verified = verifyTarget(req)
  if (!verified) {
    return JSON.stringify({
      ok: false,
      code: 'stale',
      message: 'The target window is no longer available.',
    })
  }

  try {
    const se = Application('System Events')
    const procs = se.processes.whose({ unixId: req.pid })()
    if (!procs || !procs.length) {
      return JSON.stringify({
        ok: false,
        code: 'stale',
        message: 'The target window is no longer available.',
      })
    }
    const proc = procs[0]

    const focused = safeAttr(proc, 'AXFocusedUIElement')
    if (focused) {
      const fRole = String(safe(function () { return focused.role() }) || '')
      const fSubrole = String(safe(function () { return focused.subrole() }) || '')
      if (fRole === 'AXSecureTextField' || fSubrole === 'AXSecureTextField') {
        return JSON.stringify({
          ok: false,
          code: 'private',
          message: 'Password fields are excluded from application context.',
        })
      }
    }

    const axWin = findAccessibilityWindow(proc, verified.bounds)
    if (!axWin || Boolean(safeAttr(axWin, 'AXMinimized'))) {
      return JSON.stringify({
        ok: false,
        code: 'stale',
        message: 'The target window is no longer available.',
      })
    }

    const title = toStringValue(safeAttr(axWin, 'AXTitle') || safe(function () { return axWin.name() }))
    const description = toStringValue(safeAttr(axWin, 'AXDescription'))
    const doc = toStringValue(safeAttr(axWin, 'AXDocument'))
    const appName = verified.appName || String(safe(function () { return proc.name() }) || '')

    let webAreaUrl = ''
    let addressBarUrl = ''

    if (req.isBrowser) {
      const privatePhraseRe = /\b(?:incognito|inprivate|private\s+browsing|private\s+window|private\s+tab|tor\s+browser)\b/i
      const privateExactRe = /^private$/i
      const skipDescend = {
        AXWebArea: true,
        AXList: true,
        AXTable: true,
        AXOutline: true,
        AXMenu: true,
        AXMenuBar: true,
        AXSheet: true,
        AXDrawer: true,
      }
      const queue = [{ el: axWin, depth: 0 }]
      let visited = 0
      while (queue.length > 0 && visited < 80) {
        const current = queue.shift()
        visited++
        const node = current.el
        const role = String(safe(function () { return node.role() }) || '')
        const subrole = String(safe(function () { return node.subrole() }) || '')
        if (role === 'AXSecureTextField' || subrole === 'AXSecureTextField') {
          if (Boolean(safeAttr(node, 'AXFocused'))) {
            return JSON.stringify({
              ok: false,
              code: 'private',
              message: 'Password fields are excluded from application context.',
            })
          }
          continue
        }

        const nTitle = toStringValue(safeAttr(node, 'AXTitle'))
        const nDesc = toStringValue(safeAttr(node, 'AXDescription'))
        const nId = toStringValue(safeAttr(node, 'AXIdentifier'))

        if (
          role === 'AXWindow' ||
          role === 'AXToolbar' ||
          role === 'AXButton' ||
          role === 'AXMenuButton' ||
          role === 'AXStaticText' ||
          role === 'AXGroup'
        ) {
          let label = nTitle + ' ' + nDesc
          let stVal = ''
          if (role === 'AXStaticText') {
            stVal = toStringValue(safeAttr(node, 'AXValue'))
            if (stVal.length <= 64) label += ' ' + stVal
          }
          if (
            privatePhraseRe.test(label) ||
            /private|incognito|inprivate/i.test(nId) ||
            ((role === 'AXButton' || role === 'AXStaticText' || role === 'AXMenuButton') &&
              (privateExactRe.test(nTitle.trim()) ||
                privateExactRe.test(nDesc.trim()) ||
                (role === 'AXStaticText' && privateExactRe.test(stVal.trim()))))
          ) {
            return JSON.stringify({
              ok: false,
              code: 'private',
              message: 'Private browsing windows are excluded from application context.',
            })
          }
        }

        if (role === 'AXWebArea') {
          if (!webAreaUrl) {
            webAreaUrl = toStringValue(safeAttr(node, 'AXURL'))
          }
          continue
        }

        if (!addressBarUrl && (role === 'AXTextField' || role === 'AXComboBox')) {
          const isAddress =
            nId === 'WEB_BROWSER_ADDRESS_AND_SEARCH_FIELD' ||
            /urlbar|omnibox|address/i.test(nId) ||
            /\b(?:address|location|url)\b/i.test(nDesc + ' ' + nTitle)
          if (isAddress && !Boolean(safeAttr(node, 'AXFocused'))) {
            const val = toStringValue(safeAttr(node, 'AXValue'))
            if (val && val.length <= 2048) addressBarUrl = val
          }
        }

        if (current.depth < 5 && !skipDescend[role]) {
          const children = safe(function () { return node.uiElements() }) || []
          for (let i = 0; i < children.length && queue.length + visited < 120; i++) {
            queue.push({ el: children[i], depth: current.depth + 1 })
          }
        }
      }
    }

    return JSON.stringify({
      ok: true,
      app: appName,
      title: title,
      description: description,
      document: doc,
      webAreaUrl: webAreaUrl,
      addressBarUrl: addressBarUrl,
    })
  } catch (e) {
    const msg = String(e && e.message ? e.message : e)
    if (/-1743|-25211|not authorized|assistive/i.test(msg)) {
      return JSON.stringify({
        ok: false,
        code: 'permission-denied',
        message:
          'Accessibility and System Events Automation permissions are required to read application context on macOS.',
      })
    }
    return JSON.stringify({ ok: false, code: 'failed', message: msg })
  }
}
`

async function readDarwinContext(
  identity: Extract<NonNullable<ReturnType<typeof decodeWindowIdentity>>, { platform: 'darwin' }>,
): Promise<ApplicationContext> {
  if (isSensitiveDarwinBundle(identity.bundleId) || isSensitiveAppCandidate(identity.bundleId)) {
    throw new ApplicationContextError(
      'private',
      'Password managers and credential dialogs are excluded from application context.',
    )
  }

  const browser = isKnownBrowser('darwin', identity.bundleId)
  let stdout: string
  try {
    stdout = await execCommand(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', DARWIN_CONTEXT_SCRIPT],
      {
        timeout: DARWIN_TIMEOUT_MS,
        stdin: JSON.stringify({
          pid: identity.pid,
          bundleId: identity.bundleId,
          launchTimeMs: identity.launchTimeMs,
          windowNumber: identity.windowNumber,
          isBrowser: browser,
        }),
      },
    )
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) {
      throw new ApplicationContextError(
        'unsupported',
        'macOS application context requires /usr/bin/osascript.',
      )
    }
    throw new ApplicationContextError('failed', 'Failed to read macOS application context.')
  }

  const response = parseJsonResponse(stdout)
  if (!response.ok) throwScriptError(response)

  const rawApp = typeof response.app === 'string' ? response.app : ''
  const rawTitle = typeof response.title === 'string' ? response.title : ''
  const rawDescription = typeof response.description === 'string' ? response.description : ''

  if (isSensitiveAppCandidate(rawApp, identity.bundleId)) {
    throw new ApplicationContextError(
      'private',
      'Password managers and credential dialogs are excluded from application context.',
    )
  }
  if (
    response.isPrivate === true ||
    isPrivateTitle(rawTitle, browser) ||
    (browser && isPrivateTitle(rawDescription, true))
  ) {
    throw new ApplicationContextError(
      'private',
      'Private browsing windows are excluded from application context.',
    )
  }

  const app = sanitizeAppName(rawApp || identity.bundleId.split('.').at(-1) || identity.bundleId)
  if (!app) {
    throw new ApplicationContextError('failed', 'Could not determine the active application name.')
  }

  const title = sanitizeTitle(rawTitle)
  const url = browser
    ? (sanitizeBrowserUrl(response.webAreaUrl, false) ??
      sanitizeBrowserUrl(response.addressBarUrl, true) ??
      sanitizeBrowserUrl(response.document, false))
    : undefined
  const file = sanitizeFilePath(response.document, 'darwin')

  const result: ApplicationContext = { app }
  if (title) result.title = title
  if (url) result.url = url
  if (file) result.file = file
  return result
}

// --- Windows PowerShell + Win32/UIA driver ---

const WIN32_CONTEXT_SCRIPT = String.raw`
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

namespace DovoLauncherContext {
  public static class Native {
    public const uint GA_ROOT = 2;
    public const int DWMWA_CLOAKED = 14;

    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hwnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hwnd, StringBuilder lpString, int nMaxCount);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

    public static string GetClassName(IntPtr hwnd) {
      StringBuilder sb = new StringBuilder(256);
      int len = GetClassNameW(hwnd, sb, sb.Capacity);
      return len > 0 ? sb.ToString(0, len) : "";
    }

    public static string GetWindowText(IntPtr hwnd) {
      StringBuilder sb = new StringBuilder(512);
      int len = GetWindowTextW(hwnd, sb, sb.Capacity);
      return len > 0 ? sb.ToString(0, len) : "";
    }

    public static bool IsCloaked(IntPtr hwnd) {
      int cloaked = 0;
      int hr = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out cloaked, Marshal.SizeOf(typeof(int)));
      return hr == 0 && cloaked != 0;
    }
  }
}
"@

$req = [Console]::In.ReadToEnd() | ConvertFrom-Json

function Get-StartTicks([uint32]$procId) {
  try { return [System.Diagnostics.Process]::GetProcessById([int]$procId).StartTime.ToUniversalTime().Ticks.ToString() }
  catch { return '' }
}

function Verify-Window($req) {
  $hwnd = [IntPtr][Convert]::ToInt64($req.hwnd, 16)
  if ($hwnd -eq [IntPtr]::Zero) { return $null }
  if (-not [DovoLauncherContext.Native]::IsWindow($hwnd)) { return $null }
  if (-not [DovoLauncherContext.Native]::IsWindowVisible($hwnd)) { return $null }
  if ([DovoLauncherContext.Native]::IsIconic($hwnd)) { return $null }
  if ([DovoLauncherContext.Native]::IsCloaked($hwnd)) { return $null }
  $root = [DovoLauncherContext.Native]::GetAncestor($hwnd, [DovoLauncherContext.Native]::GA_ROOT)
  if ($root -ne [IntPtr]::Zero -and $root -ne $hwnd) { return $null }
  [uint32]$currentPid = 0
  [void][DovoLauncherContext.Native]::GetWindowThreadProcessId($hwnd, [ref]$currentPid)
  if ($currentPid -ne [uint32]$req.pid) { return $null }
  if ($req.startTicks) {
    $currentTicks = Get-StartTicks $currentPid
    if ($currentTicks -and $currentTicks -ne $req.startTicks) { return $null }
  }
  $cls = [DovoLauncherContext.Native]::GetClassName($hwnd)
  if ($req.className -and $cls -ne $req.className) { return $null }
  return $hwnd
}

$hwnd = Verify-Window $req
if ($null -eq $hwnd) {
  @{ ok = $false; code = 'stale'; message = 'The target window is no longer available.' } | ConvertTo-Json -Compress
  exit 0
}

$proc = $null
try { $proc = [System.Diagnostics.Process]::GetProcessById([int]$req.pid) } catch {}
$processName = if ($proc) { [string]$proc.ProcessName } else { '' }
$appName = $processName
if ($proc) {
  try {
    $desc = [string]$proc.MainModule.FileVersionInfo.FileDescription
    $prod = [string]$proc.MainModule.FileVersionInfo.ProductName
    if ($desc -and $desc.Trim()) { $appName = $desc.Trim() }
    elseif ($prod -and $prod.Trim()) { $appName = $prod.Trim() }
  } catch {}
}

$title = [DovoLauncherContext.Native]::GetWindowText($hwnd)
$cls = [DovoLauncherContext.Native]::GetClassName($hwnd)
$document = ''
$addressBarUrl = ''

$hasUia = $false
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $hasUia = $true
} catch {}

if ($hasUia) {
  try {
    $focused = [Windows.Automation.AutomationElement]::FocusedElement
    if ($null -ne $focused -and $focused.Current.ProcessId -eq [int]$req.pid -and $focused.Current.IsPassword) {
      @{ ok = $false; code = 'private'; message = 'Password fields are excluded from application context.' } | ConvertTo-Json -Compress
      exit 0
    }
  } catch {}
}

if ($processName -ieq 'explorer' -and ($cls -eq 'CabinetWClass' -or $cls -eq 'ExploreWClass')) {
  try {
    $shell = New-Object -ComObject Shell.Application
    foreach ($win in $shell.Windows()) {
      try {
        if ([int64]$win.HWND -eq $hwnd.ToInt64()) {
          $loc = [string]$win.LocationURL
          if ($loc) { $document = $loc }
          break
        }
      } catch {}
    }
  } catch {}
}

$browserNames = @('chrome', 'msedge', 'brave', 'firefox', 'vivaldi', 'opera', 'arc', 'chromium', 'zen', 'waterfox', 'librewolf', 'floorp')
$isBrowser = $browserNames -contains $processName.ToLowerInvariant()

if ($isBrowser) {
  if ($title -match '(?i)\b(?:incognito|inprivate|private\s+browsing|private\s+window|private\s+tab|tor\s+browser)\b') {
    @{ ok = $false; code = 'private'; message = 'Private browsing windows are excluded from application context.' } | ConvertTo-Json -Compress
    exit 0
  }

  if ($hasUia) {
    try {
      $root = [Windows.Automation.AutomationElement]::FromHandle($hwnd)
      $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
      $skipTypes = @(
        [Windows.Automation.ControlType]::Document,
        [Windows.Automation.ControlType]::List,
        [Windows.Automation.ControlType]::Table,
        [Windows.Automation.ControlType]::DataGrid,
        [Windows.Automation.ControlType]::Menu,
        [Windows.Automation.ControlType]::MenuBar,
        [Windows.Automation.ControlType]::Tree
      )
      $queue = New-Object 'System.Collections.Generic.Queue[object]'
      $queue.Enqueue(@{ el = $root; depth = 0 })
      $visited = 0
      while ($queue.Count -gt 0 -and $visited -lt 120) {
        $item = $queue.Dequeue()
        $visited++
        $el = $item.el
        $depth = $item.depth
        $ct = $null
        try { $ct = $el.Current.ControlType } catch { continue }
        if ($el.Current.IsPassword -and $el.Current.HasKeyboardFocus) {
          @{ ok = $false; code = 'private'; message = 'Password fields are excluded from application context.' } | ConvertTo-Json -Compress
          exit 0
        }
        $name = [string]$el.Current.Name
        $autoId = [string]$el.Current.AutomationId
        if (
          $ct -eq [Windows.Automation.ControlType]::Window -or
          $ct -eq [Windows.Automation.ControlType]::ToolBar -or
          $ct -eq [Windows.Automation.ControlType]::Button -or
          $ct -eq [Windows.Automation.ControlType]::Text -or
          $ct -eq [Windows.Automation.ControlType]::Pane
        ) {
          if (
            $name -match '(?i)\b(?:incognito|inprivate|private\s+browsing|private\s+window)\b' -or
            $autoId -match '(?i)private|incognito|inprivate' -or
            (($ct -eq [Windows.Automation.ControlType]::Button -or $ct -eq [Windows.Automation.ControlType]::Text) -and $name.Trim() -match '(?i)^private$')
          ) {
            @{ ok = $false; code = 'private'; message = 'Private browsing windows are excluded from application context.' } | ConvertTo-Json -Compress
            exit 0
          }
        }
        if (-not $addressBarUrl -and $ct -eq [Windows.Automation.ControlType]::Edit) {
          if (-not $el.Current.IsPassword -and -not $el.Current.IsOffscreen -and -not $el.Current.HasKeyboardFocus) {
            $isAddress =
              ($autoId -match '(?i)urlbar|omnibox|address') -or
              ($name -match '(?i)\b(?:address|location|url)\b')
            if ($isAddress) {
              try {
                $vp = $el.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
                $val = [string]$vp.Current.Value
                if ($val -and $val.Length -le 2048) { $addressBarUrl = $val }
              } catch {}
            }
          }
        }
        if ($depth -lt 6 -and -not ($skipTypes -contains $ct)) {
          $child = $null
          try { $child = $walker.GetFirstChild($el) } catch {}
          while ($null -ne $child -and ($queue.Count + $visited) -lt 160) {
            $queue.Enqueue(@{ el = $child; depth = $depth + 1 })
            try { $child = $walker.GetNextSibling($child) } catch { $child = $null }
          }
        }
      }
    } catch {}
  }
}

@{
  ok = $true
  app = $appName
  processName = $processName
  title = $title
  document = $document
  url = $addressBarUrl
} | ConvertTo-Json -Compress -Depth 3
`

function windowsPowerShellPath(): string {
  return win32.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
}

async function readWin32Context(
  identity: Extract<NonNullable<ReturnType<typeof decodeWindowIdentity>>, { platform: 'win32' }>,
): Promise<ApplicationContext> {
  if (isSensitiveAppCandidate(identity.className)) {
    throw new ApplicationContextError(
      'private',
      'Password managers and credential dialogs are excluded from application context.',
    )
  }

  let stdout: string
  try {
    stdout = await execCommand(
      windowsPowerShellPath(),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WIN32_CONTEXT_SCRIPT],
      {
        timeout: WIN32_TIMEOUT_MS,
        stdin: JSON.stringify({
          hwnd: identity.hwnd,
          pid: identity.pid,
          startTicks: identity.startTicks,
          className: identity.className,
        }),
      },
    )
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) {
      throw new ApplicationContextError(
        'unsupported',
        'Windows application context requires Windows PowerShell.',
      )
    }
    throw new ApplicationContextError('failed', 'Failed to read Windows application context.')
  }

  const response = parseJsonResponse(stdout)
  if (!response.ok) throwScriptError(response)

  const rawApp = typeof response.app === 'string' ? response.app : ''
  const rawProcessName = typeof response.processName === 'string' ? response.processName : ''
  const rawTitle = typeof response.title === 'string' ? response.title : ''

  if (isSensitiveAppCandidate(rawApp, rawProcessName, identity.className)) {
    throw new ApplicationContextError(
      'private',
      'Password managers and credential dialogs are excluded from application context.',
    )
  }

  const browser = isKnownBrowser('win32', rawProcessName, rawApp)
  if (response.isPrivate === true || isPrivateTitle(rawTitle, browser)) {
    throw new ApplicationContextError(
      'private',
      'Private browsing windows are excluded from application context.',
    )
  }

  const app = sanitizeAppName(rawApp || rawProcessName || identity.className)
  if (!app) {
    throw new ApplicationContextError('failed', 'Could not determine the active application name.')
  }

  const title = sanitizeTitle(rawTitle)
  const url = browser ? sanitizeBrowserUrl(response.url, true) : undefined
  const file = sanitizeFilePath(response.document, 'win32')

  const result: ApplicationContext = { app }
  if (title) result.title = title
  if (url) result.url = url
  if (file) result.file = file
  return result
}

// --- Public API ---

export async function readApplicationContext(token: string): Promise<ApplicationContext> {
  const platform = process.platform
  if (platform === 'linux') {
    assertLinuxX11Supported()
  } else if (platform !== 'darwin' && platform !== 'win32') {
    throw new ApplicationContextError(
      'unsupported',
      `Application context is not supported on ${platform}.`,
    )
  }

  const identity = decodeWindowIdentity(token)
  if (!identity || identity.platform !== platform) {
    throw new ApplicationContextError('stale', 'The target window is no longer available.')
  }

  if (identity.platform === 'linux') return readLinuxContext(identity)
  if (identity.platform === 'darwin') return readDarwinContext(identity)
  return readWin32Context(identity)
}
