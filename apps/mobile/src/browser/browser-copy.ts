import type { BrowserTabGroupColor } from '@dovo/protocol'
import type { BrowserHistoryRangeHours } from './browser-state'

/**
 * Mobile Browser parity copy not yet present in @dovo/studio-core interface catalogs.
 * Existing localized keys stay on `useInterfaceText()` / `uiText(...)`.
 */
export const browserCopy = {
  findInPage: 'Find in page',
  findInPagePlaceholder: 'Find in page…',
  previousMatch: 'Previous match',
  nextMatch: 'Next match',
  closeFindInPage: 'Close find in page',
  noMatches: 'No matches',
  searchingPage: 'Searching…',
  findMatchSummary: (active: number, total: number, truncated: boolean) => {
    if (total === 0) return '0 / 0'
    return `${active} / ${total}${truncated ? '+' : ''}`
  },
  findTimedOut: 'Could not search this page. Try reloading the page.',
  findUnavailableBlank: 'Open a page before searching in it.',
  findUnavailableNativeIos: 'Find in page is not available in the native iOS WebKit browser yet.',
  findUnavailableRemote:
    'Find needs an open web page and a connected computer with page search support.',
  findUnavailableProfile: 'This tab requires its native WebKit profile before searching.',
  requestDesktopSite: 'Request desktop site',
  useMobileSite: 'Use mobile site',
  desktopSiteActive: 'Desktop site is active for this tab.',
  desktopSiteEnabledNotice: 'Switched to desktop site.',
  mobileSiteEnabledNotice: 'Switched to mobile site.',
  desktopSiteUnavailableNativeIos:
    'Desktop site is not available in the native iOS WebKit browser yet.',
  nativeTabOpening: 'Available when this tab has opened.',
  nativeTabOpenFailed: 'This tab could not open. Retry the native tab first.',
  desktopSiteUnavailableRemote:
    'Remote tabs already run on the paired computer’s desktop browser. Use viewport presets to change size.',
  desktopSiteUnavailableProfile:
    'This tab requires its native WebKit profile before changing site mode.',
  shareCopiedFallback: 'Share sheet unavailable. Page address copied instead.',
  shareUnavailableBlank: 'Open a web page before sharing it.',

  // Tab groups and organization
  organizeTabs: 'Organize tabs',
  organizeTabsDescription: 'Group regular tabs. Pinned and private tabs stay separate.',
  filterOpenTabs: 'Filter open tabs',
  filterOpenTabsPlaceholder: 'Search titles, URLs or groups',
  selectMatches: 'Select matches',
  selectDuplicates: (count: number) => `Select duplicates (${count})`,
  clearSelection: 'Clear selection',
  noGroupableTabs: 'No regular tabs match this filter.',
  existingGroups: 'Existing groups',
  tabGroupName: 'Tab group name',
  tabGroupNamePlaceholder: 'New or existing group name',
  groupColorLabel: (color: BrowserTabGroupColor) => `${color} group`,
  groupSelected: (count: number) => `Group selected (${count})`,
  ungroup: 'Ungroup',
  ungroupGroupLabel: (name: string) => `Ungroup ${name}`,
  toggleGroupLabel: (name: string, collapsed: boolean) =>
    collapsed ? `Expand group ${name}` : `Collapse group ${name}`,
  groupRemovedNotice: (label: string) => `Removed group ${label}. Tabs stay open.`,
  undoRemoveGroup: 'Undo ungroup',
  dismissUndo: 'Dismiss',

  // History clearing by time range
  historyTimeRange: 'History time range',
  historyRangeLabel: (hours: BrowserHistoryRangeHours) => {
    switch (hours) {
      case 0:
        return 'All time'
      case 1:
        return 'Last hour'
      case 24:
        return 'Last 24 hours'
      case 168:
        return 'Last 7 days'
      case 672:
        return 'Last 4 weeks'
    }
  },
  historyClearedNotice: 'History cleared.',
  historyClearNote:
    'Visits without a timestamp stay until you clear all time. Bookmarks and recently closed tabs stay available.',
  noHistoryYet: 'No history yet.',

  // Bookmark organization
  bookmarkFolder: 'Bookmark folder',
  bookmarkFolderPlaceholder: 'Folder or leave blank',
  bookmarkFolderFilter: 'Bookmark folder filter',
  allFolders: 'All folders',
  unfiledBookmarks: 'No folder',
  moveBookmark: 'Move',
  moveBookmarkLabel: (title: string) => `Move bookmark ${title}`,
  saveOpenTabs: 'Save open tabs',
  saveOpenTabsDescription: (profileLabel: string) =>
    `Only open tabs in ${profileLabel}. Existing bookmarks are skipped.`,
  destinationFolder: 'Destination folder',
  destinationFolderPlaceholder: 'Optional folder, e.g. Projects/Dovo',
  saveBookmarksConfirm: 'Save bookmarks',
  savedBookmarksNotice: (count: number) =>
    count === 0
      ? 'All open tabs in this profile are already bookmarked.'
      : `Added ${count} ${count === 1 ? 'bookmark' : 'bookmarks'}.`,
  noMatchingBookmarks: 'No matching bookmarks.',

  // Encrypted link transfer (matches existing BrowserLinkTransfer copy)
  encryptedTransfer: 'Encrypted transfer',
  encryptedTransferTitle: (computer: string) => `Encrypted transfer · ${computer}`,
  encryptedTransferHint:
    'Use the separate passphrase from your other device. Each copy expires after seven days.',
  transferPassphrase: 'Browser transfer passphrase',
  checkTransfer: 'Check transfer',
  transferSummary: (count: number) =>
    `${count} web ${count === 1 ? 'link' : 'links'} · Opens in this phone’s current profile. Localhost points to this device.`,
  searchTransferredLinks: 'Search transferred links',
  openOnThisDevice: (host: string) => `Open ${host} on this device`,
  showingTransferredSubset: (total: number) =>
    `Showing 10 of ${total}. Search to narrow the results.`,
  removeTransfer: 'Remove transfer',
  noSavedTransfer: 'No saved copy for this passphrase.',
  sendCurrentPageHint: 'Send the title and full address, including any query parameters.',
  sendCurrentPage: 'Send current page',
  checkingTransfer: 'Checking transfer…',
  lockTransfer: 'Lock transfer',
} as const
