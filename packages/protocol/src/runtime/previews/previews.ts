import { mutableStruct, mutableArray } from '../../shared/schema.js'
import { minValue, maxValue, urlSchema } from '../../shared/schema.js'
import { Schema } from 'effect'
import {
  browserLanguageSchema,
  browserProxyConfigSchema,
  type BrowserProxyConfig,
} from './browser-profiles.js'
import { threadWindowTargetSchema } from '../../thread-window.js'
import { browserTabLifecycleFields, type BrowserTabGroupColor } from './browser-tab-lifecycle.js'
import { connectionSchema } from '../connection/runtime.js'
import {
  browserElementPointSchema,
  type BrowserElement,
  type BrowserElementCapture,
} from './browser-element.js'
export const BROWSER_LOCAL_FILE_EXTENSIONS = [
  '.html',
  '.htm',
  '.xhtml',
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.avif',
  '.bmp',
  '.ico',
] as const

const BLOCKED_EXTERNAL_HANDOFF_SCHEMES = new Set([
  'http:',
  'https:',
  'file:',
  'javascript:',
  'vbscript:',
  'data:',
  'blob:',
  'about:',
  'chrome:',
  'chrome-extension:',
  'devtools:',
  'view-source:',
  'filesystem:',
  'ws:',
  'wss:',
  'ftp:',
  'sftp:',
  'smb:',
  'afp:',
  'nfs:',
  'search-ms:',
  'ms-msdt:',
  'shell:',
  'cmd:',
  'sh:',
  'intent:',
])

/** True when `input` is a valid `file://` URL pointing to an HTML, PDF, or image file. */
export function isBrowserLocalFileUrl(input: string): boolean {
  const value = input.trim()
  if (!value || value.length > 4096 || /\p{Cc}/u.test(value)) return false
  try {
    const url = new URL(value)
    if (url.protocol !== 'file:' || url.username || url.password) return false
    if (url.hostname && url.hostname.toLowerCase() !== 'localhost') return false
    let decodedPath: string
    try {
      decodedPath = decodeURIComponent(url.pathname).toLowerCase()
    } catch {
      decodedPath = url.pathname.toLowerCase()
    }
    return BROWSER_LOCAL_FILE_EXTENSIONS.some((ext) => decodedPath.endsWith(ext))
  } catch {
    return false
  }
}

/**
 * Convert an explicit `file://` URL or absolute OS file path (POSIX `/...` or Windows `C:\...`)
 * into a normalized `file://` URL when it targets an HTML, PDF, or image file.
 */
export function localFilePathToBrowserUrl(input: string): string | undefined {
  const value = input.trim()
  if (!value || value.length > 4096 || /\p{Cc}/u.test(value)) return undefined
  if (/^file:/i.test(value)) {
    if (!isBrowserLocalFileUrl(value)) return undefined
    return new URL(value).href
  }
  const posixPath = value.startsWith('/')
  const windowsPath = /^[a-zA-Z]:[\\/]/.test(value)
  if (!posixPath && !windowsPath) return undefined
  const normalized = windowsPath ? `/${value.replaceAll('\\', '/')}` : value
  const encoded = normalized
    .split('/')
    .map((segment, index) =>
      index === 1 && windowsPath && /^[a-zA-Z]:$/.test(segment)
        ? segment
        : encodeURIComponent(segment),
    )
    .join('/')
  const href = `file://${encoded}`
  return isBrowserLocalFileUrl(href) ? new URL(href).href : undefined
}

/**
 * Validate a non-HTTP(S) external app URI (e.g. `mailto:`, `slack://`, `vscode://`, `zoommtg://`)
 * for safe OS app handoff while blocking dangerous script/network/filesystem schemes.
 */
