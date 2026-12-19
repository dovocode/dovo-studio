import { parseStudioReference } from '../../runtime/studio-reference.js'

/** Shared link destinations. Links only navigate; they never change a setting or start work. */
export const settingsLinkPages = [
  ['general', '/settings/general', 'General'],
  ['appearance', '/settings/appearance', 'Appearance'],
  ['conversation-settings', '/settings/conversation', 'Conversation'],
  ['speech', '/settings/speech', 'Speech'],
  ['notifications', '/settings/notifications', 'Notifications'],
  ['task-list-settings', '/settings/task-preferences', 'Thread list'],
  ['agents', '/settings/agents', 'Agents'],
  ['runtime', '/settings/devices', 'Computers'],
] as const
export type StudioLink =
  | { kind: 'settings'; viewId: string; mobilePath: string; label: string; field?: string }
  | { kind: 'thread'; runtimeId: string; threadId: string }
  | { kind: 'browser'; runtimeId: string; browserId: string }
  | { kind: 'runtime'; runtimeId: string }
  | { kind: 'studio'; runtimeId: string; id: string }

const runtimeSegment = /^[A-Za-z0-9._-]{1,200}$/
const runtimeToken = /^runtime:([A-Za-z0-9._%-]{1,200})$/
const browserTargetPrefix = /^(?:desktop|workspace|studio-browser|agent-browser):/i

function validStudioId(value: string | null): value is string {
  return !!value && value.length <= 200 && !/[\p{C}]/u.test(value)
}

function navigationUrl(value: string) {
  const reference = parseStudioReference(value)
  if (reference) {
    if (reference.kind === 'thread')
      return new URL(threadReferenceLink(reference.runtimeId, reference.id))
    if (reference.kind === 'browser' || browserTargetPrefix.test(reference.id))
      return new URL(browserReferenceLink(reference.runtimeId, reference.id))
    return new URL(studioTargetReferenceLink(reference.runtimeId, reference.id))
  }
  const runtimeMatch = runtimeToken.exec(value)
  if (runtimeMatch) {
    const decoded = decodeURIComponent(runtimeMatch[1]!)
    return new URL(runtimeReferenceLink(decoded))
  }
  return new URL(value)
}

export function parseStudioLink(value: string): StudioLink | undefined {
  try {
    let url = navigationUrl(value)
    if (
      url.origin === 'https://dovo-navigation.invalid' &&
      url.pathname === '/' &&
      !url.hash &&
      !url.username &&
      !url.password
    )
      url = navigationUrl(url.searchParams.get('link') ?? '')
    if (url.protocol !== 'dovo:' || url.username || url.password || url.port || url.hash) return
    if (url.hostname === 'settings') {
      const page = settingsLinkPages.find(([id]) => url.pathname === `/${id}`)
      const field = url.searchParams.get('field') || undefined
      if (!page || (field && (field.length > 200 || /[\p{C}]/u.test(field)))) return
      return {
        kind: 'settings',
        viewId: page[0] === 'speech' ? 'conversation-settings' : page[0],
        mobilePath: page[1],
        label: page[2],
        ...(field ? { field } : {}),
      }
    }
    if (url.hostname === 'thread' && (!url.pathname || url.pathname === '/')) {
      const runtimeId = url.searchParams.get('runtimeId')
      const threadId = url.searchParams.get('threadId')
      if (runtimeId && runtimeSegment.test(runtimeId) && validStudioId(threadId))
        return { kind: 'thread', runtimeId, threadId }
    }
    if (url.hostname === 'browser' && (!url.pathname || url.pathname === '/')) {
      const runtimeId = url.searchParams.get('runtimeId')
      const browserId = url.searchParams.get('browserId')
      if (runtimeId && runtimeSegment.test(runtimeId) && validStudioId(browserId))
        return { kind: 'browser', runtimeId, browserId }
    }
    if (url.hostname === 'runtime' && (!url.pathname || url.pathname === '/')) {
      const runtimeId = url.searchParams.get('runtimeId')
      if (runtimeId && runtimeSegment.test(runtimeId)) return { kind: 'runtime', runtimeId }
    }
    if (url.hostname === 'studio' && (!url.pathname || url.pathname === '/')) {
      const runtimeId = url.searchParams.get('runtimeId')
      const id = url.searchParams.get('id')
      if (runtimeId && runtimeSegment.test(runtimeId) && validStudioId(id))
        return { kind: 'studio', runtimeId, id }
    }
  } catch {
    return
  }
}
export function threadReferenceLink(runtimeId: string, threadId: string) {
  return `dovo://thread?${new URLSearchParams({ runtimeId, threadId })}`
}
export function browserReferenceLink(runtimeId: string, browserId: string) {
  return `dovo://browser?${new URLSearchParams({ runtimeId, browserId })}`
}
export function runtimeReferenceLink(runtimeId: string) {
  return `dovo://runtime?${new URLSearchParams({ runtimeId })}`
}
export function studioTargetReferenceLink(runtimeId: string, id: string) {
  return `dovo://studio?${new URLSearchParams({ runtimeId, id })}`
}

/** A safe render URL keeps internal navigation intact through Markdown sanitization. */
export function studioNavigationURL(value: string) {
  return parseStudioLink(value)
    ? `https://dovo-navigation.invalid/?${new URLSearchParams({ link: value })}`
    : undefined
}
