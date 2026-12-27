import { sharingHash as sha256Hex } from '@dovo/protocol'

export type LauncherUtilityResult = {
  id: string
  title: string
  value: string
}

export type LauncherUtilitiesOptions = {
  /** Override current timestamp (ms since Unix epoch or Date) for deterministic time results. */
  now?: number | Date
  /** Override random byte source for deterministic UUID/ULID/NanoID/token generation. */
  randomBytes?: (length: number) => Uint8Array
}

export const LAUNCHER_UTILITY_MAX_INPUT_CHARS = 65_536

const MAX_OUTPUT_CHARS = 131_072
const MAX_EXPRESSION_CHARS = 512
const MAX_TOKENS = 256
const MAX_AST_DEPTH = 32
const MAX_EVAL_STEPS = 512
const MAX_JSON_DEPTH = 16
const MAX_JSON_NODES = 1_000
const MAX_LINES_TRANSFORM = 500
const MAX_RESULTS = 16
const MAX_FACTORIAL = 170
const MAX_BASE_BITS = 256

const textEncoder = new TextEncoder()
const textDecoderStrict = new TextDecoder('utf-8', { fatal: true })

// ---------------------------------------------------------------------------
// Shared Formatting & Collection Helpers
// ---------------------------------------------------------------------------

function resolveNowMs(now: number | Date | undefined): number {
  if (now instanceof Date) {
    const ms = now.getTime()
    return Number.isFinite(ms) ? ms : Date.now()
  }
  if (typeof now === 'number' && Number.isFinite(now)) {
    return now
  }
  return Date.now()
}

function getRandomBytes(
  length: number,
  custom?: (length: number) => Uint8Array,
): Uint8Array | null {
  if (custom) {
    const bytes = custom(length)
    return bytes.length >= length ? bytes.subarray(0, length) : null
  }
  const cryptoObj = globalThis.crypto
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    return null
  }
  const bytes = new Uint8Array(length)
  cryptoObj.getRandomValues(bytes)
  return bytes
}

function formatNumber(n: number, precision = 12): string {
  if (!Number.isFinite(n)) return ''
  const normalized = Object.is(n, -0) ? 0 : n
  if (Math.abs(normalized) >= 1e15 || (Math.abs(normalized) > 0 && Math.abs(normalized) < 1e-6)) {
    return Number(normalized.toPrecision(precision))
      .toExponential()
      .replace(/\.?0+e/, 'e')
  }
  const nearestInt = Math.round(normalized)
  if (Math.abs(normalized - nearestInt) < 1e-12) {
    return String(nearestInt)
  }
  return String(Number(normalized.toPrecision(precision)))
}

function formatUnitNumber(n: number): string {
  if (!Number.isFinite(n)) return ''
  const normalized = Object.is(n, -0) ? 0 : n
  const abs = Math.abs(normalized)
  if (abs === 0) return '0'
  if (abs >= 1e12 || abs < 1e-5) {
    return Number(normalized.toPrecision(6))
      .toExponential()
      .replace(/\.?0+e/, 'e')
  }
  const rounded = Number(normalized.toPrecision(7))
  const nearestInt = Math.round(rounded)
  if (Math.abs(rounded - nearestInt) < 1e-9) {
    return String(nearestInt)
  }
  return String(rounded)
}

function pushResult(
  results: LauncherUtilityResult[],
  seenIds: Set<string>,
  item: LauncherUtilityResult,
): void {
  if (results.length >= MAX_RESULTS) return
  if (!item.id || !item.title || !item.value) return
  if (item.value.length > MAX_OUTPUT_CHARS) return
  if (seenIds.has(item.id)) return
  seenIds.add(item.id)
  results.push(item)
}

function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).length
}

function isIsoDateOnly(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!m) return false
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  return isValidCalendarDate(year, month, day)
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const d = new Date(Date.UTC(year, month - 1, day))
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day
}

// ---------------------------------------------------------------------------
// Base64 / Base64URL (Pure JS, UTF-8 safe)
// ---------------------------------------------------------------------------

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const BASE64_LOOKUP = new Int16Array(128).fill(-1)
for (let i = 0; i < BASE64_CHARS.length; i++) {
  BASE64_LOOKUP[BASE64_CHARS.charCodeAt(i)] = i
}
BASE64_LOOKUP['-'.charCodeAt(0)] = 62
BASE64_LOOKUP['_'.charCodeAt(0)] = 63

function bytesToBase64(bytes: Uint8Array, urlSafe = false): string {
  let out = ''
  const len = bytes.length
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i]!
    const b1 = i + 1 < len ? bytes[i + 1]! : 0
    const b2 = i + 2 < len ? bytes[i + 2]! : 0
    const triple = (b0 << 16) | (b1 << 8) | b2
    out += BASE64_CHARS[(triple >>> 18) & 63]
    out += BASE64_CHARS[(triple >>> 12) & 63]
    out += i + 1 < len ? BASE64_CHARS[(triple >>> 6) & 63] : '='
    out += i + 2 < len ? BASE64_CHARS[triple & 63] : '='
  }
  if (!urlSafe) return out
  return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64ToBytes(input: string): Uint8Array | null {
  const clean = input.trim()
  if (clean.length === 0 || clean.length % 4 === 1) return null
  let pad = 0
  if (clean.endsWith('==')) pad = 2
  else if (clean.endsWith('=')) pad = 1

  const dataLen = clean.length - pad
  const effectiveMod = clean.length % 4
  const implicitPad = pad === 0 && effectiveMod > 0 ? 4 - effectiveMod : 0
  const totalPad = pad + implicitPad
  if (totalPad > 2) return null

  const outLen = Math.floor(((dataLen + totalPad) * 3) / 4) - totalPad
  if (outLen < 0 || outLen > MAX_OUTPUT_CHARS) return null
  const out = new Uint8Array(outLen)

  let outIdx = 0
  let buffer = 0
  let bits = 0

  for (let i = 0; i < dataLen; i++) {
    const code = clean.charCodeAt(i)
    if (code >= 128) return null
    const val = BASE64_LOOKUP[code]!
    if (val < 0) return null
    buffer = (buffer << 6) | val
    bits += 6
    if (bits >= 8) {
      bits -= 8
      if (outIdx < outLen) {
        out[outIdx++] = (buffer >>> bits) & 0xff
      }
    }
  }

  // Reject non-zero trailing padding bits for canonical Base64
  if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) {
    return null
  }
  return out
}

function encodeBase64Utf8(text: string, urlSafe = false): string {
  return bytesToBase64(textEncoder.encode(text), urlSafe)
}

function decodeBase64Utf8(encoded: string): string | null {
  const bytes = base64ToBytes(encoded)
  if (!bytes || bytes.length === 0) return null
  try {
    return textDecoderStrict.decode(bytes)
  } catch {
    return null
  }
}

function isMostlyPrintableText(text: string): boolean {
  if (text.length === 0) return false
  let printable = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)) {
      printable++
    } else if (code < 32 || code === 127) {
      return false
    }
  }
  return printable / text.length >= 0.9
}

// ---------------------------------------------------------------------------
const CRC32_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC32_TABLE[i] = c >>> 0
}

function crc32Hex(text: string): string {
  const bytes = textEncoder.encode(text)
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0')
}

// ---------------------------------------------------------------------------
// Safe Recursive-Descent Math Parser (NO eval / NO Function)
// ---------------------------------------------------------------------------

type MathToken =
  | { type: 'number'; value: number; radix: 2 | 8 | 10 | 16 }
  | { type: 'ident'; name: string }
  | { type: 'op'; op: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' }

type MathEvalValue = {
  value: number
  isPercent: boolean
}

const MATH_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  phi: (1 + Math.sqrt(5)) / 2,
}

const MATH_FUNCTIONS: Record<string, (args: number[]) => number> = {
  abs: (a) => (a.length === 1 ? Math.abs(a[0]!) : Number.NaN),
  round: (a) => {
    if (a.length === 1) return Math.round(a[0]!)
    if (a.length === 2 && Number.isInteger(a[1]) && a[1]! >= 0 && a[1]! <= 12) {
      const f = 10 ** a[1]!
      return Math.round(a[0]! * f) / f
    }
    return Number.NaN
  },
  floor: (a) => (a.length === 1 ? Math.floor(a[0]!) : Number.NaN),
  ceil: (a) => (a.length === 1 ? Math.ceil(a[0]!) : Number.NaN),
  trunc: (a) => (a.length === 1 ? Math.trunc(a[0]!) : Number.NaN),
  sign: (a) => (a.length === 1 ? Math.sign(a[0]!) : Number.NaN),
  sqrt: (a) => (a.length === 1 ? Math.sqrt(a[0]!) : Number.NaN),
  cbrt: (a) => (a.length === 1 ? Math.cbrt(a[0]!) : Number.NaN),
  exp: (a) => (a.length === 1 ? Math.exp(a[0]!) : Number.NaN),
  ln: (a) => (a.length === 1 ? Math.log(a[0]!) : Number.NaN),
  log: (a) => {
    if (a.length === 1) return Math.log10(a[0]!)
    if (a.length === 2) return Math.log(a[0]!) / Math.log(a[1]!)
    return Number.NaN
  },
  log10: (a) => (a.length === 1 ? Math.log10(a[0]!) : Number.NaN),
  log2: (a) => (a.length === 1 ? Math.log2(a[0]!) : Number.NaN),
  pow: (a) => (a.length === 2 ? Math.pow(a[0]!, a[1]!) : Number.NaN),
  min: (a) => (a.length >= 1 ? Math.min(...a) : Number.NaN),
  max: (a) => (a.length >= 1 ? Math.max(...a) : Number.NaN),
  avg: (a) => (a.length >= 1 ? a.reduce((s, x) => s + x, 0) / a.length : Number.NaN),
  sum: (a) => (a.length >= 1 ? a.reduce((s, x) => s + x, 0) : Number.NaN),
  clamp: (a) => (a.length === 3 ? Math.min(Math.max(a[0]!, a[1]!), a[2]!) : Number.NaN),
  hypot: (a) => (a.length >= 1 ? Math.hypot(...a) : Number.NaN),
  sin: (a) => (a.length === 1 ? Math.sin(a[0]!) : Number.NaN),
  cos: (a) => (a.length === 1 ? Math.cos(a[0]!) : Number.NaN),
  tan: (a) => (a.length === 1 ? Math.tan(a[0]!) : Number.NaN),
  asin: (a) => (a.length === 1 ? Math.asin(a[0]!) : Number.NaN),
  acos: (a) => (a.length === 1 ? Math.acos(a[0]!) : Number.NaN),
  atan: (a) => (a.length === 1 ? Math.atan(a[0]!) : Number.NaN),
  atan2: (a) => (a.length === 2 ? Math.atan2(a[0]!, a[1]!) : Number.NaN),
  sind: (a) => (a.length === 1 ? Math.sin((a[0]! * Math.PI) / 180) : Number.NaN),
  cosd: (a) => (a.length === 1 ? Math.cos((a[0]! * Math.PI) / 180) : Number.NaN),
  tand: (a) => (a.length === 1 ? Math.tan((a[0]! * Math.PI) / 180) : Number.NaN),
  deg: (a) => (a.length === 1 ? (a[0]! * 180) / Math.PI : Number.NaN),
  rad: (a) => (a.length === 1 ? (a[0]! * Math.PI) / 180 : Number.NaN),
  xor: (a) => (a.length === 2 ? (a[0]! | 0) ^ (a[1]! | 0) : Number.NaN),
}

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0 || n > MAX_FACTORIAL) return Number.NaN
  let acc = 1
  for (let i = 2; i <= n; i++) acc *= i
  return acc
}

function tokenizeMath(input: string): {
  tokens: MathToken[]
  hasOperation: boolean
  hasProgrammerSyntax: boolean
} | null {
  if (input.length === 0 || input.length > MAX_EXPRESSION_CHARS) return null
  const normalized = input
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, 'pi')
    .replace(/τ/g, 'tau')
    .replace(/φ/g, 'phi')

  const tokens: MathToken[] = []
  let hasOperation = false
  let hasProgrammerSyntax = false
  let i = 0
  let parenFuncDepth = 0
  const funcParenStack: boolean[] = []

  while (i < normalized.length) {
    if (tokens.length >= MAX_TOKENS) return null
    const ch = normalized[i]!

    if (ch === ' ' || ch === '\t') {
      i++
      continue
    }

    // Multi-char operators first
    const three = normalized.slice(i, i + 3)
    if (three === '>>>') {
      tokens.push({ type: 'op', op: '>>>' })
      hasOperation = true
      hasProgrammerSyntax = true
      i += 3
      continue
    }

    const two = normalized.slice(i, i + 2)
    if (two === '**' || two === '<<' || two === '>>') {
      tokens.push({ type: 'op', op: two })
      hasOperation = true
      if (two !== '**') hasProgrammerSyntax = true
      i += 2
      continue
    }

    // Numbers: hex, bin, oct, or decimal
    if (
      (ch >= '0' && ch <= '9') ||
      (ch === '.' &&
        i + 1 < normalized.length &&
        normalized[i + 1]! >= '0' &&
        normalized[i + 1]! <= '9')
    ) {
      if (ch === '0' && i + 1 < normalized.length) {
        const next = normalized[i + 1]!.toLowerCase()
        if (next === 'x' || next === 'b' || next === 'o') {
          const radix = next === 'x' ? 16 : next === 'b' ? 2 : 8
          const pattern = radix === 16 ? /[0-9a-fA-F_]/ : radix === 2 ? /[01_]/ : /[0-7_]/
          let j = i + 2
          while (j < normalized.length && pattern.test(normalized[j]!)) j++
          const rawDigits = normalized.slice(i + 2, j).replace(/_/g, '')
          if (rawDigits.length === 0) return null
          const parsed = Number.parseInt(rawDigits, radix)
          if (!Number.isSafeInteger(parsed)) return null
          tokens.push({ type: 'number', value: parsed, radix })
          hasProgrammerSyntax = true
          i = j
          continue
        }
      }

      let j = i
      let seenDot = false
      while (j < normalized.length) {
        const c = normalized[j]!
        if (c >= '0' && c <= '9') {
          j++
        } else if (c === '_') {
          j++
        } else if (
          c === ',' &&
          parenFuncDepth === 0 &&
          !seenDot &&
          j > i &&
          /^\d{3}(?!\d)/.test(normalized.slice(j + 1))
        ) {
          j++
        } else if (c === '.' && !seenDot) {
          seenDot = true
          j++
        } else {
          break
        }
      }
      // Scientific notation e.g. 1.5e6 or 2e-3
      if (j < normalized.length && (normalized[j] === 'e' || normalized[j] === 'E')) {
        let k = j + 1
        if (k < normalized.length && (normalized[k] === '+' || normalized[k] === '-')) k++
        const expStart = k
        while (k < normalized.length && normalized[k]! >= '0' && normalized[k]! <= '9') k++
        if (k > expStart) {
          j = k
        }
      }

      const raw = normalized.slice(i, j).replace(/[,_]/g, '')
      const num = Number(raw)
      if (!Number.isFinite(num)) return null
      tokens.push({ type: 'number', value: num, radix: 10 })
      i = j
      continue
    }

    // Identifiers (known constants or functions only)
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
      let j = i + 1
      while (j < normalized.length && /[a-zA-Z0-9]/.test(normalized[j]!)) j++
      const name = normalized.slice(i, j).toLowerCase()
      if (name === 'mod') {
        tokens.push({ type: 'op', op: '%' })
        hasOperation = true
        i = j
        continue
      }
      if (!(name in MATH_CONSTANTS) && !(name in MATH_FUNCTIONS)) {
        return null
      }
      tokens.push({ type: 'ident', name })
      hasOperation = true
      i = j
      continue
    }

    if (ch === '(') {
      const prev = tokens[tokens.length - 1]
      const isFuncCall = prev?.type === 'ident' && prev.name in MATH_FUNCTIONS
      funcParenStack.push(isFuncCall)
      if (isFuncCall) parenFuncDepth++
      tokens.push({ type: 'lparen' })
      i++
      continue
    }

    if (ch === ')') {
      const wasFunc = funcParenStack.pop()
      if (wasFunc) parenFuncDepth = Math.max(0, parenFuncDepth - 1)
      tokens.push({ type: 'rparen' })
      i++
      continue
    }

    if (ch === ',') {
      tokens.push({ type: 'comma' })
      i++
      continue
    }

    if ('+-*/%^!&|~'.includes(ch)) {
      tokens.push({ type: 'op', op: ch })
      hasOperation = true
      if (ch === '&' || ch === '|' || ch === '~') hasProgrammerSyntax = true
      i++
      continue
    }

    return null
  }

  return tokens.length > 0 ? { tokens, hasOperation, hasProgrammerSyntax } : null
}

