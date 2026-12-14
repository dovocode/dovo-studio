export const EXPORT_FILENAME = 'dovo-chrome-tabs.json'
export const MAX_URL_LENGTH = 4096
export const MAX_TITLE_LENGTH = 300
export const MAX_GROUP_TITLE_LENGTH = 60
export const DOVO_TAB_LIMIT = 100

export const CHROME_GROUP_COLORS = Object.freeze({
  grey: Object.freeze({ dovoColor: 'blue', label: 'Grey' }),
  blue: Object.freeze({ dovoColor: 'blue', label: 'Blue' }),
  red: Object.freeze({ dovoColor: 'orange', label: 'Red' }),
  yellow: Object.freeze({ dovoColor: 'orange', label: 'Yellow' }),
  green: Object.freeze({ dovoColor: 'green', label: 'Green' }),
  pink: Object.freeze({ dovoColor: 'purple', label: 'Pink' }),
  purple: Object.freeze({ dovoColor: 'purple', label: 'Purple' }),
  cyan: Object.freeze({ dovoColor: 'blue', label: 'Cyan' }),
  orange: Object.freeze({ dovoColor: 'orange', label: 'Orange' }),
})

const SENSITIVE_PARAM_NAMES = new Set([
  'token',
  'accesstoken',
  'idtoken',
  'refreshtoken',
  'authtoken',
  'sessiontoken',
  'csrftoken',
  'xsrftoken',
  'oauthtoken',
  'apitoken',
  'bearertoken',
  'auth',
  'authorization',
  'apikey',
  'key',
  'secret',
  'clientsecret',
  'secretkey',
  'privatekey',
  'password',
  'passwd',
  'pwd',
  'passphrase',
  'session',
  'sessionid',
  'sid',
  'jwt',
  'bearer',
  'code',
  'oauth',
  'signature',
  'sig',
  'xamzsignature',
  'xamzsecuritytoken',
  'xamzcredential',
  'xgoogsignature',
  'xgoogcredential',
  'ticket',
  'nonce',
  'magic',
  'invitetoken',
  'resettoken',
  'verifytoken',
  'cookie',
  'credential',
  'credentials',
])

const SENSITIVE_PARAM_SUFFIXES = [
  'token',
  'secret',
  'apikey',
  'password',
  'passwd',
  'signature',
  'credential',
  'sessionid',
]

const SENSITIVE_PATH_MARKERS = new Set([
  'token',
  'tokens',
  'accesstoken',
  'resetpassword',
  'magiclink',
  'auth',
  'oauth',
  'callback',
  'verifyemail',
  'invite',
])

const JWT_PATTERN = /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/

const SECRET_VALUE_PREFIX_PATTERN =
  /(?:^|[\s=:/])(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|glpat-[A-Za-z0-9_-]{12,}|xox[baprs]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9_-]{16,}|sk_live_[A-Za-z0-9]{12,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16})/

