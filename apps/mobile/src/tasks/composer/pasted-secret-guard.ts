import { detectPastedSecrets, type PastedSecret } from '@dovo/protocol'

/** Deterministic fingerprint of detected secrets so editing text re-arms the guard. */
export function secretFingerprint(secrets: readonly PastedSecret[]): string {
  if (!secrets.length) return ''
  return secrets
    .map(
      (secret) =>
        `${secret.provider}:${secret.name}:${secret.value.length}:${secret.value.slice(0, 6)}:${secret.value.slice(-4)}`,
    )
    .sort()
    .join('|')
}

/** Replace detected secret values in draft text with `<REDACTED:NAME>` placeholders recognized as non-secret. */
export function redactDetectedSecrets(text: string, secrets: readonly PastedSecret[]): string {
  let next = text
  for (const secret of secrets) {
    if (!secret.value) continue
    next = next.split(secret.value).join(`<REDACTED:${secret.name}>`)
  }
  return next
}

/** Returns true when the draft contains detected secrets that have not been explicitly acknowledged. */
export function hasUnacknowledgedSecrets(
  text: string,
  acknowledgedFingerprint: string | null,
): { blocked: boolean; secrets: PastedSecret[]; fingerprint: string } {
  const { secrets } = detectPastedSecrets(text)
  const fingerprint = secretFingerprint(secrets)
  return {
    blocked: secrets.length > 0 && fingerprint !== acknowledgedFingerprint,
    secrets,
    fingerprint,
  }
}