export function externalAppHandoffUrl(input: string): { url: string; scheme: string } | undefined {
  const value = input.trim()
  if (!value || value.length > 4096 || /\p{Cc}/u.test(value)) return undefined
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return undefined
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return undefined
  }
  const scheme = parsed.protocol.toLowerCase()
  if (BLOCKED_EXTERNAL_HANDOFF_SCHEMES.has(scheme)) return undefined
  if (parsed.username || parsed.password) return undefined
  const hasAuthority = value.slice(scheme.length).startsWith('//')
  // Require either `scheme://...` or an opaque URI without whitespace (like `mailto:a@b`, `tel:+31...`).
  if (!hasAuthority && /\s/.test(value)) return undefined
  if (!hasAuthority) {
    const body = value.slice(scheme.length)
    if (!body || !/^[a-z0-9+._/@?&=:%!~#()-]+$/i.test(body)) return undefined
  }
  return { url: parsed.href, scheme: scheme.slice(0, -1) }
}

export function previewUrl(input: string, runtimeAddress?: string): string {
  const text = input.trim()
  if (
    !text ||
    (/^[a-z][a-z0-9+.-]*:/i.test(text) &&
      !/^https?:/i.test(text) &&
      !/^[^/]+:\d+(?:[/?#]|$)/.test(text))
  )
    throw new Error('Use an HTTP or HTTPS address.')
  const url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Use an HTTP or HTTPS address without credentials.')
  if (runtimeAddress && ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].includes(url.hostname))
    url.hostname = new URL(runtimeAddress).hostname
  return url.href
}
export function isBrowserLoopbackAddress(address: string): boolean {
  try {
    const url = new URL(address)
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      (['localhost', '[::1]', '0.0.0.0'].includes(url.hostname) ||
        /^127(?:\.\d+){3}$/.test(url.hostname))
    )
  } catch {
    return false
  }
}

export function deviceDeepLink(input: string): string {
  const value = input.trim()
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value) || /\p{Cc}/u.test(value))
    throw new Error('Use an absolute app deep link or HTTP/HTTPS URL.')
  const url = new URL(value)
  if (
    ['javascript:', 'data:', 'file:', 'vbscript:', 'intent:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error('Use an app deep link or HTTP/HTTPS URL without credentials.')
  return url.href
}
export const previewPresets = [
  {
    id: 'fill',
    name: 'Fit window',
    width: 0,
    height: 0,
  },
  {
    id: 'phone',
    name: 'Phone · 390 × 844',
    width: 390,
    height: 844,
  },
  {
    id: 'tablet',
    name: 'Tablet · 820 × 1180',
    width: 820,
    height: 1180,
  },
  {
    id: 'desktop',
    name: 'Desktop · 1440 × 900',
    width: 1440,
    height: 900,
  },
] as const

const safeAreaEdge = maxValue(
  minValue(Schema.Number.pipe(Schema.check(Schema.isFinite()), Schema.check(Schema.isInt())), 0),
  256,
)
export const browserSafeAreaInsetsSchema = mutableStruct({
  top: safeAreaEdge,
  right: safeAreaEdge,
  bottom: safeAreaEdge,
  left: safeAreaEdge,
})
export type BrowserSafeAreaInsets = Schema.Schema.Type<typeof browserSafeAreaInsetsSchema>

/** Realistic device safe-area insets for mobile/tablet viewport presets. */
export function previewPresetSafeAreaInsets(
  presetId: string,
  landscape = false,
): BrowserSafeAreaInsets {
  if (presetId === 'phone') {
    return landscape
      ? { top: 0, right: 59, bottom: 21, left: 59 }
      : { top: 59, right: 0, bottom: 34, left: 0 }
  }
  if (presetId === 'tablet') {
    return { top: 24, right: 0, bottom: 20, left: 0 }
  }
  return { top: 0, right: 0, bottom: 0, left: 0 }
}

export function hasNonZeroSafeAreaInsets(
  insets: BrowserSafeAreaInsets | undefined,
): insets is BrowserSafeAreaInsets {
  return !!insets && (insets.top > 0 || insets.right > 0 || insets.bottom > 0 || insets.left > 0)
}

const clampByte = (value: number) => Math.max(0, Math.min(255, Math.round(value)))
const toHexByte = (value: number) => clampByte(value).toString(16).padStart(2, '0')
const linearChannel = (channel: number) => {
  const srgb = channel / 255
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
}

/** Validate and canonicalize an opaque webpage theme color to `#rrggbb` so untrusted page CSS never enters shell styles. */
export function normalizeBrowserThemeColor(color: unknown): string | null {
  if (typeof color !== 'string') return null
  const value = color.trim().toLowerCase()
  if (!value) return null
  const shortHex = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(value)
  if (shortHex) {
    return `#${shortHex[1]}${shortHex[1]}${shortHex[2]}${shortHex[2]}${shortHex[3]}${shortHex[3]}`
  }
  const fullHex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(value)
  if (fullHex) {
    if (fullHex[2] !== undefined && Number.parseInt(fullHex[2], 16) / 255 < 0.85) return null
    return `#${fullHex[1]}`
  }
  const rgb =
    /^rgba?\(\s*(\d{1,3}(?:\.\d+)?)\s*(?:,|\s)\s*(\d{1,3}(?:\.\d+)?)\s*(?:,|\s)\s*(\d{1,3}(?:\.\d+)?)(?:\s*(?:,|\/)\s*(\d*(?:\.\d+)?%?))?\s*\)$/.exec(
      value,
    )
  if (rgb) {
    const r = Number(rgb[1])
    const g = Number(rgb[2])
    const b = Number(rgb[3])
    if (r > 255 || g > 255 || b > 255) return null
    if (rgb[4] !== undefined) {
      const alpha = rgb[4].endsWith('%') ? Number(rgb[4].slice(0, -1)) / 100 : Number(rgb[4])
      if (!Number.isFinite(alpha) || alpha < 0.85) return null
    }
    return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`
  }
  return null
}

/** Pick the higher-contrast ink tone (`'light'` surface -> dark ink, `'dark'` surface -> light ink) for a canonical `#rrggbb` color. */
export function browserThemeColorTone(hex: string): 'light' | 'dark' {
  const normalized = normalizeBrowserThemeColor(hex)
  if (!normalized) return 'dark'
  const r = Number.parseInt(normalized.slice(1, 3), 16)
  const g = Number.parseInt(normalized.slice(3, 5), 16)
  const b = Number.parseInt(normalized.slice(5, 7), 16)
  const luminance =
    0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b)
  return luminance > 0.179 ? 'light' : 'dark'
}

/** Read-only script run in an isolated world to sample `<meta name="theme-color">` or the top-edge opaque surface color. */
export const BROWSER_THEME_COLOR_SAMPLER_SCRIPT = `(() => {
  const toOpaqueColor = (raw) => {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'transparent') return null;
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) return trimmed;
    const rgba = /^rgba?\\(\\s*(\\d+(?:\\.\\d+)?)\\s*(?:,|\\s)\\s*(\\d+(?:\\.\\d+)?)\\s*(?:,|\\s)\\s*(\\d+(?:\\.\\d+)?)(?:\\s*(?:,|\\/)\\s*(\\d*(?:\\.\\d+)?%?))?\\s*\\)$/i.exec(trimmed);
    if (rgba) {
      if (rgba[4] !== undefined) {
        const a = rgba[4].endsWith('%') ? Number(rgba[4].slice(0, -1)) / 100 : Number(rgba[4]);
        if (!Number.isFinite(a) || a < 0.85) return null;
      }
      return trimmed;
    }
    try {
      if (typeof OffscreenCanvas !== 'undefined') {
        const ctx = new OffscreenCanvas(1, 1).getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#010203';
          ctx.fillStyle = trimmed;
          const first = ctx.fillStyle;
          ctx.fillStyle = '#040506';
          ctx.fillStyle = trimmed;
          if (first === ctx.fillStyle) return first;
        }
      }
    } catch {}
    return null;
  };
  for (const meta of document.querySelectorAll('meta[name="theme-color" i]')) {
    const media = meta.getAttribute('media');
    if (media && !window.matchMedia(media).matches) continue;
    const color = toOpaqueColor(meta.getAttribute('content'));
    if (color) return color;
  }
  const width = window.innerWidth || 0;
  if (width > 0 && typeof document.elementsFromPoint === 'function') {
    for (const element of document.elementsFromPoint(Math.round(width / 2), 6)) {
      if (!(element instanceof Element)) continue;
      if (element !== document.body && element !== document.documentElement) {
        const rect = element.getBoundingClientRect();
        if (rect.width < width * 0.45) continue;
      }
      const color = toOpaqueColor(getComputedStyle(element).backgroundColor);
      if (color) return color;
    }
  }
  for (const node of [document.body, document.documentElement]) {
    if (!node) continue;
    const color = toOpaqueColor(getComputedStyle(node).backgroundColor);
    if (color) return color;
  }
  return null;
})()`
export const previewDeviceSchema = mutableStruct({
  id: Schema.String,
  name: Schema.String,
  hostId: Schema.optional(Schema.String),
  hostName: Schema.optional(Schema.String),
  kind: Schema.optional(Schema.Literals(['simulator', 'physical'])),
  connection: Schema.optional(Schema.String),
  liveSupported: Schema.optional(Schema.Boolean),
  iosDeploySupported: Schema.optional(Schema.Boolean),
  supportedActions: Schema.optional(mutableArray(Schema.String)),
  osVersion: Schema.optional(Schema.String),
  batteryLevel: Schema.optional(Schema.Number),
  batteryState: Schema.optional(Schema.Literals(['charging', 'discharging', 'full', 'unknown'])),
  readinessState: Schema.optional(
    Schema.Literals(['ready', 'locked', 'trust_required', 'unavailable', 'unknown']),
  ),
  reservation: Schema.optional(
    mutableStruct({
      taskId: Schema.String,
      owner: Schema.String,
      expiresAt: Schema.String,
    }),
  ),
  platform: Schema.Literals(['ios', 'android']),
  state: Schema.Literals(['booted', 'stopped', 'starting']),
  runtime: Schema.String,
})
export type PreviewDevice = Schema.Schema.Type<typeof previewDeviceSchema>

/** Default hardware controls advertised for a device when an older runtime omits `supportedActions` (#80). */
export function defaultDeviceSupportedActions(
  device: Pick<PreviewDevice, 'platform' | 'kind' | 'supportedActions'>,
): string[] {
  if (device.supportedActions?.length) return [...device.supportedActions]
  if (device.kind === 'physical') {
    return device.platform === 'android'
      ? ['home', 'back', 'portrait', 'landscape', 'light', 'dark', 'screenshot']
      : ['portrait', 'landscape', 'light', 'dark']
  }
  return device.platform === 'android'
    ? ['home', 'back', 'portrait', 'landscape', 'light', 'dark', 'screenshot']
    : ['home', 'shake', 'portrait', 'landscape', 'light', 'dark', 'screenshot']
}

export function deviceCanAttemptInstall(device: PreviewDevice) {
  return (
    device.state === 'booted' ||
    (device.kind === 'physical' &&
      device.platform === 'ios' &&
      ['paired', 'connected', 'available'].includes(device.connection ?? ''))
  )
}

export function runningVirtualDevices(devices: readonly PreviewDevice[]) {
  return devices.filter((device) => device.kind !== 'physical' && device.state === 'booted')
}
export const previewDevicesSchema = mutableStruct({
  host: Schema.String,
  devices: mutableArray(previewDeviceSchema),
  diagnostics: mutableArray(Schema.String),
})
export const previewActionSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  id: maxValue(minValue(Schema.String, 1), 500),
  hostId: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
  action: Schema.Literals([
    'boot',
    'shutdown',
    'open',
    'screenshot',
    'devicehub',
    'accessibility',
    'screen-recording',
    'apps',
    'launch',
    'relaunch',
    'portrait',
    'landscape',
    'light',
    'dark',
    'home',
    'back',
    'shake',
    'wake',
    'capabilities',
    'readiness',
    'wait_ready',
    'ui_snapshot',
    'ui_tap',
    'ui_wait',
    'deep-link',
    'stop',
    'uninstall',
    'logs',
    'clipboard_get',
    'clipboard_set',
    'location_set',
    'status_bar',
    'permissions',
    'erase',
  ]),
  label: Schema.optional(maxValue(minValue(Schema.String, 1), 250)),
  byId: Schema.optional(Schema.Boolean),
  timeoutMs: Schema.optional(maxValue(minValue(Schema.Int, 1), 60000)),
  url: Schema.optional(maxValue(Schema.String, 4096)),
  bundleId: Schema.optional(
    maxValue(minValue(Schema.String, 1), 255).pipe(
      Schema.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/)),
    ),
  ),
  filter: Schema.optional(maxValue(Schema.String, 200)),
  level: Schema.optional(Schema.Literals(['debug', 'info', 'warn', 'error'])),
  lines: Schema.optional(maxValue(minValue(Schema.Int, 1), 1000)),
  process: Schema.optional(maxValue(Schema.String, 120)),
  text: Schema.optional(maxValue(Schema.String, 64 * 1024)),
  latitude: Schema.optional(
    Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: -90, maximum: 90 }))),
  ),
  longitude: Schema.optional(
    Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: -180, maximum: 180 }))),
  ),
  clean: Schema.optional(Schema.Boolean),
  permission: Schema.optional(
    maxValue(minValue(Schema.String, 1), 120).pipe(
      Schema.check(Schema.isPattern(/^[a-zA-Z0-9_.-]+$/)),
    ),
  ),
  permissionMode: Schema.optional(Schema.Literals(['grant', 'revoke', 'reset'])),
})
export const previewResultSchema = mutableStruct({
  ok: Schema.Literal(true),
  image: Schema.optional(Schema.String),
  controls: Schema.optional(mutableArray(Schema.String)),
  limitations: Schema.optional(mutableArray(Schema.String)),
  readiness: Schema.optional(
    mutableStruct({
      state: Schema.Literals(['ready', 'locked', 'trust_required', 'unavailable', 'unknown']),
      installReady: Schema.optional(Schema.Boolean),
      deployConfigured: Schema.optional(Schema.Boolean),
    }),
  ),
  nodes: Schema.optional(
    mutableArray(
      mutableStruct({
        label: Schema.optional(Schema.String),
        identifier: Schema.optional(Schema.String),
        enabled: Schema.Boolean,
      }),
    ),
  ),
  apps: Schema.optional(
    mutableArray(
      mutableStruct({
        name: Schema.String,
        bundleId: Schema.String,
      }),
    ),
  ),
  logs: Schema.optional(mutableArray(Schema.String)),
  clipboard: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
})
export const browserWorkspaceTabSchema = mutableStruct({
  ...browserTabLifecycleFields,
  previewOf: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  id: maxValue(minValue(Schema.String, 1), 200),
  url: maxValue(Schema.String, 8192),
  title: maxValue(Schema.String, 4096),
  kind: Schema.Literals(['web', 'remote']),
  profileId: Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,100}$/))),
  runtimeId: Schema.optional(Schema.String),
  favicon: Schema.optional(maxValue(Schema.String, 100000)),
  visitedAt: Schema.optional(Schema.Number),
  pinned: Schema.optional(Schema.Boolean),
  homeUrl: Schema.optional(maxValue(Schema.String, 4096)),
  threadPanelOpen: Schema.optional(Schema.Boolean),
  thread: Schema.optional(
    mutableStruct({ id: Schema.String, runtimeId: Schema.NullOr(Schema.String) }),
  ),
})
export type BrowserWorkspaceTab = typeof browserWorkspaceTabSchema.Type
export const browserSitePermissionSchema = Schema.Literals([
  'notifications',
  'microphone',
  'camera',
  'clipboard-read',
  'clipboard-sanitized-write',
  'speaker-selection',
  'screen-wake-lock',
  'idle-detection',
  'persistent-storage',
  'automatic-pip',
  'geolocation',
  'geolocation-approximate',
  'fileSystem',
  'local-fonts',
  'usb',
  'hid',
  'serial',
  'bluetooth',
  'midi',
  'pointerLock',
  'keyboardLock',
  'window-management',
])
export const browserPermissionSettingSchema = Schema.Literals(['ask', 'allow', 'block'])
export type BrowserSitePermission = typeof browserSitePermissionSchema.Type
export type BrowserPermissionSetting = typeof browserPermissionSettingSchema.Type
const certificateField = maxValue(Schema.String, 65536)
const certificateIdentityFields = {
  subject: certificateField,
  issuer: Schema.optional(certificateField),
  validFrom: Schema.optional(maxValue(Schema.String, 64)),
  validTo: Schema.optional(maxValue(Schema.String, 64)),
  subjectAltName: Schema.optional(certificateField),
}
const browserCertificateDetailsSchema = mutableStruct({
  ...certificateIdentityFields,
  fingerprint256: maxValue(Schema.String, 128),
  serialNumber: maxValue(Schema.String, 256),
})
export type BrowserCertificateDetails = typeof browserCertificateDetailsSchema.Type
const connectionFields = {
  origin: maxValue(Schema.String, 8192),
  protocol: Schema.optional(maxValue(Schema.String, 100)),
  cipher: Schema.optional(maxValue(Schema.String, 100)),
}
export const browserPageCertificateSchema = Schema.Union([
  mutableStruct({
    ...connectionFields,
    chain: mutableArray(browserCertificateDetailsSchema).pipe(
      Schema.check(Schema.isMinLength(1)),
      Schema.check(Schema.isMaxLength(32)),
    ),
  }),
  // Electron can report the main response's certificate fields without exposing its DER chain.
  mutableStruct({
    ...connectionFields,
    chain: mutableArray(Schema.Never),
    leaf: mutableStruct(certificateIdentityFields),
  }),
])
export type BrowserPageCertificate = typeof browserPageCertificateSchema.Type

