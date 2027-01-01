import { parsePairingInvitation, pairingInvitationUrl, parseStudioLink } from '@dovo/protocol'
import { parseCompanionDeepLink } from '../shell/companion-links'
import { parseKeyboardDeepLink } from '../keyboard/keyboard-links'
// The shortcut inbox and companion deep-link listener consume the original URL parameters.
// Route them to the workbench instead of letting Router treat them as an unknown screen.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  const normalizedUrl = path.startsWith('/') ? `dovo:/${path}` : path
  const thread = parseStudioLink(path.startsWith('/thread?') ? `dovo:/${path}` : path)
  if (thread?.kind === 'thread') {
    const { runtimeId, threadId } = thread
    const params = new URLSearchParams({ runtimeId, threadId })
    try {
      const search = new URL(normalizedUrl).searchParams
      const draft = search.get('draft')
      const receipt = search.get('receipt')
      if (draft && receipt) params.set('receipt', receipt)
      if (draft) params.set('draft', draft)
    } catch {
      // Keep base thread params when URL parsing fails.
    }
    return `/open-thread?${params}`
  }
  if (path.startsWith('dovo://thread?') || path.startsWith('/thread?')) {
    try {
      const url = new URL(normalizedUrl)
      const threadId = url.searchParams.get('id') ?? url.searchParams.get('threadId')
      if (threadId) {
        const params = new URLSearchParams({ threadId })
        const runtimeId = url.searchParams.get('runtimeId')
        const draft = url.searchParams.get('draft')
        const receipt = url.searchParams.get('receipt')
        if (draft && receipt) params.set('receipt', receipt)
        if (runtimeId) params.set('runtimeId', runtimeId)
        if (draft) params.set('draft', draft)
        return `/open-thread?${params}`
      }
    } catch {
      // Fall through to default routing.
    }
  }
  if (parseCompanionDeepLink(path)) return '/'
  if (parseKeyboardDeepLink(path)) return '/'
  if (path === 'dovo://agents' || path === '/agents') return '/'
  if (
    path.startsWith('dovo://automation') ||
    path === '/automation' ||
    path.startsWith('/automation?')
  ) {
    try {
      const url = new URL(normalizedUrl)
      if (url.hostname === 'automation' || url.pathname === '/automation')
        return `/settings/automations${url.search}`
    } catch {
      return '/settings/automations'
    }
  }
  if (path.startsWith('dovo://new') || path === '/new' || path.startsWith('/new?')) {
    try {
      const url = new URL(normalizedUrl)
      if (url.hostname === 'new' || url.pathname === '/new') return `/new${url.search}`
    } catch {
      return '/new'
    }
  }
  if (path.startsWith('dovo://launch') || path === '/launch' || path.startsWith('/launch?')) {
    try {
      const url = new URL(normalizedUrl)
      if (url.hostname === 'launch' || url.pathname === '/launch') return `/launch${url.search}`
    } catch {
      return '/launch'
    }
  }
  if (path === 'dovo://expo-sharing' || path === '/expo-sharing') return '/'
  if (path.startsWith('dovo://live-action/') || path.startsWith('/live-action/')) return '/'
  if (path.startsWith('dovo://task') || path.startsWith('/task?')) return '/'
  if (path.startsWith('dovo://pair') || path.startsWith('/pair?')) {
    try {
      const invitation = parsePairingInvitation(normalizedUrl)
      return `/settings/devices?${new URL(pairingInvitationUrl(invitation)).searchParams}`
    } catch (error) {
      return `/settings/devices?pairingError=${encodeURIComponent(error instanceof Error ? error.message : 'Could not read pairing link.')}`
    }
  }
  return path
}