function evaluateMath(
  input: string,
  allowTrivialNumber = false,
): { value: number; hasProgrammerSyntax: boolean; isPercentageOutput?: boolean } | null {
  const trimmed = input.trim().replace(/^=\s*/, '')
  if (trimmed.length === 0 || trimmed.length > MAX_EXPRESSION_CHARS) return null
  if (!allowTrivialNumber && isIsoDateOnly(trimmed)) return null

  // Natural language percentage queries:
  // "20% of 150" / "12.5% of (200 + 50)"
  const pctOfMatch = /^(.+?)%\s+of\s+(.+)$/i.exec(trimmed)
  if (pctOfMatch) {
    const lhs = evaluateMath(pctOfMatch[1]!, true)
    const rhs = evaluateMath(pctOfMatch[2]!, true)
    if (lhs && rhs) {
      const value = (lhs.value / 100) * rhs.value
      return Number.isFinite(value) ? { value, hasProgrammerSyntax: false } : null
    }
  }

  // "30 is what % of 150" / "30 as % of 150"
  const whatPctMatch = /^(.+?)\s+(?:is\s+what|as)\s*(?:%|percent)\s+of\s+(.+)$/i.exec(trimmed)
  if (whatPctMatch) {
    const part = evaluateMath(whatPctMatch[1]!, true)
    const whole = evaluateMath(whatPctMatch[2]!, true)
    if (part && whole && whole.value !== 0) {
      const value = (part.value / whole.value) * 100
      return Number.isFinite(value)
        ? { value, hasProgrammerSyntax: false, isPercentageOutput: true }
        : null
    }
  }

  const tokenized = tokenizeMath(trimmed)
  if (!tokenized) return null
  if (!allowTrivialNumber && !tokenized.hasOperation) return null

  const { tokens } = tokenized
  let pos = 0
  let steps = 0

  function step(): boolean {
    steps++
    return steps <= MAX_EVAL_STEPS
  }

  function peek(): MathToken | undefined {
    return tokens[pos]
  }

  function consume(): MathToken | undefined {
    return tokens[pos++]
  }

  function canStartImplicitMul(tok: MathToken | undefined): boolean {
    return tok?.type === 'lparen' || tok?.type === 'ident'
  }

  function parseBitOr(depth: number): MathEvalValue | null {
    if (depth > MAX_AST_DEPTH || !step()) return null
    let left = parseBitAnd(depth + 1)
    if (!left) return null
    while (peek()?.type === 'op' && (peek() as { type: 'op'; op: string }).op === '|') {
      consume()
      const right = parseBitAnd(depth + 1)
      if (!right) return null
      left = { value: left.value | 0 | (right.value | 0), isPercent: false }
    }
    return left
  }

  function parseBitAnd(depth: number): MathEvalValue | null {
    if (depth > MAX_AST_DEPTH || !step()) return null
    let left = parseShift(depth + 1)
    if (!left) return null
    while (peek()?.type === 'op' && (peek() as { type: 'op'; op: string }).op === '&') {
      consume()
      const right = parseShift(depth + 1)
      if (!right) return null
      left = { value: (left.value | 0) & (right.value | 0), isPercent: false }
    }
    return left
  }

  function parseShift(depth: number): MathEvalValue | null {
    if (depth > MAX_AST_DEPTH || !step()) return null
    let left = parseAdditive(depth + 1)
    if (!left) return null
    while (peek()?.type === 'op') {
      const op = (peek() as { type: 'op'; op: string }).op
      if (op !== '<<' && op !== '>>' && op !== '>>>') break
      consume()
      const right = parseAdditive(depth + 1)
      if (!right) return null
      const l: number = left.value | 0
      const r: number = right.value | 0
      left = {
        value: op === '<<' ? l << r : op === '>>' ? l >> r : l >>> r,
        isPercent: false,
      }
    }
    return left
  }

  function parseAdditive(depth: number): MathEvalValue | null {
    if (depth > MAX_AST_DEPTH || !step()) return null
    let left = parseMultiplicative(depth + 1)
    if (!left) return null
    while (peek()?.type === 'op') {
      const op = (peek() as { type: 'op'; op: string }).op
      if (op !== '+' && op !== '-') break
      consume()
      const right = parseMultiplicative(depth + 1)
      if (!right) return null
      // Raycast-style relative percentage: 150 + 20% = 180, 150 - 20% = 120
      const delta: number =
        !left.isPercent && right.isPercent ? left.value * right.value : right.value
      const value: number = op === '+' ? left.value + delta : left.value - delta
      if (!Number.isFinite(value)) return null
      left = { value, isPercent: left.isPercent && right.isPercent }
    }
    return left
  }

  function parseMultiplicative(depth: number): MathEvalValue | null {
    if (depth > MAX_AST_DEPTH || !step()) return null
    let left = parseUnary(depth + 1)
    if (!left) return null

    while (true) {
      const next = peek()
      if (next?.type === 'op' && (next.op === '*' || next.op === '/' || next.op === '%')) {
        consume()
        const right = parseUnary(depth + 1)
        if (!right) return null
        let value: number
        if (next.op === '*') {
          value = left.value * right.value
        } else if (next.op === '/') {
          if (right.value === 0) return null
          value = left.value / right.value
        } else {
          if (right.value === 0) return null
          value = left.value % right.value
        }
        if (!Number.isFinite(value)) return null
        left = { value, isPercent: false }
      } else if (canStartImplicitMul(next)) {
        const right = parseUnary(depth + 1)
        if (!right) return null
        const value: number = left.value * right.value
        if (!Number.isFinite(value)) return null
        left = { value, isPercent: false }
      } else {
        break
      }
    }
    return left
  }

  function parseUnary(depth: number): MathEvalValue | null {
    if (depth > MAX_AST_DEPTH || !step()) return null
    const next = peek()
    if (next?.type === 'op' && (next.op === '+' || next.op === '-' || next.op === '~')) {
      consume()
      const operand = parseUnary(depth + 1)
      if (!operand) return null
      if (next.op === '+') return operand
      if (next.op === '-') return { value: -operand.value, isPercent: operand.isPercent }
      return { value: ~(operand.value | 0), isPercent: false }
    }
    return parsePower(depth + 1)
  }

  function parsePower(depth: number): MathEvalValue | null {
    if (depth > MAX_AST_DEPTH || !step()) return null
    const base = parsePostfix(depth + 1)
    if (!base) return null
    const next = peek()
    if (next?.type === 'op' && (next.op === '^' || next.op === '**')) {
      consume()
      const exp = parseUnary(depth + 1)
      if (!exp) return null
      const value = Math.pow(base.value, exp.value)
      if (!Number.isFinite(value)) return null
      return { value, isPercent: false }
    }
    return base
  }

  function parsePostfix(depth: number): MathEvalValue | null {
    if (depth > MAX_AST_DEPTH || !step()) return null
    let result = parsePrimary(depth + 1)
    if (!result) return null
    while (peek()?.type === 'op') {
      const op = (peek() as { type: 'op'; op: string }).op
      if (op === '!') {
        consume()
        const fact = factorial(result.value)
        if (!Number.isFinite(fact)) return null
        result = { value: fact, isPercent: false }
      } else if (op === '%') {
        // Treat '%' as postfix percent unless followed by a value-starting token (modulo)
        const after = tokens[pos + 1]
        const looksLikeModulo =
          after?.type === 'number' || after?.type === 'ident' || after?.type === 'lparen'
        if (looksLikeModulo) break
        consume()
        result = { value: result.value / 100, isPercent: true }
      } else {
        break
      }
    }
    return result
  }

  function parsePrimary(depth: number): MathEvalValue | null {
    if (depth > MAX_AST_DEPTH || !step()) return null
    const tok = peek()
    if (!tok) return null

    if (tok.type === 'number') {
      consume()
      return { value: tok.value, isPercent: false }
    }

    if (tok.type === 'ident') {
      consume()
      if (peek()?.type === 'lparen' && tok.name in MATH_FUNCTIONS) {
        consume() // '('
        const args: number[] = []
        if (peek()?.type !== 'rparen') {
          while (true) {
            const arg = parseBitOr(depth + 1)
            if (!arg) return null
            args.push(arg.value)
            if (args.length > 32) return null
            if (peek()?.type === 'comma') {
              consume()
              continue
            }
            break
          }
        }
        if (peek()?.type !== 'rparen') return null
        consume() // ')'
        const fn = MATH_FUNCTIONS[tok.name]!
        const value = fn(args)
        if (!Number.isFinite(value)) return null
        return { value, isPercent: false }
      }
      if (tok.name in MATH_CONSTANTS) {
        return { value: MATH_CONSTANTS[tok.name]!, isPercent: false }
      }
      return null
    }

    if (tok.type === 'lparen') {
      consume()
      const inner = parseBitOr(depth + 1)
      if (!inner) return null
      if (peek()?.type !== 'rparen') return null
      consume()
      return { value: inner.value, isPercent: false }
    }

    return null
  }

  const evaluated = parseBitOr(0)
  if (!evaluated || pos !== tokens.length || !Number.isFinite(evaluated.value)) return null
  return {
    value: evaluated.value,
    hasProgrammerSyntax: tokenized.hasProgrammerSyntax,
  }
}

// ---------------------------------------------------------------------------
// Number Base & Unix Permission Conversions
// ---------------------------------------------------------------------------

function parseBigIntLiteral(raw: string): { value: bigint; radix: 2 | 8 | 10 | 16 } | null {
  const s = raw.trim().replace(/_/g, '')
  if (s.length === 0) return null
  const neg = s.startsWith('-')
  const body = neg ? s.slice(1) : s
  if (body.length === 0) return null

  let radix: 2 | 8 | 10 | 16 = 10
  let digits = body
  if (/^0x[0-9a-f]+$/i.test(body)) {
    radix = 16
    digits = body.slice(2)
  } else if (/^0b[01]+$/i.test(body)) {
    radix = 2
    digits = body.slice(2)
  } else if (/^0o[0-7]+$/i.test(body)) {
    radix = 8
    digits = body.slice(2)
  } else if (/^\d+$/.test(body)) {
    radix = 10
  } else {
    return null
  }

  const maxDigits =
    radix === 2 ? MAX_BASE_BITS : radix === 8 ? 86 : radix === 16 ? MAX_BASE_BITS / 4 : 78
  if (digits.length > maxDigits) return null

  try {
    const prefix = radix === 16 ? '0x' : radix === 2 ? '0b' : radix === 8 ? '0o' : ''
    const magnitude = BigInt(prefix + digits)
    return { value: neg ? -magnitude : magnitude, radix }
  } catch {
    return null
  }
}

function formatBigIntInBase(value: bigint, base: 'dec' | 'hex' | 'bin' | 'oct'): string {
  const neg = value < 0n
  const mag = neg ? -value : value
  const sign = neg ? '-' : ''
  if (base === 'dec') return sign + mag.toString(10)
  if (base === 'hex') return `${sign}0x${mag.toString(16)}`
  if (base === 'bin') return `${sign}0b${mag.toString(2)}`
  return `${sign}0o${mag.toString(8)}`
}

function octalChmodToSymbolic(octalStr: string): string | null {
  const digits = octalStr.replace(/^0o/i, '')
  if (!/^[0-7]{3,4}$/.test(digits)) return null
  const perm = digits.length === 4 ? digits.slice(1) : digits
  const map = ['---', '--x', '-w-', '-wx', 'r--', 'r-x', 'rw-', 'rwx']
  const special = digits.length === 4 ? Number(digits[0]) : 0
  return perm
    .split('')
    .map((digit, index) => {
      const permissions = map[Number(digit)]!
      if (!(special & (4 >> index))) return permissions
      const flag = index === 2 ? 't' : 's'
      return permissions.slice(0, 2) + (permissions.endsWith('x') ? flag : flag.toUpperCase())
    })
    .join('')
}

function symbolicChmodToOctal(sym: string): string | null {
  if (!/^[r-][w-][x-][r-][w-][x-][r-][w-][x-]$/.test(sym)) return null
  let out = ''
  for (let i = 0; i < 9; i += 3) {
    const val =
      (sym[i] === 'r' ? 4 : 0) + (sym[i + 1] === 'w' ? 2 : 0) + (sym[i + 2] === 'x' ? 1 : 0)
    out += String(val)
  }
  return out
}

function detectBaseAndChmod(text: string): LauncherUtilityResult[] {
  const results: LauncherUtilityResult[] = []
  const seen = new Set<string>()

  // chmod 755 / chmod rwxr-xr-x / bare rwxr-xr-x
  const chmodMatch = /^chmod\s+(.+)$/i.exec(text)
  if (chmodMatch) {
    const arg = chmodMatch[1]!.trim()
    const sym = octalChmodToSymbolic(arg)
    if (sym) {
      pushResult(results, seen, { id: 'chmod:symbolic', title: 'Symbolic permissions', value: sym })
      const cleanOctal = arg.replace(/^0o/i, '')
      pushResult(results, seen, {
        id: 'chmod:octal',
        title: 'Octal mode',
        value: `0o${cleanOctal}`,
      })
      return results
    }
    const oct = symbolicChmodToOctal(arg)
    if (oct) {
      pushResult(results, seen, { id: 'chmod:octal', title: 'Octal permissions', value: oct })
      pushResult(results, seen, { id: 'chmod:literal', title: 'Octal literal', value: `0o${oct}` })
      return results
    }
  }

  if (/^[r-][w-][x-][r-][w-][x-][r-][w-][x-]$/.test(text)) {
    const oct = symbolicChmodToOctal(text)
    if (oct) {
      pushResult(results, seen, { id: 'chmod:octal', title: 'Octal permissions', value: oct })
      return results
    }
  }

  // Explicit base conversion: "255 to hex", "0xff in bin", "hex 255", "bin 42"
  const prefixBase = /^(hex|bin|binary|oct|octal|dec|decimal)\s+(.+)$/i.exec(text)
  if (prefixBase) {
    const targetRaw = prefixBase[1]!.toLowerCase()
    const parsed = parseBigIntLiteral(prefixBase[2]!)
    if (parsed) {
      const target = targetRaw.startsWith('hex')
        ? 'hex'
        : targetRaw.startsWith('bin')
          ? 'bin'
          : targetRaw.startsWith('oct')
            ? 'oct'
            : 'dec'
      const titles = { dec: 'Decimal', hex: 'Hexadecimal', bin: 'Binary', oct: 'Octal' }
      pushResult(results, seen, {
        id: `base:${target}`,
        title: titles[target],
        value: formatBigIntInBase(parsed.value, target),
      })
      return results
    }
  }

  const toBaseMatch =
    /^(.+?)\s+(?:to|in|as|->|=>)\s+(hex|hexadecimal|bin|binary|oct|octal|dec|decimal)$/i.exec(text)
  if (toBaseMatch) {
    const parsed = parseBigIntLiteral(toBaseMatch[1]!)
    const targetRaw = toBaseMatch[2]!.toLowerCase()
    if (parsed) {
      const target = targetRaw.startsWith('hex')
        ? 'hex'
        : targetRaw.startsWith('bin')
          ? 'bin'
          : targetRaw.startsWith('oct')
            ? 'oct'
            : 'dec'
      const titles = { dec: 'Decimal', hex: 'Hexadecimal', bin: 'Binary', oct: 'Octal' }
      pushResult(results, seen, {
        id: `base:${target}`,
        title: titles[target],
        value: formatBigIntInBase(parsed.value, target),
      })
      return results
    }
  }

  // Bare non-decimal literal: 0xff, 0b1010, 0o755
  const literal = parseBigIntLiteral(text)
  if (literal && literal.radix !== 10) {
    pushResult(results, seen, {
      id: 'base:dec',
      title: 'Decimal',
      value: formatBigIntInBase(literal.value, 'dec'),
    })
    if (literal.radix !== 16) {
      pushResult(results, seen, {
        id: 'base:hex',
        title: 'Hexadecimal',
        value: formatBigIntInBase(literal.value, 'hex'),
      })
    }
    if (literal.radix !== 2) {
      pushResult(results, seen, {
        id: 'base:bin',
        title: 'Binary',
        value: formatBigIntInBase(literal.value, 'bin'),
      })
    }
    if (literal.radix !== 8) {
      pushResult(results, seen, {
        id: 'base:oct',
        title: 'Octal',
        value: formatBigIntInBase(literal.value, 'oct'),
      })
    } else if (literal.value >= 0n && literal.value <= 0o7777n) {
      const octStr = literal.value.toString(8).padStart(3, '0')
      const sym = octalChmodToSymbolic(octStr)
      if (sym) {
        pushResult(results, seen, {
          id: 'chmod:symbolic',
          title: 'Unix permissions',
          value: sym,
        })
      }
    }
  }

  return results
}

// ---------------------------------------------------------------------------
// Unit Conversions
// ---------------------------------------------------------------------------

type UnitDimension =
  | 'length'
  | 'mass'
  | 'temperature'
  | 'volume'
  | 'area'
  | 'speed'
  | 'time'
  | 'data'
  | 'datarate'
  | 'css'
  | 'angle'
  | 'energy'
  | 'power'
  | 'pressure'

