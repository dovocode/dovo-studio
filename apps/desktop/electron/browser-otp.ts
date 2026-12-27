export type OtpSourceCandidate = {
  readonly text: string
  readonly label?: string
}

export type ResolvedOtpCandidate = {
  readonly code: string
  readonly label: string
}

const PURE_OTP_RE = /^(?:[A-Za-z]{1,3}-|#)?(\d{2,8}(?:[\s-]\d{2,4})*)$/
const PREFIXED_OTP_RE = /\b(?:G|FB|WA|IG|TW|MS)-(\d{4,8})\b/i
const KEYWORD_BEFORE_OTP_RE =
  /\b(?:verification\s+code|security\s+code|login\s+code|auth(?:entication)?\s+code|one[- ]time\s+(?:code|passcode|password)|verificatiecode|bevestigingscode|toegangscode|inlogcode|beveiligingscode|eenmalige\s+code|2fa|mfa|otp|passcode|pin|code)\b[^0-9\n]{0,24}(\d{2,4}(?:[\s-]\d{2,4})+|\d{4,8})\b/i
const KEYWORD_AFTER_OTP_RE =
  /\b(\d{2,4}(?:[\s-]\d{2,4})+|\d{4,8})\b[^0-9\n]{0,28}\b(?:is\s+(?:your|je|uw)|verification|verificatie|bevestiging|toegangscode|inlogcode|beveiligingscode|security\s+code|passcode|otp|2fa|mfa|code)\b/i

const WEBMAIL_HOST_RE =
  /(?:^|\.)(?:mail\.google\.com|outlook\.live\.com|outlook\.office\.com|outlook\.office365\.com|mail\.yahoo\.com|mail\.proton\.me|app\.fastmail\.com|fastmail\.com|icloud\.com|(?:mail\.zoho|roundcube|webmail)\..+|app\.hey\.com|hey\.com|mail\.aol\.com|web\.whatsapp\.com|messages\.google\.com|app\.slack\.com|discord\.com)$/i

const OTP_TITLE_HINT_RE =
  /(?:verification|verificatie|bevestiging|toegangscode|inlogcode|beveiligingscode|security\s+code|login\s+code|sign[- ]in\s+code|one[- ]time|passcode|2fa|mfa|otp)/i

function cleanDigits(raw: string): string | undefined {
  const digits = raw.replace(/\D+/g, '')
  return digits.length >= 4 && digits.length <= 8 ? digits : undefined
}

/**
 * Extracts a 4–8 digit OTP code from clipboard text or a short verification message (EN + NL).
 * Matches pure codes, prefixed codes (`G-482910`, `FB-991024`, `#774120`), grouped codes
 * (`123 456`, `12-34-56`), and sentences with verification keywords before or after the digits.
 */
export function extractOtpCode(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 320) return undefined

  const pure = PURE_OTP_RE.exec(trimmed)
  if (pure?.[1]) {
    const digits = cleanDigits(pure[1])
    if (digits) return digits
  }

  const prefixed = PREFIXED_OTP_RE.exec(trimmed)
  if (prefixed?.[1]) return prefixed[1]

  const before = KEYWORD_BEFORE_OTP_RE.exec(trimmed)
  if (before?.[1]) {
    const digits = cleanDigits(before[1])
    if (digits) return digits
  }

  const after = KEYWORD_AFTER_OTP_RE.exec(trimmed)
  if (after?.[1]) {
    const digits = cleanDigits(after[1])
    if (digits) return digits
  }

  return undefined
}

/**
 * Extracts OTP codes from a longer page (e.g. an open webmail or messaging tab).
 * Unlike `extractOtpCode`, requires an explicit OTP keyword or provider prefix so ordinary
 * numbers on web pages are never misidentified as 2FA codes.
 */
export function extractOtpCandidatesFromPage(title: string, bodyText: string): string[] {
  const seen = new Set<string>()
  const codes: string[] = []
  const push = (raw: string | undefined) => {
    if (!raw) return
    const digits = cleanDigits(raw)
    if (!digits || seen.has(digits)) return
    seen.add(digits)
    codes.push(digits)
  }

  const scanBlock = (text: string) => {
    if (!text) return
    for (const pattern of [
      new RegExp(PREFIXED_OTP_RE.source, 'gi'),
      new RegExp(KEYWORD_BEFORE_OTP_RE.source, 'gi'),
      new RegExp(KEYWORD_AFTER_OTP_RE.source, 'gi'),
    ]) {
      let match: RegExpExecArray | null
      while ((match = pattern.exec(text)) !== null) {
        push(match[1])
        if (codes.length >= 5) return
      }
    }
  }

  scanBlock(title.slice(0, 500))
  if (codes.length < 5) scanBlock(bodyText.slice(0, 12000))
  return codes
}

/** Returns true when a tab URL or title looks like a webmail/messaging inbox or OTP notice. */
export function shouldAutoScanTabForOtp(url: string, title: string): boolean {
  if (title && OTP_TITLE_HINT_RE.test(title)) return true
  if (title && extractOtpCandidatesFromPage(title, '').length > 0) return true
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    return WEBMAIL_HOST_RE.test(parsed.hostname)
  } catch {
    return false
  }
}

