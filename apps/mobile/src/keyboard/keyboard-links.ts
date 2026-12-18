export type KeyboardDeepLink =
  | { readonly kind: 'dictate' }
  | { readonly kind: 'settings' }
  | { readonly kind: 'thread'; readonly runtimeId: string; readonly taskId: string }

export function parseKeyboardDeepLink(rawUrl: string | null | undefined): KeyboardDeepLink | null {
  if (!rawUrl) return null
  const trimmed = rawUrl.trim()
  if (!trimmed.startsWith('dovo://')) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'dovo:') return null

  const host = parsed.hostname.toLowerCase()
  const path = parsed.pathname.replace(/^\/+|\/+$/g, '').toLowerCase()

  if (host === 'keyboard-dictate' || path === 'keyboard-dictate') {
    return { kind: 'dictate' }
  }
  if ((host === 'settings' && path === 'keyboard') || path === 'settings/keyboard') {
    return { kind: 'settings' }
  }
  if (host === 'keyboard-thread' || path === 'keyboard-thread') {
    const runtimeId = parsed.searchParams.get('runtimeId')?.trim()
    const taskId = parsed.searchParams.get('taskId')?.trim()
    if (runtimeId && taskId) {
      return { kind: 'thread', runtimeId, taskId }
    }
  }
  return null
}
