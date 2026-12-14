import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build as esbuild } from 'esbuild'

import {
  EXPORT_FILENAME,
  MAX_URL_LENGTH,
  analyzeTabUrl,
  buildChromeTabsExport,
  describeTabWarnings,
  prepareTabReview,
  serializeChromeTabsExport,
  summarizeSelection,
} from './exporter.js'
import { createPopupController } from './popup.js'

const EXTENSION_DIR = fileURLToPath(new URL('.', import.meta.url))
const REPO_ROOT = resolve(EXTENSION_DIR, '../..')
const FIXTURE_PATH = resolve(EXTENSION_DIR, 'fixtures/chrome-tabs-fixture.json')
const FIXED_EXPORTED_AT = '2026-12-14T08:00:00.000Z'

let cachedMigrationParser = null

async function loadDovoMigrationParser() {
  if (cachedMigrationParser) return cachedMigrationParser
  const entry = resolve(REPO_ROOT, 'packages/extension-tasks/src/browser/browser-migration.ts')
  const result = await esbuild({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    conditions: ['development', 'import', 'default'],
    banner: {
      js: `import { createRequire as __dovoCreateRequire } from 'node:module'; const require = __dovoCreateRequire(${JSON.stringify(pathToFileURL(entry).href)});`,
    },
  })
  const code = result.outputFiles[0].text
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`
  cachedMigrationParser = await import(moduleUrl)
  return cachedMigrationParser
}

async function loadFixture() {
  return JSON.parse(await readFile(FIXTURE_PATH, 'utf8'))
}

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase()
    this.className = ''
    this.attributes = new Map()
    this.children = []
    this.listeners = new Map()
    this.parentNode = null
    this._textContent = ''
    this.type = ''
    this.checked = false
    this.disabled = false
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent
    return this.children.map((child) => child.textContent).join('')
  }

  set textContent(value) {
    this._textContent = String(value ?? '')
    this.children = []
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value))
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null
  }

  appendChild(child) {
    child.parentNode = this
    this.children.push(child)
    return child
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null
    this.children = []
    for (const node of nodes) this.appendChild(node)
  }

  remove() {
    if (!this.parentNode) return
    const idx = this.parentNode.children.indexOf(this)
    if (idx >= 0) this.parentNode.children.splice(idx, 1)
    this.parentNode = null
  }

  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }

  dispatch(type) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ target: this, currentTarget: this })
    }
  }

  click() {
    if (this.disabled) return
    this.dispatch('click')
  }

  findAll(predicate, results = []) {
    if (predicate(this)) results.push(this)
    for (const child of this.children) child.findAll(predicate, results)
    return results
  }
}

function createFakePopupDocument() {
  const byId = new Map()
  const make = (id, tag, extras = {}) => {
    const el = new FakeElement(tag)
    el.setAttribute('id', id)
    Object.assign(el, extras)
    byId.set(id, el)
    return el
  }

  make('strip-query-fragment', 'input', { type: 'checkbox', checked: true })
  make('selection-summary', 'p')
  make('notices', 'section')
  make('tab-list', 'div')
  make('status-message', 'p')
  make('export-btn', 'button', { disabled: true })
  make('select-all-btn', 'button')
  make('select-none-btn', 'button')
  make('refresh-btn', 'button')

  const body = new FakeElement('body')

  return {
    body,
    createElement: (tag) => new FakeElement(tag),
    getElementById: (id) => byId.get(id) ?? null,
  }
}

void describe('MV3 manifest and static security boundaries', () => {
  void it('declares minimal permissions (tabs and tabGroups only), no incognito, no host access, and strict CSP', async () => {
    const manifest = JSON.parse(await readFile(resolve(EXTENSION_DIR, 'manifest.json'), 'utf8'))

    assert.equal(manifest.manifest_version, 3)
    assert.deepEqual(
      [...manifest.permissions].sort((a, b) => a.localeCompare(b)),
      ['tabGroups', 'tabs'],
    )
    assert.equal(manifest.incognito, 'not_allowed')
    assert.equal(manifest.host_permissions, undefined)
    assert.equal(manifest.optional_permissions, undefined)
    assert.equal(manifest.optional_host_permissions, undefined)
    assert.equal(manifest.content_scripts, undefined)
    assert.equal(manifest.background, undefined)
    assert.equal(manifest.web_accessible_resources, undefined)
    assert.equal(manifest.action?.default_popup, 'popup.html')

    const csp = manifest.content_security_policy?.extension_pages ?? ''
    assert.match(csp, /default-src 'none'/)
    assert.match(csp, /script-src 'self'/)
    assert.match(csp, /style-src 'self'/)
    assert.match(csp, /connect-src 'none'/)
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https?:/)
  })

  void it('uses safe DOM only and has no remote access, shell execution, or private Chrome APIs', async () => {
    const files = ['popup.html', 'popup.js', 'exporter.js', 'popup.css']
    const contents = await Promise.all(
      files.map(async (name) => [name, await readFile(resolve(EXTENSION_DIR, name), 'utf8')]),
    )

    const forbiddenPatterns = [
      /\binnerHTML\b/,
      /\bouterHTML\b/,
      /\binsertAdjacentHTML\b/,
      /\bdocument\.write\b/,
      /\beval\s*\(/,
      /\bnew\s+Function\b/,
      /\bfetch\s*\(/,
      /\bXMLHttpRequest\b/,
      /\bWebSocket\b/,
      /\bEventSource\b/,
      /\bsendBeacon\b/,
      /\bchrome\.(?:cookies|history|bookmarks|storage|scripting|downloads|passwords|identity|webRequest|debugger|sessions)\b/,
      /\bchild_process\b/,
      /\bon(?:click|change|load|error|input|submit)\s*=/i,
    ]

    for (const [name, source] of contents) {
      for (const pattern of forbiddenPatterns) {
        assert.doesNotMatch(source, pattern, `${name} must not match ${pattern}`)
      }
    }

    const html = contents.find(([name]) => name === 'popup.html')[1]
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc="popup\.js")/i)
    assert.doesNotMatch(html, /<style\b/i)
  })
})

void describe('URL analysis, filtering, and token/fragment warnings', () => {
  void it('accepts regular HTTP(S) URLs including LAN/Tailscale HTTP without upgrading to HTTPS', () => {
    const lan = analyzeTabUrl('http://100.64.0.10:3000/health?verbose=1#metrics')
    assert.equal(lan.ok, true)
    assert.equal(lan.protocol, 'http:')
    assert.equal(lan.strippedUrl, 'http://100.64.0.10:3000/health')
    assert.equal(lan.strippedSuffix, '?verbose=1#metrics')
    assert.equal(lan.hasQuery, true)
    assert.equal(lan.hasFragment, true)
  })

  void it('skips embedded credentials and non-web URLs', () => {
    assert.deepEqual(analyzeTabUrl('https://alice:secret@internal.example.test/'), {
      ok: false,
      reason: 'embedded-credentials',
    })
    assert.deepEqual(analyzeTabUrl('https://token-only@internal.example.test/'), {
      ok: false,
      reason: 'embedded-credentials',
    })
    assert.deepEqual(analyzeTabUrl('https://:pass-only@internal.example.test/'), {
      ok: false,
      reason: 'embedded-credentials',
    })

    for (const nonWeb of [
      '',
      'chrome://settings',
      'chrome-extension://abcdef/popup.html',
      'file:///tmp/demo.html',
      'about:blank',
      'javascript:alert(1)',
      'data:text/html,hi',
      'ftp://files.example.test/archive.zip',
      'not a url',
    ]) {
      assert.deepEqual(analyzeTabUrl(nonWeb), { ok: false, reason: 'non-web' }, nonWeb)
    }
  })

  void it('detects tokens in query strings, fragments, and URL paths', () => {
    const queryTok = analyzeTabUrl('https://api.example.test/run?api_key=demo_123&page=2')
    assert.equal(queryTok.ok, true)
    assert.equal(queryTok.hasQueryOrFragmentToken, true)
    assert.deepEqual(queryTok.queryTokenParams, ['api_key'])
    assert.equal(queryTok.hasPathToken, false)

    const fragTok = analyzeTabUrl('https://app.example.test/cb#access_token=demo_tok&state=xyz')
    assert.equal(fragTok.ok, true)
    assert.equal(fragTok.hasFragment, true)
    assert.equal(fragTok.hasQueryOrFragmentToken, true)
    assert.deepEqual(fragTok.fragmentTokenParams, ['access_token'])

    const jwtInPath = analyzeTabUrl(
      'https://app.example.test/verify/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkZW1vIn0.demo_sig',
    )
    assert.equal(jwtInPath.ok, true)
    assert.equal(jwtInPath.hasPathToken, true)

    const magicPath = analyzeTabUrl(
      'https://auth.example.test/magic-link/AbCdEf1234567890XyZwVu987654',
    )
    assert.equal(magicPath.ok, true)
    assert.equal(magicPath.hasPathToken, true)

    const strippedWarnings = describeTabWarnings({ url: magicPath }, true)
    assert.equal(
      strippedWarnings.some((w) => w.severity === 'danger' && /will not remove/i.test(w.text)),
      true,
    )
  })

  void it('handles URLs exceeding 4,096 characters safely across strip modes', () => {
    const longBase = `https://example.test/${'a'.repeat(MAX_URL_LENGTH)}`
    assert.deepEqual(analyzeTabUrl(longBase), { ok: false, reason: 'url-too-long' })

    const longQuery = `https://example.test/report?blob=${'b'.repeat(MAX_URL_LENGTH)}`
    const analysis = analyzeTabUrl(longQuery)
    assert.equal(analysis.ok, true)
    assert.equal(analysis.fullUrlTooLong, true)
    assert.equal(analysis.strippedUrl, 'https://example.test/report')

    const { items } = prepareTabReview({
      tabs: [{ id: 1, windowId: 1, index: 0, title: 'Long Query', url: longQuery }],
    })
    const strippedExport = buildChromeTabsExport(items, {
      stripQueryAndFragment: true,
      exportedAt: FIXED_EXPORTED_AT,
    })
    assert.equal(strippedExport.tabs.length, 1)
    assert.equal(strippedExport.tabs[0].url, 'https://example.test/report')

    const unstrippedExport = buildChromeTabsExport(items, {
      stripQueryAndFragment: false,
      exportedAt: FIXED_EXPORTED_AT,
    })
    assert.equal(unstrippedExport.tabs.length, 0)
  })

  void it('falls back to pendingUrl, hostname title, strips groups from pinned tabs, and reports >100 tab cap', async () => {
    const { items } = prepareTabReview({
      tabGroups: [{ id: 5, title: 'IgnoredOnPinned', color: 'blue' }],
      tabs: [
        {
          id: 1,
          windowId: 1,
          index: 0,
          pinned: true,
          groupId: 5,
          title: '   ',
          url: '',
          pendingUrl: 'http://localhost:5173/dashboard?tab=1',
        },
      ],
    })
    assert.equal(items.length, 1)
    assert.equal(items[0].title, 'localhost')
    assert.equal(items[0].pinned, true)
    assert.equal(items[0].group, null)

    const exported = buildChromeTabsExport(items, {
      stripQueryAndFragment: true,
      exportedAt: FIXED_EXPORTED_AT,
    })
    assert.deepEqual(exported.tabGroups, [])
    assert.deepEqual(exported.tabs, [
      {
        url: 'http://localhost:5173/dashboard',
        title: 'localhost',
        pinned: true,
        homeUrl: 'http://localhost:5173/dashboard',
      },
    ])

    const manyTabs = Array.from({ length: 103 }, (_, i) => ({
      id: i + 1,
      windowId: 1,
      index: i,
      pinned: i === 102,
      title: `Tab ${i}`,
      url: `https://bulk.example.test/page/${i}`,
    }))
    const preparedMany = prepareTabReview({ tabs: manyTabs })
    const manySummary = summarizeSelection(preparedMany.items, { stripQueryAndFragment: true })
    assert.equal(manySummary.overTabLimitCount, 3)

    const { parseMigrationFile } = await loadDovoMigrationParser()
    const importedMany = parseMigrationFile({
      name: EXPORT_FILENAME,
      text: serializeChromeTabsExport(
        buildChromeTabsExport(preparedMany.items, {
          stripQueryAndFragment: true,
          exportedAt: FIXED_EXPORTED_AT,
        }),
      ),
    })
    assert.equal(importedMany.tabs.length, 100)
    assert.equal(importedMany.tabs[0].pinned, true)
    assert.equal(importedMany.tabs[0].url, 'https://bulk.example.test/page/102')
  })
})

