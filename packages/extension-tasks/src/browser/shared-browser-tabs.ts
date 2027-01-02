import {
  browserSearchUrl,
  browserTabCategory,
  externalAppHandoffUrl,
  isBrowserLocalFileUrl,
  isPrivateBrowserProfile,
  localFilePathToBrowserUrl,
  parseBrowserSearchBang,
  type BrowserSearchBangMatch,
  type BrowserSearchEngine,
  type BrowserExtensionTabChange,
  type CustomBrowserSearchBang,
} from '@dovo/protocol'
import { visitLimit, type BrowserTab } from '@dovo/studio-core/shared-browser-tabs'
export * from '@dovo/studio-core/shared-browser-tabs'

export function recentBrowserTabs(tabs: readonly BrowserTab[], sortByActivity = true) {
  return tabs
    .filter((tab) => !tab.previewOf)
    .sort(
      (a, b) =>
        Number(!!b.pinned) - Number(!!a.pinned) ||
        (sortByActivity && !a.pinned ? (b.visitedAt ?? 0) - (a.visitedAt ?? 0) : 0),
    )
}

/** Dragging changes order only, never pinning, lifecycle, profile or page identity. */
export function browserTabDragGroup(tab: BrowserTab, sortByActivity: boolean, now = Date.now()) {
  if (tab.previewOf || (!tab.pinned && sortByActivity)) return undefined
  return tab.pinned ? 'pinned' : browserTabCategory(tab, now)
}
export function reorderBrowserTabs(
  tabs: BrowserTab[],
  sourceId: string,
  targetId: string,
  edge: 'before' | 'after',
  sortByActivity: boolean,
  now = Date.now(),
) {
  const source = tabs.find((tab) => tab.id === sourceId),
    target = tabs.find((tab) => tab.id === targetId)
  if (!source || !target || source === target) return tabs
  const group = browserTabDragGroup(source, sortByActivity, now)
  if (!group || group !== browserTabDragGroup(target, sortByActivity, now)) return tabs
  const next = tabs.filter((tab) => tab.id !== sourceId)
  const index = next.indexOf(target) + (edge === 'after' ? 1 : 0)
  next.splice(index, 0, source)
  return next
}

export function browserQuote(selection: { text: string; url: string; title: string }) {
  const source = `${selection.title || 'Browser selection'}\n${selection.url}`
  if (selection.text === '') return source
  const quote = selection.text
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n')
  return `${source}\n\n${quote}`
}

export type BrowserAddressIntent = {
  kind: 'navigate' | 'search' | 'handoff'
  url: string
  scheme?: string
  bang?: BrowserSearchBangMatch
}