export function browserCertificateEntries(
  certificate: BrowserPageCertificate,
): readonly Partial<BrowserCertificateDetails>[] {
  return 'leaf' in certificate ? [certificate.leaf] : certificate.chain
}

export type BrowserSitePermissions = {
  origin: string
  permissions: Record<BrowserSitePermission, BrowserPermissionSetting>
  /** Permissions requested by this origin, including saved choices from earlier versions. */
  requested?: BrowserSitePermission[]
}
const browserWorkspaceStateFields = {
  tabs: mutableArray(
    mutableStruct({
      key: maxValue(minValue(Schema.String, 1), 500),
      tab: browserWorkspaceTabSchema,
    }),
  ).pipe(Schema.check(Schema.isMinLength(1)), Schema.check(Schema.isMaxLength(100))),
  activeId: maxValue(minValue(Schema.String, 1), 200),
}
export type BrowserWorkspaceState = {
  tabs: { key: string; tab: BrowserWorkspaceTab }[]
  activeId: string
}
const browserBoundsSchema = mutableStruct({
  x: minValue(
    Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
      Schema.check(Schema.isInt()),
      Schema.check(
        Schema.isBetween({
          minimum: Number.MIN_SAFE_INTEGER,
          maximum: Number.MAX_SAFE_INTEGER,
        }),
      ),
    ),
    0,
  ),
  y: minValue(
    Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
      Schema.check(Schema.isInt()),
      Schema.check(
        Schema.isBetween({
          minimum: Number.MIN_SAFE_INTEGER,
          maximum: Number.MAX_SAFE_INTEGER,
        }),
      ),
    ),
    0,
  ),
  width: maxValue(
    minValue(
      Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
        Schema.check(Schema.isInt()),
        Schema.check(
          Schema.isBetween({
            minimum: Number.MIN_SAFE_INTEGER,
            maximum: Number.MAX_SAFE_INTEGER,
          }),
        ),
      ),
      1,
    ),
    5000,
  ),
  height: maxValue(
    minValue(
      Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
        Schema.check(Schema.isInt()),
        Schema.check(
          Schema.isBetween({
            minimum: Number.MIN_SAFE_INTEGER,
            maximum: Number.MAX_SAFE_INTEGER,
          }),
        ),
      ),
      1,
    ),
    5000,
  ),
})

