const SECRET_TAG: unique symbol = Symbol('dovo.secret')
const SECRET_PHANTOM: unique symbol = Symbol('dovo.secret.value')
const INSPECT_CUSTOM: symbol = Symbol.for('nodejs.util.inspect.custom')

export const SECRET_REDACTED_TEXT = '[REDACTED]'

/**
 * Opaque branded wrapper for sensitive values (tokens, pairing codes, recovery phrases,
 * passwords, and HMAC keys). Accidental stringification, JSON serialization, or console
 * inspection always produces `[REDACTED]`; callers must pass through `reveal(secret)`
 * at explicitly audited sink boundaries.
 */
export interface Secret<T extends string = string> {
  readonly [SECRET_TAG]: true
  readonly [SECRET_PHANTOM]?: T
  readonly label: string
  toString(): string
  toJSON(): string
  valueOf(): string
}

const secretValues = new WeakMap<object, string>()

/** Wrap a raw sensitive string in a non-serializable branded `Secret`. */
export function asSecret<T extends string>(value: T, label = 'secret'): Secret<T> {
  const box = Object.create(null) as Record<PropertyKey, unknown>
  box[SECRET_TAG] = true
  box.label = label
  box.toString = () => SECRET_REDACTED_TEXT
  box.toJSON = () => SECRET_REDACTED_TEXT
  box.valueOf = () => SECRET_REDACTED_TEXT
  box[INSPECT_CUSTOM] = () => `Secret(${label}: ${SECRET_REDACTED_TEXT})`
  secretValues.set(box, value)
  return Object.freeze(box) as unknown as Secret<T>
}

/** Unwrap a branded `Secret` at an audited cryptographic, IPC, or transport sink. */
export function reveal<T extends string>(secret: Secret<T>): T {
  const value = secretValues.get(secret as unknown as object)
  if (value === undefined) {
    throw new TypeError('Expected a Secret created by asSecret()')
  }
  return value as T
}

export function isSecret(value: unknown): value is Secret<string> {
  return typeof value === 'object' && value !== null && secretValues.has(value)
}

/** Replace any embedded occurrences of wrapped secrets inside a log/diagnostic string. */
export function redactSecretsInText(text: string, secrets: readonly Secret<string>[]): string {
  let out = text
  for (const secret of secrets) {
    const raw = secretValues.get(secret as unknown as object)
    if (raw && raw.length >= 4) {
      out = out.split(raw).join(SECRET_REDACTED_TEXT)
    }
  }
  return out
}
