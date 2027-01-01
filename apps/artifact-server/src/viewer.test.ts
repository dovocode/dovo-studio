import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vite-plus/test'
import {
  encryptSharedContent,
  encryptSharing,
  newSharingKey,
  sharingReaderKeys,
} from '@dovo/protocol'

const origin = 'https://share.test'
const published = Date.parse('2026-10-29T10:00:00Z')

async function openViewer(page: Page, entry: string, path: string) {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL(entry, import.meta.url))],
    bundle: true,
    conditions: ['development'],
    jsx: 'automatic',
    write: false,
    minify: true,
  })
  page.setDefaultTimeout(4000)
  await page.route(origin + path.split('#')[0], (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await page.goto(origin + path)
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text })
}

it('keeps a failed suggestion and its error across a successful five-second refresh', async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.clock.install()
    const id = randomUUID()
    const key = newSharingKey()
    const vault = {
      contentKey: newSharingKey(),
      signingSeed: newSharingKey(),
      suggestionSecret: newSharingKey(),
      grants: [],
    }
    let version = 0
    await page.route('**/read?*', (route) => {
      version++
      const thread = { kind: 'thread' as const, title: 'Version ' + version, messages: [] }
      return route.fulfill({
        json: {
          id,
          kind: thread.kind,
          version,
          updatedAt: published,
          paused: false,
          box: encryptSharing(sharingReaderKeys(vault), key),
          packet: encryptSharedContent(id, randomUUID(), thread, vault),
        },
      })
    })
    let sends = 0
    await page.route('**/suggestions?*', (route) =>
      route.fulfill({ status: ++sends === 1 ? 429 : 200, json: {} }),
    )
    await openViewer(page, './sharing-viewer.tsx', '/s/' + id + '#key=' + key)
    const prompt = page.getByLabel('Suggested prompt')
    const send = page.getByRole('button', { name: 'Send suggestion' })
    await prompt.fill('Check the latest changes')
    await send.click()
    const error = page.getByRole('alert')
    await error.waitFor()
    await page.clock.fastForward(5000)
    await page.getByRole('heading', { name: 'Version 2' }).waitFor()
    expect(await error.allTextContents()).toEqual(['Too many requests. Please try again later.'])
    expect(await prompt.inputValue()).toBe('Check the latest changes')
    await send.click()
    await page.getByText('Suggestion sent to the owner.').waitFor()
    expect(await error.count()).toBe(0)
    expect(await prompt.inputValue()).toBe('')
  } finally {
    await browser.close()
  }
}, 15000)

it('resets the copy feedback when the owner creates another link', async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ permissions: ['clipboard-write'] })
    const id = randomUUID()
    const publication = {
      id,
      title: 'Demo',
      revision: 1,
      format: 'html',
      createdAt: new Date(published).toISOString(),
    }
    let links = 0
    await page.route('**/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/v1/me')
        return route.fulfill({
          json: {
            user: { id: 'one', name: 'Owner' },
            audience: origin,
            expiresAt: published + 60000,
          },
        })
      if (path.endsWith('/links'))
        return route.fulfill({ json: { url: origin + '/link/' + ++links } })
      if (path.endsWith('/access')) return route.fulfill({ json: { invites: [], links: [] } })
      if (path.endsWith('/feed')) return route.fulfill({ status: 503 })
      return route.fulfill({ json: { publication, owner: true, content: 'Demo' } })
    })
    await openViewer(page, './viewer.tsx', '/manage/' + id)
    const create = page.getByRole('button', { name: 'Create anyone-with-link access' })
    await create.click()
    const copied = page.getByText('Copied', { exact: true })
    await page.getByRole('button', { name: 'Copy shareable artifact link' }).click()
    await copied.waitFor()
    await create.click()
    const link = page.getByLabel('Shareable artifact link', { exact: true })
    await expect.poll(() => link.inputValue()).toBe(origin + '/link/2')
    expect(await copied.count()).toBe(0)
  } finally {
    await browser.close()
  }
}, 15000)