function normalizeKey(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

function isSensitiveParamName(name) {
  const normalized = normalizeKey(name)
  if (!normalized) return false
  if (SENSITIVE_PARAM_NAMES.has(normalized)) return true
  return SENSITIVE_PARAM_SUFFIXES.some(
    (suffix) => normalized.length > suffix.length && normalized.endsWith(suffix),
  )
}

function hasSensitiveTokenValue(value) {
  if (!value) return false
  if (JWT_PATTERN.test(value)) return true
  if (SECRET_VALUE_PREFIX_PATTERN.test(value)) return true
  if (/^bearer\s+\S{8,}/i.test(value.trim())) return true
  return false
}

function looksHighEntropySegment(segment) {
  if (segment.length < 20) return false
  if (!/^[A-Za-z0-9._~-]+$/.test(segment)) return false
  const hasDigit = /\d/.test(segment)
  const hasLower = /[a-z]/.test(segment)
  const hasUpper = /[A-Z]/.test(segment)
  if (segment.length >= 32 && /^[a-f0-9]+$/i.test(segment)) return true
  return hasDigit && hasLower && hasUpper
}

function safeDecodeSegment(segment) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function parseFragmentParams(hashWithoutPound) {
  const pairs = []
  if (!hashWithoutPound) return pairs
  const queryStart = hashWithoutPound.indexOf('?')
  const candidate = queryStart >= 0 ? hashWithoutPound.slice(queryStart + 1) : hashWithoutPound
  if (!candidate.includes('=')) return pairs
  for (const part of candidate.split(/[&;]/)) {
    if (!part) continue
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const key = safeDecodeSegment(part.slice(0, eq))
    const value = safeDecodeSegment(part.slice(eq + 1))
    pairs.push([key, value])
  }
  return pairs
}

function addUnique(list, value) {
  if (!list.includes(value)) list.push(value)
}

export function normalizeChromeGroupColor(color) {
  const normalized = typeof color === 'string' ? color.trim().toLowerCase() : ''
  return Object.hasOwn(CHROME_GROUP_COLORS, normalized) ? normalized : 'blue'
}

export function analyzeTabUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return { ok: false, reason: 'non-web' }
  }
  const trimmed = rawUrl.trim()
  if (!/^https?:\/\//i.test(trimmed)) {
    return { ok: false, reason: 'non-web' }
  }

  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, reason: 'non-web' }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'non-web' }
  }

  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, reason: 'embedded-credentials' }
  }

  const fullUrl = parsed.href
  const stripped = new URL(fullUrl)
  stripped.search = ''
  stripped.hash = ''
  const strippedUrl = stripped.href

  if (strippedUrl.length > MAX_URL_LENGTH) {
    return { ok: false, reason: 'url-too-long' }
  }

  const strippedSuffix = fullUrl.startsWith(strippedUrl)
    ? fullUrl.slice(strippedUrl.length)
    : `${parsed.search}${parsed.hash}`

  const hasQuery = parsed.search.length > 0
  const hasFragment = parsed.hash.length > 1
  const hasQueryOrFragment = strippedSuffix.length > 0

  const queryTokenParams = []
  const fragmentTokenParams = []
  const pathTokenWarnings = []
  let hasQueryTokenValue = false
  let hasFragmentTokenValue = false

  for (const [key, value] of parsed.searchParams.entries()) {
    if (isSensitiveParamName(key)) {
      addUnique(queryTokenParams, key)
    }
    if (hasSensitiveTokenValue(value)) {
      hasQueryTokenValue = true
    }
  }

  if (hasFragment) {
    const hashBody = parsed.hash.slice(1)
    if (hasSensitiveTokenValue(hashBody)) {
      hasFragmentTokenValue = true
    }
    for (const [key, value] of parseFragmentParams(hashBody)) {
      if (isSensitiveParamName(key)) {
        addUnique(fragmentTokenParams, key)
      }
      if (hasSensitiveTokenValue(value)) {
        hasFragmentTokenValue = true
      }
    }
  }

  const segments = parsed.pathname.split('/').filter(Boolean).map(safeDecodeSegment)
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]
    if (hasSensitiveTokenValue(seg)) {
      addUnique(pathTokenWarnings, 'Token-like value in URL path')
      break
    }
    const prev = i > 0 ? normalizeKey(segments[i - 1]) : ''
    if (prev && SENSITIVE_PATH_MARKERS.has(prev) && looksHighEntropySegment(seg)) {
      addUnique(pathTokenWarnings, `Possible token after /${segments[i - 1]}/ in URL path`)
      break
    }
  }

  const hasQueryOrFragmentToken =
    queryTokenParams.length > 0 ||
    fragmentTokenParams.length > 0 ||
    hasQueryTokenValue ||
    hasFragmentTokenValue

  const hasPathToken = pathTokenWarnings.length > 0

  return {
    ok: true,
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    fullUrl,
    strippedUrl,
    strippedSuffix,
    fullUrlTooLong: fullUrl.length > MAX_URL_LENGTH,
    hasQuery,
    hasFragment,
    hasQueryOrFragment,
    queryTokenParams,
    fragmentTokenParams,
    hasQueryTokenValue,
    hasFragmentTokenValue,
    hasQueryOrFragmentToken,
    hasPathToken,
    pathTokenWarnings,
  }
}

