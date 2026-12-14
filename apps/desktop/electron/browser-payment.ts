import {
  browserPaymentFields,
  isPrivateBrowserProfile,
  type BrowserCommand,
  type BrowserPaymentField,
} from '@dovo/protocol'

export const BROWSER_PAYMENT_ISOLATED_WORLD_ID = 1006

export type BrowserPaymentFieldEntry = {
  field: BrowserPaymentField
  value: string
}

export type BrowserPaymentFillCommand = Extract<BrowserCommand, { action: 'fill-payment' }>

export type BrowserPaymentFillResult = {
  url: string
  back: boolean
  forward: boolean
  filledFields: number
}

export type BrowserPaymentTargetEntry = {
  workspace: boolean
  foreground: boolean
  sleeping?: boolean
  profileId: string
  documentRevision?: number
  contents: {
    isDestroyed: () => boolean
    isLoadingMainFrame: () => boolean
    getURL: () => string
    executeJavaScriptInIsolatedWorld: (
      worldId: number,
      scripts: { code: string }[],
    ) => Promise<unknown>
    navigationHistory: {
      canGoBack: () => boolean
      canGoForward: () => boolean
    }
  }
}

const allowedPaymentFieldSet: ReadonlySet<string> = new Set(browserPaymentFields)

function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

const INVALID_TARGET_ERROR =
  'Choose the active regular HTTPS page and review the payment details again.'
const PAGE_CHANGED_ERROR = 'The page changed before filling. Review the site and try again.'
const FILL_FAILED_ERROR =
  'Could not fill payment details on this page. Review the site and try again.'

/** Strict HTTPS-only top-level origin check; never allows HTTP, localhost HTTP, or embedded credentials. */
export function browserPaymentOrigin(value: string): string | undefined {
  try {
    const parsed = new URL(value)
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      !parsed.hostname ||
      !parsed.origin ||
      parsed.origin === 'null'
    )
      return undefined
    return parsed.origin
  } catch {
    return undefined
  }
}

/** Validate and normalize one-shot payment fields without ever reflecting values in errors. */
export function sanitizePaymentFields(
  fields: readonly { field: string; value: string }[],
): BrowserPaymentFieldEntry[] {
  if (!Array.isArray(fields) || fields.length === 0)
    throw new Error('Enter at least one supported payment field to fill.')
  if (fields.length > browserPaymentFields.length)
    throw new Error('Too many payment fields provided.')

  const seen = new Set<BrowserPaymentField>()
  const sanitized: BrowserPaymentFieldEntry[] = []

  for (const item of fields) {
    if (!item || typeof item !== 'object') throw new Error('Invalid payment field entry.')
    if (typeof item.field !== 'string' || !allowedPaymentFieldSet.has(item.field))
      throw new Error('Unsupported payment field. Security codes (CVV) are never autofilled.')
    const field = item.field as BrowserPaymentField
    if (seen.has(field)) throw new Error('Duplicate payment field provided.')
    if (typeof item.value !== 'string') throw new Error('Invalid payment field value.')
    const trimmed = item.value.trim()
    if (!trimmed || trimmed.length > 200 || hasControlChar(trimmed))
      throw new Error('Invalid payment field value.')
    seen.add(field)
    sanitized.push({ field, value: trimmed })
  }

  return sanitized
}

/**
 * Self-contained page function executed in the main frame's isolated world.
 * Must not reference outer module scope because Electron serializes it with `.toString()`.
 * Never reads values back from the page, never fills CVV, never submits, and never logs.
 */
