import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

// Use a fresh Chrome for Testing profile, with all fixture URLs served in-process.
export async function exportFixtureTabs() {
  const path = fileURLToPath(new URL('../tools/chrome-tab-export/', import.meta.url))
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    chromiumSandbox: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging'],
    viewport: { width: 440, height: 560 },
    acceptDownloads: true,
  })
  try {
    context.setDefaultTimeout(7500)
    const session = await context.browser().newBrowserCDPSession()
    const { id } = await session.send('Extensions.loadUnpacked', { path })
    await context.route('https://migration.test/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Demo</title>' }),
    )
    for (const url of ['pin?omit=example#part', 'group', 'skip']) {
      const page = await context.newPage()
      await page.goto('https://migration.test/' + url)
    }
    const popup = await context.newPage()
    await popup.goto('chrome-extension://' + id + '/popup.html')
    await popup.evaluate(async () => {
      const tabs = await chrome.tabs.query({})
      const tabId = (path) =>
        tabs.find((tab) => tab.url?.startsWith('https://migration.test/' + path)).id
      await chrome.tabs.update(tabId('pin'), { pinned: true })
      const groupId = await chrome.tabs.group({ tabIds: [tabId('group')] })
      await chrome.tabGroups.update(groupId, { title: 'Release checks', color: 'green' })
    })
    await popup.getByRole('button', { name: 'Refresh' }).click()
    await popup.getByText('Release checks', { exact: false }).first().waitFor()
    await popup.locator('#tab-list input[type=checkbox]').last().uncheck()
    const downloaded = popup.waitForEvent('download')
    await popup.getByRole('button', { name: 'Export JSON' }).click()
    const download = await downloaded
    const buffer = await readFile(await download.path())
    assert.doesNotMatch(buffer.toString(), /omit=example|#part|migration\.test\/skip/)
    const { tabs } = JSON.parse(buffer.toString())
    assert.equal(tabs.length, 2)
    assert.equal(tabs.find((tab) => tab.url.endsWith('/pin'))?.pinned, true)
    assert.ok(tabs.some((tab) => tab.url.endsWith('/group')))
    return { name: download.suggestedFilename(), mimeType: 'application/json', buffer }
  } finally {
    await context.close()
  }
}

if (import.meta.main) {
  const { name, buffer } = await exportFixtureTabs()
  console.log('Chrome exported one pinned tab and a group to', name, buffer.length, 'bytes.')
}