type UnitDef = {
  id: string
  dimension: UnitDimension
  symbol: string
  label: string
  /** Multiplier to canonical base unit (ignored for temperature). */
  factor: number
  aliases: string[]
  /** Preferred auto-conversion targets when user enters a single unit. */
  autoTargets?: string[]
  /** Require exact case match for short ambiguous aliases (e.g. B vs b). */
  caseSensitiveAliases?: string[]
}

const UNIT_DEFS: UnitDef[] = [
  // Length (base: meter)
  {
    id: 'nm',
    dimension: 'length',
    symbol: 'nm',
    label: 'nanometers',
    factor: 1e-9,
    aliases: ['nm', 'nanometer', 'nanometers'],
  },
  {
    id: 'um',
    dimension: 'length',
    symbol: 'µm',
    label: 'micrometers',
    factor: 1e-6,
    aliases: ['um', 'µm', 'μm', 'micrometer', 'micrometers', 'micron', 'microns'],
  },
  {
    id: 'mm',
    dimension: 'length',
    symbol: 'mm',
    label: 'millimeters',
    factor: 0.001,
    aliases: ['mm', 'millimeter', 'millimeters', 'millimetre', 'millimetres'],
    autoTargets: ['in', 'cm'],
  },
  {
    id: 'cm',
    dimension: 'length',
    symbol: 'cm',
    label: 'centimeters',
    factor: 0.01,
    aliases: ['cm', 'centimeter', 'centimeters', 'centimetre', 'centimetres'],
    autoTargets: ['in', 'ft'],
  },
  {
    id: 'm',
    dimension: 'length',
    symbol: 'm',
    label: 'meters',
    factor: 1,
    aliases: ['m', 'meter', 'meters', 'metre', 'metres'],
    autoTargets: ['ft', 'yd'],
  },
  {
    id: 'km',
    dimension: 'length',
    symbol: 'km',
    label: 'kilometers',
    factor: 1000,
    aliases: ['km', 'kilometer', 'kilometers', 'kilometre', 'kilometres'],
    autoTargets: ['mi'],
  },
  {
    id: 'in',
    dimension: 'length',
    symbol: 'in',
    label: 'inches',
    factor: 0.0254,
    aliases: ['in', 'inch', 'inches'],
    autoTargets: ['cm', 'mm'],
  },
  {
    id: 'ft',
    dimension: 'length',
    symbol: 'ft',
    label: 'feet',
    factor: 0.3048,
    aliases: ['ft', 'foot', 'feet'],
    autoTargets: ['m', 'cm'],
  },
  {
    id: 'yd',
    dimension: 'length',
    symbol: 'yd',
    label: 'yards',
    factor: 0.9144,
    aliases: ['yd', 'yds', 'yard', 'yards'],
    autoTargets: ['m'],
  },
  {
    id: 'mi',
    dimension: 'length',
    symbol: 'mi',
    label: 'miles',
    factor: 1609.344,
    aliases: ['mi', 'mile', 'miles'],
    autoTargets: ['km'],
  },
  {
    id: 'nmi',
    dimension: 'length',
    symbol: 'nmi',
    label: 'nautical miles',
    factor: 1852,
    aliases: ['nmi', 'nmile', 'nautical mile', 'nautical miles'],
    autoTargets: ['km', 'mi'],
  },

  // Mass (base: kilogram)
  {
    id: 'mg',
    dimension: 'mass',
    symbol: 'mg',
    label: 'milligrams',
    factor: 1e-6,
    aliases: ['mg', 'milligram', 'milligrams'],
  },
  {
    id: 'g',
    dimension: 'mass',
    symbol: 'g',
    label: 'grams',
    factor: 0.001,
    aliases: ['g', 'gram', 'grams'],
    autoTargets: ['oz'],
  },
  {
    id: 'kg',
    dimension: 'mass',
    symbol: 'kg',
    label: 'kilograms',
    factor: 1,
    aliases: ['kg', 'kgs', 'kilogram', 'kilograms', 'kilo', 'kilos'],
    autoTargets: ['lb'],
  },
  {
    id: 't',
    dimension: 'mass',
    symbol: 't',
    label: 'metric tons',
    factor: 1000,
    aliases: ['t', 'tonne', 'tonnes', 'metric ton', 'metric tons'],
    autoTargets: ['kg', 'lb'],
  },
  {
    id: 'oz',
    dimension: 'mass',
    symbol: 'oz',
    label: 'ounces',
    factor: 0.028349523125,
    aliases: ['oz', 'ounce', 'ounces'],
    autoTargets: ['g'],
  },
  {
    id: 'lb',
    dimension: 'mass',
    symbol: 'lb',
    label: 'pounds',
    factor: 0.45359237,
    aliases: ['lb', 'lbs', 'pound', 'pounds'],
    autoTargets: ['kg'],
  },
  {
    id: 'st',
    dimension: 'mass',
    symbol: 'st',
    label: 'stones',
    factor: 6.35029318,
    aliases: ['st', 'stone', 'stones'],
    autoTargets: ['kg', 'lb'],
  },

  // Temperature (affine)
  {
    id: 'c',
    dimension: 'temperature',
    symbol: '°C',
    label: 'Celsius',
    factor: 1,
    aliases: ['c', '°c', 'celsius', 'degc'],
    autoTargets: ['f', 'k'],
  },
  {
    id: 'f',
    dimension: 'temperature',
    symbol: '°F',
    label: 'Fahrenheit',
    factor: 1,
    aliases: ['f', '°f', 'fahrenheit', 'degf'],
    autoTargets: ['c', 'k'],
  },
  {
    id: 'k',
    dimension: 'temperature',
    symbol: 'K',
    label: 'Kelvin',
    factor: 1,
    aliases: ['k', 'kelvin'],
    autoTargets: ['c', 'f'],
  },

  // Volume (base: liter)
  {
    id: 'ml',
    dimension: 'volume',
    symbol: 'mL',
    label: 'milliliters',
    factor: 0.001,
    aliases: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'],
    autoTargets: ['floz'],
  },
  {
    id: 'cl',
    dimension: 'volume',
    symbol: 'cL',
    label: 'centiliters',
    factor: 0.01,
    aliases: ['cl', 'centiliter', 'centiliters'],
  },
  {
    id: 'l',
    dimension: 'volume',
    symbol: 'L',
    label: 'liters',
    factor: 1,
    aliases: ['l', 'liter', 'liters', 'litre', 'litres'],
    autoTargets: ['gal', 'floz'],
  },
  {
    id: 'tsp',
    dimension: 'volume',
    symbol: 'tsp',
    label: 'teaspoons',
    factor: 0.00492892159375,
    aliases: ['tsp', 'teaspoon', 'teaspoons'],
    autoTargets: ['ml'],
  },
  {
    id: 'tbsp',
    dimension: 'volume',
    symbol: 'tbsp',
    label: 'tablespoons',
    factor: 0.01478676478125,
    aliases: ['tbsp', 'tablespoon', 'tablespoons'],
    autoTargets: ['ml'],
  },
  {
    id: 'floz',
    dimension: 'volume',
    symbol: 'fl oz',
    label: 'US fluid ounces',
    factor: 0.0295735295625,
    aliases: ['floz', 'fl oz', 'fluid ounce', 'fluid ounces'],
    autoTargets: ['ml'],
  },
  {
    id: 'cup',
    dimension: 'volume',
    symbol: 'cup',
    label: 'US cups',
    factor: 0.2365882365,
    aliases: ['cup', 'cups'],
    autoTargets: ['ml'],
  },
  {
    id: 'pt',
    dimension: 'volume',
    symbol: 'pt',
    label: 'US pints',
    factor: 0.473176473,
    aliases: ['pt', 'pint', 'pints'],
    autoTargets: ['ml', 'l'],
  },
  {
    id: 'qt',
    dimension: 'volume',
    symbol: 'qt',
    label: 'US quarts',
    factor: 0.946352946,
    aliases: ['qt', 'quart', 'quarts'],
    autoTargets: ['l'],
  },
  {
    id: 'gal',
    dimension: 'volume',
    symbol: 'gal',
    label: 'US gallons',
    factor: 3.785411784,
    aliases: ['gal', 'gallon', 'gallons'],
    autoTargets: ['l'],
  },
  {
    id: 'm3',
    dimension: 'volume',
    symbol: 'm³',
    label: 'cubic meters',
    factor: 1000,
    aliases: ['m3', 'm³', 'cbm', 'cubic meter', 'cubic meters'],
    autoTargets: ['l'],
  },

  // Area (base: m²)
  {
    id: 'cm2',
    dimension: 'area',
    symbol: 'cm²',
    label: 'square centimeters',
    factor: 1e-4,
    aliases: ['cm2', 'cm²', 'sqcm'],
  },
  {
    id: 'm2',
    dimension: 'area',
    symbol: 'm²',
    label: 'square meters',
    factor: 1,
    aliases: ['m2', 'm²', 'sqm', 'square meter', 'square meters'],
    autoTargets: ['ft2'],
  },
  {
    id: 'km2',
    dimension: 'area',
    symbol: 'km²',
    label: 'square kilometers',
    factor: 1e6,
    aliases: ['km2', 'km²', 'sqkm'],
    autoTargets: ['mi2'],
  },
  {
    id: 'ha',
    dimension: 'area',
    symbol: 'ha',
    label: 'hectares',
    factor: 1e4,
    aliases: ['ha', 'hectare', 'hectares'],
    autoTargets: ['acre', 'm2'],
  },
  {
    id: 'in2',
    dimension: 'area',
    symbol: 'in²',
    label: 'square inches',
    factor: 0.00064516,
    aliases: ['in2', 'in²', 'sqin'],
  },
  {
    id: 'ft2',
    dimension: 'area',
    symbol: 'ft²',
    label: 'square feet',
    factor: 0.09290304,
    aliases: ['ft2', 'ft²', 'sqft', 'square foot', 'square feet'],
    autoTargets: ['m2'],
  },
  {
    id: 'acre',
    dimension: 'area',
    symbol: 'acre',
    label: 'acres',
    factor: 4046.8564224,
    aliases: ['acre', 'acres'],
    autoTargets: ['ha', 'm2'],
  },
  {
    id: 'mi2',
    dimension: 'area',
    symbol: 'mi²',
    label: 'square miles',
    factor: 2589988.110336,
    aliases: ['mi2', 'mi²', 'sqmi'],
    autoTargets: ['km2'],
  },

  // Speed (base: m/s)
  {
    id: 'mps',
    dimension: 'speed',
    symbol: 'm/s',
    label: 'meters per second',
    factor: 1,
    aliases: ['m/s', 'mps'],
    autoTargets: ['kmh', 'mph'],
  },
  {
    id: 'kmh',
    dimension: 'speed',
    symbol: 'km/h',
    label: 'km per hour',
    factor: 1 / 3.6,
    aliases: ['km/h', 'kmh', 'kph'],
    autoTargets: ['mph', 'mps'],
  },
  {
    id: 'mph',
    dimension: 'speed',
    symbol: 'mph',
    label: 'miles per hour',
    factor: 0.44704,
    aliases: ['mph', 'mi/h'],
    autoTargets: ['kmh', 'mps'],
  },
  {
    id: 'kn',
    dimension: 'speed',
    symbol: 'kn',
    label: 'knots',
    factor: 1852 / 3600,
    aliases: ['kn', 'kt', 'kts', 'knot', 'knots'],
    autoTargets: ['kmh', 'mph'],
  },

  // Time (base: second)
  {
    id: 'ns',
    dimension: 'time',
    symbol: 'ns',
    label: 'nanoseconds',
    factor: 1e-9,
    aliases: ['ns', 'nanosecond', 'nanoseconds'],
  },
  {
    id: 'us',
    dimension: 'time',
    symbol: 'µs',
    label: 'microseconds',
    factor: 1e-6,
    aliases: ['us', 'µs', 'μs', 'microsecond', 'microseconds'],
  },
  {
    id: 'ms',
    dimension: 'time',
    symbol: 'ms',
    label: 'milliseconds',
    factor: 0.001,
    aliases: ['ms', 'msec', 'millisecond', 'milliseconds'],
    autoTargets: ['s'],
  },
  {
    id: 's',
    dimension: 'time',
    symbol: 's',
    label: 'seconds',
    factor: 1,
    aliases: ['s', 'sec', 'secs', 'second', 'seconds'],
    autoTargets: ['min', 'h'],
  },
  {
    id: 'min',
    dimension: 'time',
    symbol: 'min',
    label: 'minutes',
    factor: 60,
    aliases: ['min', 'mins', 'minute', 'minutes'],
    autoTargets: ['s', 'h'],
  },
  {
    id: 'h',
    dimension: 'time',
    symbol: 'h',
    label: 'hours',
    factor: 3600,
    aliases: ['h', 'hr', 'hrs', 'hour', 'hours'],
    autoTargets: ['min', 'd'],
  },
  {
    id: 'd',
    dimension: 'time',
    symbol: 'd',
    label: 'days',
    factor: 86400,
    aliases: ['d', 'day', 'days'],
    autoTargets: ['h', 'w'],
  },
  {
    id: 'w',
    dimension: 'time',
    symbol: 'wk',
    label: 'weeks',
    factor: 604800,
    aliases: ['w', 'wk', 'wks', 'week', 'weeks'],
    autoTargets: ['d'],
  },
  {
    id: 'mo',
    dimension: 'time',
    symbol: 'mo',
    label: 'months (30d)',
    factor: 2592000,
    aliases: ['mo', 'month', 'months'],
    autoTargets: ['d'],
  },
  {
    id: 'yr',
    dimension: 'time',
    symbol: 'yr',
    label: 'years (365d)',
    factor: 31536000,
    aliases: ['y', 'yr', 'yrs', 'year', 'years'],
    autoTargets: ['d', 'h'],
  },

  // Data storage (base: byte)
  {
    id: 'bit',
    dimension: 'data',
    symbol: 'bit',
    label: 'bits',
    factor: 0.125,
    aliases: ['bit', 'bits'],
    caseSensitiveAliases: ['b'],
    autoTargets: ['byte'],
  },
  {
    id: 'byte',
    dimension: 'data',
    symbol: 'B',
    label: 'bytes',
    factor: 1,
    aliases: ['byte', 'bytes'],
    caseSensitiveAliases: ['B'],
    autoTargets: ['kb', 'kib'],
  },
  {
    id: 'kb',
    dimension: 'data',
    symbol: 'KB',
    label: 'kilobytes (SI)',
    factor: 1e3,
    aliases: ['kb', 'kilobyte', 'kilobytes'],
    autoTargets: ['kib', 'mb'],
  },
  {
    id: 'mb',
    dimension: 'data',
    symbol: 'MB',
    label: 'megabytes (SI)',
    factor: 1e6,
    aliases: ['mb', 'megabyte', 'megabytes'],
    autoTargets: ['mib', 'gb'],
  },
  {
    id: 'gb',
    dimension: 'data',
    symbol: 'GB',
    label: 'gigabytes (SI)',
    factor: 1e9,
    aliases: ['gb', 'gigabyte', 'gigabytes'],
    autoTargets: ['gib', 'mb'],
  },
  {
    id: 'tb',
    dimension: 'data',
    symbol: 'TB',
    label: 'terabytes (SI)',
    factor: 1e12,
    aliases: ['tb', 'terabyte', 'terabytes'],
    autoTargets: ['tib', 'gb'],
  },
  {
    id: 'pb',
    dimension: 'data',
    symbol: 'PB',
    label: 'petabytes (SI)',
    factor: 1e15,
    aliases: ['pb', 'petabyte', 'petabytes'],
    autoTargets: ['tb'],
  },
  {
    id: 'kib',
    dimension: 'data',
    symbol: 'KiB',
    label: 'kibibytes (IEC)',
    factor: 1024,
    aliases: ['kib', 'kibibyte', 'kibibytes'],
    autoTargets: ['kb', 'mib'],
  },
  {
    id: 'mib',
    dimension: 'data',
    symbol: 'MiB',
    label: 'mebibytes (IEC)',
    factor: 1024 ** 2,
    aliases: ['mib', 'mebibyte', 'mebibytes'],
    autoTargets: ['mb', 'gib'],
  },
  {
    id: 'gib',
    dimension: 'data',
    symbol: 'GiB',
    label: 'gibibytes (IEC)',
    factor: 1024 ** 3,
    aliases: ['gib', 'gibibyte', 'gibibytes'],
    autoTargets: ['gb', 'mib'],
  },
  {
    id: 'tib',
    dimension: 'data',
    symbol: 'TiB',
    label: 'tebibytes (IEC)',
    factor: 1024 ** 4,
    aliases: ['tib', 'tebibyte', 'tebibytes'],
    autoTargets: ['tb', 'gib'],
  },
  {
    id: 'pib',
    dimension: 'data',
    symbol: 'PiB',
    label: 'pebibytes (IEC)',
    factor: 1024 ** 5,
    aliases: ['pib', 'pebibyte', 'pebibytes'],
    autoTargets: ['pb', 'tib'],
  },

  // Data rate (base: bits per second)
  {
    id: 'bps',
    dimension: 'datarate',
    symbol: 'bps',
    label: 'bits/s',
    factor: 1,
    aliases: ['bps', 'bit/s', 'bits/s'],
    caseSensitiveAliases: ['b/s'],
  },
  {
    id: 'kbps',
    dimension: 'datarate',
    symbol: 'Kbps',
    label: 'kilobits/s',
    factor: 1e3,
    aliases: ['kbps', 'kbit/s'],
    autoTargets: ['kbs'],
  },
  {
    id: 'mbps',
    dimension: 'datarate',
    symbol: 'Mbps',
    label: 'megabits/s',
    factor: 1e6,
    aliases: ['mbps', 'mbit/s'],
    autoTargets: ['mbs'],
  },
  {
    id: 'gbps',
    dimension: 'datarate',
    symbol: 'Gbps',
    label: 'gigabits/s',
    factor: 1e9,
    aliases: ['gbps', 'gbit/s'],
    autoTargets: ['mbs', 'gbs'],
  },
  {
    id: 'bs',
    dimension: 'datarate',
    symbol: 'B/s',
    label: 'bytes/s',
    factor: 8,
    aliases: ['byte/s', 'bytes/s'],
    caseSensitiveAliases: ['B/s'],
  },
  {
    id: 'kbs',
    dimension: 'datarate',
    symbol: 'KB/s',
    label: 'kilobytes/s',
    factor: 8e3,
    aliases: ['kb/s'],
    autoTargets: ['kbps'],
  },
  {
    id: 'mbs',
    dimension: 'datarate',
    symbol: 'MB/s',
    label: 'megabytes/s',
    factor: 8e6,
    aliases: ['mb/s'],
    autoTargets: ['mbps'],
  },
  {
    id: 'gbs',
    dimension: 'datarate',
    symbol: 'GB/s',
    label: 'gigabytes/s',
    factor: 8e9,
    aliases: ['gb/s'],
    autoTargets: ['gbps'],
  },

  // CSS / Typography (base: px, assuming 16px root & 96dpi)
  {
    id: 'px',
    dimension: 'css',
    symbol: 'px',
    label: 'pixels',
    factor: 1,
    aliases: ['px', 'pixel', 'pixels'],
    autoTargets: ['rem', 'pt'],
  },
  {
    id: 'rem',
    dimension: 'css',
    symbol: 'rem',
    label: 'rem (16px root)',
    factor: 16,
    aliases: ['rem'],
    autoTargets: ['px'],
  },
  {
    id: 'em',
    dimension: 'css',
    symbol: 'em',
    label: 'em (16px base)',
    factor: 16,
    aliases: ['em'],
    autoTargets: ['px'],
  },
  {
    id: 'pt_css',
    dimension: 'css',
    symbol: 'pt',
    label: 'points (96dpi)',
    factor: 4 / 3,
    aliases: ['pt_css', 'point', 'points'],
    autoTargets: ['px'],
  },

  // Angles (base: radian)
  {
    id: 'deg',
    dimension: 'angle',
    symbol: 'deg',
    label: 'degrees',
    factor: Math.PI / 180,
    aliases: ['deg', 'degs', 'degree', 'degrees', '°'],
    autoTargets: ['rad'],
  },
  {
    id: 'rad',
    dimension: 'angle',
    symbol: 'rad',
    label: 'radians',
    factor: 1,
    aliases: ['rad', 'rads', 'radian', 'radians'],
    autoTargets: ['deg'],
  },
  {
    id: 'grad',
    dimension: 'angle',
    symbol: 'grad',
    label: 'gradians',
    factor: Math.PI / 200,
    aliases: ['grad', 'gradian', 'gradians'],
  },
  {
    id: 'turn',
    dimension: 'angle',
    symbol: 'turn',
    label: 'turns',
    factor: Math.PI * 2,
    aliases: ['turn', 'turns'],
    autoTargets: ['deg', 'rad'],
  },

  // Energy (base: joule)
  {
    id: 'j',
    dimension: 'energy',
    symbol: 'J',
    label: 'joules',
    factor: 1,
    aliases: ['j', 'joule', 'joules'],
  },
  {
    id: 'kj',
    dimension: 'energy',
    symbol: 'kJ',
    label: 'kilojoules',
    factor: 1000,
    aliases: ['kj', 'kilojoule', 'kilojoules'],
    autoTargets: ['kcal'],
  },
  {
    id: 'cal',
    dimension: 'energy',
    symbol: 'cal',
    label: 'calories',
    factor: 4.184,
    aliases: ['cal', 'calorie', 'calories'],
  },
  {
    id: 'kcal',
    dimension: 'energy',
    symbol: 'kcal',
    label: 'kilocalories',
    factor: 4184,
    aliases: ['kcal', 'kilocalorie', 'kilocalories'],
    autoTargets: ['kj'],
  },
  {
    id: 'wh',
    dimension: 'energy',
    symbol: 'Wh',
    label: 'watt-hours',
    factor: 3600,
    aliases: ['wh', 'watt-hour', 'watt-hours'],
  },
  {
    id: 'kwh',
    dimension: 'energy',
    symbol: 'kWh',
    label: 'kilowatt-hours',
    factor: 3.6e6,
    aliases: ['kwh', 'kilowatt-hour', 'kilowatt-hours'],
    autoTargets: ['kj'],
  },

  // Power (base: watt)
  {
    id: 'w_pow',
    dimension: 'power',
    symbol: 'W',
    label: 'watts',
    factor: 1,
    aliases: ['watt', 'watts'],
    caseSensitiveAliases: ['W'],
    autoTargets: ['kw', 'hp'],
  },
  {
    id: 'kw',
    dimension: 'power',
    symbol: 'kW',
    label: 'kilowatts',
    factor: 1000,
    aliases: ['kw', 'kilowatt', 'kilowatts'],
    autoTargets: ['hp', 'w_pow'],
  },
  {
    id: 'hp',
    dimension: 'power',
    symbol: 'hp',
    label: 'horsepower',
    factor: 745.6998715822702,
    aliases: ['hp', 'horsepower'],
    autoTargets: ['kw', 'w_pow'],
  },

  // Pressure (base: pascal)
  {
    id: 'pa',
    dimension: 'pressure',
    symbol: 'Pa',
    label: 'pascals',
    factor: 1,
    aliases: ['pa', 'pascal', 'pascals'],
  },
  {
    id: 'kpa',
    dimension: 'pressure',
    symbol: 'kPa',
    label: 'kilopascals',
    factor: 1000,
    aliases: ['kpa', 'kilopascal', 'kilopascals'],
    autoTargets: ['psi', 'bar'],
  },
  {
    id: 'bar',
    dimension: 'pressure',
    symbol: 'bar',
    label: 'bar',
    factor: 1e5,
    aliases: ['bar', 'bars'],
    autoTargets: ['psi', 'atm'],
  },
  {
    id: 'psi',
    dimension: 'pressure',
    symbol: 'psi',
    label: 'psi',
    factor: 6894.757293168,
    aliases: ['psi'],
    autoTargets: ['bar', 'kpa'],
  },
  {
    id: 'atm',
    dimension: 'pressure',
    symbol: 'atm',
    label: 'atmospheres',
    factor: 101325,
    aliases: ['atm', 'atmosphere', 'atmospheres'],
    autoTargets: ['bar', 'psi'],
  },
]

