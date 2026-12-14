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
  const forms: string[] = [trimmed]
  const encoded = encodeURIComponent(trimmed)
  if (encoded !== trimmed && encoded.length >= MIN_SECRET_LENGTH) forms.push(encoded)
  const b64 = encodeUtf8Base64(trimmed)
  if (b64 && b64.length >= MIN_SECRET_LENGTH && b64 !== trimmed && b64 !== encoded) forms.push(b64)
  if (expandedSecretCache.size >= 512) {
    const oldest = expandedSecretCache.keys().next().value
    if (oldest !== undefined) expandedSecretCache.delete(oldest)
  }
  expandedSecretCache.set(trimmed, forms)
  return forms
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
