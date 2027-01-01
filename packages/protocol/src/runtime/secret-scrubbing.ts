export const REDACTED_SECRET_PLACEHOLDER = '[REDACTED_SECRET]'
const MIN_SECRET_LENGTH = 8
const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : undefined
const expandedSecretCache = new Map<string, readonly string[]>()
const orderedSecretsCache = new WeakMap<
  readonly string[],
  { length: number; ordered: readonly string[] }
>()

function encodeUtf8Base64(value: string): string | undefined {
  if (typeof btoa !== 'function' || !utf8Encoder) return undefined
  try {
    const bytes = utf8Encoder.encode(value)
    let binary = ''
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
    return btoa(binary)
  } catch {
    return undefined
  }
}

function expandSecret(trimmed: string): readonly string[] {
  const cached = expandedSecretCache.get(trimmed)
  if (cached) return cached
  const forms = new Set<string>([trimmed])
  const addForm = (candidate: string | undefined) => {
    if (candidate && candidate.length >= MIN_SECRET_LENGTH) forms.add(candidate)
  }
  const encoded = encodeURIComponent(trimmed)
  addForm(encoded)
  // Double-URL-encoded form (e.g., query parameters forwarded through proxies).
  if (encoded !== trimmed) addForm(encodeURIComponent(encoded))
  const b64 = encodeUtf8Base64(trimmed)
  if (b64) {
    addForm(b64)
    const unpadded = b64.replace(/=+$/, '')
    addForm(unpadded)
    const b64url = b64.replaceAll('+', '-').replaceAll('/', '_')
    addForm(b64url)
    addForm(b64url.replace(/=+$/, ''))
  }
  // JSON-escaped form when a secret contains quotes or backslashes.
  const jsonEscaped = JSON.stringify(trimmed).slice(1, -1)
  if (jsonEscaped !== trimmed) addForm(jsonEscaped)
  // Extract embedded credentials from URI values (e.g. postgres://user:pass@host/db).
  for (const nested of extractUriCredentialSubstrings(trimmed)) {
    addForm(nested)
    addForm(encodeURIComponent(nested))
    const nestedB64 = encodeUtf8Base64(nested)
    if (nestedB64) {
      addForm(nestedB64)
      addForm(nestedB64.replace(/=+$/, ''))
    }
  }
  const list = [...forms]
  if (expandedSecretCache.size >= 512) {
    const oldest = expandedSecretCache.keys().next().value
    if (oldest !== undefined) expandedSecretCache.delete(oldest)
  }
  expandedSecretCache.set(trimmed, list)
  return list
}

const URI_CREDENTIAL_RE = /^[a-z][a-z0-9+.-]*:\/\/([^:@/\s]+):([^@/\s]+)@/i

/** Extracts password / token segments embedded in connection URIs so partial leaks are scrubbed too. */
export function extractUriCredentialSubstrings(value: string): readonly string[] {
  const match = URI_CREDENTIAL_RE.exec(value)
  if (!match) return []
  const out: string[] = []
  const rawPassword = match[2]
  if (rawPassword && rawPassword.length >= MIN_SECRET_LENGTH) {
    out.push(rawPassword)
    try {
      const decoded = decodeURIComponent(rawPassword)
      if (decoded !== rawPassword && decoded.length >= MIN_SECRET_LENGTH) out.push(decoded)
    } catch {
      // Malformed percent encoding; keep raw token.
    }
  }
  return out
}

function orderedSecretForms(secrets: readonly string[]): readonly string[] {
  const cached = orderedSecretsCache.get(secrets)
  if (cached && cached.length === secrets.length) return cached.ordered
  const candidates = new Set<string>()
  for (let i = 0; i < secrets.length; i++) {
    const trimmed = secrets[i]!.trim()
    if (trimmed.length < MIN_SECRET_LENGTH) continue
    for (const form of expandSecret(trimmed)) candidates.add(form)
  }
  // Longest first so shorter substrings do not leave fragments behind.
  const ordered = candidates.size ? [...candidates].sort((a, b) => b.length - a.length) : []
  orderedSecretsCache.set(secrets, { length: secrets.length, ordered })
  return ordered
}

/** Scrub known secret values (and their URL-encoded / base64 forms) from agent output text.
 * Deterministic and bounded so short common strings are never corrupted. */
export function scrubSecretsFromText(text: string, secrets: readonly string[]): string {
  if (!text || !secrets.length) return text
  const ordered = orderedSecretForms(secrets)
  if (!ordered.length) return text
  let result = text
  for (let i = 0; i < ordered.length; i++) {
    const secret = ordered[i]!
    if (result.includes(secret)) {
      result = result.replaceAll(secret, REDACTED_SECRET_PLACEHOLDER)
    }
  }
  return result
}
