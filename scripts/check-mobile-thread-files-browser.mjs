import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const sharp = createRequire(new URL('../packages/runtime/package.json', import.meta.url))('sharp')
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { chromium, bundleBrowser } from './browser/harness.mjs'
import { startRuntime } from '../packages/runtime/dist/index.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const mobile = root + 'apps/mobile/src/'
const stubs = [
  {
    path: 'react-native',
    contents: `export const useWindowDimensions=()=>({width:window.innerWidth||390,height:window.innerHeight||844,scale:2,fontScale:1});export const TextInput=({value,onChangeText,accessibilityLabel})=><input aria-label={accessibilityLabel} value={value} onChange={event=>onChangeText(event.target.value)}/>;export const View=({children,style,accessibilityLabel})=><div aria-label={accessibilityLabel} style={Object.assign({},...[].concat(style??{}))}>{children}</div>;export const ScrollView=View;export const Image=({source,accessibilityLabel})=><img alt={accessibilityLabel} src={source.uri}/>;export const Pressable=({children,onPress,disabled,accessibilityLabel})=><button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>{children}</button>;export const SectionList=({sections,renderItem})=><div>{sections.flatMap(section=>section.data.map(item=><div key={item.node.path}>{renderItem({item})}</div>))}</div>;export const Alert={alert:(_title,_body,actions)=>window.confirmDiscard=()=>actions.find(action=>action.text==='Discard').onPress()};`,
  },
  {
    path: '../../ui/layout/sheet',
    importer: mobile,
    contents: `export const Sheet=({title,children,onClose})=><section role="dialog" aria-label={title}><button onClick={onClose}>Close</button>{children}</section>;`,
  },
  {
    path: '../../runtime/connection/provider',
    importer: mobile,
    contents: `export const useRuntime=()=>window.runtime;`,
  },
  {
    path: '../../ui/theme',
    importer: mobile,
    contents: `export const useTheme=()=>({colors:{},styles:{}});`,
  },
  {
    path: '../theme',
    importer: mobile + 'ui/content',
    contents: `export const useTheme=()=>({colors:{},styles:{}});`,
  },
  {
    path: '../controls/icon',
    importer: mobile + 'ui/content',
    contents: `export const Icon=()=>null;`,
  },
  { path: '../../ui/controls/icon', importer: mobile, contents: 'export const Icon=()=>null;' },
  {
    path: '../../ui/content/text',
    importer: mobile,
    contents: `export const Text=({children,accessibilityRole,style})=><span role={accessibilityRole} style={Object.assign({},...[].concat(style??{}))}>{children}</span>;`,
  },
  {
    path: './text',
    importer: mobile + 'ui/content',
    contents: `export const Text=({children})=><span>{children}</span>;`,
  },
  {
    path: '../../ui/content/code-block',
    importer: mobile,
    contents: `export const CodeBlock=({content})=><pre>{content}</pre>;`,
  },
  {
    path: '../../ui/content/markdown',
    importer: mobile + 'tasks/files/',
    contents:
      'export const Markdown=({text})=><pre aria-label="Formatted file preview">{text}</pre>;',
  },
  {
    path: '../../ui/content/syntax-highlighter',
    importer: mobile,
    contents: `export const fileLanguage=()=> 'text';`,
  },
  {
    path: '../../ui/controls/action',
    importer: mobile,
    contents: `export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;`,
  },
  {
    // TaskFiles renders the real DraftStorageNotice; keep its native Action on the same boundary.
    path: '../controls/action',
    importer: mobile + 'ui/content',
    contents: `export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;`,
  },
  {
    path: '../../ui/controls/choice',
    importer: mobile,
    contents: `export const Choice=({label,value,onChange,items,disabled})=><select aria-label={label} value={value} disabled={disabled} onChange={event=>onChange(event.target.value)}>{items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select>;`,
  },
  {
    path: '../../ui/controls/field',
    importer: mobile,
    contents: `export const SearchField=({label,value,onChangeText})=><input aria-label={label} value={value} onChange={event=>onChangeText(event.target.value)}/>;export const Field=({label,value,onChangeText,editable})=><textarea aria-label={label} value={value} disabled={!editable} onChange={event=>onChangeText(event.target.value)}/>;`,
  },
]
const built = await bundleBrowser(
  {
    stdin: {
      contents: `import {useState} from 'react';import {createRoot} from 'react-dom/client';import {decode} from '@dovo/protocol';import {Effect} from 'effect';import {TaskFiles} from '${mobile}tasks/files/task-files';window.runtime={...window.runtime,call:async(path,input,schema,signal)=>{const response=await fetch(window.runtime.connection.address+path,{method:'POST',signal,headers:{Authorization:'Bearer '+window.runtime.connection.token,'Content-Type':'application/json'},body:JSON.stringify(input)});const result=await response.json();if(!response.ok)throw new Error(result.error??JSON.stringify(result));return decode(schema,result)}};window.runtime.readEffect=(...args)=>Effect.tryPromise({try:signal=>window.runtime.call(...args,signal),catch:error=>error});function App(){const[draft,setDraft]=useState(null),[open,setOpen]=useState(true),[,update]=useState(0);window.toggleFiles=()=>setOpen(value=>!value);window.setConnected=connected=>{window.runtime={...window.runtime,connected};update(value=>value+1)};return open&&<TaskFiles task={window.task} draft={draft} onDraftChange={setDraft}/>};createRoot(document.getElementById('app')).render(<App/>);`,
      loader: 'tsx',
      resolveDir: root + 'packages/studio-ui',
    },
    nodePaths: [root + 'packages/studio-ui/node_modules'],
    alias: {
      react: root + 'packages/studio-ui/node_modules/react',
      'react-dom': root + 'packages/studio-ui/node_modules/react-dom',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
  },
  stubs,
)
const directory = await mkdtemp(join(tmpdir(), 'dovo-thread-files-'))
const linked = await mkdtemp(join(tmpdir(), 'dovo-thread-linked-'))
const token = 'mobile-thread-files-owner-at-least-32-characters'
const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
const ui = createServer((_request, response) => {
  response.setHeader('Content-Type', 'text/html')
  response.end('<div id="app"></div>')
})
ui.listen(0, '127.0.0.1')
await once(ui, 'listening')
const browser = await chromium.launch({ headless: true })
try {
  await mkdir(join(directory, 'src'))
  await writeFile(join(directory, 'src', 'hello.ts'), 'export const hello = 1\n')
  await writeFile(join(directory, 'empty.txt'), '')
  await writeFile(join(directory, 'data.csv'), 'Name,Value\nFirst table cell,42\n')
  await writeFile(
    join(directory, 'report.ipynb'),
    JSON.stringify({
      nbformat: 4,
      cells: [
        {
          cell_type: 'code',
          source: 'render()',
          outputs: [{ data: { 'text/markdown': '**Notebook result**' } }],
        },
      ],
    }),
  )
  const longPrefix = 'x'.repeat(128 * 1024 - 1)
  await writeFile(join(directory, 'long.txt'), longPrefix + '😃 tail of one long line')
  await writeFile(
    join(directory, 'book.rtf'),
    String.raw`{\rtf1\b First page\b0\page Next chapter}`,
  )
  await writeFile(join(linked, 'linked.txt'), 'linked contents\n')
  await writeFile(
    join(directory, 'pixel.png'),
    await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } })
      .png()
      .toBuffer(),
  )
  const s = runtime.services
  s.store.update((workspace) => ({
    ...workspace,
    repositories: [
      ...workspace.repositories,
      { id: 'folder', name: 'Thread project', path: directory, kind: 'folder', branch: '' },
      { id: 'linked', name: 'Linked project', path: linked, kind: 'folder', branch: '' },
    ],
  }))
  const task = s.tasks.create({
    title: 'Files',
    repositoryId: 'folder',
    agentId: '',
    objective: '',
  })
  s.store.updateTask(task.id, (task) => ({
    ...task,
    linkedCheckouts: [
      { id: 'link', repositoryId: 'linked', execution: 'main', access: 'read-only' },
    ],
  }))
  const address = ui.address()
  assert.ok(address && typeof address !== 'string')
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors = []
  const listRequests = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/tasks/files/directory'))
      listRequests.push(request.postDataJSON())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${address.port}`)
  await page.evaluate(
    ({ task, port, token }) => {
      window.task = task
      window.runtime = {
        connected: true,
        snapshot: {
          projectFilePagingSupported: true,
          projectRtfPreviewSupported: true,
          workspace: { repositories: [] },
        },
        connection: { address: `http://127.0.0.1:${port}`, token },
      }
    },
    { task: s.store.task(task.id), port: runtime.port, token },
  )
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.getByRole('button', { name: 'empty.txt', exact: true }).waitFor()
  const browse = page.getByRole('button', { name: 'Browse files', exact: true })
  await page.getByRole('button', { name: 'long.txt', exact: true }).click()
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await page.getByText('😃 tail of one long line', { exact: true }).waitFor()
  await page.evaluate(() => window.setConnected(false))
  const previous = page.getByRole('button', { name: 'Previous page', exact: true })
  assert.equal(await previous.isDisabled(), true)
  await page.evaluate(() => window.setConnected(true))
  await previous.click()
  assert.equal(await page.locator('pre').textContent(), longPrefix)
  await browse.click()
  await page.getByRole('button', { name: 'book.rtf', exact: true }).click()
  const firstPage = page.getByText('First page', { exact: true })
  await firstPage.waitFor()
  assert.equal(await firstPage.evaluate((node) => node.style.fontWeight), 'bold')
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await page.getByText('Next chapter', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Show RTF source', exact: true }).click()
  await page
    .getByText(String.raw`{\rtf1\b First page\b0\page Next chapter}`, { exact: true })
    .waitFor()
  await browse.click()
  await page.getByRole('button', { name: 'data.csv', exact: true }).click()
  await page.getByRole('button', { name: 'Edit file', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Table preview', exact: true }).click()
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.getByLabel('Spreadsheet column headings').getByText('1', { exact: true }).waitFor()
  await page
    .getByText('First table cell', { exact: true })
    .waitFor({ timeout: 8000 })
    .catch(async (error) => {
      console.error(errors, await page.locator('body').innerText())
      throw error
    })
  await page.setViewportSize({ width: 768, height: 1024 })
  assert.equal(await page.getByLabel('Spreadsheet column headings').isVisible(), true)
  await page.getByRole('button', { name: 'Text view', exact: true }).click()
  await page.getByRole('button', { name: 'Edit file', exact: true }).click()
  await page
    .getByRole('textbox', { name: 'File contents', exact: true })
    .fill('Name,Value\nEdited CSV,43\n')
  await page.getByRole('button', { name: 'Save file', exact: true }).click()
  await page.getByRole('button', { name: 'Table preview', exact: true }).waitFor()
  assert.equal(await readFile(join(directory, 'data.csv'), 'utf8'), 'Name,Value\nEdited CSV,43\n')
  await browse.click()
  await page.getByRole('button', { name: 'report.ipynb', exact: true }).click()
  await page
    .getByLabel('Formatted file preview')
    .getByText('**Notebook result**', { exact: false })
    .waitFor()
  await page.getByRole('button', { name: 'Show source', exact: true }).click()
  await page.getByText(/"nbformat":4/).waitFor()
  await page.getByRole('button', { name: 'Browse files', exact: true }).click()

  await writeFile(join(directory, 'new-file.txt'), 'created after opening files\n')
  await rm(join(directory, 'empty.txt'))
  await page.getByRole('button', { name: 'Refresh files', exact: true }).click()
  await page.getByRole('button', { name: 'new-file.txt', exact: true }).waitFor({ timeout: 5000 })
  assert.equal(await page.getByRole('button', { name: 'empty.txt', exact: true }).count(), 0)
  const delayedList = Promise.withResolvers()
  const releaseList = Promise.withResolvers()
  const listReleased = Promise.withResolvers()
  await page.route(
    '**/api/tasks/files/directory',
    async (route) => {
      const response = await route.fetch()
      delayedList.resolve()
      await releaseList.promise
      await route.fulfill({ response })
      listReleased.resolve()
    },
    { times: 1 },
  )
  await writeFile(join(directory, 'stale-file.txt'), '')
  await page.getByRole('button', { name: 'Refresh files', exact: true }).click()
  await delayedList.promise
  await rm(join(directory, 'stale-file.txt'))
  await writeFile(join(directory, 'latest-file.txt'), '')
  await page.getByRole('button', { name: 'Refresh files', exact: true }).click()
  await page.getByRole('button', { name: 'latest-file.txt', exact: true }).waitFor()
  releaseList.resolve()
  await listReleased.promise
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(await page.getByRole('button', { name: 'latest-file.txt', exact: true }).count(), 1)
  assert.equal(await page.getByRole('button', { name: 'stale-file.txt', exact: true }).count(), 0)
  assert.equal(listRequests.at(-1).directory, '', 'Refresh reads only the visible directory')
  await page.route(
    '**/api/tasks/files/directory',
    (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Refresh failed' }),
      }),
    { times: 1 },
  )
  await page.getByRole('button', { name: 'Refresh files', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Refresh failed' }).waitFor()
  await writeFile(join(directory, 'retried-file.txt'), '')
  await page.evaluate(() => window.setConnected(false))
  await page.getByText('Reconnect to browse and save files.', { exact: true }).waitFor()
  await page.evaluate(() => window.setConnected(true))
  await page.getByRole('button', { name: 'retried-file.txt', exact: true }).waitFor()
  assert.equal(listRequests.at(-1).directory, '', 'A failed directory read retries the same folder')
  await page.evaluate(() => window.setConnected(false))
  await page.getByText('Reconnect to browse and save files.', { exact: true }).waitFor()
  const beforeReconnect = listRequests.length
  const reconnectResponse = page.waitForResponse((response) =>
    response.url().endsWith('/api/tasks/files/directory'),
  )
  await page.evaluate(() => window.setConnected(true))
  await reconnectResponse
  assert.equal(listRequests.length, beforeReconnect + 1)
  assert.equal(listRequests.at(-1).directory, '', 'Reconnect reloads the visible directory')
  await page.getByRole('button', { name: 'Folder src', exact: true }).click()
  await page.getByRole('button', { name: 'src/hello.ts', exact: true }).waitFor()
  assert.equal(
    await page.getByRole('button', { name: 'latest-file.txt', exact: true }).isVisible(),
    true,
    'Expanding a folder keeps root files visible',
  )
  await page.setViewportSize({ width: 1000, height: 768 })
  await page.evaluate(() => window.setConnected(true))
  await page.getByRole('button', { name: 'Preview folder src', exact: true }).click()
  const folderFile = page.getByRole('button', { name: 'src/hello.ts', exact: true })
  await folderFile.click()
  await page.getByText('export const hello = 1', { exact: true }).waitFor()
  assert.equal(await folderFile.isVisible(), true, 'Tablets show the folder tree beside the file')
  await page.evaluate(() => window.setConnected(false))
  await page.getByText('Reconnect to browse and save files.', { exact: true }).waitFor()
  assert.equal(await folderFile.isVisible(), true, 'The opened folder remains visible offline')
  const folderReconnect = page.waitForResponse((response) =>
    response.url().endsWith('/api/tasks/files/directory'),
  )
  await page.evaluate(() => window.setConnected(true))
  await folderReconnect
  assert.equal(listRequests.at(-1).directory, 'src', 'Reconnect keeps the selected folder')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => window.setConnected(true))
  await folderFile.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Browse files', exact: true }).click()
  await folderFile.waitFor()
  await page.getByRole('button', { name: 'Go to parent folder' }).click()
  await page.getByRole('button', { name: 'latest-file.txt', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Folder src', exact: true }).click()
  await folderFile.waitFor()
  const beforeReopen = listRequests.length
  await page.getByRole('button', { name: 'Folder src', exact: true }).click()
  await page.getByRole('button', { name: 'src/hello.ts', exact: true }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Folder src', exact: true }).click()
  await page.getByRole('button', { name: 'src/hello.ts', exact: true }).waitFor()
  assert.equal(
    listRequests.length,
    beforeReopen,
    'Reopening a loaded folder requires no network request',
  )
  await page
    .getByRole('button', { name: 'src/hello.ts', exact: true })
    .click({ timeout: 5000 })
    .catch(async (error) => {
      console.error(errors, await page.locator('body').innerText())
      throw error
    })
  await page.getByText('export const hello = 1', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Edit file', exact: true }).click()
  await page
    .getByRole('textbox', { name: 'File contents', exact: true })
    .fill('export const hello = 2\n')
  await page.evaluate(() => window.toggleFiles())
  await page.getByRole('textbox', { name: 'File contents' }).waitFor({ state: 'hidden' })
  await page.evaluate(() => window.toggleFiles())
  assert.equal(
    await page.getByRole('textbox', { name: 'File contents' }).inputValue(),
    'export const hello = 2\n',
  )
  await writeFile(join(directory, 'src', 'hello.ts'), 'external change\n')
  await page.getByRole('button', { name: 'Save file', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'File changed on disk' }).waitFor()
  assert.equal(await readFile(join(directory, 'src', 'hello.ts'), 'utf8'), 'external change\n')
  await page.getByRole('button', { name: 'Refresh files' }).click()
  await page.evaluate(() => window.confirmDiscard())
  await page.getByText('external change', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Edit file', exact: true }).click()
  await page.getByRole('textbox', { name: 'File contents' }).fill('saved from mobile\n')
  await page.getByRole('button', { name: 'Save file', exact: true }).click()
  await page.getByRole('textbox', { name: 'File contents' }).waitFor({ state: 'detached' })
  await page.getByText('saved from mobile', { exact: true }).waitFor()
  assert.equal(await readFile(join(directory, 'src', 'hello.ts'), 'utf8'), 'saved from mobile\n')
  await page.getByRole('button', { name: 'Browse files' }).click()
  await page.getByRole('textbox', { name: 'Search files' }).fill('pixel')
  await page.getByRole('button', { name: 'src/hello.ts', exact: true }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'pixel.png', exact: true }).click()
  await page.getByRole('img', { name: 'pixel.png' }).waitFor()
  await page.getByRole('combobox', { name: 'Project folder' }).selectOption('link')
  await page.getByRole('button', { name: 'linked.txt', exact: true }).click()
  assert.equal(
    listRequests.at(-1).checkoutId,
    'link',
    'Directory reads follow the selected linked checkout',
  )
  await page.getByText('linked contents', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Edit file' }).isDisabled(), true)
  await page.getByRole('button', { name: 'Browse files', exact: true }).click()
  await page.getByRole('textbox', { name: 'Search files', exact: true }).fill('missing-file')
  for (const completeness of [true, undefined, false]) {
    await page.route(
      '**/api/tasks/files/search-paths',
      (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            files: [],
            ...(completeness === undefined ? {} : { truncated: completeness }),
          }),
        }),
      { times: 1 },
    )
    await page.getByRole('button', { name: 'Refresh files', exact: true }).click()
    if (completeness === false) {
      await page.getByText('No matching files.', { exact: true }).waitFor()
      assert.equal(await page.getByText(/Some files are omitted/).count(), 0)
      assert.equal(await page.getByText(/Listing completeness is unknown/).count(), 0)
    } else {
      await page
        .getByText(completeness ? /Some files are omitted/ : /Listing completeness is unknown/)
        .waitFor()
      await page.getByText('No matching files in this listing.', { exact: true }).waitFor()
    }
  }
  assert.deepEqual(errors, [])
  console.log(
    'Mobile thread files: fresh directory refresh with stale-reply protection, folder tree/search, preview/image, saved edits, conflict protection, draft restoration and read-only linked projects passed.',
  )
} finally {
  await browser.close()
  await runtime.close()
  await new Promise((resolve) => ui.close(resolve))
  await rm(directory, { recursive: true, force: true })
  await rm(linked, { recursive: true, force: true })
}