const UNIT_BY_ID = new Map<string, UnitDef>()
const UNIT_BY_ALIAS_EXACT = new Map<string, UnitDef>()
const UNIT_BY_ALIAS_LOWER = new Map<string, UnitDef>()

for (const def of UNIT_DEFS) {
  UNIT_BY_ID.set(def.id, def)
  if (def.caseSensitiveAliases) {
    for (const alias of def.caseSensitiveAliases) {
      UNIT_BY_ALIAS_EXACT.set(alias, def)
    }
  }
  for (const alias of def.aliases) {
    UNIT_BY_ALIAS_LOWER.set(alias.toLowerCase(), def)
  }
}

function lookupUnit(raw: string, preferredDimension?: UnitDimension): UnitDef | null {
  const trimmed = raw.trim().replace(/\s+/g, ' ')
  if (!trimmed) return null
  // Handle "pt" ambiguity: pint (volume) vs point (CSS) based on partner dimension
  if (trimmed.toLowerCase() === 'pt') {
    if (preferredDimension === 'css') return UNIT_BY_ID.get('pt_css') ?? null
    if (preferredDimension === 'volume') return UNIT_BY_ID.get('pt') ?? null
  }
  const exact = UNIT_BY_ALIAS_EXACT.get(trimmed)
  if (exact) return exact
  return UNIT_BY_ALIAS_LOWER.get(trimmed.toLowerCase()) ?? null
}

function convertUnitValue(value: number, from: UnitDef, to: UnitDef): number | null {
  if (from.dimension !== to.dimension) return null
  if (from.dimension === 'temperature') {
    let celsius: number
    if (from.id === 'c') celsius = value
    else if (from.id === 'f') celsius = ((value - 32) * 5) / 9
    else celsius = value - 273.15

    if (to.id === 'c') return celsius
    if (to.id === 'f') return (celsius * 9) / 5 + 32
    return celsius + 273.15
  }
  return (value * from.factor) / to.factor
}

function detectUnitConversions(text: string): LauncherUtilityResult[] {
  const results: LauncherUtilityResult[] = []
  const seen = new Set<string>()

  // Compound imperial height: 5'11", 5ft 11in
  const heightMatch = /^(\d{1,2})\s*(?:'|ft)\s*(\d{1,2}(?:\.\d+)?)\s*(?:"|in)?$/i.exec(text)
  if (heightMatch) {
    const feet = Number(heightMatch[1])
    const inches = Number(heightMatch[2])
    if (Number.isFinite(feet) && Number.isFinite(inches) && inches < 12) {
      const totalMeters = (feet * 12 + inches) * 0.0254
      pushResult(results, seen, {
        id: 'unit:height-cm',
        title: `${feet}'${inches}" in cm`,
        value: `${formatUnitNumber(totalMeters * 100)} cm`,
      })
      pushResult(results, seen, {
        id: 'unit:height-m',
        title: `${feet}'${inches}" in m`,
        value: `${formatUnitNumber(totalMeters)} m`,
      })
      return results
    }
  }

  // Explicit conversion: "<expr> <fromUnit> to|in|as|-> <toUnit>"
  const explicitMatch =
    /^(.+?)\s*([a-zA-Z°µμ/²³][a-zA-Z0-9°µμ/²³]*(?:\s+[a-zA-Z]+)?)\s+(?:to|in|as|->|=>)\s+([a-zA-Z°µμ/²³][a-zA-Z0-9°µμ/²³]*(?:\s+[a-zA-Z]+)?)$/i.exec(
      text,
    )
  if (explicitMatch) {
    const rawQty = explicitMatch[1]!.trim()
    const rawFrom = explicitMatch[2]!.trim()
    const rawTo = explicitMatch[3]!.trim()

    const qty = evaluateMath(rawQty, true)
    if (qty) {
      let fromUnit = lookupUnit(rawFrom)
      let toUnit = lookupUnit(rawTo, fromUnit?.dimension)
      if (!fromUnit && toUnit) {
        fromUnit = lookupUnit(rawFrom, toUnit.dimension)
      } else if (fromUnit && toUnit && fromUnit.dimension !== toUnit.dimension) {
        const retryFrom = lookupUnit(rawFrom, toUnit.dimension)
        const retryTo = lookupUnit(rawTo, fromUnit.dimension)
        if (retryFrom && retryFrom.dimension === toUnit.dimension) {
          fromUnit = retryFrom
        } else if (retryTo && retryTo.dimension === fromUnit.dimension) {
          toUnit = retryTo
        }
      }
      if (fromUnit && toUnit && fromUnit.dimension === toUnit.dimension) {
        const converted = convertUnitValue(qty.value, fromUnit, toUnit)
        if (converted !== null && Number.isFinite(converted)) {
          pushResult(results, seen, {
            id: `unit:${fromUnit.id}-to-${toUnit.id}`,
            title: `${formatUnitNumber(qty.value)} ${fromUnit.symbol} to ${toUnit.label}`,
            value: `${formatUnitNumber(converted)} ${toUnit.symbol}`,
          })
          return results
        }
      }
    }
  }

  // Single unit auto-conversion: "72 f", "100 km", "2 rem", "512 mb", "100 m2"
  const singleMatch =
    /^(-?\d[\d,_]*(?:\.\d+)?(?:e[+-]?\d+)?)\s*([a-zA-Z°µμ/²³][a-zA-Z0-9°µμ/²³]*)$/i.exec(text)
  if (singleMatch) {
    const num = Number(singleMatch[1]!.replace(/[,_]/g, ''))
    const rawUnit = singleMatch[2]!
    // Avoid colliding with hex/bin/oct literals like "0xff" or scientific notation
    if (Number.isFinite(num) && !/^0[xbo]/i.test(text)) {
      const fromUnit = lookupUnit(rawUnit)
      if (fromUnit?.autoTargets && fromUnit.autoTargets.length > 0) {
        for (const targetId of fromUnit.autoTargets) {
          const toUnit = UNIT_BY_ID.get(targetId)
          if (!toUnit) continue
          const converted = convertUnitValue(num, fromUnit, toUnit)
          if (converted !== null && Number.isFinite(converted)) {
            pushResult(results, seen, {
              id: `unit:${fromUnit.id}-to-${toUnit.id}`,
              title: `${formatUnitNumber(num)} ${fromUnit.symbol} in ${toUnit.label}`,
              value: `${formatUnitNumber(converted)} ${toUnit.symbol}`,
            })
          }
        }
      }
    }
  }

  return results
}

// ---------------------------------------------------------------------------
// Timestamps, Dates, Date Arithmetic & Cron Explainer
// ---------------------------------------------------------------------------

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function formatRelativeDelta(targetMs: number, nowMs: number): string {
  const diffMs = targetMs - nowMs
  const absMs = Math.abs(diffMs)
  if (absMs < 1_000) return 'now'
  const future = diffMs > 0
  const seconds = Math.round(absMs / 1000)
  let label: string
  if (seconds < 60) {
    label = `${seconds}s`
  } else if (seconds < 3600) {
    const mins = Math.round(seconds / 60)
    label = `${mins}m`
  } else if (seconds < 86400) {
    const hours = Math.round(seconds / 3600)
    label = `${hours}h`
  } else if (seconds < 86400 * 30) {
    const days = Math.round(seconds / 86400)
    label = `${days}d`
  } else if (seconds < 86400 * 365) {
    const months = Math.round(seconds / (86400 * 30))
    label = `${months}mo`
  } else {
    const years = Math.round((seconds / (86400 * 365)) * 10) / 10
    label = `${years}y`
  }
  return future ? `in ${label}` : `${label} ago`
}

function isoWeekNumber(date: Date): number {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const dayNum = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
}

function parseIsoDateTime(text: string): Date | null {
  const m =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(
      text,
    )
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (!isValidCalendarDate(year, month, day)) return null

  const hour = m[4] ? Number(m[4]) : 0
  const minute = m[5] ? Number(m[5]) : 0
  const second = m[6] ? Number(m[6]) : 0
  const ms = m[7] ? Number(m[7].padEnd(3, '0')) : 0
  if (hour > 23 || minute > 59 || second > 59) return null

  let tzOffsetMin = 0
  if (m[8] && m[8].toUpperCase() !== 'Z') {
    const tzRaw = m[8].replace(':', '')
    const sign = tzRaw[0] === '-' ? -1 : 1
    const tzH = Number(tzRaw.slice(1, 3))
    const tzM = Number(tzRaw.slice(3, 5))
    if (tzH > 23 || tzM > 59) return null
    tzOffsetMin = sign * (tzH * 60 + tzM)
  }

  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second, ms) - tzOffsetMin * 60_000
  const date = new Date(utcMs)
  return Number.isFinite(date.getTime()) ? date : null
}

