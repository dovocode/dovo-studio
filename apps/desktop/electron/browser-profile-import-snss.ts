import { browserWebLink, type BrowserTabGroupColor } from '@dovo/protocol'

export const CHROME_SNSS_TAB_LIMIT = 100
export const MAX_SNSS_COMMANDS = 100_000

const SNSS_MAGIC = 'SNSS'
const SNSS_VERSION_PLAIN = 1
const SNSS_VERSION_ENCRYPTED = 3
const MAX_PICKLE_STRING_BYTES = 65_536
const MAX_PICKLE_STRING16_UNITS = 32_768

// SessionService command IDs (components/sessions/core/session_service_commands.cc)
const SESSION_CMD_SET_TAB_WINDOW = 0
const SESSION_CMD_SET_TAB_INDEX_IN_WINDOW = 2
const SESSION_CMD_TAB_NAVIGATION_PATH_PRUNED_FROM_BACK = 5
const SESSION_CMD_UPDATE_TAB_NAVIGATION = 6
const SESSION_CMD_SET_SELECTED_NAVIGATION_INDEX = 7
const SESSION_CMD_SET_WINDOW_TYPE = 9
const SESSION_CMD_TAB_NAVIGATION_PATH_PRUNED_FROM_FRONT = 11
const SESSION_CMD_SET_PINNED_STATE = 12
const SESSION_CMD_TAB_CLOSED = 16
const SESSION_CMD_WINDOW_CLOSED = 17
const SESSION_CMD_SET_TAB_GROUP = 25
const SESSION_CMD_SET_TAB_GROUP_METADATA = 26
const SESSION_CMD_SET_TAB_GROUP_METADATA2 = 27
const SESSION_CMD_TAB_NAVIGATION_PATH_PRUNED = 29

const WINDOW_TYPE_DEVTOOLS = 3

// TabRestoreService command IDs (components/sessions/core/tab_restore_service_impl.cc)
const TABS_CMD_UPDATE_TAB_NAVIGATION = 1
const TABS_CMD_RESTORED_ENTRY = 2
const TABS_CMD_SELECTED_NAVIGATION_IN_TAB = 4
const TABS_CMD_PINNED_STATE = 5
const TABS_CMD_SET_TAB_GROUP_DATA = 9

export type ChromeSnssKind = 'session' | 'tabs'

export type ChromeProfileTabEntry = {
  url: string
  title: string
  pinned?: boolean
  homeUrl?: string
  groupName?: string
  groupColor?: BrowserTabGroupColor
}

export type ChromeSnssParseResult = {
  tabs: ChromeProfileTabEntry[]
  skipped: number
  warnings: string[]
}

export type ChromeSnssParseOptions = {
  tabLimit?: number
  maxCommands?: number
}

type GroupMeta = {
  name: string
  color: BrowserTabGroupColor
}

type NavEntry = {
  url: string
  title: string
}

type TabState = {
  tabId: number
  order: number
  windowId?: number
  indexInWindow?: number
  selectedNavigationIndex?: number
  pinned: boolean
  closed: boolean
  groupToken?: string
  inlineGroup?: GroupMeta
  navigations: Map<number, NavEntry>
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false })
const utf16leDecoder = new TextDecoder('utf-16le', { fatal: false })

function align4(length: number): number {
  return (length + 3) & ~3
}

/**
 * Map Chromium `tab_groups::TabGroupColorId` enum values to Dovo's 4 group colors,
 * matching `normalizeBrowserTabGroupColor` in the shared browser migration logic.
 */
export function mapChromeTabGroupColorId(colorId: number): BrowserTabGroupColor {
  switch (colorId) {
    case 4: // kGreen
      return 'green'
    case 5: // kPink
    case 6: // kPurple
      return 'purple'
    case 2: // kRed
    case 3: // kYellow
    case 8: // kOrange
      return 'orange'
    case 0: // kGrey
    case 1: // kBlue
    case 7: // kCyan
    default:
      return 'blue'
  }
}