const browserPreviewBackgroundSchema = mutableStruct({
  split: Schema.optional(Schema.Boolean),
  key: maxValue(minValue(Schema.String, 1), 500),
  bounds: browserBoundsSchema,
})

export const browserPaymentFields = [
  'cc-name',
  'cc-number',
  'cc-exp',
  'cc-exp-month',
  'cc-exp-year',
] as const
export type BrowserPaymentField = (typeof browserPaymentFields)[number]
export const browserContactFields = [
  'name',
  'given-name',
  'family-name',
  'email',
  'tel',
  'organization',
  'address-line1',
  'address-line2',
  'address-level2',
  'address-level1',
  'postal-code',
  'country-name',
] as const
export type BrowserContactField = (typeof browserContactFields)[number]
export function browserContactOrigin(value: string) {
  try {
    const url = new URL(value)
    if (url.username || url.password) return
    if (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
      return url.origin
  } catch {
    return
  }
}

const browserWebAppSchema = mutableStruct({
  name: maxValue(Schema.String, 100),
  url: maxValue(Schema.String, 4096),
  manifestId: Schema.optional(maxValue(Schema.String, 4096)),
})
export type BrowserWebApp = typeof browserWebAppSchema.Type
export type BrowserExtensionTabChange = { key: string; profileId: string } & (
  | { action: 'move'; index: number }
  | { action: 'group'; name: string; color: BrowserTabGroupColor }
  | { action: 'ungroup'; name: string }
)
export type BrowserChromeImport = {
  sources: ('chrome-history-sqlite' | 'chrome-session-snss' | 'chrome-tabs-snss')[]
  history: { url: string; title: string; visitedAt?: number }[]
  tabs: {
    url: string
    title: string
    pinned?: boolean
    homeUrl?: string
    groupName?: string
    groupColor?: BrowserTabGroupColor
  }[]
  skipped: { bookmarks: number; history: number; tabs: number }
  warnings: string[]
}
export const browserCommandSchema = Schema.Union([
  mutableStruct({
    action: Schema.Literals(['import-chrome', 'save-chrome-helper']),
    key: maxValue(minValue(Schema.String, 1), 500),
    profileId: maxValue(minValue(Schema.String, 1), 100),
  }),
  mutableStruct({
    action: Schema.Literal('extension-keyword'),
    key: maxValue(minValue(Schema.String, 1), 500),
    profileId: maxValue(minValue(Schema.String, 1), 100),
    keyword: maxValue(minValue(Schema.String, 1), 100),
    text: maxValue(Schema.String, 2048),
  }),
  mutableStruct({
    action: Schema.Literal('web-apps'),
    operation: Schema.Literals([
      'list',
      'inspect',
      'install',
      'remove',
      'launch',
      'install-system',
      'uninstall-system',
    ]),
    key: maxValue(minValue(Schema.String, 1), 500),
    profileId: maxValue(minValue(Schema.String, 1), 100),
    app: Schema.optional(browserWebAppSchema),
  }),
  mutableStruct({
    action: Schema.Literal('replay-browser'),
    key: maxValue(minValue(Schema.String, 1), 500),
    profileId: maxValue(minValue(Schema.String, 1), 100),
    origin: maxValue(Schema.String, 4096),
    paths: maxValue(minValue(mutableArray(maxValue(Schema.String, 2048)), 1), 12),
    expected: maxValue(Schema.String, 300),
  }),
  mutableStruct({
    action: Schema.Literal('fill-payment'),
    key: maxValue(minValue(Schema.String, 1), 500),
    profileId: maxValue(minValue(Schema.String, 1), 100),
    url: maxValue(minValue(Schema.String, 1), 8192),
    revision: Schema.Int,
    fields: maxValue(
      mutableArray(
        mutableStruct({
          field: Schema.Literals(browserPaymentFields),
          value: maxValue(minValue(Schema.String, 1), 200),
        }),
      ),
      browserPaymentFields.length,
    ),
  }),
  mutableStruct({
    action: Schema.Literal('fill-contact'),
    key: maxValue(minValue(Schema.String, 1), 500),
    profileId: maxValue(minValue(Schema.String, 1), 100),
    url: maxValue(minValue(Schema.String, 1), 8192),
    revision: Schema.Int,
    fields: maxValue(
      mutableArray(
        mutableStruct({
          field: Schema.Literals(browserContactFields),
          value: maxValue(minValue(Schema.String, 1), 200),
        }),
      ),
      browserContactFields.length,
    ),
  }),
  mutableStruct({
    action: Schema.Literal('clear-history'),
    since: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('element-snapshot'),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('element-inspect'),
    key: maxValue(minValue(Schema.String, 1), 500),
    ...browserElementPointSchema.fields,
  }),
  mutableStruct({
    action: Schema.Literals(['sync-tabs', 'detach-tabs']),
    key: maxValue(minValue(Schema.String, 1), 500),
    persisted: Schema.optional(Schema.Boolean),
    ...browserWorkspaceStateFields,
  }),
  mutableStruct({
    action: Schema.Literal('zoom'),
    key: maxValue(minValue(Schema.String, 1), 500),
    direction: Schema.Literals(['in', 'out', 'reset']),
  }),
  mutableStruct({
    action: Schema.Literals(['print', 'save-pdf', 'open-local-file']),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  /** Open the current active native workspace tab's real HTTP(S) URL in installed Google Chrome with a dedicated per-profile Dovo user-data directory. */
  mutableStruct({
    action: Schema.Literal('open-chrome'),
    mode: Schema.optional(Schema.Literals(['app', 'browser'])),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('open-external-app'),
    key: maxValue(minValue(Schema.String, 1), 500),
    url: maxValue(minValue(Schema.String, 1), 4096),
  }),
  mutableStruct({
    action: Schema.Literal('downloads'),
    key: maxValue(minValue(Schema.String, 1), 500),
    profileId: Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,100}$/))),
    operation: Schema.Literals([
      'list',
      'pause',
      'resume',
      'cancel',
      'retry',
      'open',
      'reveal',
      'scan',
      'require-scan',
      'disable-scan',
      'folder',
    ]),
    id: Schema.optional(
      Schema.Number.pipe(Schema.check(Schema.isInt()), Schema.check(Schema.isGreaterThan(0))),
    ),
  }),
  mutableStruct({
    action: Schema.Literal('find'),
    key: maxValue(minValue(Schema.String, 1), 500),
    text: maxValue(Schema.String, 1000),
    regex: Schema.Boolean,
    matchCase: Schema.Boolean,
    direction: Schema.optional(Schema.Literals(['next', 'previous'])),
  }),
  mutableStruct({
    action: Schema.Literal('stop-find'),
    key: maxValue(minValue(Schema.String, 1), 500),
    focus: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({
    action: Schema.Literal('open-tab'),
    key: maxValue(minValue(Schema.String, 1), 500),
    tab: browserWorkspaceTabSchema,
  }),
  mutableStruct({
    action: Schema.Literal('keep-awake'),
    key: maxValue(minValue(Schema.String, 1), 500),
    /** Omitted follows the website default; false explicitly permits sleeping. */
    enabled: Schema.optional(Schema.Boolean),
    url: maxValue(minValue(Schema.String, 1), 8192),
    profileId: Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,100}$/))),
  }),
  mutableStruct({
    action: Schema.Literals(['browser-windows', 'focus-detached-browser']),
    key: maxValue(minValue(Schema.String, 1), 500),
    url: Schema.optional(maxValue(minValue(Schema.String, 1), 8192)),
    profileId: Schema.optional(
      Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,100}$/))),
    ),
    runtimeId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  }),
  mutableStruct({
    action: Schema.Literal('move-tab'),
    key: maxValue(minValue(Schema.String, 1), 500),
    pageOnly: Schema.optional(Schema.Boolean),
    targetMain: Schema.optional(Schema.Boolean),
    targetWindowId: Schema.optional(
      Schema.Number.pipe(Schema.check(Schema.isInt()), Schema.check(Schema.isGreaterThan(0))),
    ),
    tab: browserWorkspaceTabSchema,
  }),
  mutableStruct({
    action: Schema.Literal('site-permissions'),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literals(['clear-site-data', 'site-certificate']),
    origin: maxValue(minValue(Schema.String, 1), 8192),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('set-site-permission'),
    origin: maxValue(minValue(Schema.String, 1), 8192),
    key: maxValue(minValue(Schema.String, 1), 500),
    permission: browserSitePermissionSchema,
    setting: browserPermissionSettingSchema,
  }),
  mutableStruct({
    action: Schema.Literal('request-site-permission'),
    origin: maxValue(minValue(Schema.String, 1), 8192),
    key: maxValue(minValue(Schema.String, 1), 500),
    permission: Schema.Literals(['notifications', 'microphone', 'camera']),
  }),
  mutableStruct({
    action: Schema.Literal('external'),
    key: maxValue(minValue(Schema.String, 1), 500),
    url: urlSchema(),
  }),
  mutableStruct({
    action: Schema.Literal('show'),
    profileId: Schema.optional(
      Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,100}$/))),
    ),
    taskId: Schema.optional(Schema.String),
    /** Shared Browser workspace tab identity, so agents can address this exact tab. */
    tabId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
    agentAccess: Schema.optional(Schema.Boolean),
    /** Shared Browser activity only: queue new-tab requests, allow popups and forward tab shortcuts. */
    workspaceBrowser: Schema.optional(Schema.Boolean),
    keepAwake: Schema.optional(Schema.Boolean),
    key: maxValue(minValue(Schema.String, 1), 500),
    url: urlSchema(),
    viewport: Schema.optional(
      mutableStruct({
        width: maxValue(
          minValue(
            Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
              Schema.check(Schema.isInt()),
              Schema.check(
                Schema.isBetween({
                  minimum: Number.MIN_SAFE_INTEGER,
                  maximum: Number.MAX_SAFE_INTEGER,
                }),
              ),
            ),
            1,
          ),
          2000,
        ),
        height: maxValue(
          minValue(
            Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
              Schema.check(Schema.isInt()),
              Schema.check(
                Schema.isBetween({
                  minimum: Number.MIN_SAFE_INTEGER,
                  maximum: Number.MAX_SAFE_INTEGER,
                }),
              ),
            ),
            1,
          ),
          2000,
        ),
      }),
    ),
    bounds: browserBoundsSchema,
    /** Simulated or chrome-obscured safe-area insets exposed via CSS env(safe-area-inset-*). */
    safeAreaInsets: Schema.optional(browserSafeAreaInsetsSchema),
    /** Corner radius matching the enclosing Studio pane or floating preview card. */
    borderRadius: Schema.optional(
      maxValue(
        minValue(
          Schema.Number.pipe(Schema.check(Schema.isFinite()), Schema.check(Schema.isInt())),
          0,
        ),
        64,
      ),
    ),
    /** Retain an existing opener behind a link preview, without capturing its pixels. */
    background: Schema.optional(browserPreviewBackgroundSchema),
  }),
  mutableStruct({
    action: Schema.Literal('watch-frames'),
    key: maxValue(minValue(Schema.String, 1), 500),
    enabled: Schema.Boolean,
  }),
  mutableStruct({
    action: Schema.Literal('hide'),
    key: maxValue(minValue(Schema.String, 1), 500),
    /** A temporary Studio overlay covers the selected page; this is not leaving its tab. */
    occluded: Schema.optional(Schema.Boolean),
    /** Return keyboard focus to the page after a passive overlay, unless Studio receives input. */
    preserveFocus: Schema.optional(Schema.Boolean),
    bounds: Schema.optional(browserBoundsSchema),
    background: Schema.optional(browserPreviewBackgroundSchema),
  }),
  mutableStruct({
    action: Schema.Literal('close'),
    key: maxValue(minValue(Schema.String, 1), 500),
    /** Run `beforeunload` before destroying the view (used when dismissing a link preview). */
    confirmBeforeUnload: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({
    action: Schema.Literals([
      'back',
      'forward',
      'navigation-history',
      'reload',
      'hard-reload',
      'stop',
      'devtools',
      'status',
      'screenshot',
      'selection',
      /** Window-wide `mediaRequests` and `captures` only; `key` is ignored, tab events untouched. */
      'media-status',
      /** Active media/sharing tab keys; never drains page-created tab events. */
      'tab-activity',
      'browser-resources',
      'browser-investigation',
      'start-error-tracking',
      'clear-error-tracking',
      'browser-reader',
      'sleep',
      'focus-tab',
    ]),
    key: maxValue(minValue(Schema.String, 1), 500),
    tabCount: Schema.optional(
      Schema.Number.pipe(
        Schema.check(Schema.isInt()),
        Schema.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
      ),
    ),
  }),
  mutableStruct({
    action: Schema.Literal('navigate-history'),
    key: maxValue(minValue(Schema.String, 1), 500),
    id: Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
    url: maxValue(minValue(Schema.String, 1), 8192),
  }),
  mutableStruct({
    action: Schema.Literal('set-audio-muted'),
    key: maxValue(minValue(Schema.String, 1), 500),
    muted: Schema.Boolean,
  }),
  /** Trusted Studio registers remote workspace tabs as potential sharing sources. */
  mutableStruct({
    action: Schema.Literal('remote-media-sources'),
    key: maxValue(minValue(Schema.String, 1), 500),
    sources: mutableArray(
      mutableStruct({
        key: maxValue(minValue(Schema.String, 1), 500),
        tabId: maxValue(minValue(Schema.String, 1), 200),
        profileId: maxValue(minValue(Schema.String, 1), 200),
        title: maxValue(Schema.String, 200),
        url: maxValue(Schema.String, 8192),
        connection: connectionSchema,
      }),
    ).pipe(Schema.check(Schema.isMaxLength(100))),
  }),
  mutableStruct({
    action: Schema.Literal('thread-media-sources'),
    key: maxValue(minValue(Schema.String, 1), 500),
    sources: mutableArray(threadWindowTargetSchema).pipe(Schema.check(Schema.isMaxLength(200))),
  }),
  /** Answer a pending `mediaRequests` entry; only shared-browser tabs ever create one. */
  mutableStruct({
    action: Schema.Literal('media'),
    /** Tab key of the requesting page, as listed in the request. */
    key: maxValue(minValue(Schema.String, 1), 500),
    requestId: Schema.String.pipe(Schema.check(Schema.isPattern(/^[0-9a-f-]{36}$/))),
    decision: Schema.Literals(['allow', 'deny']),
    /** Camera/microphone only: remember this website's requested devices in this profile. */
    remember: Schema.optional(Schema.Boolean),
    /** Display requests: key of one of the request's `sources` to share as a whole tab. */
    source: Schema.optional(maxValue(minValue(Schema.String, 1), 500)),
    /** Display requests: also share that tab's audio (needs `audio` in the request). */
    audio: Schema.optional(Schema.Boolean),
  }),
  /** Ask the capturing page to stop; the capture stays listed until its tracks really end. */
  mutableStruct({
    action: Schema.Literal('stop-capture'),
    key: maxValue(minValue(Schema.String, 1), 500),
    captureId: Schema.String.pipe(Schema.check(Schema.isPattern(/^[0-9a-f-]{36}$/))),
  }),
  mutableStruct({
    action: Schema.Literal('cert-bypass'),
    key: maxValue(minValue(Schema.String, 1), 500),
    host: maxValue(minValue(Schema.String, 1), 255),
    fingerprint: maxValue(minValue(Schema.String, 1), 256),
    allow: Schema.Boolean,
  }),
  mutableStruct({
    action: Schema.Literal('cert-bypasses'),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('client-cert-respond'),
    id: Schema.String.pipe(Schema.check(Schema.isPattern(/^[0-9a-f-]{36}$/))),
    fingerprint: Schema.optional(maxValue(minValue(Schema.String, 1), 256)),
    remember: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({
    action: Schema.Literals(['save-page', 'view-source']),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('spellcheck-info'),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('spellcheck-set'),
    key: maxValue(minValue(Schema.String, 1), 500),
    enabled: Schema.Boolean,
    languages: Schema.optional(
      mutableArray(browserLanguageSchema).pipe(Schema.check(Schema.isMaxLength(12))),
    ),
  }),
  mutableStruct({
    action: Schema.Literal('proxy-get'),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('proxy-set'),
    key: maxValue(minValue(Schema.String, 1), 500),
    proxy: browserProxyConfigSchema,
  }),
  mutableStruct({
    action: Schema.Literal('protocol-handlers-list'),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('protocol-handler-respond'),
    id: Schema.String.pipe(Schema.check(Schema.isPattern(/^[0-9a-f-]{36}$/))),
    allow: Schema.Boolean,
  }),
  mutableStruct({
    action: Schema.Literal('protocol-handler-remove'),
    key: maxValue(minValue(Schema.String, 1), 500),
    scheme: maxValue(minValue(Schema.String, 1), 64),
  }),
  mutableStruct({
    action: Schema.Literal('passwords-list'),
    key: maxValue(minValue(Schema.String, 1), 500),
    origin: Schema.optional(maxValue(Schema.String, 2048)),
  }),
  mutableStruct({
    action: Schema.Literal('passwords-fill'),
    key: maxValue(minValue(Schema.String, 1), 500),
    id: maxValue(minValue(Schema.String, 1), 128),
  }),
  mutableStruct({
    action: Schema.Literal('passwords-save-respond'),
    id: Schema.String.pipe(Schema.check(Schema.isPattern(/^[0-9a-f-]{36}$/))),
    decision: Schema.Literals(['save', 'dismiss', 'never']),
  }),
  mutableStruct({
    action: Schema.Literal('passwords-save-manual'),
    key: maxValue(minValue(Schema.String, 1), 500),
    origin: maxValue(minValue(Schema.String, 1), 2048),
    username: maxValue(minValue(Schema.String, 1), 512),
    password: maxValue(minValue(Schema.String, 1), 4096),
  }),
  mutableStruct({
    action: Schema.Literal('passwords-delete'),
    key: maxValue(minValue(Schema.String, 1), 500),
    id: maxValue(minValue(Schema.String, 1), 128),
  }),
  mutableStruct({
    action: Schema.Literal('translate-extract'),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('translate-apply'),
    key: maxValue(minValue(Schema.String, 1), 500),
    targetLanguage: maxValue(minValue(Schema.String, 2), 32),
    translations: mutableArray(
      mutableStruct({
        id: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
        text: maxValue(Schema.String, 16000),
      }),
    ).pipe(Schema.check(Schema.isMaxLength(1000))),
  }),
  mutableStruct({
    action: Schema.Literal('translate-restore'),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('pdf-read'),
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('pdf-save'),
    key: maxValue(minValue(Schema.String, 1), 500),
    dataBase64: maxValue(minValue(Schema.String, 4), 40 * 1024 * 1024),
    suggestedName: Schema.optional(maxValue(minValue(Schema.String, 1), 255)),
  }),
])
export type BrowserLoadError = {
  url: string
  errorCode: number
  errorDescription: string
  category: 'certificate' | 'dns' | 'offline' | 'connection' | 'timeout' | 'other'
  certificate?: {
    host: string
    error: string
    subjectName: string
    issuerName: string
    fingerprint: string
    validStart: number
    validExpiry: number
    selfSigned: boolean
  }
}
export type BrowserCertBypass = {
  host: string
  fingerprint: string
  subjectName: string
}
export type BrowserClientCertificateOption = {
  fingerprint: string
  subjectName: string
  issuerName: string
  serialNumber: string
  validStart: number
  validExpiry: number
}
export type BrowserClientCertificateRequest = {
  id: string
  key: string
  url: string
  origin: string
  certificates: BrowserClientCertificateOption[]
}
export type BrowserProtocolHandler = {
  scheme: string
  urlTemplate: string
  origin: string
  title?: string
}
export type BrowserProtocolHandlerRequest = {
  id: string
  key: string
  profileId: string
  scheme: string
  urlTemplate: string
  origin: string
  title?: string
}
export type BrowserSavedCredentialSummary = {
  id: string
  origin: string
  username: string
  updatedAt: string
}
export type BrowserCredentialSavePrompt = {
  id: string
  key: string
  profileId: string
  origin: string
  username: string
  isUpdate: boolean
}
export type BrowserTranslationState = {
  active: boolean
  targetLanguage: string
  translatedNodes: number
}
/** A page in a shared-browser tab asked to share a tab or use the camera or microphone. */
export type BrowserMediaRequest = {
  id: string
  /** `display`: `getDisplayMedia` (tab sharing). `user-media`: camera and/or microphone. */
  kind: 'display' | 'user-media' | 'notifications'
  /** Requesting tab key and profile. */
  key: string
  profileId: string
  /** Origin of the requesting page, e.g. `https://meet.google.com`. */
  origin: string
  video: boolean
  audio: boolean
  /** Epoch milliseconds; afterwards the request is denied automatically. */
  expiresAt: number
  /** Explicit choices across browser profiles and desktop surfaces; never thread previews. */
  sources?: {
    key: string
    title: string
    url: string
    requester: boolean
    kind?: 'tab' | 'remote' | 'thread' | 'window' | 'screen'
    profileId?: string
    audioSupported?: boolean
    thumbnail?: string
  }[]
  sourceError?: string
}
/** A tab being captured. Listed until its tracks really end, never just because Stop was asked. */
export type BrowserCapture = {
  id: string
  /** Tab key of the page that receives the capture. */
  key: string
  /** Tab key of the tab being shared. */
  sourceKey: string
  sourceKind?: 'tab' | 'remote' | 'thread' | 'window' | 'screen'
  /** The shared tab's current title and address, for naming it in the sharing indicator. */
  sourceTitle?: string
  sourceUrl?: string
  profileId: string
  origin: string
  audio: boolean
  /** `starting`: approved, page not yet holding tracks. `stopping`: Stop asked, tracks still live. */
  state: 'starting' | 'active' | 'stopping'
  /** Stop was asked but the page kept its tracks; only closing the capturing page ends it. */
  unresponsive?: boolean
}
export const browserNavigationHistorySchema = mutableStruct({
  currentIndex: Schema.Number.pipe(Schema.check(Schema.isInt())),
  entries: mutableArray(
    mutableStruct({
      id: Schema.Number.pipe(Schema.check(Schema.isInt())),
      url: Schema.String,
      title: Schema.String,
    }),
  ),
})
export type BrowserNavigationHistory = Schema.Schema.Type<typeof browserNavigationHistorySchema>
export type BrowserCommand = Schema.Schema.Type<typeof browserCommandSchema>
export type BrowserDownloadItem = {
  malwareScan?: {
    status: 'scanning' | 'clean' | 'infected' | 'unavailable' | 'error' | 'timeout'
    scanner?: 'defender' | 'clamav'
    checkedAt: string
    message?: string
    threat?: string
  }
  danger?: string
  id: number
  url: string
  filename: string
  state: 'in_progress' | 'complete' | 'interrupted'
  paused: boolean
  canResume: boolean
  bytesReceived: number
  totalBytes: number
  exists: boolean
  error?: string
}
export type BrowserFindResult = { active: number; total: number; error?: string; limited?: boolean }
export type BrowserCallTab = {
  key: string
  title: string
  url: string
  profileId: string
  teams: boolean
  pictureInPicture: boolean
}
export type BrowserFrame = { key: string; url: string; image: string }
/** Live native tab state; never persisted with the browser library. */
export type BrowserTabState = {
  key: string
  url: string
  title: string
  badge?: number | 'unread'
  audible: boolean
  muted: boolean
  camera: boolean
  microphone: boolean
  screenSharing: boolean
  /** An agent CDP client is currently connected to this tab. */
  agent?: boolean
  /** Whether the tab is currently loading its document. */
  loading?: boolean
  /** Estimated document load progress in [0, 1]. */
  loadProgress?: number
  /** Epoch milliseconds of the most recent navigation or activity update. */
  lastActivityAt?: number
}
export type BrowserPreviewInput =
  | { type: 'window-blur' }
  | { type: 'page-input' | 'opener-click'; key: string }
export type BrowserPreviewInputBridge = (
  listener: (input: BrowserPreviewInput) => void,
) => () => void
export type BrowserFrameBridge = (
  key: string,
  listener: (frame: BrowserFrame) => void,
) => () => void
export type BrowserErrorSample = {
  second: number
  errors: number
  failedRequests: number
  httpErrors: number
}
export type BrowserHealth = {
  timeline?: BrowserErrorSample[]
  errors: number
  warnings: number
  failedRequests: number
  httpErrors: { status: number; count: number }[]
  chromium: string
  width: number
  height: number
}
export type BrowserResource = { key: string; pid: number; cpu: number; workingSetKiB: number }
export type BrowserBridge = (command: BrowserCommand) => Promise<
  | {
      url: string
      title?: string
      loading?: boolean
      loadProgress?: number
      hoverUrl?: string
      cdp?: string
      image?: string
      elementCapture?: BrowserElementCapture
      element?: BrowserElement
      selection?: string
      favicon?: string | null
      themeColor?: string | null
      faviconUpdates?: { key: string; url: string; favicon: string | null }[]
      tabStates?: BrowserTabState[]
      zoomFactor?: number
      resources?: BrowserResource[]
      article?: string
      health?: BrowserHealth
      importedChrome?: BrowserChromeImport
      chromeHelperFolder?: string
      webApps?: BrowserWebApp[]
      webAppCanceled?: boolean
      candidate?: BrowserWebApp
      filledFields?: number
      trackedErrors?: number
      downloads?: BrowserDownloadItem[]
      requireDownloadScan?: boolean | null
      managedDownloadScan?: boolean
      find?: BrowserFindResult
      documentRevision?: number
      certificate?: BrowserPageCertificate
      sitePermissions?: BrowserSitePermissions
      navigationHistory?: BrowserNavigationHistory
      focusedWindowId?: number
      windows?: { id: number; title: string; main?: boolean }[]
      extensionChanges?: BrowserExtensionTabChange[]
      movedTabs?: { key: string; tab: BrowserWorkspaceTab }[]
      /** Pinned shortcuts in this window whose page lives in a detached window. */
      detachedTabs?: string[]
      /** Browser-section attention, including pages in detached pinned windows. */
      browserIndicator?: 'unread' | 'attention'
      /** HTTP(S) links using the pane's opening preference, drained by `status`. */
      openedLinks?: string[]
      /** Explicit native new-tab actions with the destination profile already resolved. */
      openedTabLinks?: { url: string; profileId: string }[]
      /**
       * Native pages opened by a website or extension. Adopt each with `show` using its key and
       * exact URL. Website pages include their opener key for temporary previews.
       * Drained by any `status` in the window.
       */
      createdTabs?: {
        key: string
        url: string
        profileId: string
        active?: boolean
        openerKey?: string
        openAsTab?: boolean
      }[]
      /** Tabs that left this window because they closed or moved to another window. */
      closedTabs?: string[]
      /** Tabs whose native page disappeared but whose saved workspace entry remains open. */
      lostTabs?: string[]
      /** Pending media requests in this window; a snapshot, repeated until answered or expired. */
      mediaRequests?: BrowserMediaRequest[]
      /** Ongoing tab captures in this window; a snapshot, repeated while they run. */
      captures?: BrowserCapture[]
      /** Teams tabs, active sharing recipients and native video PiP in this Studio window. */
      callTabs?: BrowserCallTab[]
      /** Local HTML, PDF, or image `file://` URLs chosen from the native file picker. */
      localFiles?: string[]
      /** Exact existing tab to select after a native focus request; consumed only by status. */
      focusedTabKey?: string
      protectedKeys?: string[]
      /** Currently hovered link destination reported by Chromium's `update-target-url`. */
      targetUrl?: string
      /** Structured main-frame load or TLS certificate failure for the active tab. */
      loadError?: BrowserLoadError | null
      /** Active session-scoped TLS certificate bypasses for the tab's profile. */
      certBypasses?: BrowserCertBypass[]
      /** Pending mTLS client certificate selection prompts for this window. */
      clientCertRequests?: BrowserClientCertificateRequest[]
      /** Pending web protocol handler registration requests for this window. */
      protocolHandlerRequests?: BrowserProtocolHandlerRequest[]
      protocolHandlers?: BrowserProtocolHandler[]
      /** Pending save/update password prompts for this window. */
      credentialSavePrompts?: BrowserCredentialSavePrompt[]
      savedCredentials?: BrowserSavedCredentialSummary[]
      savedCredentialsCount?: number
      passwordsEncryptionAvailable?: boolean
      spellcheck?: { enabled: boolean; languages: string[]; availableLanguages: string[] }
      proxy?: BrowserProxyConfig
      savedPath?: string
      translation?: BrowserTranslationState
      translateSegments?: { id: number; text: string }[]
      pdfDocument?: { url: string; filename: string; dataBase64: string }
      /** Returned by `close` when `confirmBeforeUnload: true`: `false` if the page stayed open. */
      closed?: boolean
      back: boolean
      forward: boolean
    }
  | undefined
>

/** Engine-side bounded console delta entry returned by `Dovo.consoleDelta`. */
export const browserConsoleEntrySchema = mutableStruct({
  seq: Schema.Number.pipe(Schema.check(Schema.isInt()), Schema.check(Schema.isGreaterThan(0))),
  level: Schema.Literals(['verbose', 'info', 'warning', 'error']),
  text: maxValue(Schema.String, 4096),
  timestamp: Schema.Number,
  source: Schema.optional(maxValue(Schema.String, 2048)),
  line: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isInt()))),
})
export type BrowserConsoleEntry = Schema.Schema.Type<typeof browserConsoleEntrySchema>