function safeIsoString(ms: number): string | null {
  if (!Number.isFinite(ms)) return null
  const date = new Date(ms)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

function addDurationToDate(baseMs: number, amount: number, unitRaw: string): number | null {
  const unit = unitRaw.toLowerCase()
  const base = new Date(baseMs)
  if (
    unit === 's' ||
    unit === 'sec' ||
    unit === 'secs' ||
    unit === 'second' ||
    unit === 'seconds'
  ) {
    return baseMs + amount * 1000
  }
  if (
    unit === 'm' ||
    unit === 'min' ||
    unit === 'mins' ||
    unit === 'minute' ||
    unit === 'minutes'
  ) {
    return baseMs + amount * 60_000
  }
  if (unit === 'h' || unit === 'hr' || unit === 'hrs' || unit === 'hour' || unit === 'hours') {
    return baseMs + amount * 3_600_000
  }
  if (unit === 'd' || unit === 'day' || unit === 'days') {
    return baseMs + amount * 86_400_000
  }
  if (unit === 'w' || unit === 'wk' || unit === 'wks' || unit === 'week' || unit === 'weeks') {
    return baseMs + amount * 7 * 86_400_000
  }
  if (unit === 'mo' || unit === 'month' || unit === 'months') {
    if (!Number.isInteger(amount)) return null
    const d = new Date(base.getTime())
    d.setUTCMonth(d.getUTCMonth() + amount)
    return d.getTime()
  }
  if (unit === 'y' || unit === 'yr' || unit === 'yrs' || unit === 'year' || unit === 'years') {
    if (!Number.isInteger(amount)) return null
    const d = new Date(base.getTime())
    d.setUTCFullYear(d.getUTCFullYear() + amount)
    return d.getTime()
  }
  return null
}

function detectDateAndTime(text: string, nowMs: number): LauncherUtilityResult[] {
  const results: LauncherUtilityResult[] = []
  const seen = new Set<string>()
  const lower = text.toLowerCase()

  // Current time keywords
  if (
    lower === 'now' ||
    lower === 'timestamp' ||
    lower === 'epoch' ||
    lower === 'unix' ||
    lower === 'utc' ||
    lower === 'iso'
  ) {
    const d = new Date(nowMs)
    pushResult(results, seen, { id: 'time:iso', title: 'ISO 8601 (UTC)', value: d.toISOString() })
    pushResult(results, seen, {
      id: 'time:unix-s',
      title: 'Unix timestamp (s)',
      value: String(Math.floor(nowMs / 1000)),
    })
    pushResult(results, seen, {
      id: 'time:unix-ms',
      title: 'Unix timestamp (ms)',
      value: String(Math.trunc(nowMs)),
    })
    return results
  }

  // Date difference: "2026-12-31 - 2026-12-14"
  const dateDiffMatch =
    /^(\d{4}-\d{2}-\d{2}(?:[T ][\d:.Z+-]+)?)\s*-\s*(\d{4}-\d{2}-\d{2}(?:[T ][\d:.Z+-]+)?)$/.exec(
      text,
    )
  if (dateDiffMatch) {
    const a = parseIsoDateTime(dateDiffMatch[1]!)
    const b = parseIsoDateTime(dateDiffMatch[2]!)
    if (a && b) {
      const diffMs = a.getTime() - b.getTime()
      const days = diffMs / 86_400_000
      const hours = diffMs / 3_600_000
      pushResult(results, seen, {
        id: 'time:diff-days',
        title: 'Difference (days)',
        value: `${formatNumber(days, 6)} days`,
      })
      pushResult(results, seen, {
        id: 'time:diff-hours',
        title: 'Difference (hours)',
        value: `${formatNumber(hours, 6)} hours`,
      })
      return results
    }
  }

  // Date arithmetic: "now + 7 days", "today - 2 weeks", "2026-12-14 + 30 days"
  const dateArithMatch =
    /^(now|today|tomorrow|yesterday|\d{4}-\d{2}-\d{2}(?:[T ][\d:.Z+-]+)?)\s*([+-])\s*(\d+(?:\.\d+)?)\s*([a-z]+)$/i.exec(
      text,
    )
  if (dateArithMatch) {
    const baseToken = dateArithMatch[1]!.toLowerCase()
    const sign = dateArithMatch[2] === '-' ? -1 : 1
    const qty = Number(dateArithMatch[3]) * sign
    const unit = dateArithMatch[4]!
    let baseMs: number | null = null
    if (baseToken === 'now') baseMs = nowMs
    else if (baseToken === 'today') {
      const n = new Date(nowMs)
      baseMs = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate())
    } else if (baseToken === 'tomorrow') {
      const n = new Date(nowMs)
      baseMs = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + 1)
    } else if (baseToken === 'yesterday') {
      const n = new Date(nowMs)
      baseMs = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() - 1)
    } else {
      baseMs = parseIsoDateTime(dateArithMatch[1]!)?.getTime() ?? null
    }
    if (baseMs !== null && Number.isFinite(qty)) {
      const nextMs = addDurationToDate(baseMs, qty, unit)
      const nextIso = nextMs !== null ? safeIsoString(nextMs) : null
      if (nextMs !== null && nextIso !== null) {
        const nextDate = new Date(nextMs)
        pushResult(results, seen, {
          id: 'time:calc-iso',
          title: 'Date (ISO UTC)',
          value: nextIso,
        })
        pushResult(results, seen, {
          id: 'time:calc-unix-s',
          title: 'Unix timestamp (s)',
          value: String(Math.floor(nextMs / 1000)),
        })
        pushResult(results, seen, {
          id: 'time:calc-day',
          title: 'Day of week',
          value: `${WEEKDAYS[nextDate.getUTCDay()]!}, week ${isoWeekNumber(nextDate)}`,
        })
        return results
      }
    }
  }

  // Natural relative: "in 3 hours", "2 days ago"
  const relInMatch = /^in\s+(\d+(?:\.\d+)?)\s*([a-z]+)$/i.exec(text)
  const relAgoMatch = /^(\d+(?:\.\d+)?)\s*([a-z]+)\s+ago$/i.exec(text)
  if (relInMatch || relAgoMatch) {
    const qty = Number((relInMatch ?? relAgoMatch)![1]) * (relAgoMatch ? -1 : 1)
    const unit = (relInMatch ?? relAgoMatch)![2]!
    const nextMs = addDurationToDate(nowMs, qty, unit)
    const nextIso = nextMs !== null ? safeIsoString(nextMs) : null
    if (nextMs !== null && nextIso !== null) {
      pushResult(results, seen, {
        id: 'time:rel-iso',
        title: 'Date (ISO UTC)',
        value: nextIso,
      })
      pushResult(results, seen, {
        id: 'time:rel-unix-s',
        title: 'Unix timestamp (s)',
        value: String(Math.floor(nextMs / 1000)),
      })
      return results
    }
  }

  // Unix numeric timestamps: 10 (s), 13 (ms), 16 (us), 19 (ns) digits
  if (/^\d{10}$|^\d{13}$|^\d{16}$|^\d{19}$/.test(text)) {
    const len = text.length
    let ms: number
    let unitLabel: string
    if (len === 10) {
      ms = Number(text) * 1000
      unitLabel = 'seconds'
    } else if (len === 13) {
      ms = Number(text)
      unitLabel = 'milliseconds'
    } else if (len === 16) {
      ms = Number(BigInt(text) / 1000n)
      unitLabel = 'microseconds'
    } else {
      ms = Number(BigInt(text) / 1_000_000n)
      unitLabel = 'nanoseconds'
    }
    const date = new Date(ms)
    if (
      Number.isFinite(date.getTime()) &&
      date.getUTCFullYear() >= 1970 &&
      date.getUTCFullYear() <= 2500
    ) {
      pushResult(results, seen, {
        id: 'time:iso',
        title: `ISO 8601 UTC (from ${unitLabel})`,
        value: date.toISOString(),
      })
      if (len === 10) {
        pushResult(results, seen, {
          id: 'time:unix-ms',
          title: 'Unix timestamp (ms)',
          value: String(ms),
        })
      } else {
        pushResult(results, seen, {
          id: 'time:unix-s',
          title: 'Unix timestamp (s)',
          value: String(Math.floor(ms / 1000)),
        })
      }
      pushResult(results, seen, {
        id: 'time:relative',
        title: 'Relative time',
        value: formatRelativeDelta(ms, nowMs),
      })
      return results
    }
  }

  // ISO date / datetime string
  const parsedDate = parseIsoDateTime(text)
  if (parsedDate) {
    const ms = parsedDate.getTime()
    pushResult(results, seen, {
      id: 'time:unix-s',
      title: 'Unix timestamp (s)',
      value: String(Math.floor(ms / 1000)),
    })
    pushResult(results, seen, {
      id: 'time:unix-ms',
      title: 'Unix timestamp (ms)',
      value: String(ms),
    })
    const iso = parsedDate.toISOString()
    if (iso !== text) {
      pushResult(results, seen, {
        id: 'time:iso',
        title: 'ISO 8601 (UTC)',
        value: iso,
      })
    }
    pushResult(results, seen, {
      id: 'time:relative',
      title: 'Relative time',
      value: `${formatRelativeDelta(ms, nowMs)} (${WEEKDAYS[parsedDate.getUTCDay()]!}, W${isoWeekNumber(parsedDate)})`,
    })
    return results
  }

  return results
}

function isValidCronField(field: string, min: number, max: number): boolean {
  if (!/^[\d*,/-]+$/.test(field)) return false
  for (const part of field.split(',')) {
    const [rangePart, stepPart, extra] = part.split('/')
    if (extra !== undefined || !rangePart) return false
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) return false
      const step = Number(stepPart)
      if (step < 1 || step > max) return false
    }
    if (rangePart === '*') continue
    const [startStr, endStr, extraRange] = rangePart.split('-')
    if (extraRange !== undefined || !startStr || !/^\d+$/.test(startStr)) return false
    const start = Number(startStr)
    if (start < min || start > max) return false
    if (endStr !== undefined) {
      if (!/^\d+$/.test(endStr)) return false
      const end = Number(endStr)
      if (end < start || end > max) return false
    }
  }
  return true
}

const CRON_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const CRON_MONTHS = [
  '',
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

function detectCron(text: string): LauncherUtilityResult[] {
  const parts = text.split(/\s+/)
  if (parts.length !== 5) return []
  // Require at least one cron metacharacter so 5 ordinary integers don't collide
  if (!parts.some((p) => /[*,-/]/.test(p))) return []
  // Do not hijack valid arithmetic expressions such as "2 * 3 * 4"
  if (evaluateMath(text) !== null) return []
  const [min, hour, dom, month, dow] = parts as [string, string, string, string, string]
  if (
    !isValidCronField(min, 0, 59) ||
    !isValidCronField(hour, 0, 23) ||
    !isValidCronField(dom, 1, 31) ||
    !isValidCronField(month, 1, 12) ||
    !isValidCronField(dow, 0, 7)
  ) {
    return []
  }

  const phrases: string[] = []
  if (min === '*' && hour === '*') {
    phrases.push('Every minute')
  } else if (min.startsWith('*/') && hour === '*') {
    phrases.push(`Every ${min.slice(2)} minutes`)
  } else if (/^\d+$/.test(min) && hour === '*') {
    phrases.push(`At minute :${min.padStart(2, '0')} of every hour`)
  } else if (/^\d+$/.test(min) && hour.startsWith('*/')) {
    phrases.push(`At minute :${min.padStart(2, '0')}, every ${hour.slice(2)} hours`)
  } else if (/^\d+$/.test(min) && /^\d+$/.test(hour)) {
    phrases.push(`At ${hour.padStart(2, '0')}:${min.padStart(2, '0')}`)
  } else {
    phrases.push(`Minute ${min}, hour ${hour}`)
  }

  if (dom !== '*') {
    phrases.push(`on day ${dom} of month`)
  }
  if (month !== '*') {
    const label = /^\d+$/.test(month) ? (CRON_MONTHS[Number(month)] ?? month) : month
    phrases.push(`in ${label}`)
  }
  if (dow !== '*') {
    let dowLabel = dow
    if (/^\d+$/.test(dow)) dowLabel = CRON_DAYS[Number(dow)] ?? dow
    else if (/^\d+-\d+$/.test(dow)) {
      const [s, e] = dow.split('-').map(Number)
      dowLabel = `${CRON_DAYS[s!] ?? s}–${CRON_DAYS[e!] ?? e}`
    }
    phrases.push(`on ${dowLabel}`)
  }

  return [{ id: 'cron:explain', title: 'Cron schedule', value: phrases.join(' ') }]
}

// ---------------------------------------------------------------------------
// JSON Utilities (Pretty, Minify, Sort Keys, TypeScript Types, Query String)
// ---------------------------------------------------------------------------

function sortJsonKeysDeep(value: unknown, depth: number, budget: { nodes: number }): unknown {
  if (budget.nodes <= 0 || depth > MAX_JSON_DEPTH) return value
  budget.nodes--
  if (Array.isArray(value)) {
    return value.map((item) => sortJsonKeysDeep(item, depth + 1, budget))
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = Object.create(null)
    const keys = Object.keys(value as Record<string, unknown>).sort()
    for (const k of keys) {
      out[k] = sortJsonKeysDeep((value as Record<string, unknown>)[k], depth + 1, budget)
    }
    return out
  }
  return value
}

const VALID_TS_IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/

function formatTsKey(key: string): string {
  return VALID_TS_IDENT.test(key) ? key : JSON.stringify(key)
}

function inferTypeScriptType(value: unknown, depth: number, budget: { nodes: number }): string {
  if (budget.nodes <= 0 || depth > MAX_JSON_DEPTH) return 'unknown'
  budget.nodes--
  if (value === null) return 'null'
  if (typeof value === 'string') return 'string'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'boolean'

  const indent = '  '.repeat(depth)
  const childIndent = '  '.repeat(depth + 1)

  if (Array.isArray(value)) {
    if (value.length === 0) return 'unknown[]'

    // If all elements are plain objects, merge their keys with optional markers
    const allObjects = value.every(
      (item) => item !== null && typeof item === 'object' && !Array.isArray(item),
    )
    if (allObjects) {
      const keyCounts = new Map<string, number>()
      const keyValues = new Map<string, unknown[]>()
      const sample = value.slice(0, 100) as Record<string, unknown>[]
      for (const obj of sample) {
        for (const k of Object.keys(obj)) {
          keyCounts.set(k, (keyCounts.get(k) ?? 0) + 1)
          const list = keyValues.get(k) ?? []
          list.push(obj[k])
          keyValues.set(k, list)
        }
      }
      if (keyCounts.size === 0) return 'Record<string, never>[]'
      const lines: string[] = []
      for (const [k, count] of keyCounts.entries()) {
        const optional = count < sample.length ? '?' : ''
        const vals = keyValues.get(k)!
        const memberTypes = Array.from(
          new Set(vals.map((v) => inferTypeScriptType(v, depth + 1, budget))),
        )
        lines.push(`${childIndent}${formatTsKey(k)}${optional}: ${memberTypes.join(' | ')}`)
      }
      return `Array<{\n${lines.join('\n')}\n${indent}}>`
    }

    const elemTypes = Array.from(
      new Set(value.slice(0, 100).map((item) => inferTypeScriptType(item, depth + 1, budget))),
    )
    if (elemTypes.length === 1) {
      const single = elemTypes[0]!
      return single.includes('\n') || single.includes('|') ? `Array<${single}>` : `${single}[]`
    }
    return `Array<${elemTypes.join(' | ')}>`
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return 'Record<string, never>'
    const lines = entries.map(
      ([k, v]) => `${childIndent}${formatTsKey(k)}: ${inferTypeScriptType(v, depth + 1, budget)}`,
    )
    return `{\n${lines.join('\n')}\n${indent}}`
  }

  return 'unknown'
}

function safeJsonValue(value: unknown, depth = 0): boolean {
  if (typeof value === 'number')
    return Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value))
  if (!value || typeof value !== 'object') return true
  return depth < 64 && Object.values(value).every((child) => safeJsonValue(child, depth + 1))
}

function detectJson(text: string): LauncherUtilityResult[] {
  const first = text[0]
  const last = text[text.length - 1]
  const isContainer = (first === '{' && last === '}') || (first === '[' && last === ']')
  const isQuotedString = first === '"' && last === '"' && text.length >= 4

  if (!isContainer && !isQuotedString) return []

  try {
    const parsed: unknown = JSON.parse(text)
    return safeJsonValue(parsed) ? jsonTransforms(text, parsed, isQuotedString) : []
  } catch {
    return []
  }
}