class PickleReader {
  private readonly view: DataView
  private readonly bytes: Uint8Array
  private readonly end: number
  private offset: number

  private constructor(bytes: Uint8Array, start: number, end: number) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.offset = start
    this.end = end
  }

  static fromPayload(payload: Uint8Array): PickleReader | undefined {
    if (payload.byteLength < 4) return undefined
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
    const declaredSize = view.getUint32(0, true)
    const available = payload.byteLength - 4
    if (declaredSize > available) return undefined
    return new PickleReader(payload, 4, 4 + declaredSize)
  }

  get remaining(): number {
    return this.end - this.offset
  }

  readInt32(): number | undefined {
    if (this.remaining < 4) return undefined
    const value = this.view.getInt32(this.offset, true)
    this.offset += 4
    return value
  }

  readUint32(): number | undefined {
    if (this.remaining < 4) return undefined
    const value = this.view.getUint32(this.offset, true)
    this.offset += 4
    return value
  }

  readUint64(): bigint | undefined {
    if (this.remaining < 8) return undefined
    const value = this.view.getBigUint64(this.offset, true)
    this.offset += 8
    return value
  }

  readString(): string | undefined {
    const length = this.readUint32()
    if (length === undefined || length > MAX_PICKLE_STRING_BYTES || length > this.remaining) {
      return undefined
    }
    const text = utf8Decoder.decode(this.bytes.subarray(this.offset, this.offset + length))
    const advance = align4(length)
    this.offset = Math.min(this.end, this.offset + advance)
    return text
  }

  readString16(): string | undefined {
    const codeUnits = this.readUint32()
    if (codeUnits === undefined || codeUnits > MAX_PICKLE_STRING16_UNITS) return undefined
    const byteLength = codeUnits * 2
    if (byteLength > this.remaining) return undefined
    const text = utf16leDecoder.decode(this.bytes.subarray(this.offset, this.offset + byteLength))
    const advance = align4(byteLength)
    this.offset = Math.min(this.end, this.offset + advance)
    return text
  }
}

/**
 * Read only `(tabId, navIndex, virtualUrl, title)` from a Chrome `UpdateTabNavigation`
 * pickle and stop immediately before `encoded_page_state`, `has_post_data`, `referrer`,
 * `original_request_url`, and `extended_info_map` so form state, POST bodies, files,
 * and private navigation state are never decoded or retained.
 */
function readPublicNavigationUpdate(
  payload: Uint8Array,
): { tabId: number; navIndex: number; url: string; title: string } | undefined {
  const reader = PickleReader.fromPayload(payload)
  if (!reader) return undefined
  const tabId = reader.readInt32()
  const navIndex = reader.readInt32()
  const url = reader.readString()
  const title = reader.readString16()
  if (
    tabId === undefined ||
    navIndex === undefined ||
    navIndex < 0 ||
    url === undefined ||
    title === undefined
  ) {
    return undefined
  }
  return { tabId, navIndex, url, title }
}

function formatGroupToken(high: bigint, low: bigint): string | undefined {
  if (high === 0n && low === 0n) return undefined
  return `${high.toString(16)}:${low.toString(16)}`
}