export function fillBrowserPayment(
  url: string,
  fields: readonly BrowserPaymentFieldEntry[],
): number {
  if (window !== window.top || !isSecureContext) return -1

  let expectedOrigin = ''
  try {
    const parsed = new URL(url)
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      !parsed.hostname ||
      !parsed.origin ||
      parsed.origin === 'null'
    )
      return -1
    expectedOrigin = parsed.origin
  } catch {
    return -1
  }

  const matchesTopPage = () =>
    window === window.top &&
    isSecureContext &&
    location.protocol === 'https:' &&
    location.href === url &&
    location.origin === expectedOrigin

  if (!matchesTopPage()) return -1

  const allowedTypes: Record<string, readonly string[]> = {
    'cc-name': ['text'],
    'cc-number': ['text', 'tel'],
    'cc-exp': ['text', 'tel'],
    'cc-exp-month': ['text', 'tel', 'number'],
    'cc-exp-year': ['text', 'tel', 'number'],
  }

  const remaining = new Map<string, string>()
  if (!Array.isArray(fields) || fields.length === 0 || fields.length > 5) return -1
  for (const entry of fields) {
    if (!entry || typeof entry.field !== 'string' || typeof entry.value !== 'string') return -1
    if (!Object.hasOwn(allowedTypes, entry.field) || remaining.has(entry.field)) return -1
    const trimmed = entry.value.trim()
    if (!trimmed || trimmed.length > 200) return -1
    for (let index = 0; index < trimmed.length; index++) {
      const code = trimmed.charCodeAt(index)
      if (code <= 0x1f || code === 0x7f) return -1
    }
    remaining.set(entry.field, trimmed)
  }

  const explicitPaymentField = (raw: string | null): string | undefined => {
    if (!raw) return undefined
    const tokens = raw.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (tokens.length === 0 || tokens.length > 3) return undefined
    if (
      tokens.includes('cc-csc') ||
      tokens.includes('off') ||
      tokens.includes('new-password') ||
      tokens.includes('current-password') ||
      tokens.includes('one-time-code')
    )
      return undefined
    const field = tokens[tokens.length - 1]
    if (!field || !Object.hasOwn(allowedTypes, field)) return undefined
    let index = 0
    if (
      tokens.length - index > 1 &&
      tokens[index].startsWith('section-') &&
      tokens[index].length > 'section-'.length
    )
      index++
    if (tokens.length - index > 1 && (tokens[index] === 'billing' || tokens[index] === 'shipping'))
      index++
    if (index !== tokens.length - 1) return undefined
    return field
  }

  let count = 0
  for (const input of document.querySelectorAll<HTMLInputElement>('input[autocomplete]')) {
    if (remaining.size === 0) break
    if (!matchesTopPage()) return -1

    const field = explicitPaymentField(input.getAttribute('autocomplete'))
    if (!field) continue
    const value = remaining.get(field)
    if (!value) continue

    const inputType = (input.type || 'text').toLowerCase()
    if (!allowedTypes[field].includes(inputType)) continue
    if (input.value !== '') continue
    if (input.readOnly || input.disabled) continue
    if (typeof input.matches === 'function' && input.matches(':disabled')) continue
    if (
      typeof input.closest === 'function' &&
      input.closest('[inert],[hidden],[aria-hidden="true"]')
    )
      continue
    const formAutocomplete =
      input.form?.getAttribute?.('autocomplete')?.trim().toLowerCase() ??
      input.form?.autocomplete?.toLowerCase()
    if (formAutocomplete === 'off') continue
    if (!input.isConnected) continue

    if (
      typeof input.checkVisibility === 'function' &&
      !input.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
        contentVisibilityAuto: true,
      })
    )
      continue

    if (typeof getComputedStyle === 'function') {
      const style = getComputedStyle(input)
      if (
        style.display === 'none' ||
        style.visibility !== 'visible' ||
        style.pointerEvents === 'none'
      )
        continue
      const opacity = Number.parseFloat(style.opacity || '1')
      if (!Number.isFinite(opacity) || opacity < 0.5) continue
    }

    const bounds = input.getBoundingClientRect()
    if (
      bounds.width < 8 ||
      bounds.height < 8 ||
      bounds.right <= 0 ||
      bounds.bottom <= 0 ||
      bounds.left >= innerWidth ||
      bounds.top >= innerHeight
    )
      continue

    const x = (Math.max(bounds.left, 0) + Math.min(bounds.right, innerWidth)) / 2
    const y = (Math.max(bounds.top, 0) + Math.min(bounds.bottom, innerHeight)) / 2
    if (
      typeof document.elementFromPoint !== 'function' ||
      document.elementFromPoint(x, y) !== input
    )
      continue

    if (!matchesTopPage()) return -1

    input.value = value
    remaining.delete(field)
    count++
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }

  return count
}

/**
 * Electron main-process handler for `fill-payment`.
 * Enforces active regular HTTPS top-level page, exact URL + revision match, and sanitized non-CVV
 * fields, then executes `fillBrowserPayment` once in a dedicated isolated world without storing or
 * logging any payment value.
 */
export async function executeBrowserPaymentFill({
  entry,
  viewKey,
  activeViewKey,
  command,
}: {
  entry: BrowserPaymentTargetEntry
  viewKey: string
  activeViewKey?: string
  command: BrowserPaymentFillCommand
}): Promise<BrowserPaymentFillResult> {
  const { contents } = entry
  if (contents.isDestroyed()) throw new Error(INVALID_TARGET_ERROR)

  const url = contents.getURL()
  const origin = browserPaymentOrigin(url)
  const commandOrigin = browserPaymentOrigin(command.url)

  if (
    !entry.workspace ||
    !entry.foreground ||
    entry.sleeping ||
    (activeViewKey !== undefined && activeViewKey !== viewKey) ||
    entry.profileId !== command.profileId ||
    isPrivateBrowserProfile(entry.profileId) ||
    contents.isLoadingMainFrame() ||
    (entry.documentRevision ?? 0) !== command.revision ||
    url !== command.url ||
    !origin ||
    commandOrigin !== origin
  )
    throw new Error(INVALID_TARGET_ERROR)

  const fields = sanitizePaymentFields(command.fields)

  let filledFields: unknown
  try {
    filledFields = await contents.executeJavaScriptInIsolatedWorld(
      BROWSER_PAYMENT_ISOLATED_WORLD_ID,
      [
        {
          code:
            '(' +
            fillBrowserPayment.toString() +
            ')(' +
            JSON.stringify(url) +
            ',' +
            JSON.stringify(fields) +
            ')',
        },
      ],
    )
  } catch {
    throw new Error(FILL_FAILED_ERROR)
  }

  if (
    contents.isDestroyed() ||
    contents.getURL() !== url ||
    (entry.documentRevision ?? 0) !== command.revision ||
    typeof filledFields !== 'number' ||
    !Number.isInteger(filledFields) ||
    filledFields < 0
  )
    throw new Error(PAGE_CHANGED_ERROR)

  const navigation = contents.navigationHistory
  return {
    url,
    back: navigation.canGoBack(),
    forward: navigation.canGoForward(),
    filledFields,
  }
}
