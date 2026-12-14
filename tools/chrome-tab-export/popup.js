import {
  DOVO_TAB_LIMIT,
  EXPORT_FILENAME,
  buildChromeTabsExport,
  describeTabWarnings,
  prepareTabReview,
  serializeChromeTabsExport,
  summarizeSelection,
} from './exporter.js'

function createElement(doc, tag, className, text) {
  const element = doc.createElement(tag)
  if (className) element.className = className
  if (text !== undefined) element.textContent = text
  return element
}

function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`
}

function formatSkippedNotice(skipped) {
  const parts = []
  if (skipped.embeddedCredentials > 0) {
    parts.push(`${pluralize(skipped.embeddedCredentials, 'tab')} with embedded credentials`)
  }
  if (skipped.nonWeb > 0) {
    parts.push(`${pluralize(skipped.nonWeb, 'non-web tab')}`)
  }
  if (skipped.incognito > 0) {
    parts.push(`${pluralize(skipped.incognito, 'incognito tab')}`)
  }
  if (skipped.urlTooLong > 0) {
    parts.push(`${pluralize(skipped.urlTooLong, 'tab')} over 4,096 characters`)
  }
  if (parts.length === 0) return ''
  return `Skipped ${pluralize(skipped.total, 'tab')}: ${parts.join(', ')}.`
}

function defaultDownloadJson(doc, filename, jsonText) {
  const blob = new Blob([jsonText], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = doc.createElement('a')
  link.setAttribute('download', filename)
  link.setAttribute('href', url)
  doc.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function queryChromeState(chromeApi) {
  const tabs = await chromeApi.tabs.query({})
  let tabGroups = []
  if (chromeApi.tabGroups && typeof chromeApi.tabGroups.query === 'function') {
    try {
      tabGroups = await chromeApi.tabGroups.query({})
    } catch {
      tabGroups = []
    }
  }
  return { tabs, tabGroups }
}

export function createPopupController({
  doc,
  chromeApi,
  downloadJson = (filename, jsonText) => defaultDownloadJson(doc, filename, jsonText),
  nowIso = () => new Date().toISOString(),
}) {
  const stripCheckbox = doc.getElementById('strip-query-fragment')
  const selectionSummary = doc.getElementById('selection-summary')
  const noticesEl = doc.getElementById('notices')
  const tabListEl = doc.getElementById('tab-list')
  const statusMessageEl = doc.getElementById('status-message')
  const exportBtn = doc.getElementById('export-btn')
  const selectAllBtn = doc.getElementById('select-all-btn')
  const selectNoneBtn = doc.getElementById('select-none-btn')
  const refreshBtn = doc.getElementById('refresh-btn')

  const state = {
    items: [],
    skipped: { incognito: 0, embeddedCredentials: 0, nonWeb: 0, urlTooLong: 0, total: 0 },
    selectedIds: new Set(),
    stripQueryAndFragment: stripCheckbox ? Boolean(stripCheckbox.checked) : true,
    loadError: '',
  }

  function appendNotice(severity, text) {
    noticesEl.appendChild(createElement(doc, 'p', `notice notice--${severity}`, text))
  }

  function renderNotices(summary) {
    noticesEl.replaceChildren()

    if (state.loadError) {
      appendNotice('danger', state.loadError)
      return
    }

    const skippedText = formatSkippedNotice(state.skipped)
    if (skippedText) {
      appendNotice('info', skippedText)
    }

    if (summary.activePathTokenWarningCount > 0) {
      appendNotice(
        'danger',
        `Warning: ${pluralize(summary.activePathTokenWarningCount, 'selected tab')} may contain a token in the URL path. Stripping query and fragment will not remove path tokens.`,
      )
    }

    if (
      !state.stripQueryAndFragment &&
      (summary.activeTokenWarningCount > 0 || summary.activeFragmentWarningCount > 0)
    ) {
      const details = []
      if (summary.activeTokenWarningCount > 0) {
        details.push(`${pluralize(summary.activeTokenWarningCount, 'tab')} with token-like params`)
      }
      if (summary.activeFragmentWarningCount > 0) {
        details.push(`${pluralize(summary.activeFragmentWarningCount, 'tab')} with URL fragments`)
      }
      appendNotice(
        'danger',
        `Warning: ${details.join(' and ')} will be exported with full URLs. Enable query/fragment stripping or uncheck sensitive tabs.`,
      )
    } else if (state.stripQueryAndFragment && summary.strippedSensitiveCount > 0) {
      appendNotice(
        'info',
        `Query strings and fragments will be stripped from ${pluralize(summary.strippedSensitiveCount, 'selected tab')} containing token-like data or #fragments.`,
      )
    }

    if (summary.overLengthCount > 0) {
      appendNotice(
        'warn',
        `${pluralize(summary.overLengthCount, 'selected tab')} exceed 4,096 characters with query/fragment included and will be skipped unless stripping is enabled.`,
      )
    }

    if (summary.duplicateUrlCount > 0) {
      appendNotice(
        'info',
        `${pluralize(summary.duplicateUrlCount, 'selected tab')} share the same exported URL; Dovo deduplicates matching URLs on import.`,
      )
    }

    if (summary.overTabLimitCount > 0) {
      appendNotice(
        'warn',
        `Dovo imports up to ${DOVO_TAB_LIMIT} unique open tabs per file (pinned tabs are prioritized; ${summary.overTabLimitCount} additional unique tabs will be omitted on import).`,
      )
    }

    if (summary.untitledGroupCount > 0) {
      appendNotice(
        'info',
        `${pluralize(summary.untitledGroupCount, 'selected tab')} are in an untitled Chrome group and will import ungrouped in Dovo.`,
      )
    }
  }

  function renderSummary(summary) {
    if (state.items.length === 0) {
      selectionSummary.textContent = 'No eligible regular HTTP(S) tabs found.'
    } else {
      const extras = []
      if (summary.pinnedCount > 0) extras.push(`${summary.pinnedCount} pinned`)
      if (summary.groupedCount > 0) extras.push(`${summary.groupedCount} grouped`)
      const suffix = extras.length > 0 ? ` (${extras.join(', ')})` : ''
      selectionSummary.textContent = `Selected ${summary.selectedCount} of ${summary.totalEligible} eligible tabs${suffix}`
    }

    exportBtn.disabled = Boolean(state.loadError) || summary.exportableCount === 0
    selectAllBtn.disabled =
      state.items.length === 0 || state.selectedIds.size === state.items.length
    selectNoneBtn.disabled = state.selectedIds.size === 0
  }

  function renderTabRow(item) {
    const label = createElement(doc, 'label', 'tab-row')
    label.setAttribute('data-review-id', item.reviewId)

    const checkbox = doc.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.className = 'tab-checkbox'
    checkbox.checked = state.selectedIds.has(item.reviewId)
    checkbox.setAttribute('aria-label', `Select ${item.title}`)
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        state.selectedIds.add(item.reviewId)
      } else {
        state.selectedIds.delete(item.reviewId)
      }
      statusMessageEl.textContent = ''
      render()
    })

    const body = createElement(doc, 'div', 'tab-body')

    const titleRow = createElement(doc, 'div', 'tab-title-row')
    titleRow.appendChild(createElement(doc, 'span', 'tab-title', item.title))

    if (item.pinned) {
      titleRow.appendChild(createElement(doc, 'span', 'badge badge--pinned', 'Pinned'))
    } else if (item.group) {
      const groupBadge = createElement(doc, 'span', 'badge badge--group')
      groupBadge.appendChild(createElement(doc, 'span', `group-dot group-dot--${item.group.color}`))
      const groupText = item.group.title ? item.group.title : 'Untitled group'
      groupBadge.appendChild(createElement(doc, 'span', '', groupText))
      titleRow.appendChild(groupBadge)
    }

    body.appendChild(titleRow)

    const urlEl = createElement(doc, 'div', 'tab-url')
    urlEl.appendChild(createElement(doc, 'span', 'tab-url-base', item.url.strippedUrl))
    if (item.url.strippedSuffix) {
      const suffixClass = state.stripQueryAndFragment
        ? 'tab-url-suffix tab-url-suffix--stripped'
        : 'tab-url-suffix tab-url-suffix--kept'
      urlEl.appendChild(createElement(doc, 'span', suffixClass, item.url.strippedSuffix))
    }
    body.appendChild(urlEl)

    const warnings = describeTabWarnings(item, state.stripQueryAndFragment)
    if (warnings.length > 0) {
      const warningsContainer = createElement(doc, 'div', 'tab-warnings')
      for (const warning of warnings) {
        warningsContainer.appendChild(
          createElement(doc, 'div', `tab-warning tab-warning--${warning.severity}`, warning.text),
        )
      }
      body.appendChild(warningsContainer)
    }

    label.appendChild(checkbox)
    label.appendChild(body)
    return label
  }

  function renderTabs() {
    tabListEl.replaceChildren()

    if (state.loadError) {
      tabListEl.appendChild(
        createElement(doc, 'p', 'empty-state', 'Unable to read open tabs from Chrome.'),
      )
      return
    }

    if (state.items.length === 0) {
      tabListEl.appendChild(
        createElement(
          doc,
          'p',
          'empty-state',
          'Open at least one regular http:// or https:// tab to export.',
        ),
      )
      return
    }

    const windowIds = []
    for (const item of state.items) {
      if (!windowIds.includes(item.windowId)) {
        windowIds.push(item.windowId)
      }
    }
    const showWindowHeaders = windowIds.length > 1
    let lastWindowId = null
    let windowIndex = 0

    for (const item of state.items) {
      if (showWindowHeaders && item.windowId !== lastWindowId) {
        lastWindowId = item.windowId
        windowIndex++
        tabListEl.appendChild(createElement(doc, 'h2', 'window-heading', `Window ${windowIndex}`))
      }
      tabListEl.appendChild(renderTabRow(item))
    }
  }

  function render() {
    const summary = summarizeSelection(state.items, {
      selectedIds: state.selectedIds,
      stripQueryAndFragment: state.stripQueryAndFragment,
    })
    renderSummary(summary)
    renderNotices(summary)
    renderTabs()
    return summary
  }

  async function load() {
    state.loadError = ''
    statusMessageEl.textContent = ''
    try {
      const raw = await queryChromeState(chromeApi)
      const prepared = prepareTabReview(raw)
      state.items = prepared.items
      state.skipped = prepared.skipped
      state.selectedIds = new Set(prepared.items.map((item) => item.reviewId))
    } catch (error) {
      state.items = []
      state.selectedIds = new Set()
      state.skipped = { incognito: 0, embeddedCredentials: 0, nonWeb: 0, urlTooLong: 0, total: 0 }
      state.loadError =
        error instanceof Error && error.message
          ? `Could not read Chrome tabs: ${error.message}`
          : 'Could not read Chrome tabs.'
    }
    return render()
  }

  function exportSelected() {
    const payload = buildChromeTabsExport(state.items, {
      selectedIds: state.selectedIds,
      stripQueryAndFragment: state.stripQueryAndFragment,
      exportedAt: nowIso(),
    })
    if (payload.tabs.length === 0) {
      statusMessageEl.textContent = 'Select at least one exportable tab first.'
      return null
    }
    const jsonText = serializeChromeTabsExport(payload)
    downloadJson(EXPORT_FILENAME, jsonText)
    const modeNote = state.stripQueryAndFragment
      ? 'Query strings and fragments were stripped.'
      : 'Full URLs were exported.'
    statusMessageEl.textContent = `Exported ${pluralize(payload.tabs.length, 'tab')} to ${EXPORT_FILENAME}. ${modeNote}`
    return payload
  }

  stripCheckbox.addEventListener('change', () => {
    state.stripQueryAndFragment = Boolean(stripCheckbox.checked)
    statusMessageEl.textContent = ''
    render()
  })

  selectAllBtn.addEventListener('click', () => {
    state.selectedIds = new Set(state.items.map((item) => item.reviewId))
    statusMessageEl.textContent = ''
    render()
  })

  selectNoneBtn.addEventListener('click', () => {
    state.selectedIds = new Set()
    statusMessageEl.textContent = ''
    render()
  })

  refreshBtn.addEventListener('click', () => {
    void load()
  })

  exportBtn.addEventListener('click', () => {
    exportSelected()
  })

  return {
    state,
    load,
    render,
    exportSelected,
  }
}

if (
  typeof document !== 'undefined' &&
  typeof globalThis.chrome !== 'undefined' &&
  globalThis.chrome?.tabs &&
  document.getElementById('tab-list')
) {
  const controller = createPopupController({
    doc: document,
    chromeApi: globalThis.chrome,
  })
  void controller.load()
}
