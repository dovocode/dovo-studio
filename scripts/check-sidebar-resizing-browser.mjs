import { build } from 'esbuild'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'
const built = await build({
  stdin: {
    contents: `
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { ApplicationStateProvider } from '@dovo/studio-core/state';
import { readAppPreferences, updateAppPreferences } from '@dovo/studio-core';
import { TooltipProvider, ResizablePanel, ResizablePanelGroup } from '@dovo/studio-ui';
import { ResizableSidebar } from '../extension-tasks/src/detail/resizable-sidebar.tsx';
import { TaskFiles } from '../extension-tasks/src/detail/task-files.tsx';
import { FileTree } from '../extension-tasks/src/review/file-tree.tsx';
import { TaskTools } from '../extension-tasks/src/detail/task-tools.tsx';
import { TaskLinkedPullPanel } from '../extension-tasks/src/detail/task-linked-pull-panel.tsx';
const root=createRoot(document.getElementById('app'));
updateAppPreferences({threadListWidth:260});
window.saved=()=>readAppPreferences();
function Fixture(){
 const [project,setProject]=useState(false);window.toggleProject=()=>setProject(v=>!v);
 const [diff,setDiff]=useState(false),[selected,setSelected]=useState('src/first.ts');
 window.toggleDiff=()=>setDiff(v=>!v);
 const changedFiles=[{path:'src/first.ts',before:'old',after:'new',viewed:false},{path:'src/second.ts',before:'old',after:'new',viewed:false}];
 const diffView=<div className="flex h-screen w-screen min-h-0 min-w-0"><main className="min-w-0 flex-1" data-testid="diff-content">{selected}</main><FileTree files={changedFiles} stats={[]} selected={selected} onSelect={setSelected}/></div>;
 const [surface,setSurface]=useState('browser');
 const task={id:'project',files:[],linkedPullRequests:[{number:42,url:'https://github.com/test/project/pull/42',repositoryUrl:'https://github.com/test/project',title:'Polish the workspace sidebar'}]};
 const [left,setLeft]=useState(true),[right,setRight]=useState(true),[files,setFiles]=useState(false),[expanded,setExpanded]=useState(false);
 window.toggleLeft=()=>setLeft(v=>!v);window.toggleRight=()=>setRight(v=>!v);window.files=()=>setFiles(v=>!v);window.expand=()=>setExpanded(v=>!v);
 if(project)return <div className="h-screen w-screen"><TaskFiles task={{id:'project',files:[]}}/></div>;
 if(diff)return diffView;
 return <div className="flex h-screen w-screen min-w-0"><nav id="left-icons" style={{width:56,minWidth:56}} className="shrink-0">Icons</nav><div className="flex min-h-0 min-w-0 flex-1"><ResizableSidebar as="div" preference="threadListWidth" side="left" label="thread sidebar" maxFraction={.45} maxWidth={640} resizable={left} className={left?'':'hidden'} data-testid="left"><div>Threads</div></ResizableSidebar><ResizablePanelGroup direction="horizontal" className="min-w-0 flex-1"><ResizablePanel id="conversation" minSize={30}><div className="relative flex h-full min-w-0"><main className={expanded?'hidden':'min-w-0 flex-1'}>Chat</main><ResizableSidebar key={files?'viewer':'tools'} preference={files?'viewerSidebarWidth':'toolsSidebarWidth'} side="right" label="tools sidebar" maxFraction={files?.5:.48} maxWidth={960} resizable={right&&!expanded} data-testid="right" className={!right?'hidden':expanded?'flex-1':'studio-thread-tools-panel flex flex-col'}><div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[inherit]">{surface==='linked-pulls'?<TaskLinkedPullPanel task={task} onPullLink={()=>true} onClose={()=>setRight(false)}/>:<iframe title="Preview" srcDoc="<p>Remote browser</p>" className="h-full w-full"/>}</div></ResizableSidebar><div id="right-icons" style={{width:56,minWidth:56}} className="flex shrink-0"><TaskTools task={task} surface={surface} onSelect={setSurface} hasDiff hasLinkedPulls/></div></div></ResizablePanel></ResizablePanelGroup></div></div>
}
window.mount=()=>root.render(<ApplicationStateProvider><TooltipProvider><Fixture key={Math.random()}/></TooltipProvider></ApplicationStateProvider>);window.mount();
`,
    resolveDir: fileURLToPath(new URL('../packages/studio-ui/', import.meta.url)),
    loader: 'tsx',
  },
  bundle: true,
  format: 'iife',
  write: false,
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.css': 'empty' },
  plugins: [
    {
      name: 'project-workspace',
      setup(build) {
        build.onResolve({ filter: /^@dovo\/studio-core$/ }, () => ({
          path: 'core-fixture',
          namespace: 'fixture',
        }))
        build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: `import {Effect} from 'effect';export * from '${fileURLToPath(new URL('../packages/studio-core/src/index.ts', import.meta.url))}';export const useStudioHost=()=>({});const request=async(path,input)=>path.endsWith('/directory')?{entries:input.directory?[{path:'src/first.ts',kind:'file'},{path:'src/second.ts',kind:'file'}]:[{path:'src',kind:'directory'}],truncated:false}:path.endsWith('/read')?{path:input.path,contents:'export const first = 1',complete:true,truncated:false,startLine:1,size:22,hasMore:false}:{files:['src/first.ts','src/second.ts'].filter(path=>path.includes(input.query??'')),truncated:false};const requestEffect=(...args)=>Effect.tryPromise({try:()=>request(...args),catch:error=>error});export const useWorkspace=()=>({workspace:{tasks:[]},connected:true,request,requestEffect});export const useWorkspaceSelector=(select)=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));`,
          loader: 'ts',
          resolveDir: fileURLToPath(new URL('../packages/studio-core/', import.meta.url)),
        }))
      },
    },
  ],
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 800 } })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('https://dovo.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }),
  )
  await page.goto('https://dovo.test/')
  const directory = new URL('../apps/web/dist/client/assets/', import.meta.url)
  const css = (await readdir(directory)).find(
    (name) => name.startsWith('index-') && name.endsWith('.css'),
  )
  if (!css) throw new Error('Build the web app first.')
  await page.addStyleTag({ content: await readFile(new URL(css, directory), 'utf8') })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const width = async (name) => (await page.getByTestId(name).boundingBox()).width
  const expectPane = async (pane, flat = false) => {
    const style = await pane.evaluate((element) => {
      const style = getComputedStyle(element)
      const content = getComputedStyle(element.firstElementChild)
      return {
        radius: style.borderRadius,
        border: style.borderTopWidth,
        inset: style.marginTop,
        clip: content.overflow,
        contentRadius: content.borderRadius,
      }
    })
    if (
      style.radius !== (flat ? '0px' : '16px') ||
      style.border !== (flat ? '0px' : '1px') ||
      style.inset !== (flat ? '0px' : '6px') ||
      style.clip !== 'hidden' ||
      style.contentRadius !== (flat ? '0px' : '16px')
    )
      throw new Error(
        'Pane must share the linked-projects frame with clipped rounded content: ' +
          JSON.stringify(style),
      )
  }
  const expectWidth = async (name, value) => {
    await page.waitForFunction(
      ({ name, value }) =>
        Math.abs(
          document.querySelector('[data-testid="' + name + '"]').getBoundingClientRect().width -
            value,
        ) < 1,
      { name, value },
    )
  }
  await expectWidth('left', 260)
  await expectWidth('right', 510)
  const icons = async () =>
    [
      await page.locator('#left-icons').boundingBox(),
      await page.locator('#right-icons').boundingBox(),
    ].map((box) => box.width)
  const originalIcons = await icons()

  await page.getByRole('button', { name: 'Linked PRs', exact: true }).click()
  await page.getByRole('heading', { name: 'Linked pull requests', exact: true }).waitFor()
  for (const theme of ['dark', 'light']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme
      document.documentElement.classList.toggle('dark', theme === 'dark')
    }, theme)
    await page.getByTestId('right').screenshot({ path: '/tmp/dovo-right-panel-' + theme + '.png' })
  }
  await page.getByRole('button', { name: 'Close linked pull requests', exact: true }).click()
  await page.getByTestId('right').waitFor({ state: 'hidden' })
  await page.evaluate(() => window.toggleRight())
  await page.getByRole('button', { name: 'Browsers', exact: true }).click()
  await expectWidth('right', 510)
  const drag = async (name, delta) => {
    const box = await page.getByRole('separator', { name }).boundingBox()
    await page.mouse.move(box.x + box.width / 2, 200)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + delta, 200, { steps: 12 })
    await page.mouse.up()
  }
  await drag('Resize thread sidebar', 28)
  await expectWidth('left', 288)
  const threadResize = page.getByRole('separator', { name: 'Resize thread sidebar' })
  await threadResize.focus()
  await page.keyboard.press('ArrowRight')
  await expectWidth('left', 298)
  await page.keyboard.press('ArrowLeft')
  await expectWidth('left', 288)
  await drag('Resize tools sidebar', -80)
  await expectWidth('right', 590)
  await page.waitForFunction(
    () => window.saved().threadListWidth === 288 && window.saved().toolsSidebarWidth === 590,
  )
  await drag('Resize tools sidebar', 160)
  await expectWidth('right', 430)
  await page.getByRole('separator', { name: 'Resize tools sidebar' }).focus()
  await page.keyboard.press('ArrowLeft')
  await expectWidth('right', 440)
  const previousId = await page.getByTestId('left').getAttribute('id')
  await page.evaluate(() => window.mount())
  await page.waitForFunction(
    (id) => document.querySelector('[data-testid=left]').id !== id,
    previousId,
  )
  await expectWidth('left', 288)
  await expectWidth('right', 440)
  await page.evaluate(() => window.toggleLeft())
  await page.getByTestId('left').waitFor({ state: 'hidden' })
  await page.evaluate(() => window.toggleLeft())
  await expectWidth('left', 288)
  await page.evaluate(() => window.toggleRight())
  await page.getByTestId('right').waitFor({ state: 'hidden' })
  await page.evaluate(() => window.toggleRight())
  await expectWidth('right', 440)
  await threadResize.press('ArrowRight')
  await expectWidth('left', 298)
  await threadResize.dblclick()
  await expectWidth('left', 288)
  await page.waitForFunction(() => window.saved().threadListWidth === 288)
  await page.getByRole('separator', { name: 'Resize tools sidebar' }).dblclick()
  await expectWidth('right', 510)
  await page.setViewportSize({ width: 900, height: 800 })
  await expectWidth('left', 288)
  const remaining = await page
    .getByTestId('right')
    .evaluate((element) => element.parentElement.clientWidth)
  if ((await width('right')) > remaining * 0.48 + 1)
    throw new Error('Right sidebar exceeded narrow-window limit')
  await page.setViewportSize({ width: 1600, height: 800 })
  await expectWidth('right', 510)
  await page.evaluate(() => window.files())
  await expectWidth('right', 560)
  await page.evaluate(() => window.expand())
  await page.getByRole('separator', { name: 'Resize tools sidebar' }).waitFor({ state: 'hidden' })
  await page.evaluate(() => window.expand())
  await expectWidth('right', 560)
  if (JSON.stringify(await icons()) !== JSON.stringify(originalIcons))
    throw new Error('Icon bars resized')
  await page.evaluate(() => window.toggleDiff())
  const filePane = page.getByRole('complementary', { name: 'Changed files' })
  const expectFileWidth = async (expected) => {
    await page.waitForFunction(
      (expected) =>
        Math.abs(
          document.querySelector('[aria-label="Changed files"]').getBoundingClientRect().width -
            expected,
        ) < 1,
      expected,
    )
  }
  await expectFileWidth(256)
  await expectPane(filePane)
  await drag('Resize diff files pane', -80)
  await expectFileWidth(336)
  await page.waitForFunction(() => window.saved().diffFilesSidebarWidth === 336)
  await filePane.getByRole('button', { name: /second.ts/ }).click()
  await page.waitForFunction(
    () => document.querySelector('[data-testid="diff-content"]').textContent === 'src/second.ts',
  )
  await page.getByRole('searchbox', { name: 'Search changed files' }).fill('second')
  await filePane.getByRole('button', { name: /first.ts/ }).waitFor({ state: 'hidden' })
  await page.evaluate(() => window.toggleDiff())
  await filePane.waitFor({ state: 'hidden' })
  await page.evaluate(() => window.toggleDiff())
  await expectFileWidth(336)
  const fileHandle = page.getByRole('separator', { name: 'Resize diff files pane' })
  await fileHandle.focus()
  await page.keyboard.press('ArrowLeft')
  await expectFileWidth(346)
  await page.keyboard.press('Home')
  await expectFileWidth(180)
  await page.keyboard.press('End')
  await expectFileWidth(640)
  await page.setViewportSize({ width: 500, height: 800 })
  await expectFileWidth(200)
  await page.setViewportSize({ width: 1600, height: 800 })
  await expectFileWidth(640)
  await fileHandle.dblclick()
  await expectFileWidth(256)
  await page.waitForFunction(() => window.saved().diffFilesSidebarWidth === 256)
  await page.evaluate(() => window.toggleProject())
  const projectPane = page.getByRole('complementary', { name: 'Project file tree' })
  const projectWidth = async (expected) => {
    await page.waitForFunction(
      (expected) =>
        Math.abs(
          document.querySelector('[aria-label="Project file tree"]').getBoundingClientRect().width -
            expected,
        ) < 1,
      expected,
    )
  }
  await projectPane.getByRole('button', { name: 'Preview folder src', exact: true }).click()
  await projectPane.getByRole('button', { name: 'src/first.ts', exact: true }).click()
  const filePreview = page.getByRole('region', { name: 'File preview', exact: true })
  const [treeBounds, previewBounds] = await Promise.all([
    projectPane.boundingBox(),
    filePreview.boundingBox(),
  ])
  if (
    !treeBounds ||
    !previewBounds ||
    Math.abs(previewBounds.x - treeBounds.x - treeBounds.width) > 1
  )
    throw new Error('The folder tree must appear beside the file preview')
  await page.screenshot({ path: '/tmp/dovo-folder-preview.png' })
  await projectPane.getByRole('button', { name: 'Go to parent folder' }).click()
  const projectFolder = projectPane.locator('summary[aria-label="Folder src"]')
  await projectFolder.waitFor()
  if ((await projectFolder.innerText()).trim() !== 'src')
    throw new Error('Project directory still displays a file count')
  await projectFolder.click()
  await projectPane.getByRole('button', { name: 'src/first.ts', exact: true }).waitFor()
  await projectPane.getByRole('button', { name: 'src/first.ts', exact: true }).click()
  await projectWidth(256)
  await expectPane(projectPane, true)
  await drag('Resize project file tree', 80)
  await projectWidth(336)
  await page.waitForFunction(() => window.saved().projectFilesSidebarWidth === 336)
  await page.getByRole('searchbox', { name: 'Search project files' }).fill('second')
  await projectPane
    .getByRole('button', { name: 'src/first.ts', exact: true })
    .waitFor({ state: 'hidden' })
  await projectPane.getByRole('button', { name: 'src/second.ts', exact: true }).waitFor()
  await page.evaluate(() => window.toggleProject())
  await projectPane.waitFor({ state: 'hidden' })
  await page.evaluate(() => window.toggleProject())
  await projectFolder.waitFor()
  if (!(await projectFolder.evaluate((element) => element.parentElement.open)))
    await projectFolder.click()
  await projectPane.getByRole('button', { name: 'src/first.ts', exact: true }).click()
  await projectWidth(336)
  await page.setViewportSize({ width: 500, height: 800 })
  await projectWidth(200)
  await page.setViewportSize({ width: 1600, height: 800 })
  await projectWidth(336)
  await page.getByRole('separator', { name: 'Resize project file tree' }).dblclick()
  await projectWidth(256)
  if (errors.length) throw new Error(errors.join('\n'))
  console.log(
    'Default widths, both drag directions, iframe crossing, keyboard resize, remembered widths, reset, narrow windows, viewer expansion and fixed icon bars, diff and project file pane resize/persistence/reset, project narrow-window bounds, and file filtering verified.',
  )
} finally {
  await browser.close()
}
