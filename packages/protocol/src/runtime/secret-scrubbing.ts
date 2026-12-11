export const REDACTED_SECRET_PLACEHOLDER = '[REDACTED_SECRET]'
const MIN_SECRET_LENGTH = 8

function encodeUtf8Base64(value: string): string | undefined {
  if (typeof btoa !== 'function' || typeof TextEncoder === 'undefined') return undefined
  try {
    const bytes = new TextEncoder().encode(value)
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary)
  } catch {
    return undefined
  }
}

/** Scrub known secret values (and their URL-encoded / base64 forms) from agent output text.
 * Deterministic and bounded so short common strings are never corrupted. */
export function scrubSecretsFromText(text: string, secrets: readonly string[]): string {
  if (!text || !secrets.length) return text
  const candidates = new Set<string>()
  for (const raw of secrets) {
    const trimmed = raw.trim()
    if (trimmed.length < MIN_SECRET_LENGTH) continue
    candidates.add(trimmed)
    const encoded = encodeURIComponent(trimmed)
    if (encoded !== trimmed && encoded.length >= MIN_SECRET_LENGTH) candidates.add(encoded)
    const b64 = encodeUtf8Base64(trimmed)
    if (b64 && b64.length >= MIN_SECRET_LENGTH) candidates.add(b64)
  }
  if (!candidates.size) return text
  // Longest first so shorter substrings do not leave fragments behind.
  const ordered = [...candidates].sort((a, b) => b.length - a.length)
  let result = text
  for (const secret of ordered) {
    if (result.includes(secret)) {
      result = result.split(secret).join(REDACTED_SECRET_PLACEHOLDER)
    }
  }
  return result
}