/** Resolve address-bar input without upgrading explicitly supplied HTTP addresses. */
export function browserAddressIntent(
  input: string,
  search?: BrowserSearchEngine,
  customBangs?: readonly CustomBrowserSearchBang[],
): BrowserAddressIntent {
  const value = input.trim()
  if (!value) return { kind: 'navigate', url: '' }
  const checked = (url: URL, kind: 'navigate' | 'search' = 'navigate') => {
    if (url.username || url.password)
      throw new Error('Use an HTTP or HTTPS address without credentials.')
    if (url.href.length > 4096)
      throw new Error('Browser addresses must be at most 4096 characters.')
    return { kind, url: url.href }
  }
  const searchIntent = (): BrowserAddressIntent => {
    const bang = parseBrowserSearchBang(value, customBangs)
    if (bang) return { ...checked(new URL(bang.url), 'search'), bang }
    return checked(new URL(browserSearchUrl(value, search)), 'search')
  }
  if (value.length > 4096) throw new Error('Browser addresses must be at most 4096 characters.')
  // Local HTML, PDF, or image files entered as an absolute OS path or `file://` URL.
  const localFileUrl = localFilePathToBrowserUrl(value)
  if (localFileUrl) return { kind: 'navigate', url: localFileUrl }
  if (/^view-source:/i.test(value)) {
    let inner: URL
    try {
      inner = new URL(value.slice('view-source:'.length))
    } catch {
      throw new Error('Enter a valid HTTP or HTTPS address after view-source:.')
    }
    if (!['http:', 'https:'].includes(inner.protocol))
      throw new Error('Only HTTP and HTTPS addresses are supported for view-source:.')
    const validated = checked(inner)
    return { kind: 'navigate', url: `view-source:${validated.url}` }
  }
  const explicit = /^([a-z][a-z\d+.-]*):/i.exec(value)
  const hostPort =
    /^[^\s/:]+:\d+(?:[/?#]|$)/.test(value) &&
    !/^(?:javascript|data|file|vbscript|blob|about|ftp|intent|mailto|chrome|devtools):/i.test(value)
  if (explicit && !hostPort) {
    if (/^https?:$/i.test(explicit[0])) {
      let url: URL
      try {
        url = new URL(value)
      } catch {
        throw new Error('Enter a valid website address.')
      }
      return checked(url)
    }
    const handoff = externalAppHandoffUrl(value)
    if (
      handoff &&
      (value.includes('://') ||
        /^(?:mailto|tel|sms|facetime|facetime-audio|webcal|calshow|geo|magnet):/i.test(value))
    ) {
      return { kind: 'handoff', url: handoff.url, scheme: handoff.scheme }
    }
    if (
      /^(?:javascript|data|file|vbscript|blob|about|ftp|intent|mailto|chrome|devtools):/i.test(
        value,
      ) ||
      value.includes('://') ||
      value.includes('@')
    )
      throw new Error('Only HTTP and HTTPS addresses are supported.')
    // Search operators and prose such as "error: connection refused" are not URL schemes.
    return searchIntent()
  }
  const bare = value.startsWith('//') ? value.slice(2) : value
  const host = bare.split(/[/?#]/, 1)[0] ?? ''
  // Whitespace in a path/query is valid, but prose containing a dot is still a search.
  const address =
    !/\s/.test(host) &&
    (/^localhost(?::\d+)?$/i.test(host) ||
      host.startsWith('[') ||
      hostPort ||
      /^(?:[^\s./:]+\.)+[\p{L}][\p{L}\p{N}-]+\.?(?::\d+)?$/u.test(host) ||
      /^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?$/.test(host))
  if (address) {
    const hostname = host.replace(/:\d+$/, '')
    const local =
      /^(?:localhost|.*\.(?:localhost|local|lan|internal|test))\.?$/i.test(hostname) ||
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) ||
      host.startsWith('[') ||
      hostPort
    let url: URL | undefined
    try {
      url = new URL(`${local ? 'http' : 'https'}://${bare}`)
    } catch {
      /* Search malformed host input. */
    }
    if (url) return checked(url)
  }
  return searchIntent()
}

/** Extract openable local HTML, PDF, and image `file://` URLs from dropped File objects. */
export function extractDroppedBrowserFileUrls(
  files: readonly File[],
  getPathForFile?: (file: File) => string,
): { urls: string[]; unsupportedNames: string[] } {
  const urls: string[] = []
  const unsupportedNames: string[] = []
  const seen = new Set<string>()
  for (const file of files) {
    const rawPath = getPathForFile?.(file) || ''
    const url = rawPath ? localFilePathToBrowserUrl(rawPath) : undefined
    if (url) {
      if (!seen.has(url)) {
        seen.add(url)
        urls.push(url)
      }
    } else {
      unsupportedNames.push(file.name || 'file')
    }
  }
  return { urls, unsupportedNames }
}

export { isBrowserLocalFileUrl }

export function browserAddress(
  input: string,
  search?: BrowserSearchEngine,
  customBangs?: readonly CustomBrowserSearchBang[],
): string {
  const intent = browserAddressIntent(input, search, customBangs)
  if (intent.kind === 'handoff') throw new Error('Only HTTP and HTTPS addresses are supported.')
  return intent.url
}

export function browserPageKey(tab: BrowserTab): string {
  return JSON.stringify([
    tab.url,
    tab.kind,
    tab.kind === 'remote' ? (tab.runtimeId ?? '') : '',
    tab.profileId,
  ])
}

export function rememberBrowserVisit(
  previous: readonly BrowserTab[],
  tab: BrowserTab,
): BrowserTab[] {
  const seen = new Set<string>()
  const { parentTabId: _parentTabId, ...visitTab } = tab
  return (
    visitTab.url.trim() && !visitTab.previewOf && !isPrivateBrowserProfile(visitTab.profileId)
      ? [visitTab, ...previous]
      : [...previous]
  )
    .filter((entry) => {
      if (!entry.url.trim()) return false
      const key = browserPageKey(entry)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, visitLimit)
}

export function applyExtensionChanges(
  tabs: BrowserTab[],
  changes: BrowserExtensionTabChange[],
  key: (id: string) => string,
) {
  const next = [...tabs]
  for (const change of changes) {
    const indices = next.flatMap((tab, i) =>
      tab.kind === 'web' &&
      !tab.detached &&
      !tab.previewOf &&
      !tab.pinned &&
      tab.profileId === change.profileId &&
      !isPrivateBrowserProfile(tab.profileId)
        ? [i]
        : [],
    )
    const i = indices.find((index) => key(next[index].id) === change.key)
    if (i === undefined) continue
    const tab = next[i]
    if (change.action === 'group')
      next[i] = { ...tab, groupName: change.name, groupColor: change.color }
    else if (change.action === 'ungroup') {
      if (tab.groupName === change.name)
        next[i] = { ...tab, groupName: undefined, groupColor: undefined }
    } else {
      const ordered = indices.map((index) => next[index]).filter((item) => item !== tab)
      ordered.splice(change.index < 0 ? ordered.length : change.index, 0, tab)
      indices.forEach((index, n) => {
        next[index] = ordered[n]
      })
    }
  }
  return next
}