/** Deduplicates OTP codes across OS clipboard, synced clips, and recent browser tabs. */
export function findRecentOtpCodes(
  sources: readonly OtpSourceCandidate[],
  limit = 5,
): ResolvedOtpCandidate[] {
  const seen = new Set<string>()
  const result: ResolvedOtpCandidate[] = []
  for (const source of sources) {
    const code = extractOtpCode(source.text)
    if (!code || seen.has(code)) continue
    seen.add(code)
    result.push({ code, label: source.label || 'Clipboard' })
    if (result.length >= limit) break
  }
  return result
}

/**
 * Runs in the main frame's isolated world to capture visible page text for OTP scanning,
 * without touching password fields or form values.
 */
export function readPageTextForOtp(maxChars = 12000): { title: string; text: string } {
  const title = (document.title || '').slice(0, 500)
  const text = (document.body?.innerText || '').slice(0, maxChars)
  return { title, text }
}

/**
 * Runs in the main frame's isolated world to fill an OTP code into either:
 * 1) A split 1-character-per-box OTP grid (e.g. 6 `maxlength="1"` inputs), or
 * 2) A single active / `autocomplete="one-time-code"` / OTP-named input.
 */
export function fillBrowserOtp(origin: string, code: string): number {
  if (location.origin !== origin || window !== window.top) return -1
  const clean = code.replace(/\D+/g, '')
  if (!clean) return 0

  const isFillableOtpInput = (el: Element | null): el is HTMLInputElement => {
    if (!(el instanceof HTMLInputElement)) return false
    if (el.readOnly || el.matches(':disabled')) return false
    if (
      el.type === 'password' ||
      el.type === 'hidden' ||
      el.type === 'checkbox' ||
      el.type === 'radio'
    )
      return false
    if (el.closest('[inert],[hidden],[aria-hidden=true]')) return false
    if (!el.isConnected) return false
    if (typeof el.checkVisibility === 'function') {
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false
    }
    return true
  }

  const setInputValue = (input: HTMLInputElement, value: string) => {
    const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
    if (proto?.set) proto.set.call(input, value)
    else input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }

  const allInputs = [
    ...document.querySelectorAll<HTMLInputElement>(
      'input[autocomplete~="one-time-code"], input[inputmode="numeric"], input[type="tel"], input[type="number"], input[type="text"], input:not([type])',
    ),
  ].filter(isFillableOtpInput)

  const active = isFillableOtpInput(document.activeElement) ? document.activeElement : undefined

  // Case 1: Split 1-digit-per-box OTP grid (e.g. 4–8 sibling inputs with maxLength === 1).
  const singleCharInputs = allInputs.filter((input) => input.maxLength === 1)
  if (singleCharInputs.length >= clean.length) {
    let group: HTMLInputElement[] | undefined
    if (active && active.maxLength === 1) {
      const startIndex = singleCharInputs.indexOf(active)
      const scopeRoot = active.form ?? active.parentElement?.parentElement ?? document
      const scoped = singleCharInputs.filter((el) => scopeRoot.contains(el))
      if (scoped.length === clean.length) {
        group = scoped
      } else if (startIndex >= 0 && startIndex + clean.length <= singleCharInputs.length) {
        group = singleCharInputs.slice(startIndex, startIndex + clean.length)
      }
    }
    if (!group) {
      // Find the first contiguous container holding exactly `clean.length` single-char inputs.
      const byForm = new Map<Node, HTMLInputElement[]>()
      for (const input of singleCharInputs) {
        const key: Node = input.form ?? input.parentElement?.parentElement ?? document
        const list = byForm.get(key) ?? []
        list.push(input)
        byForm.set(key, list)
      }
      for (const list of byForm.values()) {
        if (list.length === clean.length) {
          group = list
          break
        }
      }
      if (!group && singleCharInputs.length === clean.length) {
        group = singleCharInputs
      }
    }
    if (group && group.length === clean.length) {
      for (let i = 0; i < clean.length; i++) {
        setInputValue(group[i]!, clean[i]!)
      }
      group[group.length - 1]?.focus()
      return clean.length
    }
  }

  // Case 2: Single OTP input — prefer focused editable field, then `autocomplete="one-time-code"`,
  // then OTP-named/placeholder fields.
  const target =
    (active && (active.maxLength < 0 || active.maxLength >= clean.length) ? active : undefined) ??
    allInputs.find((el) => /\bone-time-code\b/i.test(el.autocomplete)) ??
    allInputs.find((el) =>
      /\b(?:otp|totp|2fa|mfa|pin|passcode|code|token|verify|verificatie)\b/i.test(
        `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute('aria-label') || ''}`,
      ),
    )

  if (!target) return 0
  setInputValue(target, clean)
  target.focus()
  return 1
}

/**
 * Runs in the main frame's isolated world to locate the clicked image or canvas bounding box
 * (in viewport CSS pixels) for safe cross-origin capture via `webContents.capturePage`.
 */
export function locateImageRectAtPoint(
  x: number,
  y: number,
): { x: number; y: number; width: number; height: number } | undefined {
  const hit = document.elementFromPoint(x, y)
  const target = hit?.closest('img, canvas, svg, picture') ?? hit
  if (!target) return undefined
  const rect = target.getBoundingClientRect()
  if (rect.width < 4 || rect.height < 4) return undefined
  const left = Math.max(0, Math.floor(rect.left))
  const top = Math.max(0, Math.floor(rect.top))
  const right = Math.min(window.innerWidth, Math.ceil(rect.right))
  const bottom = Math.min(window.innerHeight, Math.ceil(rect.bottom))
  const width = right - left
  const height = bottom - top
  if (width < 4 || height < 4) return undefined
  return { x: left, y: top, width, height }
}
