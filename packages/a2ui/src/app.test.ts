import { build } from 'esbuild'
import { chromium } from 'playwright'
import { expect, it } from 'vite-plus/test'
import { A2UI_CATALOG_ID } from '@dovo/protocol/a2ui'
import { mcpAppDownloads } from '@dovo/protocol'

it('keeps form errors in the dialog and sends only visible table rows for host approval', async () => {
  const table = {
    component: 'DataTable',
    columns: [{ key: 'name', label: 'Name' }],
    searchable: true,
  }
  const components = [
    { id: 'root', component: 'Column', children: ['modal', 'empty', 'files'] },
    { id: 'modal', component: 'Modal', trigger: 'open', content: 'form' },
    { id: 'open', component: 'Button', label: 'Edit' },
    { id: 'form', component: 'Column', children: ['title', 'save'] },
    {
      id: 'title',
      component: 'TextField',
      label: 'Title',
      required: true,
      value: { '@path': '/title' },
    },
    { id: 'save', component: 'Button', label: 'Save', action: { event: { name: 'save' } } },
    { ...table, id: 'empty', label: 'Empty', rows: [] },
    {
      ...table,
      id: 'files',
      label: 'Files',
      rows: [
        { id: 'a', cells: { name: 'Alpha' } },
        { id: 'b', cells: { name: 'Beta' } },
      ],
    },
  ]
  const state = {
    revision: 1,
    draftVersion: 0,
    values: {},
    submitted: false,
    messages: [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'test',
          catalogId: A2UI_CATALOG_ID,
          components,
          dataModel: { title: '' },
        },
      },
    ],
  }
  const bundle = await build({
    entryPoints: [new URL('./app.tsx', import.meta.url).pathname],
    bundle: true,
    write: false,
    conditions: ['development'],
    plugins: [
      {
        name: 'test-mcp-host',
        setup(builder) {
          builder.onLoad({ filter: /mcp-apps\/app-sdk\.ts$/ }, () => ({
            contents: `export class App {
            setNotificationHandler() {}
            getHostContext() {}
            async connect() { this.ontoolresult({ structuredContent: ${JSON.stringify(state)} }) }
            async downloadFile(params) { window.requested = params; return { isError: true } }
          }`,
          }))
        },
      },
    ],
  })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(3000)
    await page.setContent('<div id="root"></div>')
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await page.getByText('No rows available.').waitFor()
    const files = page.getByRole('region', { name: 'Files' })
    await files.getByRole('searchbox').fill('missing')
    await files.getByText('No rows match this filter.').waitFor()
    await files.getByRole('searchbox').fill('Beta')
    await files.getByText('Export CSV').click()
    await page.getByText('Download declined.').waitFor()
    const request = await page.evaluate(() => Reflect.get(window, 'requested'))
    expect(await mcpAppDownloads(request, async () => undefined)).toEqual([
      { name: 'files.csv', mime: 'text/csv', text: 'Name\nBeta' },
    ])
    await page.getByText('Edit', { exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Save', { exact: true }).click()
    await dialog.locator('[role="alert"]:focus').waitFor()
    expect(await dialog.getByRole('alert').textContent()).toContain('Title')
    expect(await page.locator('[role="alert"]').count()).toBe(1)
    await dialog.getByText('Close', { exact: true }).click()
    await page.locator('button[aria-haspopup="dialog"]:focus').waitFor()
  } finally {
    await browser.close()
  }
}, 15000)