export function prepareTabReview({ tabs = [], tabGroups = [] } = {}) {
  const groupsById = new Map()
  for (const rawGroup of Array.isArray(tabGroups) ? tabGroups : []) {
    if (!rawGroup || typeof rawGroup !== 'object') continue
    if (typeof rawGroup.id !== 'number' || !Number.isFinite(rawGroup.id) || rawGroup.id === -1) {
      continue
    }
    const title =
      typeof rawGroup.title === 'string'
        ? rawGroup.title.trim().slice(0, MAX_GROUP_TITLE_LENGTH)
        : ''
    const color = normalizeChromeGroupColor(rawGroup.color)
    groupsById.set(rawGroup.id, {
      id: rawGroup.id,
      title,
      color,
      dovoColor: CHROME_GROUP_COLORS[color].dovoColor,
    })
  }

  const sortedTabs = (Array.isArray(tabs) ? tabs : [])
    .map((tab, position) => ({ tab, position }))
    .sort((a, b) => {
      const winA = typeof a.tab?.windowId === 'number' ? a.tab.windowId : 0
      const winB = typeof b.tab?.windowId === 'number' ? b.tab.windowId : 0
      if (winA !== winB) return winA - winB
      const idxA = typeof a.tab?.index === 'number' ? a.tab.index : a.position
      const idxB = typeof b.tab?.index === 'number' ? b.tab.index : b.position
      if (idxA !== idxB) return idxA - idxB
      return a.position - b.position
    })

  const skipped = {
    incognito: 0,
    embeddedCredentials: 0,
    nonWeb: 0,
    urlTooLong: 0,
    total: 0,
  }

  const items = []
  const usedReviewIds = new Set()

  for (const { tab, position } of sortedTabs) {
    if (!tab || typeof tab !== 'object') {
      skipped.nonWeb++
      continue
    }
    if (tab.incognito === true) {
      skipped.incognito++
      continue
    }

    const rawUrl =
      typeof tab.url === 'string' && tab.url.trim()
        ? tab.url
        : typeof tab.pendingUrl === 'string'
          ? tab.pendingUrl
          : ''

    const url = analyzeTabUrl(rawUrl)
    if (!url.ok) {
      if (url.reason === 'embedded-credentials') {
        skipped.embeddedCredentials++
      } else if (url.reason === 'url-too-long') {
        skipped.urlTooLong++
      } else {
        skipped.nonWeb++
      }
      continue
    }

    const pinned = tab.pinned === true
    const groupId =
      !pinned &&
      typeof tab.groupId === 'number' &&
      Number.isFinite(tab.groupId) &&
      tab.groupId !== -1
        ? tab.groupId
        : null
    const group = groupId !== null ? (groupsById.get(groupId) ?? null) : null

    const rawTitle =
      typeof tab.title === 'string' ? tab.title.trim().slice(0, MAX_TITLE_LENGTH) : ''
    const title = rawTitle || url.hostname

    const baseId =
      typeof tab.id === 'number' && Number.isFinite(tab.id) ? `tab-${tab.id}` : `row-${position}`
    let reviewId = baseId
    let suffix = 1
    while (usedReviewIds.has(reviewId)) {
      reviewId = `${baseId}-${suffix++}`
    }
    usedReviewIds.add(reviewId)

    items.push({
      reviewId,
      windowId:
        typeof tab.windowId === 'number' && Number.isFinite(tab.windowId) ? tab.windowId : 0,
      index: typeof tab.index === 'number' && Number.isFinite(tab.index) ? tab.index : position,
      title,
      pinned,
      group,
      url,
    })
  }

  skipped.total =
    skipped.incognito + skipped.embeddedCredentials + skipped.nonWeb + skipped.urlTooLong

  return { items, skipped }
}

function toIdSet(selectedIds, items) {
  if (selectedIds == null) {
    return new Set(items.map((item) => item.reviewId))
  }
  return selectedIds instanceof Set ? selectedIds : new Set(selectedIds)
}

export function effectiveTabUrl(item, stripQueryAndFragment = true) {
  return stripQueryAndFragment ? item.url.strippedUrl : item.url.fullUrl
}