export const browserConsoleDeltaSchema = mutableStruct({
  generation: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  latestSeq: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  reset: Schema.Boolean,
  dropped: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  entries: mutableArray(browserConsoleEntrySchema),
})
export type BrowserConsoleDelta = Schema.Schema.Type<typeof browserConsoleDeltaSchema>

/** Authoritative main-process focused-frame origin returned by `Dovo.focusedFrameOrigin`. */
export const browserFocusedFrameOriginSchema = mutableStruct({
  origin: Schema.String,
  url: Schema.String,
  documentId: Schema.String,
  isMainFrame: Schema.Boolean,
  matched: Schema.optional(Schema.Boolean),
})
export type BrowserFocusedFrameOrigin = Schema.Schema.Type<typeof browserFocusedFrameOriginSchema>

/** Private desktop discovery for task-scoped, page-only CDP endpoints. */
export const desktopBrowserHostSchema = mutableStruct({
  pid: Schema.Number.pipe(Schema.check(Schema.isInt()), Schema.check(Schema.isGreaterThan(0))),
  targets: mutableArray(
    mutableStruct({
      taskId: Schema.String,
      /** Browser workspace tab ID when `taskId` is the shared-browser scope. */
      tabId: Schema.optional(Schema.String),
      certificateSupported: Schema.optional(Schema.Literal(true)),
      /** Monotonic target generation incremented on registration and consent revocation. */
      epoch: Schema.optional(
        Schema.Number.pipe(
          Schema.check(Schema.isInt()),
          Schema.check(Schema.isGreaterThanOrEqualTo(0)),
        ),
      ),
      consoleDeltaSupported: Schema.optional(Schema.Literal(true)),
      focusedFrameOriginSupported: Schema.optional(Schema.Literal(true)),
      profileId: Schema.String,
      endpoint: Schema.String.pipe(
        Schema.check(
          Schema.isPattern(/^ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{64}\/devtools\/page\/\d+$/),
        ),
      ),
    }),
  ),
})

