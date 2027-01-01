import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '')
const detail = root + '/packages/extension-tasks/src/detail/'
const bundle = await bundleBrowser(
  {
    stdin: {
      resolveDir: root + '/packages/studio-ui',
      loader: 'tsx',
      contents: `import {createRoot} from 'react-dom/client';import {TaskFiles} from '${detail}task-files.tsx';
window.fail=true;window.requests=[];window.opened=[];
window.projectFile=(path,contents)=>{const size=new TextEncoder().encode(contents).length,complete=size<=256*1024;return {path,contents:complete?contents:contents.slice(0,128*1024),size,complete,truncated:!complete,startLine:1,hasMore:!complete}};
const request=async(path,input)=>{window.requests.push({path,input});if((path.endsWith('/directory')||path.endsWith('/search-paths'))&&window.failListing)throw new Error('File listing unavailable');if(path.endsWith('/directory'))return {entries:['small.txt','large.txt','binary.txt','preview.png','vector.svg'].map(path=>({path,kind:'file'})),truncated:false};if(path.endsWith('/search-paths'))return {files:['small.txt','large.txt','binary.txt','preview.png','vector.svg'].filter(path=>path.includes(input.query)),...(window.listingCompleteness===undefined?{}:{truncated:window.listingCompleteness})};if(path==='/api/tasks/images/read'){if(window.failImage)throw new Error('Image unavailable');return {uri:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHioAAAAASUVORK5CYII='}};if(path.endsWith('/share'))return {url:'/api/tasks/files/shared/ticket'};if(path.endsWith('/read')){if(window.fail||input.path==='binary.txt')throw new Error('Cannot preview this file');return window.projectFile(input.path,input.path==='large.txt'?'é'.repeat(600000):'Small file')};throw new Error('Unexpected request: '+path)};
window.runtime={connected:true,snapshot:{projectFilePagingSupported:true,projectRtfPreviewSupported:true},connection:{address:'http://runtime.test:7777',token:'paired-token'},request:async(path,input)=>{
  if(path.endsWith('/directory')){const result=await request(path,input);if(!input.directory)result.entries.push({path:'document.rtf',kind:'file'});return result}
  if(path.endsWith('/read')&&input.path==='large.txt'){
    const result=await request(path,input);
    return input.preview.cursor==='tail' ? {...result,contents:'End of long line',cursor:'tail',hasMore:false} : {...result,cursor:'head',nextCursor:'tail'};
  }
  if(path.endsWith('/read')&&input.path==='document.rtf'){
    window.requests.push({path,input});
    if(input.preview.format==='rtf')return {path:input.path,contents:'',document:[[{text:'<first page>',bold:true}],[{text:'Second page',italic:true}]]};
    return window.projectFile(input.path,'{RTF source}');
  }
  return request(path,input)
}};
createRoot(document.getElementById('app')).render(<TaskFiles task={{id:'task',files:[]}}/>);`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: {
      react: root + '/packages/studio-ui/node_modules/react',
      'react-dom': root + '/packages/studio-ui/node_modules/react-dom',
      '@dovo/protocol': root + '/packages/protocol/src/index.ts',
    },
  },
  [
    {
      path: '@dovo/studio-core/state',
      contents: "export {useState as useApplicationState} from 'react';",
    },
    {
      path: '@dovo/studio-core',
      contents: `import {Effect} from 'effect';export {responses} from '@dovo/protocol';const requestEffect=(...args)=>Effect.tryPromise({try:signal=>{if(args[0].endsWith('/search-content'))(window.searchSignals??=[]).push({query:args[1].query,signal});return window.runtime.request(...args)},catch:error=>error});export const useWorkspace=()=>({...window.runtime,requestEffect});export const useStudioHost=()=>({openExternalLink:async url=>window.opened.push(url)});export const useDiffOptions=()=>({options:{}});`,
    },
    {
      path: '@dovo/studio-ui',
      contents: `export * from '${root}/packages/studio-ui/src/components/ui/select.tsx';export {SearchField} from '${root}/packages/studio-ui/src/search-field.tsx';export {Input} from '${root}/packages/studio-ui/src/components/ui/input.tsx';export * as ContextMenu from '${root}/packages/studio-ui/src/components/ui/context-menu.tsx';export {MenuContent,MenuItem} from '${root}/packages/studio-ui/src/components/ui/menu.tsx';export const MessageResponse=({children})=><div>{children}</div>;export const FileTypeIcon=()=>null;export const FileChangeCounts=()=>null;export const Button=({children,variant,size,...props})=><button {...props}>{children}</button>;export const IconButton=({children,label,...props})=><button aria-label={label} {...props}>{children}</button>;export const FileBrowserTree=({files,onSelect})=><nav>{files.map(file=><button key={file.path} onClick={()=>onSelect(file.path)}>{file.path}</button>)}</nav>;`,
    },
    {
      path: '@dovo/studio-ui/code-themes',
      contents:
        "export {useDiffOptions} from '@dovo/studio-core';export const preloadStudioHighlighter=async()=>{};",
    },
    { path: '@pierre/diffs/edit', contents: 'export class Editor{}' },
    {
      path: '@pierre/diffs/react',
      contents:
        'export const EditProvider=({children})=>children;export const File=({file})=><pre data-testid="file-preview">{file.contents.slice(0,100)}</pre>;',
    },
    {
      path: './resizable-sidebar',
      importer: detail,
      contents: 'export const ResizableSidebar=({children})=><aside>{children}</aside>;',
    },
  ],
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('http://studio.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await page.route('http://runtime.test:7777/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="red"/></svg>',
    }),
  )
  await page.goto('http://studio.test/')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const search = page.getByRole('searchbox', { name: 'Search project files', exact: true })
  await page.getByRole('button', { name: 'small.txt', exact: true }).waitFor()
  await search.fill('large')
  await page.getByRole('button', { name: 'small.txt', exact: true }).waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'large.txt', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Clear file search', exact: true }).click()
  assert.equal(await search.inputValue(), '')
  assert.equal(
    await search.evaluate((node) => node === document.activeElement),
    true,
    'Clearing file search retains focus',
  )
  await page.getByRole('button', { name: 'small.txt', exact: true }).click()
  await page.getByRole('alert').getByText('Cannot preview this file', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Edit', exact: true }).count(), 0)
  assert.equal(await page.getByTestId('file-preview').count(), 0)
  await page.getByRole('button', { name: 'Open in browser', exact: true }).click()
  await page.waitForFunction(() => window.opened.length === 1)
  assert.equal(
    await page.evaluate(() => window.opened[0]),
    'http://runtime.test:7777/api/tasks/files/shared/ticket',
  )
  await page.evaluate(() => {
    window.fail = false
  })
  await page.getByRole('button', { name: 'Retry file', exact: true }).click()
  await page.getByTestId('file-preview').getByText('Small file', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Edit', exact: true }).isEnabled(), true)
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).waitFor()
  await page.evaluate(() => {
    window.failListing = true
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.getByRole('alert').getByText('File listing unavailable', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Cancel', exact: true }).waitFor()
  assert.equal(await page.getByTestId('file-preview').count(), 1)
  const listingsBeforeSelection = await page.evaluate(
    () => window.requests.filter((item) => item.path.endsWith('/directory')).length,
  )
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'large.txt', exact: true }).click()
  await page
    .getByText('Read-only preview · Files over 1 MB must be edited externally', { exact: true })
    .waitFor()
  assert.equal(await page.getByRole('button', { name: 'Edit', exact: true }).isDisabled(), true)
  assert.equal(
    await page.evaluate(
      () => window.requests.filter((item) => item.path.endsWith('/directory')).length,
    ),
    listingsBeforeSelection,
  )
  await page.evaluate(() => {
    window.failListing = false
  })
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await page.getByTestId('file-preview').getByText('End of long line', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Previous page', exact: true }).click()
  await page.getByRole('button', { name: 'Next page', exact: true }).waitFor()
  assert.equal(
    await page.evaluate(() =>
      window.requests
        .filter((item) => item.input.path === 'large.txt' && item.input.preview?.cursor)
        .map((item) => item.input.preview.cursor)
        .slice(-2)
        .join(','),
    ),
    'tail,head',
  )
  await page.getByRole('button', { name: 'document.rtf', exact: true }).click()
  const rtf = page.getByLabel('Formatted RTF preview')
  await rtf.getByText('<first page>', { exact: true }).waitFor()
  assert.equal(
    await rtf.getByText('<first page>').evaluate((node) => node.style.fontWeight),
    'bold',
  )
  await rtf.getByRole('button', { name: 'Next page', exact: true }).click()
  await rtf.getByText('Second page', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Show RTF source', exact: true }).click()
  await page.getByTestId('file-preview').getByText('{RTF source}', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Show formatted preview', exact: true }).click()
  await rtf.getByText('<first page>', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'binary.txt', exact: true }).click()
  await page.getByRole('alert').getByText('Cannot preview this file', { exact: true }).waitFor()
  assert.equal(await page.getByTestId('file-preview').count(), 0)
  await page.evaluate(() => {
    window.failImage = true
  })
  await page.getByRole('button', { name: 'preview.png', exact: true }).click()
  await page.getByRole('alert').getByText('Image unavailable', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.failImage = false
  })
  await page.getByRole('button', { name: 'Retry file', exact: true }).click()
  await page.waitForFunction(
    () => document.querySelector('img[alt="preview.png"]')?.naturalWidth > 0,
  )
  assert.equal(await page.getByRole('button', { name: 'Edit', exact: true }).count(), 0)
  assert.equal(
    await page.evaluate(() =>
      window.requests.some(
        (item) => item.path === '/api/tasks/files/read' && item.input.path === 'preview.png',
      ),
    ),
    false,
  )
  const readsBeforeRefresh = await page.evaluate(
    () => window.requests.filter((item) => item.path === '/api/tasks/images/read').length,
  )
  await page.getByRole('button', { name: 'Refresh files', exact: true }).click()
  await page.waitForFunction(
    (count) =>
      window.requests.filter((item) => item.path === '/api/tasks/images/read').length > count,
    readsBeforeRefresh,
  )
  await page.waitForFunction(
    () => document.querySelector('img[alt="preview.png"]')?.naturalWidth > 0,
  )
  if (process.env.DOVO_IMAGE_PREVIEW_SCREENSHOT)
    await page.screenshot({ path: process.env.DOVO_IMAGE_PREVIEW_SCREENSHOT })
  await page.getByRole('button', { name: 'Open original', exact: true }).click()
  await page.waitForFunction(() => window.opened.length === 2)
  await page.getByRole('button', { name: 'vector.svg', exact: true }).click()
  await page.waitForFunction(
    () => document.querySelector('img[alt="vector.svg"]')?.naturalWidth === 24,
  )
  assert.equal(
    await page.evaluate(() =>
      window.requests.some(
        (item) => item.path === '/api/tasks/files/read' && item.input.path === 'vector.svg',
      ),
    ),
    false,
  )
  await page.getByRole('button', { name: 'small.txt', exact: true }).click()
  await page.getByTestId('file-preview').getByText('Small file', { exact: true }).waitFor()
  assert.equal(await page.locator('img').count(), 0)
  await page.evaluate(() => {
    const original = window.runtime.request
    let first = true
    window.runtime.request = (path, input) => {
      if (path.endsWith('/read') && input.path === 'small.txt') {
        if (first) {
          first = false
          return new Promise((resolve) => {
            window.resolveOldRead = () => resolve(window.projectFile('small.txt', 'Stale A'))
          })
        }
        return Promise.resolve(window.projectFile('small.txt', 'Fresh A'))
      }
      return original(path, input)
    }
  })
  await page.getByRole('button', { name: 'large.txt', exact: true }).click()
  await page.getByRole('button', { name: 'small.txt', exact: true }).click()
  await page.waitForFunction(() => !!window.resolveOldRead)
  await page.getByRole('button', { name: 'large.txt', exact: true }).click()
  await page.getByRole('button', { name: 'small.txt', exact: true }).click()
  await page.getByTestId('file-preview').getByText('Fresh A', { exact: true }).waitFor()
  await page.evaluate(() => window.resolveOldRead())
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  assert.equal(await page.getByTestId('file-preview').textContent(), 'Fresh A')
  await search.fill('missing-file')
  for (const completeness of [true, undefined, false]) {
    await page.evaluate((value) => {
      window.listingCompleteness = value
    }, completeness)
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
  await page.evaluate(() => {
    const request = window.runtime.request
    window.folderCalls = []
    window.runtime.request = async (path, input, ...rest) => {
      if (!path.endsWith('/directory')) return request(path, input, ...rest)
      window.folderCalls.push(input)
      if (input.directory === 'src')
        return input.cursor
          ? { entries: [{ path: 'src/second.ts', kind: 'file' }], truncated: false }
          : {
              entries: [
                { path: 'src/first.ts', kind: 'file' },
                { path: 'src/nested', kind: 'directory' },
              ],
              nextCursor: 'second',
              truncated: true,
            }
      if (input.directory === 'src/nested')
        return { entries: [{ path: 'src/nested/deep.ts', kind: 'file' }], truncated: false }
      if (input.directory === 'docs')
        return { entries: [{ path: 'docs/guide.md', kind: 'file' }], truncated: false }
      return {
        entries: [
          { path: 'src', kind: 'directory' },
          { path: 'docs', kind: 'directory' },
          { path: 'root.txt', kind: 'file' },
        ],
        truncated: false,
      }
    }
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await search.fill('')
  const folder = (path) => page.locator('summary').filter({ hasText: path })
  await page.getByRole('button', { name: 'root.txt', exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.folderCalls.map((input) => input.directory)), [
    '',
  ])
  await folder('src').click()
  await page.getByRole('button', { name: 'src/first.ts', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'root.txt', exact: true }).isVisible(), true)
  await page.getByRole('button', { name: 'More entries', exact: true }).click()
  await page.getByRole('button', { name: 'src/second.ts', exact: true }).waitFor()
  assert.equal(
    await page.getByRole('button', { name: 'src/first.ts', exact: true }).isVisible(),
    true,
    'Pagination appends children',
  )
  await folder('nested').click()
  await page.getByRole('button', { name: 'src/nested/deep.ts', exact: true }).waitFor()
  await folder('docs').click()
  await page.getByRole('button', { name: 'docs/guide.md', exact: true }).waitFor()
  const beforeReopen = await page.evaluate(() => window.folderCalls.length)
  await folder('src').click()
  await page.getByRole('button', { name: 'src/first.ts', exact: true }).waitFor({ state: 'hidden' })
  await folder('src').click()
  await page.getByRole('button', { name: 'src/nested/deep.ts', exact: true }).waitFor()
  assert.equal(
    await page.evaluate(() => window.folderCalls.length),
    beforeReopen,
    'Reopening a loaded subtree avoids network reads',
  )
  await page.evaluate(async () => {
    const tree = document.querySelector('nav[aria-label="Project folders"]')
    const docs = tree.querySelector('summary[aria-label="Folder docs"]')
    tree.style.maxHeight = '64px'
    tree.style.overflow = 'auto'
    tree.scrollTop = 0
    await new Promise((resolve) => {
      const observer = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) return
        observer.disconnect()
        resolve()
      })
      observer.observe(docs)
    })
  })
  await page.evaluate(() => {
    window.folderCalls = []
  })
  await page.getByRole('button', { name: 'Refresh files', exact: true }).click()
  await page.waitForFunction(() => window.folderCalls.some(({ directory }) => directory === 'src'))
  assert.equal(
    await page.evaluate(() => window.folderCalls.some(({ directory }) => directory === 'docs')),
    false,
  )
  await folder('docs').evaluate((element) => element.scrollIntoView())
  await page.waitForFunction(() => window.folderCalls.some(({ directory }) => directory === 'docs'))
  await page.evaluate(() => {
    const tree = document.querySelector('nav[aria-label="Project folders"]')
    tree.style.maxHeight = ''
    tree.style.overflow = ''
  })
  const beforeOffline = await page.evaluate(() => window.folderCalls.length)
  await page.evaluate(() => {
    window.runtime.connected = false
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await folder('src').click()
  await folder('src').click()
  assert.equal(
    await page.getByRole('button', { name: 'src/nested/deep.ts', exact: true }).isVisible(),
    true,
    'Loaded folders remain browsable offline',
  )
  assert.equal(await page.evaluate(() => window.folderCalls.length), beforeOffline)
  await page.evaluate(() => {
    window.runtime.connected = true
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.getByRole('button', { name: 'Preview folder src', exact: true }).click()
  await page.getByRole('button', { name: 'src/first.ts', exact: true }).waitFor()
  const parentFolder = page.getByRole('button', { name: 'Go to parent folder', exact: true })
  assert.equal(await parentFolder.evaluate((element) => element === document.activeElement), true)
  assert.equal(await page.getByRole('button', { name: 'root.txt', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Preview folder src/nested', exact: true }).click()
  const nestedFile = page.getByRole('button', { name: 'src/nested/deep.ts', exact: true })
  await nestedFile.click()
  await page.getByTestId('file-preview').waitFor()
  assert.equal(await nestedFile.isVisible(), true)
  assert.equal(
    await page.evaluate(() =>
      window.requests.some((item) => item.path.endsWith('/read') && item.input.path === 'src'),
    ),
    false,
  )
  await parentFolder.click()
  await page.getByRole('button', { name: 'src/first.ts', exact: true }).waitFor()
  await parentFolder.click()
  await page.getByRole('button', { name: 'root.txt', exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Project text/image previews, retry, format switching, external opening and read-only checks passed.',
  )
} finally {
  await browser.close()
}