function readSessionTabGroupAssignment(
  payload: Uint8Array,
): { tabId: number; groupToken?: string } | undefined {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
  // Format 1: base::Pickle (tab_id: i32, high: u64, low: u64, optional has_group: i32)
  if (payload.byteLength >= 24 && view.getUint32(0, true) === payload.byteLength - 4) {
    const reader = PickleReader.fromPayload(payload)
    if (reader) {
      const tabId = reader.readInt32()
      const high = reader.readUint64()
      const low = reader.readUint64()
      const hasGroupFlag = reader.remaining >= 4 ? reader.readInt32() : 1
      if (tabId !== undefined && high !== undefined && low !== undefined) {
        const groupToken = hasGroupFlag ? formatGroupToken(high, low) : undefined
        return { tabId, groupToken }
      }
    }
  }
  // Format 2: 64-bit aligned C++ struct TabGroupPayload { int32 tab_id; [pad 4]; uint64 high; uint64 low; bool has_group; }
  if (payload.byteLength >= 25) {
    const tabId = view.getInt32(0, true)
    const high = view.getBigUint64(8, true)
    const low = view.getBigUint64(16, true)
    const hasGroup = payload[24] !== 0
    return { tabId, groupToken: hasGroup ? formatGroupToken(high, low) : undefined }
  }
  // Format 3: 32-bit packed struct TabGroupPayload { int32 tab_id; uint64 high; uint64 low; bool has_group; }
  if (payload.byteLength >= 21) {
    const tabId = view.getInt32(0, true)
    const high = view.getBigUint64(4, true)
    const low = view.getBigUint64(12, true)
    const hasGroup = payload[20] !== 0
    return { tabId, groupToken: hasGroup ? formatGroupToken(high, low) : undefined }
  }
  return undefined
}

function readSessionTabGroupMetadata(
  payload: Uint8Array,
): { groupToken: string; meta: GroupMeta } | undefined {
  const reader = PickleReader.fromPayload(payload)
  if (!reader) return undefined
  const high = reader.readUint64()
  const low = reader.readUint64()
  const rawTitle = reader.readString16()
  const rawColor = reader.readUint32()
  if (high === undefined || low === undefined || rawTitle === undefined || rawColor === undefined) {
    return undefined
  }
  const groupToken = formatGroupToken(high, low)
  const name = rawTitle.trim().slice(0, 60)
  if (!groupToken || !name) return undefined
  return {
    groupToken,
    meta: {
      name,
      color: mapChromeTabGroupColorId(rawColor),
    },
  }
}

function readTabsGroupData(payload: Uint8Array): { tabId: number; meta: GroupMeta } | undefined {
  const reader = PickleReader.fromPayload(payload)
  if (!reader) return undefined
  const tabId = reader.readInt32()
  const high = reader.readUint64()
  const low = reader.readUint64()
  const rawTitle = reader.readString16()
  const rawColor = reader.readUint32()
  if (
    tabId === undefined ||
    high === undefined ||
    low === undefined ||
    rawTitle === undefined ||
    rawColor === undefined
  ) {
    return undefined
  }
  const name = rawTitle.trim().slice(0, 60)
  if (!formatGroupToken(high, low) || !name) return undefined
  return {
    tabId,
    meta: {
      name,
      color: mapChromeTabGroupColorId(rawColor),
    },
  }
}

function pruneNavigationsFromBack(tab: TabState, index: number) {
  if (index < 0) return
  for (const key of [...tab.navigations.keys()]) {
    if (key >= index) tab.navigations.delete(key)
  }
  if (tab.selectedNavigationIndex !== undefined && tab.selectedNavigationIndex >= index) {
    tab.selectedNavigationIndex = Math.max(0, index - 1)
  }
}

function pruneNavigationsFromFront(tab: TabState, count: number) {
  if (count <= 0) return
  const next = new Map<number, NavEntry>()
  for (const [key, value] of tab.navigations) {
    if (key >= count) next.set(key - count, value)
  }
  tab.navigations = next
  if (tab.selectedNavigationIndex !== undefined) {
    tab.selectedNavigationIndex = Math.max(0, tab.selectedNavigationIndex - count)
  }
}

function pruneNavigationRange(tab: TabState, index: number, count: number) {
  if (index < 0 || count <= 0) return
  const next = new Map<number, NavEntry>()
  for (const [key, value] of tab.navigations) {
    if (key < index) {
      next.set(key, value)
    } else if (key >= index + count) {
      next.set(key - count, value)
    }
  }
  tab.navigations = next
  if (tab.selectedNavigationIndex !== undefined && tab.selectedNavigationIndex >= index) {
    if (tab.selectedNavigationIndex < index + count) {
      tab.selectedNavigationIndex = Math.max(0, index - 1)
    } else {
      tab.selectedNavigationIndex -= count
    }
  }
}