/** Paired-user browser workspace; never accepted by agent or device endpoints as a task. */
export const STUDIO_BROWSER_SCOPE = 'studio:browser'
export const browserSelectionSchema = mutableStruct({
  text: maxValue(Schema.String, 32000),
  url: Schema.String,
  title: Schema.String,
})
/** Read literal page text only; never interpolate page content into executable code. */
export function selectedBrowserText() {
  const element = document.activeElement
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
    // Password, hidden and other non-text controls expose masks or nothing useful.
    if (
      element instanceof HTMLInputElement &&
      !['text', 'search', 'url', 'email', 'tel'].includes(element.type)
    )
      return ''
    return element.value
      .slice(element.selectionStart ?? 0, element.selectionEnd ?? 0)
      .slice(0, 32000)
  }
  return (window.getSelection()?.toString() ?? '').slice(0, 32000)
}

const browserProfileIdSchema = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,100}$/)),
)
const browserExtensionIdSchema = Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-p]{32}$/)))
const browserPixelSchema = (minimum: number) =>
  maxValue(minValue(Schema.Number.pipe(Schema.check(Schema.isInt())), minimum), 10000)
/** Local shared-browser profiles only; extension code and filesystem paths never come from the renderer. */
export const browserExtensionCommandSchema = Schema.Union([
  mutableStruct({
    action: Schema.Literal('installStore'),
    profileId: browserProfileIdSchema,
    url: maxValue(minValue(Schema.String, 1), 4096),
  }),
  mutableStruct({
    action: Schema.Literals(['list', 'install']),
    profileId: browserProfileIdSchema,
  }),
  mutableStruct({
    action: Schema.Literals([
      'enable',
      'disable',
      'remove',
      'pin',
      'unpin',
      'checkUpdate',
      'enableAutoUpdates',
      'disableAutoUpdates',
    ]),
    profileId: browserProfileIdSchema,
    id: browserExtensionIdSchema,
  }),
  mutableStruct({
    action: Schema.Literal('openOptions'),
    profileId: browserProfileIdSchema,
    id: browserExtensionIdSchema,
    key: maxValue(minValue(Schema.String, 1), 500),
  }),
  mutableStruct({
    action: Schema.Literal('open'),
    profileId: browserProfileIdSchema,
    id: browserExtensionIdSchema,
    /** Browser tab key of the active shared-browser tab, as used by `BrowserCommand`. */
    key: maxValue(minValue(Schema.String, 1), 500),
    /** Toolbar button bounds in window content coordinates, like `show` bounds. */
    anchor: mutableStruct({
      x: browserPixelSchema(0),
      y: browserPixelSchema(0),
      width: browserPixelSchema(1),
      height: browserPixelSchema(1),
    }),
  }),
])
export type BrowserExtensionCommand = Schema.Schema.Type<typeof browserExtensionCommandSchema>
export type BrowserExtension = {
  id: string
  name: string
  version: string
  enabled: boolean
  pinned?: boolean
  /** Enabled and running in this profile now. */
  loaded: boolean
  title?: string
  /** PNG data URL from the managed copy. */
  icon?: string
  /** Clicking opens an action popup rather than sending `action.onClicked`. */
  popup: boolean
  hasOptions?: boolean
  /** Requested permissions Dovo does not provide; related features may fail. */
  unsupportedPermissions: string[]
  /** Permissions removed from a managed copy by an older Dovo release. Reinstall to review access. */
  removedPermissions: string[]
  /** Available only for a verified Chrome Web Store installation in this profile. */
  storeUpdates?: {
    automatic: boolean
    checkedAt?: number
    pendingVersion?: string
    error?: string
  }
  error?: string
}
export type BrowserExtensionsResult = {
  extensions: BrowserExtension[]
  /** Set by `install` on success; absent when the user cancelled the folder picker. */
  installed?: string
  capabilities: {
    unpackedFolders: true
    nativeMessaging: boolean
    chromeWebStore: boolean
    remoteRuntimes: false
  }
}
export type BrowserExtensionBridge = (
  command: BrowserExtensionCommand,
) => Promise<BrowserExtensionsResult | undefined>

