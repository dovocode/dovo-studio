import type { SharePayload } from 'expo-sharing'

/** Preserve shared text and links verbatim; file URIs are not messages. */
export function sharedTextForEditing(payloads: readonly SharePayload[]): string {
  const values = payloads
    .filter((payload) => payload.shareType === 'text' || payload.shareType === 'url')
    .map((payload) => payload.value)
    .filter((value) => value.trim())
  return [...new Set(values)].join('\n\n')
}

export const sharedTextLimit = 12_000
export const sharedTextTooLong = 'Shared text is too long. Share up to 12,000 characters.'

export function sharedMessage(payloads: readonly SharePayload[]): string {
  const text = sharedTextForEditing(payloads)
  if (text.length > sharedTextLimit) throw new Error(sharedTextTooLong)
  return text
}