function selectActiveNavigation(tab: TabState): NavEntry | undefined {
  if (tab.navigations.size === 0) return undefined
  if (tab.selectedNavigationIndex !== undefined) {
    const exact = tab.navigations.get(tab.selectedNavigationIndex)
    if (exact) return exact
    let bestBelow: number | undefined
    for (const key of tab.navigations.keys()) {
      if (key <= tab.selectedNavigationIndex && (bestBelow === undefined || key > bestBelow)) {
        bestBelow = key
      }
    }
    if (bestBelow !== undefined) return tab.navigations.get(bestBelow)
  }
  let highest: number | undefined
  for (const key of tab.navigations.keys()) {
    if (highest === undefined || key > highest) highest = key
  }
  return highest !== undefined ? tab.navigations.get(highest) : undefined
}

export function parseChromeSnssBuffer(
  bytes: Uint8Array,
  kind: ChromeSnssKind,
  options: ChromeSnssParseOptions = {},
): ChromeSnssParseResult {
  const tabLimit = options.tabLimit ?? CHROME_SNSS_TAB_LIMIT
  const maxCommands = options.maxCommands ?? MAX_SNSS_COMMANDS

  if (bytes.byteLength < 8) {
    throw new Error('This file is too short to be a Chrome SNSS session file.')
  }
  const magic = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!)
  if (magic !== SNSS_MAGIC) {
    throw new Error('This file does not have a valid Chrome SNSS session header.')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const version = view.getUint32(4, true)
  if (version === SNSS_VERSION_ENCRYPTED) {
    throw new Error(
      'Encrypted Chrome session files cannot be imported. Export open tabs as JSON or save them as bookmarks instead.',
    )
  }
  if (version !== SNSS_VERSION_PLAIN) {
    throw new Error(`Unsupported Chrome SNSS session file version (${version}).`)
  }

  const tabs = new Map<number, TabState>()
  const closedWindows = new Set<number>()
  const windowTypes = new Map<number, number>()
  const groups = new Map<string, GroupMeta>()
  let tabOrder = 0

  const getTab = (tabId: number): TabState => {
    let tab = tabs.get(tabId)
    if (!tab) {
      tab = {
        tabId,
        order: tabOrder++,
        pinned: false,
        closed: false,
        navigations: new Map(),
      }
      tabs.set(tabId, tab)
    }
    return tab
  }

  let offset = 8
  let commandCount = 0
  let truncatedTail = false
  let hitCommandLimit = false

  while (offset < bytes.byteLength) {
    if (commandCount >= maxCommands) {
      hitCommandLimit = true
      break
    }
    if (offset + 2 > bytes.byteLength) {
      truncatedTail = true
      break
    }
    const recordSize = view.getUint16(offset, true)
    offset += 2
    if (recordSize === 0) {
      truncatedTail = true
      break
    }
    if (offset + recordSize > bytes.byteLength) {
      truncatedTail = true
      break
    }
    const commandId = bytes[offset]!
    const payload = bytes.subarray(offset + 1, offset + recordSize)
    offset += recordSize
    commandCount++

    if (kind === 'session') {
      const pView =
        payload.byteLength >= 4
          ? new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
          : undefined
      switch (commandId) {
        case SESSION_CMD_SET_TAB_WINDOW: {
          if (pView && payload.byteLength >= 8) {
            const windowId = pView.getInt32(0, true)
            const tabId = pView.getInt32(4, true)
            getTab(tabId).windowId = windowId
          }
          break
        }
        case SESSION_CMD_SET_TAB_INDEX_IN_WINDOW: {
          if (pView && payload.byteLength >= 8) {
            const tabId = pView.getInt32(0, true)
            const indexInWindow = pView.getInt32(4, true)
            getTab(tabId).indexInWindow = indexInWindow
          }
          break
        }
        case SESSION_CMD_UPDATE_TAB_NAVIGATION: {
          const nav = readPublicNavigationUpdate(payload)
          if (nav) {
            const tab = getTab(nav.tabId)
            tab.navigations.set(nav.navIndex, { url: nav.url, title: nav.title })
          }
          break
        }
        case SESSION_CMD_SET_SELECTED_NAVIGATION_INDEX: {
          if (pView && payload.byteLength >= 8) {
            const tabId = pView.getInt32(0, true)
            const selectedIndex = pView.getInt32(4, true)
            getTab(tabId).selectedNavigationIndex = selectedIndex
          }
          break
        }
        case SESSION_CMD_SET_WINDOW_TYPE: {
          if (pView && payload.byteLength >= 8) {
            const windowId = pView.getInt32(0, true)
            const windowType = pView.getInt32(4, true)
            windowTypes.set(windowId, windowType)
          }
          break
        }
        case SESSION_CMD_TAB_NAVIGATION_PATH_PRUNED_FROM_BACK: {
          if (pView && payload.byteLength >= 8) {
            const tabId = pView.getInt32(0, true)
            const index = pView.getInt32(4, true)
            const tab = tabs.get(tabId)
            if (tab) pruneNavigationsFromBack(tab, index)
          }
          break
        }
        case SESSION_CMD_TAB_NAVIGATION_PATH_PRUNED_FROM_FRONT: {
          if (pView && payload.byteLength >= 8) {
            const tabId = pView.getInt32(0, true)
            const count = pView.getInt32(4, true)
            const tab = tabs.get(tabId)
            if (tab) pruneNavigationsFromFront(tab, count)
          }
          break
        }
        case SESSION_CMD_TAB_NAVIGATION_PATH_PRUNED: {
          const reader = PickleReader.fromPayload(payload)
          const tabId = reader?.readInt32()
          const index = reader?.readInt32()
          const count = reader?.readInt32()
          if (tabId !== undefined && index !== undefined && count !== undefined) {
            const tab = tabs.get(tabId)
            if (tab) pruneNavigationRange(tab, index, count)
          }
          break
        }
        case SESSION_CMD_SET_PINNED_STATE: {
          if (pView && payload.byteLength >= 5) {
            const tabId = pView.getInt32(0, true)
            getTab(tabId).pinned = payload[4] !== 0
          }
          break
        }
        case SESSION_CMD_TAB_CLOSED: {
          if (pView && payload.byteLength >= 4) {
            const tabId = pView.getInt32(0, true)
            getTab(tabId).closed = true
          }
          break
        }
        case SESSION_CMD_WINDOW_CLOSED: {
          if (pView && payload.byteLength >= 4) {
            closedWindows.add(pView.getInt32(0, true))
          }
          break
        }
        case SESSION_CMD_SET_TAB_GROUP: {
          const assignment = readSessionTabGroupAssignment(payload)
          if (assignment) {
            getTab(assignment.tabId).groupToken = assignment.groupToken
          }
          break
        }
        case SESSION_CMD_SET_TAB_GROUP_METADATA:
        case SESSION_CMD_SET_TAB_GROUP_METADATA2: {
          const metadata = readSessionTabGroupMetadata(payload)
          if (metadata) {
            groups.set(metadata.groupToken, metadata.meta)
          }
          break
        }
        default:
          // Ignore all non-navigation/non-structure commands (UA overrides, extra data, bounds, etc.).
          break
      }
    } else {
      const pView =
        payload.byteLength >= 4
          ? new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
          : undefined
      switch (commandId) {
        case TABS_CMD_UPDATE_TAB_NAVIGATION: {
          const nav = readPublicNavigationUpdate(payload)
          if (nav) {
            const tab = getTab(nav.tabId)
            tab.navigations.set(nav.navIndex, { url: nav.url, title: nav.title })
          }
          break
        }
        case TABS_CMD_RESTORED_ENTRY: {
          if (pView && payload.byteLength >= 4) {
            getTab(pView.getInt32(0, true)).closed = true
          }
          break
        }
        case TABS_CMD_SELECTED_NAVIGATION_IN_TAB: {
          if (pView && payload.byteLength >= 8) {
            const tabId = pView.getInt32(0, true)
            const selectedIndex = pView.getInt32(4, true)
            getTab(tabId).selectedNavigationIndex = selectedIndex
          }
          break
        }
        case TABS_CMD_PINNED_STATE: {
          if (pView && payload.byteLength >= 5) {
            const tabId = pView.getInt32(0, true)
            getTab(tabId).pinned = payload[4] !== 0
          }
          break
        }
        case TABS_CMD_SET_TAB_GROUP_DATA: {
          const groupData = readTabsGroupData(payload)
          if (groupData) {
            getTab(groupData.tabId).inlineGroup = groupData.meta
          }
          break
        }
        default:
          // Ignore extra data, window metadata, and user-agent override commands.
          break
      }
    }
  }

  if (commandCount === 0) {
    throw new Error('This Chrome session file contains no readable tab records.')
  }

  const activeTabs = [...tabs.values()].filter((tab) => {
    if (tab.closed) return false
    if (tab.windowId !== undefined) {
      if (closedWindows.has(tab.windowId)) return false
      if (windowTypes.get(tab.windowId) === WINDOW_TYPE_DEVTOOLS) return false
    }
    return tab.navigations.size > 0
  })

  activeTabs.sort((a, b) => {
    if (kind === 'session') {
      const winDiff =
        (a.windowId ?? Number.MAX_SAFE_INTEGER) - (b.windowId ?? Number.MAX_SAFE_INTEGER)
      if (winDiff !== 0) return winDiff
      const indexDiff =
        (a.indexInWindow ?? Number.MAX_SAFE_INTEGER) - (b.indexInWindow ?? Number.MAX_SAFE_INTEGER)
      if (indexDiff !== 0) return indexDiff
    }
    return a.order - b.order
  })

  const byUrl = new Map<string, ChromeProfileTabEntry>()
  let skipped = 0

  for (const tab of activeTabs) {
    const nav = selectActiveNavigation(tab)
    if (!nav) continue
    const link = browserWebLink({ url: nav.url, title: nav.title })
    if (!link) {
      skipped++
      continue
    }
    const pinned = tab.pinned
    const group = !pinned
      ? (tab.inlineGroup ?? (tab.groupToken ? groups.get(tab.groupToken) : undefined))
      : undefined
    const candidate: ChromeProfileTabEntry = {
      url: link.url,
      title: link.title,
      ...(pinned ? { pinned: true, homeUrl: link.url } : {}),
      ...(group ? { groupName: group.name, groupColor: group.color } : {}),
    }
    const existing = byUrl.get(link.url)
    if (!existing) {
      byUrl.set(link.url, candidate)
    } else if (!existing.pinned && candidate.pinned) {
      byUrl.set(link.url, candidate)
    } else if (!existing.pinned && !existing.groupName && candidate.groupName) {
      byUrl.set(link.url, candidate)
    }
  }

  const ordered = [...byUrl.values()].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))
  const truncatedCount = Math.max(0, ordered.length - tabLimit)
  const resultTabs = ordered.slice(0, tabLimit)

  const warnings: string[] = []
  if (truncatedTail) {
    warnings.push('The Chrome session file ended mid-record; partial trailing data was ignored.')
  }
  if (hitCommandLimit) {
    warnings.push(`Stopped scanning after ${maxCommands.toLocaleString()} Chrome session records.`)
  }
  if (truncatedCount > 0) {
    warnings.push(`Kept ${tabLimit} unique open tabs (${truncatedCount} additional tabs omitted).`)
  }

  return {
    tabs: resultTabs,
    skipped,
    warnings,
  }
}
