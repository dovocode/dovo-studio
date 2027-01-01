import { Cause } from 'effect'

/**
 * The message to show a person for a failed operation. Effect wraps untyped failures in an
 * UnknownError whose own message names the Effect call, so show the failure it wraps.
 */
export function errorText(cause: unknown, fallback = 'Something went wrong. Try again.'): string {
  if (Cause.isUnknownError(cause)) return errorText(cause.cause, fallback)
  const text = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : ''
  return text.trim() || fallback
}