export function summarizeSelection(
  items,
  { selectedIds = null, stripQueryAndFragment = true } = {},
) {
  const chosenIds = toIdSet(selectedIds, items)
  const selected = items.filter((item) => chosenIds.has(item.reviewId))

  const seenUrls = new Set()
  let duplicateUrlCount = 0
  let pinnedCount = 0
  let groupedCount = 0
  let untitledGroupCount = 0
  let activeTokenWarningCount = 0
  let activeFragmentWarningCount = 0
  let activePathTokenWarningCount = 0
  let strippedSensitiveCount = 0
  let overLengthCount = 0

  for (const item of selected) {
    if (!stripQueryAndFragment && item.url.fullUrlTooLong) {
      overLengthCount++
      continue
    }

    const finalUrl = effectiveTabUrl(item, stripQueryAndFragment)
    if (seenUrls.has(finalUrl)) {
      duplicateUrlCount++
    } else {
      seenUrls.add(finalUrl)
    }

    if (item.pinned) {
      pinnedCount++
    } else if (item.group) {
      if (item.group.title) {
        groupedCount++
      } else {
        untitledGroupCount++
      }
    }

    if (item.url.hasPathToken) {
      activePathTokenWarningCount++
    }

    if (stripQueryAndFragment) {
      if (item.url.hasQueryOrFragmentToken || item.url.hasFragment) {
        strippedSensitiveCount++
      }
    } else {
      if (item.url.hasQueryOrFragmentToken) {
        activeTokenWarningCount++
      }
      if (item.url.hasFragment) {
        activeFragmentWarningCount++
      }
    }
  }

  const exportableCount = selected.length - overLengthCount
  const uniqueExportUrlCount = seenUrls.size

  return {
    totalEligible: items.length,
    selectedCount: selected.length,
    exportableCount,
    uniqueExportUrlCount,
    duplicateUrlCount,
    overTabLimitCount: Math.max(0, uniqueExportUrlCount - DOVO_TAB_LIMIT),
    pinnedCount,
    groupedCount,
    untitledGroupCount,
    activeTokenWarningCount,
    activeFragmentWarningCount,
    activePathTokenWarningCount,
    strippedSensitiveCount,
    overLengthCount,
  }
}

export function buildChromeTabsExport(
  items,
  { selectedIds = null, stripQueryAndFragment = true, exportedAt = new Date().toISOString() } = {},
) {
  const chosenIds = toIdSet(selectedIds, items)
  const usedGroups = new Map()
  const exportedTabs = []

  for (const item of items) {
    if (!chosenIds.has(item.reviewId)) continue
    if (!stripQueryAndFragment && item.url.fullUrlTooLong) continue

    const url = effectiveTabUrl(item, stripQueryAndFragment)
    if (item.pinned) {
      exportedTabs.push({
        url,
        title: item.title,
        pinned: true,
        homeUrl: url,
      })
      continue
    }

    if (item.group && item.group.title) {
      if (!usedGroups.has(item.group.id)) {
        usedGroups.set(item.group.id, {
          id: item.group.id,
          title: item.group.title,
          color: item.group.color,
        })
      }
      exportedTabs.push({
        url,
        title: item.title,
        pinned: false,
        groupId: item.group.id,
      })
      continue
    }

    exportedTabs.push({
      url,
      title: item.title,
      pinned: false,
    })
  }

  return {
    exportedAt,
    tabGroups: [...usedGroups.values()],
    tabs: exportedTabs,
  }
}

export function serializeChromeTabsExport(payload) {
  return `${JSON.stringify(payload, null, 2)}\n`
}

export function describeTabWarnings(item, stripQueryAndFragment = true) {
  const warnings = []

  if (!stripQueryAndFragment && item.url.fullUrlTooLong) {
    warnings.push({
      severity: 'danger',
      text: `Full URL exceeds ${MAX_URL_LENGTH} chars and will be skipped unless query/fragment stripping is enabled.`,
    })
  }

  if (item.url.hasPathToken) {
    for (const reason of item.url.pathTokenWarnings) {
      warnings.push({
        severity: 'danger',
        text: `${reason}. Stripping query/fragment will not remove it.`,
      })
    }
  }

  if (item.url.hasQueryOrFragmentToken) {
    const paramList = [...item.url.queryTokenParams, ...item.url.fragmentTokenParams]
    const detail = paramList.length > 0 ? ` (${paramList.slice(0, 3).join(', ')})` : ''
    if (stripQueryAndFragment) {
      warnings.push({
        severity: 'info',
        text: `Token-like query/fragment data${detail} will be stripped on export.`,
      })
    } else {
      warnings.push({
        severity: 'danger',
        text: `Possible token in query/fragment${detail} will be exported.`,
      })
    }
  }

  if (item.url.hasFragment) {
    if (stripQueryAndFragment) {
      warnings.push({
        severity: 'info',
        text: 'URL fragment (#...) will be stripped on export.',
      })
    } else {
      warnings.push({
        severity: 'warn',
        text: 'URL fragment (#...) may hold client-side tokens or keys and will be exported.',
      })
    }
  }

  return warnings
}