void describe('Fixture verification and Dovo browser-migration.ts integration', () => {
  void it('filters fixture tabs, strips query+fragment by default, and round-trips through parseMigrationFile', async () => {
    const fixture = await loadFixture()
    const { items, skipped } = prepareTabReview(fixture)

    assert.equal(items.length, 7)
    assert.deepEqual(skipped, {
      incognito: 1,
      embeddedCredentials: 1,
      nonWeb: 4,
      urlTooLong: 0,
      total: 6,
    })

    // None of the skipped sensitive/private/non-web tabs appear in review items.
    const reviewUrls = items.map((item) => item.url.fullUrl)
    assert.equal(
      reviewUrls.some((url) =>
        /alice:demo-pass|private\.example\.test|chrome:\/\/|file:\/\//.test(url),
      ),
      false,
    )

    const summaryDefault = summarizeSelection(items, { stripQueryAndFragment: true })
    assert.equal(summaryDefault.selectedCount, 7)
    assert.equal(summaryDefault.pinnedCount, 1)
    assert.equal(summaryDefault.groupedCount, 4)
    assert.equal(summaryDefault.untitledGroupCount, 1)
    assert.equal(summaryDefault.duplicateUrlCount, 1)
    assert.equal(summaryDefault.strippedSensitiveCount, 5)
    assert.equal(summaryDefault.activePathTokenWarningCount, 1)
    assert.equal(summaryDefault.activeTokenWarningCount, 0)
    assert.equal(summaryDefault.activeFragmentWarningCount, 0)

    const payload = buildChromeTabsExport(items, {
      stripQueryAndFragment: true,
      exportedAt: FIXED_EXPORTED_AT,
    })
    const serialized = serializeChromeTabsExport(payload)

    // Stripped query tokens and fragments do not appear in default export.
    assert.doesNotMatch(serialized, /demo_tok_01|demo_id_02|#unread|#metrics|#getting-started/)
    // Untitled Chrome group (id 14) is omitted cleanly from tabGroups.
    assert.deepEqual(
      payload.tabGroups.map((g) => g.id),
      [11, 12, 13],
    )

    // Feed serialized JSON directly into Dovo's actual Chrome tabs JSON parser.
    const { parseMigrationFile } = await loadDovoMigrationParser()
    const parsed = parseMigrationFile({ name: EXPORT_FILENAME, text: serialized })

    assert.deepEqual(parsed.sources, ['chrome-tabs-json'])
    assert.deepEqual(parsed.skipped, { bookmarks: 0, history: 0, tabs: 0 })
    assert.deepEqual(parsed.warnings, [])
    assert.deepEqual(parsed.tabs, [
      {
        url: 'https://mail.example.test/inbox',
        title: 'Mail Inbox',
        pinned: true,
        homeUrl: 'https://mail.example.test/inbox',
      },
      {
        url: 'https://linear.example.test/issue/42',
        title: 'Issue 42 <img src=x onerror=alert(1)>',
        groupName: 'Sprint',
        groupColor: 'orange',
      },
      {
        url: 'https://app.example.test/callback',
        title: 'OAuth Callback',
        groupName: 'Design',
        groupColor: 'purple',
      },
      {
        url: 'https://auth.example.test/magic-link/AbCdEf1234567890XyZwVu987654',
        title: 'Magic Link Review',
        groupName: 'Sprint',
        groupColor: 'orange',
      },
      {
        url: 'http://100.64.0.10:3000/health',
        title: 'Tailscale Health',
        groupName: 'LAN Infra',
        groupColor: 'blue',
      },
      {
        url: 'http://dev.lan:8080/docs',
        title: 'LAN Docs',
      },
    ])
  })

  void it('preserves query+fragment when user disables stripping and warns on tokens/fragments', async () => {
    const fixture = await loadFixture()
    const { items } = prepareTabReview(fixture)
    const summaryFull = summarizeSelection(items, { stripQueryAndFragment: false })

    assert.equal(summaryFull.activeTokenWarningCount, 2)
    assert.equal(summaryFull.activeFragmentWarningCount, 4)
    assert.equal(summaryFull.duplicateUrlCount, 0)

    const selectedSubset = new Set(['tab-101', 'tab-201'])
    const payload = buildChromeTabsExport(items, {
      selectedIds: selectedSubset,
      stripQueryAndFragment: false,
      exportedAt: FIXED_EXPORTED_AT,
    })

    const { parseMigrationFile } = await loadDovoMigrationParser()
    const parsed = parseMigrationFile({
      name: EXPORT_FILENAME,
      text: serializeChromeTabsExport(payload),
    })

    assert.deepEqual(parsed.sources, ['chrome-tabs-json'])
    assert.deepEqual(parsed.tabs, [
      {
        url: 'https://mail.example.test/inbox?folder=priority#unread',
        title: 'Mail Inbox',
        pinned: true,
        homeUrl: 'https://mail.example.test/inbox?folder=priority#unread',
      },
      {
        url: 'http://100.64.0.10:3000/health?verbose=1#metrics',
        title: 'Tailscale Health',
        groupName: 'LAN Infra',
        groupColor: 'blue',
      },
    ])
  })
})

void describe('Popup controller safe-DOM review and export flow', () => {
  void it('renders complete URLs safely, honors selection and strip toggle, and downloads valid Dovo JSON', async () => {
    const fixture = await loadFixture()
    const doc = createFakePopupDocument()
    const downloads = []

    const controller = createPopupController({
      doc,
      chromeApi: {
        tabs: { query: async () => fixture.tabs },
        tabGroups: { query: async () => fixture.tabGroups },
      },
      downloadJson: (filename, jsonText) => {
        downloads.push({ filename, jsonText })
      },
      nowIso: () => FIXED_EXPORTED_AT,
    })

    await controller.load()

    const stripToggle = doc.getElementById('strip-query-fragment')
    const tabList = doc.getElementById('tab-list')
    const notices = doc.getElementById('notices')
    const exportBtn = doc.getElementById('export-btn')

    assert.equal(stripToggle.checked, true)
    assert.equal(exportBtn.disabled, false)

    // Complete URL is rendered in DOM (base + suffix) and XSS title is plain textContent.
    const tabRows = tabList.findAll((el) => el.className === 'tab-row')
    assert.equal(tabRows.length, 7)

    const issueRow = tabRows.find((row) => row.getAttribute('data-review-id') === 'tab-102')
    assert.ok(issueRow)
    const issueTitle = issueRow.findAll((el) => el.className === 'tab-title')[0]
    assert.equal(issueTitle.textContent, 'Issue 42 <img src=x onerror=alert(1)>')
    assert.equal(issueTitle.children.length, 0)

    const issueUrl = issueRow.findAll((el) => el.className === 'tab-url')[0]
    assert.equal(
      issueUrl.textContent,
      'https://linear.example.test/issue/42?access_token=demo_tok_01&view=detail',
    )

    // Uncheck the magic-link path token tab (tab-104) before exporting.
    const magicRow = tabRows.find((row) => row.getAttribute('data-review-id') === 'tab-104')
    const magicCheckbox = magicRow.findAll((el) => el.tagName === 'INPUT')[0]
    magicCheckbox.checked = false
    magicCheckbox.dispatch('change')

    // Path token danger notice clears once that tab is unchecked.
    assert.equal(notices.textContent.includes('may contain a token in the URL path'), false)

    // Export with default stripping enabled.
    exportBtn.click()
    assert.equal(downloads.length, 1)
    assert.equal(downloads[0].filename, EXPORT_FILENAME)

    const { parseMigrationFile } = await loadDovoMigrationParser()
    const importedDefault = parseMigrationFile({
      name: downloads[0].filename,
      text: downloads[0].jsonText,
    })
    assert.equal(
      importedDefault.tabs.some((tab) => tab.url.includes('magic-link')),
      false,
    )
    assert.equal(importedDefault.tabs.length, 5)

    // Uncheck stripping -> warning notice appears and full URLs are exported.
    stripToggle.checked = false
    stripToggle.dispatch('change')
    assert.match(notices.textContent, /will be exported with full URLs/i)

    exportBtn.click()
    assert.equal(downloads.length, 2)
    const importedFull = parseMigrationFile({
      name: downloads[1].filename,
      text: downloads[1].jsonText,
    })
    assert.equal(
      importedFull.tabs.some((tab) => tab.url.includes('access_token=demo_tok_01')),
      true,
    )

    // Select none disables export; select all re-enables it.
    const selectNoneBtn = doc.getElementById('select-none-btn')
    const selectAllBtn = doc.getElementById('select-all-btn')
    selectNoneBtn.click()
    assert.equal(exportBtn.disabled, true)
    selectAllBtn.click()
    assert.equal(exportBtn.disabled, false)
  })

  void it('shows a clear error notice and disables export if chrome.tabs.query fails', async () => {
    const doc = createFakePopupDocument()
    const controller = createPopupController({
      doc,
      chromeApi: {
        tabs: {
          query: async () => {
            throw new Error('Permission denied')
          },
        },
      },
      downloadJson: () => {},
    })

    await controller.load()
    assert.equal(doc.getElementById('export-btn').disabled, true)
    assert.match(
      doc.getElementById('notices').textContent,
      /Could not read Chrome tabs: Permission denied/,
    )
  })
})