function jsonTransforms(
  text: string,
  parsed: unknown,
  isQuotedString: boolean,
): LauncherUtilityResult[] {
  const results: LauncherUtilityResult[] = []
  const seen = new Set<string>()

  // Handle stringified JSON: "{\"a\":1}"
  if (isQuotedString) {
    if (typeof parsed !== 'string') return []
    const inner = parsed.trim()
    const innerFirst = inner[0]
    const innerLast = inner[inner.length - 1]
    if ((innerFirst === '{' && innerLast === '}') || (innerFirst === '[' && innerLast === ']')) {
      try {
        const innerParsed: unknown = JSON.parse(inner)
        if (!safeJsonValue(innerParsed)) return []
        pushResult(results, seen, {
          id: 'json:unescape-pretty',
          title: 'Unescape & format JSON',
          value: JSON.stringify(innerParsed, null, 2),
        })
        pushResult(results, seen, {
          id: 'json:unescape-types',
          title: 'TypeScript types',
          value: `type Root = ${inferTypeScriptType(innerParsed, 0, { nodes: MAX_JSON_NODES })}`,
        })
      } catch {
        return []
      }
    }
    return results
  }

  const pretty = JSON.stringify(parsed, null, 2)
  const minified = JSON.stringify(parsed)

  if (pretty !== text) {
    pushResult(results, seen, { id: 'json:pretty', title: 'Format JSON', value: pretty })
  }
  if (minified !== text) {
    pushResult(results, seen, { id: 'json:minify', title: 'Minify JSON', value: minified })
  }

  const sorted = JSON.stringify(sortJsonKeysDeep(parsed, 0, { nodes: MAX_JSON_NODES }), null, 2)
  if (sorted !== text && sorted !== pretty) {
    pushResult(results, seen, { id: 'json:sort', title: 'Sort JSON keys', value: sorted })
  }

  pushResult(results, seen, {
    id: 'json:types',
    title: 'TypeScript types',
    value: `type Root = ${inferTypeScriptType(parsed, 0, { nodes: MAX_JSON_NODES })}`,
  })

  // Flat primitive object -> URL query string
  if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const entries = Object.entries(parsed as Record<string, unknown>)
    if (
      entries.length > 0 &&
      entries.length <= 50 &&
      entries.every(
        ([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean',
      )
    ) {
      const qs = new URLSearchParams()
      for (const [k, v] of entries) qs.append(k, String(v))
      pushResult(results, seen, {
        id: 'json:querystring',
        title: 'JSON to query string',
        value: qs.toString(),
      })
    }
  }

  pushResult(results, seen, {
    id: 'json:escape',
    title: 'Escape as JSON string',
    value: JSON.stringify(minified),
  })

  return results
}

// ---------------------------------------------------------------------------
// JWT Inspector (Offline decode only — does not verify signature)
// ---------------------------------------------------------------------------

function detectJwt(text: string, nowMs: number): LauncherUtilityResult[] {
  if (!/^[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*$/.test(text)) return []
  const parts = text.split('.')
  if (parts.length !== 3) return []

  const headerText = decodeBase64Utf8(parts[0]!)
  const payloadText = decodeBase64Utf8(parts[1]!)
  if (!headerText || !payloadText) return []

  let header: unknown
  let payload: unknown
  try {
    header = JSON.parse(headerText)
    payload = JSON.parse(payloadText)
  } catch {
    return []
  }

  if (
    header === null ||
    typeof header !== 'object' ||
    Array.isArray(header) ||
    payload === null ||
    typeof payload !== 'object' ||
    Array.isArray(payload)
  ) {
    return []
  }

  const headerObj = header as Record<string, unknown>
  const payloadObj = payload as Record<string, unknown>
  const results: LauncherUtilityResult[] = []
  const seen = new Set<string>()

  pushResult(results, seen, {
    id: 'jwt:payload',
    title: 'JWT payload',
    value: JSON.stringify(payloadObj, null, 2),
  })
  pushResult(results, seen, {
    id: 'jwt:header',
    title: 'JWT header',
    value: JSON.stringify(headerObj, null, 2),
  })

  const summaryParts: string[] = []
  if (typeof headerObj.alg === 'string') summaryParts.push(`alg: ${headerObj.alg}`)
  if (typeof payloadObj.sub === 'string' || typeof payloadObj.sub === 'number') {
    summaryParts.push(`sub: ${String(payloadObj.sub)}`)
  }
  if (typeof payloadObj.iss === 'string') summaryParts.push(`iss: ${payloadObj.iss}`)
  if (typeof payloadObj.iat === 'number' && Number.isFinite(payloadObj.iat)) {
    const iatIso = safeIsoString(payloadObj.iat * 1000)
    summaryParts.push(iatIso ? `iat: ${iatIso}` : `iat: ${payloadObj.iat} (out of range)`)
  }
  if (typeof payloadObj.exp === 'number' && Number.isFinite(payloadObj.exp)) {
    const expMs = payloadObj.exp * 1000
    const status = expMs <= nowMs ? 'expired' : 'valid'
    const expIso = safeIsoString(expMs)
    summaryParts.push(
      expIso
        ? `exp: ${expIso} (${status}, ${formatRelativeDelta(expMs, nowMs)})`
        : `exp: ${payloadObj.exp} (${status}, out of range)`,
    )
  }

  if (summaryParts.length > 0) {
    pushResult(results, seen, {
      id: 'jwt:claims',
      title: 'JWT claims',
      value: summaryParts.join(' · '),
    })
  }

  return results
}

// ---------------------------------------------------------------------------
// URL & Query String Utilities
// ---------------------------------------------------------------------------

const TRACKING_PARAM_PREFIXES = ['utm_']
const TRACKING_PARAM_EXACT = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'si',
])

function isTrackingParam(key: string): boolean {
  const lower = key.toLowerCase()
  if (TRACKING_PARAM_EXACT.has(lower)) return true
  return TRACKING_PARAM_PREFIXES.some((prefix) => lower.startsWith(prefix))
}

function searchParamsToRecord(params: URLSearchParams): Record<string, string | string[]> {
  const out = Object.create(null) as Record<string, string | string[]>
  for (const [k, v] of params.entries()) {
    const existing = out[k]
    if (existing === undefined) {
      out[k] = v
    } else if (Array.isArray(existing)) {
      existing.push(v)
    } else {
      out[k] = [existing, v]
    }
  }
  return out
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

function detectUrl(text: string): LauncherUtilityResult[] {
  const results: LauncherUtilityResult[] = []
  const seen = new Set<string>()

  // Full HTTP/HTTPS/WS/WSS URL (never upgrades http:// to https://)
  if (/^(?:https?|wss?):\/\/\S+$/i.test(text)) {
    let parsed: URL
    try {
      parsed = new URL(text)
    } catch {
      return []
    }

    const paramKeys = Array.from(parsed.searchParams.keys())
    if (paramKeys.length > 0) {
      pushResult(results, seen, {
        id: 'url:params-json',
        title: 'Query params as JSON',
        value: JSON.stringify(searchParamsToRecord(parsed.searchParams), null, 2),
      })

      if (paramKeys.some((k) => isTrackingParam(k))) {
        const cleaned = new URL(parsed.href)
        for (const k of Array.from(cleaned.searchParams.keys())) {
          if (isTrackingParam(k)) cleaned.searchParams.delete(k)
        }
        pushResult(results, seen, {
          id: 'url:strip-tracking',
          title: 'Strip tracking params',
          value: cleaned.href,
        })
      }

      const noQuery = new URL(parsed.href)
      noQuery.search = ''
      pushResult(results, seen, {
        id: 'url:strip-query',
        title: 'Remove query string',
        value: noQuery.href,
      })
    }

    if (/%[0-9a-fA-F]{2}/.test(text)) {
      try {
        const decoded = decodeURI(text)
        if (decoded !== text) {
          pushResult(results, seen, { id: 'url:decode', title: 'URL decode', value: decoded })
        }
      } catch {
        // Ignore malformed percent sequences
      }
    }

    pushResult(results, seen, {
      id: 'url:encode',
      title: 'URL encode component',
      value: encodeURIComponent(text),
    })

    return results
  }

  // Bare query string: "foo=1&bar=hello%20world"
  if (
    !text.includes('\n') &&
    !text.includes(' ') &&
    text.includes('=') &&
    text.includes('&') &&
    /^\??[A-Za-z0-9_.%+-]+=[^&]*(?:&[A-Za-z0-9_.%+-]+=[^&]*)+$/.test(text)
  ) {
    const params = new URLSearchParams(text.startsWith('?') ? text.slice(1) : text)
    pushResult(results, seen, {
      id: 'url:query-to-json',
      title: 'Query string to JSON',
      value: JSON.stringify(searchParamsToRecord(params), null, 2),
    })
  }

  // Percent-encoded string
  if (/%[0-9a-fA-F]{2}/.test(text)) {
    const decoded = safeDecodeURIComponent(text)
    if (decoded !== null && decoded !== text) {
      pushResult(results, seen, { id: 'url:decode', title: 'URL decode', value: decoded })
    }
  }

  return results
}

// ---------------------------------------------------------------------------
// Base64 Auto-Detection
// ---------------------------------------------------------------------------

function detectAutoBase64(text: string): LauncherUtilityResult[] {
  if (text.length < 4 || text.length % 4 === 1) return []
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) return []

  // Require strong Base64 evidence to avoid false positives on plain English words
  const hasPadding = text.endsWith('=')
  const hasStdSymbols = text.includes('+') || text.includes('/')
  const hasLower = /[a-z]/.test(text)
  const hasUpper = /[A-Z]/.test(text)
  const hasDigit = /\d/.test(text)
  const classCount = Number(hasLower) + Number(hasUpper) + Number(hasDigit)
  const looksLikeIdentifier =
    !hasPadding && !hasStdSymbols && (text.includes('_') || text.includes('-')) && !hasDigit

  if (looksLikeIdentifier) return []
  if (!hasPadding && !hasStdSymbols && (text.length < 8 || classCount < 2)) return []

  const decoded = decodeBase64Utf8(text)
  if (!decoded || decoded === text || !isMostlyPrintableText(decoded)) return []

  // Reject unpadded pure-alphanumeric inputs unless decoded output is structured or multi-word ASCII
  if (!hasPadding && !hasStdSymbols && !/[\s{["':/.=,-]/.test(decoded)) return []

  const results: LauncherUtilityResult[] = [
    { id: 'base64:decode', title: 'Base64 decode', value: decoded },
  ]

  // If the decoded Base64 is itself JSON, offer formatted JSON as a bonus
  const trimmedDecoded = decoded.trim()
  if (
    (trimmedDecoded.startsWith('{') && trimmedDecoded.endsWith('}')) ||
    (trimmedDecoded.startsWith('[') && trimmedDecoded.endsWith(']'))
  ) {
    try {
      const parsed: unknown = JSON.parse(trimmedDecoded)
      results.push({
        id: 'base64:decode-json',
        title: 'Base64 decode (formatted JSON)',
        value: JSON.stringify(parsed, null, 2),
      })
    } catch {
      // Not valid JSON
    }
  }

  return results
}

// ---------------------------------------------------------------------------
// UUID, ULID, NanoID & Token Generation / Inspection
// ---------------------------------------------------------------------------

const CROCKFORD_BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const NANOID_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz-'
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-+=?'

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0')
  }
  return out
}

function formatUuidBytes(bytes: Uint8Array): string {
  const hex = bytesToHex(bytes)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

function generateUuidV4(randomBytes?: (length: number) => Uint8Array): string | null {
  const bytes = getRandomBytes(16, randomBytes)
  if (!bytes) return null
  const copy = new Uint8Array(bytes)
  copy[6] = (copy[6]! & 0x0f) | 0x40
  copy[8] = (copy[8]! & 0x3f) | 0x80
  return formatUuidBytes(copy)
}

function generateUuidV7(
  nowMs: number,
  randomBytes?: (length: number) => Uint8Array,
): string | null {
  const bytes = getRandomBytes(16, randomBytes)
  if (!bytes) return null
  const copy = new Uint8Array(bytes)
  const ts = BigInt(Math.max(0, Math.trunc(nowMs)))
  copy[0] = Number((ts >> 40n) & 0xffn)
  copy[1] = Number((ts >> 32n) & 0xffn)
  copy[2] = Number((ts >> 24n) & 0xffn)
  copy[3] = Number((ts >> 16n) & 0xffn)
  copy[4] = Number((ts >> 8n) & 0xffn)
  copy[5] = Number(ts & 0xffn)
  copy[6] = (copy[6]! & 0x0f) | 0x70
  copy[8] = (copy[8]! & 0x3f) | 0x80
  return formatUuidBytes(copy)
}

function generateUlid(nowMs: number, randomBytes?: (length: number) => Uint8Array): string | null {
  const bytes = getRandomBytes(10, randomBytes)
  if (!bytes) return null
  let ts = BigInt(Math.max(0, Math.trunc(nowMs)))
  const timeChars = new Array<string>(10)
  for (let i = 9; i >= 0; i--) {
    timeChars[i] = CROCKFORD_BASE32[Number(ts & 31n)]!
    ts >>= 5n
  }
  let randVal = 0n
  for (let i = 0; i < 10; i++) {
    randVal = (randVal << 8n) | BigInt(bytes[i]!)
  }
  const randChars = new Array<string>(16)
  for (let i = 15; i >= 0; i--) {
    randChars[i] = CROCKFORD_BASE32[Number(randVal & 31n)]!
    randVal >>= 5n
  }
  return timeChars.join('') + randChars.join('')
}

function generateFromAlphabet(
  alphabet: string,
  length: number,
  randomBytes?: (length: number) => Uint8Array,
): string | null {
  const bytes = getRandomBytes(length * 2, randomBytes)
  if (!bytes) return null
  const alphabetLen = alphabet.length
  const limit = 256 - (256 % alphabetLen)
  let out = ''
  for (let i = 0; i < bytes.length && out.length < length; i++) {
    const b = bytes[i]!
    if (b < limit) {
      out += alphabet[b % alphabetLen]!
    }
  }
  // Fallback deterministic wrap if custom randomBytes returned all high bytes
  let idx = 0
  while (out.length < length) {
    out += alphabet[bytes[idx++ % bytes.length]! % alphabetLen]!
  }
  return out
}

function decodeUlidTimestampMs(ulid: string): number | null {
  const upper = ulid.toUpperCase()
  if (!/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(upper)) return null
  let ts = 0n
  for (let i = 0; i < 10; i++) {
    const idx = CROCKFORD_BASE32.indexOf(upper[i]!)
    if (idx < 0) return null
    ts = (ts << 5n) | BigInt(idx)
  }
  return Number(ts)
}

function detectUuidAndIds(
  text: string,
  nowMs: number,
  randomBytes?: (length: number) => Uint8Array,
): LauncherUtilityResult[] {
  const results: LauncherUtilityResult[] = []
  const seen = new Set<string>()
  const lower = text.toLowerCase()

  // Generator triggers
  if (lower === 'uuid' || lower === 'uuid4' || lower === 'uuidv4' || lower === 'guid') {
    const v4 = generateUuidV4(randomBytes)
    const v7 = generateUuidV7(nowMs, randomBytes)
    if (v4) {
      pushResult(results, seen, { id: 'id:uuid-v4', title: 'UUID v4', value: v4 })
      pushResult(results, seen, {
        id: 'id:uuid-v4-compact',
        title: 'UUID v4 (compact)',
        value: v4.replace(/-/g, ''),
      })
    }
    if (v7) {
      pushResult(results, seen, { id: 'id:uuid-v7', title: 'UUID v7 (time-ordered)', value: v7 })
    }
    return results
  }

  if (lower === 'uuid7' || lower === 'uuidv7') {
    const v7 = generateUuidV7(nowMs, randomBytes)
    if (v7) {
      pushResult(results, seen, { id: 'id:uuid-v7', title: 'UUID v7', value: v7 })
      pushResult(results, seen, {
        id: 'id:uuid-v7-compact',
        title: 'UUID v7 (compact)',
        value: v7.replace(/-/g, ''),
      })
    }
    return results
  }

  if (lower === 'ulid') {
    const ulid = generateUlid(nowMs, randomBytes)
    if (ulid) {
      pushResult(results, seen, { id: 'id:ulid', title: 'ULID', value: ulid })
    }
    return results
  }

  if (lower === 'nanoid') {
    const id = generateFromAlphabet(NANOID_ALPHABET, 21, randomBytes)
    if (id) {
      pushResult(results, seen, { id: 'id:nanoid', title: 'NanoID (21 chars)', value: id })
    }
    return results
  }

  if (lower === 'password' || lower === 'secret' || lower === 'token') {
    const password = generateFromAlphabet(PASSWORD_ALPHABET, 24, randomBytes)
    const hexBytes = getRandomBytes(32, randomBytes)
    if (password) {
      pushResult(results, seen, {
        id: 'id:password',
        title: 'Random password (24 chars)',
        value: password,
      })
    }
    if (hexBytes) {
      pushResult(results, seen, {
        id: 'id:hex-token',
        title: 'Random hex token (32 bytes)',
        value: bytesToHex(hexBytes),
      })
    }
    return results
  }

  // Inspect pasted UUID
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) {
    const compact = text.replace(/-/g, '').toLowerCase()
    const version = Number.parseInt(compact[12]!, 16)
    const variantNibble = Number.parseInt(compact[16]!, 16)
    const variant =
      (variantNibble & 0x8) === 0
        ? 'NCS'
        : (variantNibble & 0xc) === 0x8
          ? 'RFC 4122/9562'
          : (variantNibble & 0xe) === 0xc
            ? 'Microsoft'
            : 'Future'

    let info = `Version ${version} · ${variant}`
    if (version === 7) {
      const tsMs = Number(BigInt('0x' + compact.slice(0, 12)))
      const iso = safeIsoString(tsMs)
      if (iso) {
        info += ` · ${iso}`
        pushResult(results, seen, {
          id: 'uuid:v7-timestamp',
          title: 'UUID v7 timestamp (ISO)',
          value: iso,
        })
      }
    }
    pushResult(results, seen, { id: 'uuid:info', title: 'UUID info', value: info })
    pushResult(results, seen, { id: 'uuid:compact', title: 'UUID (compact)', value: compact })
    const altCase = text === text.toUpperCase() ? text.toLowerCase() : text.toUpperCase()
    pushResult(results, seen, {
      id: 'uuid:case',
      title: text === text.toUpperCase() ? 'UUID (lowercase)' : 'UUID (uppercase)',
      value: altCase,
    })
    pushResult(results, seen, {
      id: 'uuid:urn',
      title: 'UUID URN',
      value: `urn:uuid:${text.toLowerCase()}`,
    })
    return results
  }

  // Inspect pasted ULID (require both digit and letter so 26-letter words don't match)
  if (/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i.test(text) && /\d/.test(text) && /[A-Z]/i.test(text)) {
    const tsMs = decodeUlidTimestampMs(text)
    if (tsMs !== null) {
      const date = new Date(tsMs)
      if (date.getUTCFullYear() >= 1970 && date.getUTCFullYear() <= 2500) {
        pushResult(results, seen, {
          id: 'ulid:iso',
          title: 'ULID timestamp (ISO)',
          value: date.toISOString(),
        })
        pushResult(results, seen, {
          id: 'ulid:ms',
          title: 'ULID timestamp (ms)',
          value: String(tsMs),
        })
        return results
      }
    }
  }

  return results
}

// ---------------------------------------------------------------------------
// Color Parsing, Conversions (HEX, RGB, HSL, OKLCH) & WCAG Contrast
// ---------------------------------------------------------------------------

type RgbaColor = {
  r: number // 0..255
  g: number // 0..255
  b: number // 0..255
  a: number // 0..1
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n))
}