export const browserContextActionSchema = mutableStruct({
  key: maxValue(minValue(Schema.String, 1), 500),
  action: Schema.Literals([
    'selection',
    'page',
    'link',
    'image',
    'find',
    'close-find',
    'save-page',
    'view-source',
    'translate',
    'annotate-pdf',
  ]),
  text: maxValue(Schema.String, 32000),
  url: maxValue(Schema.String, 4096),
  title: maxValue(Schema.String, 500),
  image: Schema.optional(maxValue(Schema.String, 8_000_000)),
})
export type BrowserContextAction = Schema.Schema.Type<typeof browserContextActionSchema>

export type DefaultBrowserStatus = { supported: boolean; isDefault: boolean }
export interface DefaultBrowserBridge {
  status: () => Promise<DefaultBrowserStatus>
  request: () => Promise<void>
}

export type BrowserStorageTabRecord = {
  id: string
  windowId: string
  position: number
  url: string
  title: string
  kind: 'web' | 'remote'
  profileId: string
  runtimeId?: string
  folder?: string
  favicon?: string
  homeUrl?: string
  pinned?: boolean
  visitedAt?: number
  updatedAt: number
  payloadJson?: string
}

export type BrowserStorageBookmarkRecord = {
  id: string
  url: string
  title: string
  folder?: string
  favicon?: string
  position: number
  updatedAt: number
  payloadJson?: string
}