function parseAlpha(raw: string | undefined): number | null {
  if (raw === undefined) return 1
  const s = raw.trim()
  if (s.endsWith('%')) {
    const v = Number(s.slice(0, -1))
    return Number.isFinite(v) && v >= 0 && v <= 100 ? v / 100 : null
  }
  const v = Number(s)
  return Number.isFinite(v) && v >= 0 && v <= 1 ? v : null
}

function parseAngleDeg(raw: string): number | null {
  const s = raw.trim().toLowerCase()
  if (s.endsWith('deg')) {
    const v = Number(s.slice(0, -3))
    return Number.isFinite(v) ? v : null
  }
  if (s.endsWith('rad')) {
    const v = Number(s.slice(0, -3))
    return Number.isFinite(v) ? (v * 180) / Math.PI : null
  }
  if (s.endsWith('turn')) {
    const v = Number(s.slice(0, -4))
    return Number.isFinite(v) ? v * 360 : null
  }
  const v = Number(s)
  return Number.isFinite(v) ? v : null
}

function hslToRgb(hDeg: number, sPct: number, lPct: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360
  const s = clamp01(sPct / 100)
  const l = clamp01(lPct / 100)
  if (s === 0) {
    const v = Math.round(l * 255)
    return [v, v, v]
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hue2rgb = (t: number) => {
    let tt = t
    if (tt < 0) tt += 1
    if (tt > 1) tt -= 1
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255),
  ]
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  let h = 0
  let s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
    else if (max === gn) h = (bn - rn) / d + 2
    else h = (rn - gn) / d + 4
    h /= 6
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)]
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

function linearToSrgb(c: number): number {
  const clamped = clamp01(c)
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055
}

function rgbToOklch(r: number, g: number, b: number): [number, number, number] {
  const rl = srgbToLinear(r / 255)
  const gl = srgbToLinear(g / 255)
  const bl = srgbToLinear(b / 255)

  const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl)
  const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl)
  const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl)

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bv = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s

  const C = Math.hypot(a, bv)
  let H = (Math.atan2(bv, a) * 180) / Math.PI
  if (H < 0) H += 360
  if (C < 1e-5) H = 0
  return [L, C, H]
}

function oklchToRgb(L: number, C: number, hDeg: number): [number, number, number] {
  const hRad = (hDeg * Math.PI) / 180
  const a = C * Math.cos(hRad)
  const bv = C * Math.sin(hRad)

  const l_ = L + 0.3963377774 * a + 0.2158037573 * bv
  const m_ = L - 0.1055613458 * a - 0.0638541728 * bv
  const s_ = L - 0.0894841775 * a - 1.291485548 * bv

  const l = l_ * l_ * l_
  const m = m_ * m_ * m_
  const s = s_ * s_ * s_

  const rl = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
  const gl = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s

  return [
    Math.round(linearToSrgb(rl) * 255),
    Math.round(linearToSrgb(gl) * 255),
    Math.round(linearToSrgb(bl) * 255),
  ]
}

function parseColor(text: string): RgbaColor | null {
  // HEX: #RGB, #RGBA, #RRGGBB, #RRGGBBAA
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text)
  if (hexMatch) {
    const hex = hexMatch[1]!
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0]! + hex[0]!, 16)
      const g = Number.parseInt(hex[1]! + hex[1]!, 16)
      const b = Number.parseInt(hex[2]! + hex[2]!, 16)
      const a = hex.length === 4 ? Number.parseInt(hex[3]! + hex[3]!, 16) / 255 : 1
      return { r, g, b, a }
    }
    const r = Number.parseInt(hex.slice(0, 2), 16)
    const g = Number.parseInt(hex.slice(2, 4), 16)
    const b = Number.parseInt(hex.slice(4, 6), 16)
    const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1
    return { r, g, b, a }
  }

  // rgb(...) / rgba(...)
  const rgbMatch = /^rgba?\(\s*([^)]+)\s*\)$/i.exec(text)
  if (rgbMatch) {
    const inner = rgbMatch[1]!
    const [channelsPart, alphaPart] = inner.split('/')
    const parts = channelsPart!.trim().split(channelsPart!.includes(',') ? /\s*,\s*/ : /\s+/)
    if (parts.length !== 3 && !(parts.length === 4 && alphaPart === undefined)) return null
    const parseChannel = (p: string): number | null => {
      if (p.endsWith('%')) {
        const v = Number(p.slice(0, -1))
        return Number.isFinite(v) && v >= 0 && v <= 100 ? Math.round((v / 100) * 255) : null
      }
      const v = Number(p)
      return Number.isFinite(v) && v >= 0 && v <= 255 ? Math.round(v) : null
    }
    const r = parseChannel(parts[0]!)
    const g = parseChannel(parts[1]!)
    const b = parseChannel(parts[2]!)
    const a = parseAlpha(alphaPart ?? parts[3])
    if (r === null || g === null || b === null || a === null) return null
    return { r, g, b, a }
  }

  // hsl(...) / hsla(...)
  const hslMatch = /^hsla?\(\s*([^)]+)\s*\)$/i.exec(text)
  if (hslMatch) {
    const inner = hslMatch[1]!
    const [channelsPart, alphaPart] = inner.split('/')
    const parts = channelsPart!.trim().split(channelsPart!.includes(',') ? /\s*,\s*/ : /\s+/)
    if (parts.length !== 3 && !(parts.length === 4 && alphaPart === undefined)) return null
    const h = parseAngleDeg(parts[0]!)
    const s = parts[1]!.endsWith('%') ? Number(parts[1]!.slice(0, -1)) : Number.NaN
    const l = parts[2]!.endsWith('%') ? Number(parts[2]!.slice(0, -1)) : Number.NaN
    const a = parseAlpha(alphaPart ?? parts[3])
    if (
      h === null ||
      !Number.isFinite(s) ||
      !Number.isFinite(l) ||
      s < 0 ||
      s > 100 ||
      l < 0 ||
      l > 100 ||
      a === null
    ) {
      return null
    }
    const [r, g, b] = hslToRgb(h, s, l)
    return { r, g, b, a }
  }

  // oklch(L C H [/ alpha])
  const oklchMatch = /^oklch\(\s*([^)]+)\s*\)$/i.exec(text)
  if (oklchMatch) {
    const inner = oklchMatch[1]!
    const [channelsPart, alphaPart] = inner.split('/')
    const parts = channelsPart!.trim().split(/\s+/)
    if (parts.length !== 3) return null
    const lRaw = parts[0]!
    const L = lRaw.endsWith('%') ? Number(lRaw.slice(0, -1)) / 100 : Number(lRaw)
    const C = Number(parts[1]!)
    const H = parseAngleDeg(parts[2]!)
    const a = parseAlpha(alphaPart)
    if (
      !Number.isFinite(L) ||
      L < 0 ||
      L > 1 ||
      !Number.isFinite(C) ||
      C < 0 ||
      H === null ||
      a === null
    ) {
      return null
    }
    const [r, g, b] = oklchToRgb(L, C, H)
    return { r, g, b, a }
  }

  return null
}

function wcagLuminance(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbToLinear(r / 255) + 0.7152 * srgbToLinear(g / 255) + 0.0722 * srgbToLinear(b / 255)
  )
}

function contrastRatio(lum1: number, lum2: number): number {
  const lighter = Math.max(lum1, lum2)
  const darker = Math.min(lum1, lum2)
  return (lighter + 0.05) / (darker + 0.05)
}

function wcagGrade(ratio: number): string {
  if (ratio >= 7) return 'AAA'
  if (ratio >= 4.5) return 'AA'
  if (ratio >= 3) return 'AA Large'
  return 'Fail'
}

function detectColor(text: string): LauncherUtilityResult[] {
  const color = parseColor(text)
  if (!color) return []

  const results: LauncherUtilityResult[] = []
  const seen = new Set<string>()
  const { r, g, b, a } = color
  const hasAlpha = a < 0.9999
  const alphaStr = String(Number(a.toFixed(3)))

  const toHex2 = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0')
  const hexValue = hasAlpha
    ? `#${toHex2(r)}${toHex2(g)}${toHex2(b)}${toHex2(a * 255)}`
    : `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`
  const rgbValue = hasAlpha ? `rgba(${r}, ${g}, ${b}, ${alphaStr})` : `rgb(${r}, ${g}, ${b})`
  const [h, s, l] = rgbToHsl(r, g, b)
  const hslValue = hasAlpha ? `hsla(${h}, ${s}%, ${l}%, ${alphaStr})` : `hsl(${h}, ${s}%, ${l}%)`
  const [okL, okC, okH] = rgbToOklch(r, g, b)
  const okLStr = `${Number((okL * 100).toFixed(2))}%`
  const okCStr = String(Number(okC.toFixed(4)))
  const okHStr = String(Number(okH.toFixed(2)))
  const oklchValue = hasAlpha
    ? `oklch(${okLStr} ${okCStr} ${okHStr} / ${alphaStr})`
    : `oklch(${okLStr} ${okCStr} ${okHStr})`

  if (text.toLowerCase() !== hexValue) {
    pushResult(results, seen, { id: 'color:hex', title: 'HEX', value: hexValue })
  }
  if (text.toLowerCase() !== rgbValue.toLowerCase()) {
    pushResult(results, seen, {
      id: 'color:rgb',
      title: hasAlpha ? 'RGBA' : 'RGB',
      value: rgbValue,
    })
  }
  if (text.toLowerCase() !== hslValue.toLowerCase()) {
    pushResult(results, seen, {
      id: 'color:hsl',
      title: hasAlpha ? 'HSLA' : 'HSL',
      value: hslValue,
    })
  }
  if (text.toLowerCase() !== oklchValue.toLowerCase()) {
    pushResult(results, seen, { id: 'color:oklch', title: 'OKLCH', value: oklchValue })
  }

  if (!hasAlpha) {
    const lum = wcagLuminance(r, g, b)
    const onWhite = contrastRatio(lum, 1)
    const onBlack = contrastRatio(lum, 0)
    pushResult(results, seen, {
      id: 'color:contrast',
      title: 'WCAG contrast',
      value: `White ${onWhite.toFixed(2)}:1 (${wcagGrade(onWhite)}) · Black ${onBlack.toFixed(2)}:1 (${wcagGrade(onBlack)})`,
    })
  }

  return results
}

// ---------------------------------------------------------------------------
// IPv4 CIDR & HTTP Status Lookup
// ---------------------------------------------------------------------------

function intToIpv4(ip: number): string {
  return `${(ip >>> 24) & 255}.${(ip >>> 16) & 255}.${(ip >>> 8) & 255}.${ip & 255}`
}

function detectCidr(text: string): LauncherUtilityResult[] {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(text)
  if (!m) return []
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
  const prefix = Number(m[5])
  if (octets.some((o) => o < 0 || o > 255) || prefix < 0 || prefix > 32) return []

  const ipInt =
    (((octets[0]! << 24) >>> 0) | (octets[1]! << 16) | (octets[2]! << 8) | octets[3]!) >>> 0
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
  const network = (ipInt & mask) >>> 0
  const broadcast = (network | (~mask >>> 0)) >>> 0
  const totalAddresses = 2 ** (32 - prefix)
  const usableHosts = prefix === 32 ? 1 : prefix === 31 ? 2 : Math.max(0, totalAddresses - 2)
  const firstHost = prefix >= 31 ? network : (network + 1) >>> 0
  const lastHost = prefix >= 31 ? broadcast : (broadcast - 1) >>> 0

  return [
    {
      id: 'cidr:summary',
      title: 'CIDR range',
      value: `${intToIpv4(firstHost)}–${intToIpv4(lastHost)} (${usableHosts.toLocaleString('en-US')} usable hosts)`,
    },
    { id: 'cidr:network', title: 'Network address', value: intToIpv4(network) },
    { id: 'cidr:broadcast', title: 'Broadcast address', value: intToIpv4(broadcast) },
    { id: 'cidr:mask', title: 'Subnet mask', value: intToIpv4(mask) },
  ]
}

const HTTP_STATUS_CODES: Record<number, string> = {
  100: 'Continue — Client should continue sending the request',
  101: 'Switching Protocols — Server is switching protocols as requested',
  200: 'OK — Request succeeded',
  201: 'Created — New resource created',
  202: 'Accepted — Request accepted for async processing',
  204: 'No Content — Succeeded with no response body',
  206: 'Partial Content — Returning requested byte range',
  301: 'Moved Permanently — Resource permanently moved to new URL',
  302: 'Found — Temporary redirect',
  304: 'Not Modified — Cached version is still valid',
  307: 'Temporary Redirect — Temporary redirect preserving HTTP method',
  308: 'Permanent Redirect — Permanent redirect preserving HTTP method',
  400: 'Bad Request — Malformed syntax or invalid parameters',
  401: 'Unauthorized — Authentication required or failed',
  403: 'Forbidden — Authenticated but lacks permission',
  404: 'Not Found — Resource does not exist',
  405: 'Method Not Allowed — HTTP method not supported for this resource',
  408: 'Request Timeout — Server timed out waiting for request',
  409: 'Conflict — Request conflicts with current resource state',
  410: 'Gone — Resource permanently removed',
  413: 'Content Too Large — Payload exceeds server limit',
  415: 'Unsupported Media Type — Media format not supported',
  418: "I'm a teapot — Refuses to brew coffee with a teapot (RFC 2324)",
  422: 'Unprocessable Content — Syntactically valid but semantically invalid',
  429: 'Too Many Requests — Rate limit exceeded',
  500: 'Internal Server Error — Unexpected server failure',
  501: 'Not Implemented — Server does not support functionality',
  502: 'Bad Gateway — Invalid response from upstream server',
  503: 'Service Unavailable — Server temporarily overloaded or down',
  504: 'Gateway Timeout — Upstream server did not respond in time',
}

function detectHttpStatus(text: string): LauncherUtilityResult[] {
  const m = /^(?:http|status)\s+(\d{3})$/i.exec(text)
  if (!m) return []
  const code = Number(m[1])
  const info = HTTP_STATUS_CODES[code]
  if (!info) return []
  return [{ id: `http:${code}`, title: `HTTP ${code}`, value: `${code} ${info}` }]
}

// ---------------------------------------------------------------------------
// Text, Case, HTML Entities, Escapes & Clipboard Transforms
// ---------------------------------------------------------------------------

function splitIdentifierWords(input: string): string[] {
  const spaced = input
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
  if (!spaced) return []
  return spaced.split(/\s+/).map((w) => w.toLowerCase())
}

function toCamelCase(text: string): string {
  const words = splitIdentifierWords(text)
  if (words.length === 0) return ''
  return (
    words[0]! +
    words
      .slice(1)
      .map((w) => w[0]!.toUpperCase() + w.slice(1))
      .join('')
  )
}

function toPascalCase(text: string): string {
  return splitIdentifierWords(text)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join('')
}

function toSnakeCase(text: string): string {
  return splitIdentifierWords(text).join('_')
}

function toKebabCase(text: string): string {
  return splitIdentifierWords(text).join('-')
}

function toConstantCase(text: string): string {
  return splitIdentifierWords(text).join('_').toUpperCase()
}

function toTitleCase(text: string): string {
  return text.replace(/\S+/g, (word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase())
}

function toSlug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function unescapeHtml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,8});/g, (full, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const cp = Number.parseInt(body.slice(2), 16)
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full
    }
    if (body.startsWith('#')) {
      const cp = Number.parseInt(body.slice(1), 10)
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full
    }
    return NAMED_HTML_ENTITIES[body.toLowerCase()] ?? full
  })
}

function unescapeStringLiteral(text: string): string {
  return text.replace(/\\(u[0-9a-fA-F]{4}|n|r|t|"|'|\\)/g, (_m, seq: string) => {
    if (seq === 'n') return '\n'
    if (seq === 'r') return '\r'
    if (seq === 't') return '\t'
    if (seq === '"') return '"'
    if (seq === "'") return "'"
    if (seq === '\\') return '\\'
    if (seq.startsWith('u')) {
      return String.fromCharCode(Number.parseInt(seq.slice(1), 16))
    }
    return seq
  })
}

function textStatsSummary(text: string): string {
  const lines = text.split(/\r?\n/).length
  const words = text.trim() ? text.trim().split(/\s+/).length : 0
  const chars = Array.from(text).length
  const bytes = utf8ByteLength(text)
  return `${lines} ${lines === 1 ? 'line' : 'lines'} · ${words} ${words === 1 ? 'word' : 'words'} · ${chars} chars · ${bytes} bytes`
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"'
        i++
      } else if (ch === '"') {
        inQuotes = false
      } else {
        current += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      cells.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  cells.push(current.trim())
  return cells
}

function detectExplicitPrefixCommands(rawText: string): LauncherUtilityResult[] {
  const trimmed = rawText.trim()
  const results: LauncherUtilityResult[] = []
  const seen = new Set<string>()

  const match =
    /^(b64d|base64\s+decode|b64|base64(?:\s+encode)?|urlencode|url\s+encode|urldecode|url\s+decode|sha256|crc32|slug|camel|pascal|snake|kebab|constant|screaming|title|upper|lower|reverse|count|stats|escape\s+html|unescape\s+html|sort|unique|dedupe)\s+([\s\S]+)$/i.exec(
      trimmed,
    )
  if (!match) return []

  const cmd = match[1]!.toLowerCase().replace(/\s+/g, ' ')
  const arg = match[2]!

  switch (cmd) {
    case 'b64':
    case 'base64':
    case 'base64 encode':
      pushResult(results, seen, {
        id: 'base64:encode',
        title: 'Base64 encode',
        value: encodeBase64Utf8(arg, false),
      })
      pushResult(results, seen, {
        id: 'base64:encode-url',
        title: 'Base64URL encode',
        value: encodeBase64Utf8(arg, true),
      })
      break
    case 'b64d':
    case 'base64 decode': {
      const decoded = decodeBase64Utf8(arg)
      if (decoded !== null) {
        pushResult(results, seen, { id: 'base64:decode', title: 'Base64 decode', value: decoded })
      }
      break
    }
    case 'urlencode':
    case 'url encode':
      pushResult(results, seen, {
        id: 'url:encode',
        title: 'URL encode',
        value: encodeURIComponent(arg),
      })
      break
    case 'urldecode':
    case 'url decode': {
      const decoded = safeDecodeURIComponent(arg)
      if (decoded !== null) {
        pushResult(results, seen, { id: 'url:decode', title: 'URL decode', value: decoded })
      }
      break
    }
    case 'sha256':
      pushResult(results, seen, { id: 'hash:sha256', title: 'SHA-256', value: sha256Hex(arg) })
      break
    case 'crc32':
      pushResult(results, seen, { id: 'hash:crc32', title: 'CRC32', value: crc32Hex(arg) })
      break
    case 'slug':
      pushResult(results, seen, { id: 'text:slug', title: 'Slug', value: toSlug(arg) })
      break
    case 'camel':
      pushResult(results, seen, { id: 'case:camel', title: 'camelCase', value: toCamelCase(arg) })
      break
    case 'pascal':
      pushResult(results, seen, {
        id: 'case:pascal',
        title: 'PascalCase',
        value: toPascalCase(arg),
      })
      break
    case 'snake':
      pushResult(results, seen, { id: 'case:snake', title: 'snake_case', value: toSnakeCase(arg) })
      break
    case 'kebab':
      pushResult(results, seen, { id: 'case:kebab', title: 'kebab-case', value: toKebabCase(arg) })
      break
    case 'constant':
    case 'screaming':
      pushResult(results, seen, {
        id: 'case:constant',
        title: 'CONSTANT_CASE',
        value: toConstantCase(arg),
      })
      break
    case 'title':
      pushResult(results, seen, { id: 'text:title', title: 'Title Case', value: toTitleCase(arg) })
      break
    case 'upper':
      pushResult(results, seen, { id: 'text:upper', title: 'UPPERCASE', value: arg.toUpperCase() })
      break
    case 'lower':
      pushResult(results, seen, { id: 'text:lower', title: 'lowercase', value: arg.toLowerCase() })
      break
    case 'reverse':
      pushResult(results, seen, {
        id: 'text:reverse',
        title: 'Reverse text',
        value: Array.from(arg).reverse().join(''),
      })
      break
    case 'count':
    case 'stats':
      pushResult(results, seen, {
        id: 'text:stats',
        title: 'Text stats',
        value: textStatsSummary(arg),
      })
      break
    case 'escape html':
      pushResult(results, seen, {
        id: 'html:escape',
        title: 'Escape HTML',
        value: escapeHtml(arg),
      })
      break
    case 'unescape html':
      pushResult(results, seen, {
        id: 'html:unescape',
        title: 'Unescape HTML',
        value: unescapeHtml(arg),
      })
      break
    case 'sort': {
      if (!arg.includes('\n')) break
      const lines = arg.split(/\r?\n/)
      pushResult(results, seen, {
        id: 'lines:sort',
        title: 'Sort lines',
        value: [...lines].sort((a, b) => a.localeCompare(b)).join('\n'),
      })
      break
    }
    case 'unique':
    case 'dedupe': {
      if (!arg.includes('\n')) break
      const lines = arg.split(/\r?\n/)
      pushResult(results, seen, {
        id: 'lines:dedupe',
        title: 'Deduplicate lines',
        value: Array.from(new Set(lines)).join('\n'),
      })
      break
    }
  }

  return results
}

function detectClipboardTransforms(rawText: string, trimmed: string): LauncherUtilityResult[] {
  const results: LauncherUtilityResult[] = []
  const seen = new Set<string>()

  // HTML entities auto-unescape
  if (/&(?:#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos|nbsp);/i.test(trimmed)) {
    const unescaped = unescapeHtml(trimmed)
    if (unescaped !== trimmed) {
      pushResult(results, seen, {
        id: 'html:unescape',
        title: 'Unescape HTML entities',
        value: unescaped,
      })
    }
  }

  // Single-line escaped string sequences (\n, \t, \uXXXX)
  if (!trimmed.includes('\n') && /\\(?:u[0-9a-fA-F]{4}|n|t)/.test(trimmed)) {
    const unescaped = unescapeStringLiteral(trimmed)
    if (unescaped !== trimmed) {
      pushResult(results, seen, {
        id: 'text:unescape',
        title: 'Unescape string',
        value: unescaped,
      })
    }
  }

  // Multi-line clipboard transforms
  if (rawText.includes('\n')) {
    const rawLines = rawText.split(/\r?\n/)
    if (rawLines.length <= MAX_LINES_TRANSFORM) {
      const nonEmptyLines = rawLines.map((l) => l.trim()).filter((l) => l.length > 0)

      // ENV / KEY=VALUE block -> JSON
      const envLines = nonEmptyLines.filter((l) => !l.startsWith('#'))
      if (envLines.length >= 2 && envLines.every((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l))) {
        const envObj: Record<string, string> = {}
        for (const line of envLines) {
          const eq = line.indexOf('=')
          const k = line.slice(0, eq)
          let v = line.slice(eq + 1).trim()
          if (
            (v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
            (v.startsWith("'") && v.endsWith("'") && v.length >= 2)
          ) {
            v = v.slice(1, -1)
          }
          envObj[k] = v
        }
        pushResult(results, seen, {
          id: 'clipboard:env-json',
          title: 'ENV to JSON',
          value: JSON.stringify(envObj, null, 2),
        })
      }

      // CSV / TSV table -> JSON
      if (nonEmptyLines.length >= 2 && nonEmptyLines.length <= 200) {
        const delimiter = nonEmptyLines[0]!.includes('\t')
          ? '\t'
          : nonEmptyLines[0]!.includes(',')
            ? ','
            : null
        if (delimiter) {
          const header = parseCsvLine(nonEmptyLines[0]!, delimiter)
          if (
            header.length >= 2 &&
            header.length <= 20 &&
            new Set(header).size === header.length &&
            header.every((h) => h.length > 0 && h.length <= 64)
          ) {
            const rows = nonEmptyLines.slice(1).map((l) => parseCsvLine(l, delimiter))
            if (rows.every((r) => r.length === header.length)) {
              const objects = rows.map((row) => {
                const obj: Record<string, string> = Object.create(null)
                for (let i = 0; i < header.length; i++) {
                  obj[header[i]!] = row[i] ?? ''
                }
                return obj
              })
              pushResult(results, seen, {
                id: 'clipboard:table-json',
                title: delimiter === '\t' ? 'TSV to JSON' : 'CSV to JSON',
                value: JSON.stringify(objects, null, 2),
              })
            }
          }
        }
      }

      // Line list operations
      if (nonEmptyLines.length >= 2) {
        const deduped = Array.from(new Set(rawLines))
        const dedupedStr = deduped.join('\n')
        const sorted = [...rawLines].sort((a, b) => a.localeCompare(b))
        const sortedStr = sorted.join('\n')
        const sortedDedupedStr = [...deduped].sort((a, b) => a.localeCompare(b)).join('\n')
        const trimmedStr = nonEmptyLines.join('\n')

        if (deduped.length < rawLines.length) {
          pushResult(results, seen, {
            id: 'lines:dedupe',
            title: 'Deduplicate lines',
            value: dedupedStr,
          })
        }
        if (sortedStr !== rawText) {
          pushResult(results, seen, { id: 'lines:sort', title: 'Sort lines', value: sortedStr })
        }
        if (
          deduped.length < rawLines.length &&
          sortedDedupedStr !== dedupedStr &&
          sortedDedupedStr !== sortedStr
        ) {
          pushResult(results, seen, {
            id: 'lines:sort-dedupe',
            title: 'Sort & deduplicate lines',
            value: sortedDedupedStr,
          })
        }
        if (trimmedStr !== rawText && trimmedStr !== trimmed) {
          pushResult(results, seen, {
            id: 'lines:clean',
            title: 'Trim & remove blank lines',
            value: trimmedStr,
          })
        }
        if (nonEmptyLines.length <= 200) {
          pushResult(results, seen, {
            id: 'lines:join',
            title: 'Join lines with comma',
            value: nonEmptyLines.join(', '),
          })
          pushResult(results, seen, {
            id: 'lines:json-array',
            title: 'Lines to JSON array',
            value: JSON.stringify(nonEmptyLines),
          })
        }
        pushResult(results, seen, {
          id: 'lines:stats',
          title: 'Text stats',
          value: textStatsSummary(rawText),
        })
      }
    }
    return results
  }

  // Single-token identifier case transforms (only when input has clear case structure)
  if (trimmed.length >= 2 && trimmed.length <= 128 && !/\s/.test(trimmed)) {
    const isCamel = /^[a-z][a-z0-9]*[A-Z][a-zA-Z0-9]*$/.test(trimmed)
    const isPascal = /^[A-Z][a-z0-9]+[A-Z][a-zA-Z0-9]*$/.test(trimmed)
    const isSnake = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(trimmed)
    const isConstant = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(trimmed)
    const isKebab = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(trimmed)

    if (isCamel || isPascal || isSnake || isConstant || isKebab) {
      const variants: Array<{ id: string; title: string; value: string }> = [
        { id: 'case:camel', title: 'camelCase', value: toCamelCase(trimmed) },
        { id: 'case:snake', title: 'snake_case', value: toSnakeCase(trimmed) },
        { id: 'case:kebab', title: 'kebab-case', value: toKebabCase(trimmed) },
        { id: 'case:pascal', title: 'PascalCase', value: toPascalCase(trimmed) },
        { id: 'case:constant', title: 'CONSTANT_CASE', value: toConstantCase(trimmed) },
      ]
      for (const variant of variants) {
        if (variant.value && variant.value !== trimmed) {
          pushResult(results, seen, variant)
        }
      }
    }
  }

  return results
}

// ---------------------------------------------------------------------------
// Main Entrypoint
// ---------------------------------------------------------------------------

/**
 * Automatically detects and evaluates relevant offline Raycast-style utilities
 * for launcher queries or clipboard text.
 */
export function launcherUtilities(
  text: string,
  options?: LauncherUtilitiesOptions,
): LauncherUtilityResult[] {
  if (typeof text !== 'string') return []
  if (text.length === 0 || text.length > LAUNCHER_UTILITY_MAX_INPUT_CHARS) return []
  const trimmed = text.trim()
  if (trimmed.length === 0) return []

  const nowMs = resolveNowMs(options?.now)
  const randomBytes = options?.randomBytes
  const results: LauncherUtilityResult[] = []
  const seen = new Set<string>()
  const addAll = (items: LauncherUtilityResult[]) => {
    for (const item of items) pushResult(results, seen, item)
  }

  // 1. Explicit developer / transform prefix commands (e.g. "b64 ...", "sha256 ...", "slug ...")
  const explicit = detectExplicitPrefixCommands(text)
  if (explicit.length > 0) {
    addAll(explicit)
    return results
  }

  // 2. High-specificity structured formats
  const jwtResults = detectJwt(trimmed, nowMs)
  if (jwtResults.length > 0) {
    addAll(jwtResults)
    return results
  }

  const jsonResults = detectJson(trimmed)
  if (jsonResults.length > 0) {
    addAll(jsonResults)
    return results
  }

  const uuidResults = detectUuidAndIds(trimmed, nowMs, randomBytes)
  if (uuidResults.length > 0) {
    addAll(uuidResults)
    return results
  }

  const colorResults = detectColor(trimmed)
  if (colorResults.length > 0) {
    addAll(colorResults)
    return results
  }

  const cidrResults = detectCidr(trimmed)
  if (cidrResults.length > 0) {
    addAll(cidrResults)
    return results
  }

  const httpResults = detectHttpStatus(trimmed)
  if (httpResults.length > 0) {
    addAll(httpResults)
    return results
  }

  const cronResults = detectCron(trimmed)
  if (cronResults.length > 0) {
    addAll(cronResults)
    return results
  }

  // 3. Number bases & chmod
  const baseResults = detectBaseAndChmod(trimmed)
  if (baseResults.length > 0) {
    addAll(baseResults)
    return results
  }

  // 4. Dates, timestamps & date math
  const timeResults = detectDateAndTime(trimmed, nowMs)
  if (timeResults.length > 0) {
    addAll(timeResults)
    return results
  }

  // 5. Unit conversions
  const unitResults = detectUnitConversions(trimmed)
  if (unitResults.length > 0) {
    addAll(unitResults)
    return results
  }

  // 6. Safe math parser
  const mathResult = evaluateMath(trimmed)
  if (mathResult) {
    const formatted = mathResult.isPercentageOutput
      ? `${formatNumber(mathResult.value)}%`
      : formatNumber(mathResult.value)
    if (formatted) {
      pushResult(results, seen, { id: 'math:result', title: 'Result', value: formatted })
      if (
        mathResult.hasProgrammerSyntax &&
        Number.isSafeInteger(mathResult.value) &&
        !mathResult.isPercentageOutput
      ) {
        const big = BigInt(mathResult.value)
        pushResult(results, seen, {
          id: 'math:hex',
          title: 'Hexadecimal',
          value: formatBigIntInBase(big, 'hex'),
        })
        pushResult(results, seen, {
          id: 'math:bin',
          title: 'Binary',
          value: formatBigIntInBase(big, 'bin'),
        })
      }
      return results
    }
  }

  // 7. URL & query string detection
  const urlResults = detectUrl(trimmed)
  if (urlResults.length > 0) {
    addAll(urlResults)
    return results
  }

  // 8. Auto-detected Base64
  const b64Results = detectAutoBase64(trimmed)
  if (b64Results.length > 0) {
    addAll(b64Results)
    return results
  }

  // 9. Intelligent clipboard & identifier transforms
  addAll(detectClipboardTransforms(text, trimmed))

  return results
}