export type BrowserStorageHistoryMatch = {
  url: string
  title: string
  visitCount: number
  lastVisitedAt: number
  frecency: number
}

export type BrowserStorageTieredSnapshot = {
  activeWindowId: string
  activeTabId: string | null
  tabs: BrowserStorageTabRecord[]
  totalWindowCount: number
  totalTabCount: number
  hasMoreWindows: boolean
  schemaVersion: number
  appliedSeq: number
  recoveredFromCorruption: boolean
  quarantinedPath?: string
}

export type BrowserStorageFullSnapshot = {
  windows: Array<{ id: string; activeTabId: string | null; isActive: boolean; updatedAt: number }>
  tabs: BrowserStorageTabRecord[]
  bookmarks: BrowserStorageBookmarkRecord[]
  schemaVersion: number
  appliedSeq: number
}

export type BrowserStorageCommand =
  | { action: 'boot'; activeWindowId?: string }
  | { action: 'load-full' }
  | {
      action: 'save-window'
      windowId: string
      activeTabId: string | null
      tabs: BrowserStorageTabRecord[]
      markActiveWindow?: boolean
    }
  | { action: 'save-bookmarks'; bookmarks: BrowserStorageBookmarkRecord[] }
  | { action: 'record-visit'; url: string; title?: string }
  | { action: 'search-history'; query: string; limit?: number }
  | { action: 'flush' }
  | { action: 'stats' }

export type BrowserStorageBridge = (command: BrowserStorageCommand) => Promise<unknown>

export type BrowserFolderSyncStatus = {
  enabled: boolean
  folderPath: string | null
  hasPhrase: boolean
  lastSyncedAt: number | null
  lastMergedCount: number
  deviceId: string
}

export type BrowserFolderSyncCommand =
  | { action: 'status' }
  | { action: 'pick-folder' }
  | { action: 'generate-phrase' }
  | { action: 'configure'; folderPath: string | null; phrase?: string; enabled: boolean }
  | {
      action: 'sync-now'
      bookmarks: Array<{ id: string; payload: unknown; deleted?: boolean; updatedAt?: number }>
      pins: Array<{ id: string; payload: unknown; deleted?: boolean; updatedAt?: number }>
    }
  | { action: 'disable' }

export type BrowserFolderSyncBridge = (command: BrowserFolderSyncCommand) => Promise<unknown>
