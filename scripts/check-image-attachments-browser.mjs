import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { bundleBrowser, chromium } from './browser/harness.mjs'
const root = new URL('../', import.meta.url).pathname
const resolveDir = root + 'packages/extension-tasks'
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir,
      loader: 'tsx',
      contents: `
import {ChatImageEditProvider} from './src/chat/composer/chat-image-edit';import {ChatImageFrame,EditChatImage,useChatImageUploader} from './src/chat/composer/chat-image-edit-context';import {useScreenshotAttachment} from './src/browser/screenshot-attachment';import {createRoot} from 'react-dom/client';import {useState} from 'react';import {useAttachments} from './src/chat/composer/use-attachments';
window.calls=[];window.rows=[];window.stored={};window.failed=false;window.revision=1;
window.request=async(path,input)=>{window.calls.push({path,input});if(path==='/api/attachments/draft-guard')return {guard:'guard-'+window.revision,guardedUploads:window.oldRuntime?undefined:1};if(path==='/api/attachments/read')return window.stored[input.id];if(path==='/api/tasks/images/read')return {uri:window.source};if(window.failed)throw Error('Upload rejected');if(window.holdUpload)await new Promise(resolve=>window.releaseUpload=resolve);if(input.draftGuard&&input.draftGuard!=='guard-'+window.revision)throw Error('Draft changed during upload');const attachment={id:input.id,name:input.name,mime:'image/png',size:atob(input.data).length};window.stored[input.id]={attachment,data:input.data};if(!input.queuedMessageId)window.rows=input.replaceId?window.rows.map(f=>f.id===input.replaceId?attachment:f):[...window.rows,attachment];return {attachment,revision:++window.revision,nextGuard:'guard-'+window.revision}};
function Contents(){const [snapshot,setSnapshot]=useState({revision:1,workspace:{tasks:[{id:'task',draftAttachments:[]}]}});window.snapshot=snapshot;window.publish=()=>setSnapshot({revision:window.revision,workspace:{tasks:[{id:'task',draftAttachments:window.rows}]}});const [editing,setEditing]=useState(null);window.beginEdit=()=>setEditing({messageId:'queued',files:window.files.slice(0,1)});window.cancelEdit=()=>setEditing(null);window.editing=editing;const a=useAttachments(snapshot.workspace.tasks[0],editing?{...editing,uploaded:(file,replaceId)=>setEditing(current=>({...current,files:[...current.files.filter(item=>item.id!==replaceId),file]})),remove:id=>setEditing(current=>({...current,files:current.files.filter(file=>file.id!==id)}))}:undefined);useChatImageUploader(file=>a.upload([file],undefined,true),true);window.remove=a.remove;const screenshots=useScreenshotAttachment("task");window.capture=screenshots.attach;window.captureBusy=screenshots.busy;window.upload=a.upload;window.edit=a.edit;window.files=a.files;window.working=a.busy;return <>{a.editor}{screenshots.editor}<EditChatImage source={{taskId:"source-thread",attachmentId:"sent"}} label="Sent image"/><EditChatImage source={{taskId:"source-thread",eventId:"generated",index:0}} label="Tool image"/><EditChatImage source={{taskId:"source-thread",path:"/output/chart.png"}} label="Inline image"/><ChatImageFrame source={{uri:"https://fixture.test/preview.png"}} label="Hover preview"><img alt="Hover preview" width="240" height="140" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='140'%3E%3Crect width='240' height='140' fill='%233a6070'/%3E%3C/svg%3E"/></ChatImageFrame><textarea aria-label="Message" defaultValue="Keep draft"/><div role="alert">{a.error}</div>{a.files.map(f=><button key={f.id} disabled={a.busy} onClick={()=>void a.edit(f.id)}>{f.name}</button>)}</>};createRoot(document.getElementById('app')).render(<ChatImageEditProvider><Contents/></ChatImageEditProvider>);`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    target: 'es2022',
    alias: { '@dovo/protocol': root + 'packages/protocol/src/index.ts' },
  },
  [
    {
      path: '@dovo/studio-core',
      contents: `export * from '@dovo/protocol';export {imageEditorDocument,parseImageEditorResult} from '${root}packages/client-runtime/src/images/image-editor';export const useWorkspace=()=>({request:window.request,connected:true,snapshot:window.snapshot});export const readAppPreferences=()=>({});`,
    },
    {
      path: '@dovo/studio-core/state',
      contents: `export {useState as useApplicationState} from 'react';`,
    },
    {
      path: '@dovo/studio-ui',
      contents: `export const Button=({children,...props})=><button {...props}>{children}</button>;export const Dialog=({open,children})=>open?<section role="dialog">{children}</section>:null;export const DialogContent=({children})=><div style={{height:700}}>{children}</div>;export const DialogTitle=({children})=><h2>{children}</h2>;`,
    },
  ],
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent(
    '<style>iframe{width:100%;height:700px;border:0}</style><div id="app"></div>',
  )
  for (const file of readdirSync(root + 'apps/desktop/dist/assets').filter((file) =>
    file.endsWith('.css'),
  ))
    await page.addStyleTag({
      content: readFileSync(root + 'apps/desktop/dist/assets/' + file, 'utf8'),
    })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const image = page.getByAltText('Hover preview', { exact: true })
  const action = page.getByRole('button', { name: 'Edit and attach Hover preview', exact: true })
  const frame = page.locator('.studio-chat-image')
  await image.waitFor()
  await page.mouse.move(1, 1)
  const opacity = () => action.evaluate((node) => getComputedStyle(node).opacity)
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('.studio-chat-image-edit')).opacity === '0',
  )
  const imageBefore = await frame.boundingBox()
  await frame.hover()
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('.studio-chat-image-edit')).opacity === '1',
  )
  const box = await action.boundingBox()
  const picture = await image.boundingBox()
  assert.ok(
    box.x >= picture.x &&
      box.y >= picture.y &&
      box.x + box.width <= picture.x + picture.width &&
      box.y + box.height <= picture.y + picture.height,
    JSON.stringify({ box, picture }),
  )
  assert.deepEqual(await frame.boundingBox(), imageBefore, 'Hover does not move the image')
  await page.mouse.move(1, 1)
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('.studio-chat-image-edit')).opacity === '0',
  )
  await action.focus()
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('.studio-chat-image-edit')).opacity === '1',
  )
  assert.equal(await opacity(), '1', 'Keyboard focus reveals the action')
  await page.getByRole('textbox', { name: 'Message' }).focus()
  const media = await page.context().newCDPSession(page)
  await media.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  await page.waitForFunction(() => matchMedia('(pointer:coarse)').matches)
  assert.equal(await opacity(), '1', 'Touch keeps the image action visible')
  assert.ok((await action.boundingBox()).height >= 44)
  await media.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await media.detach()
  await page.waitForFunction(() => window.upload)
  await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 400
    c.height = 240
    c.getContext('2d').fillRect(0, 0, 400, 240)
    window.source = c.toDataURL()
    window.file = new File(
      [Uint8Array.from(atob(window.source.split(',')[1]), (c) => c.charCodeAt(0))],
      'picture.png',
      { type: 'image/png' },
    )
    window.operation = window.upload([window.file])
  })
  const editor = page.frameLocator('iframe[title="Image editor"]')
  await editor.getByRole('button', { name: 'Use original', exact: true }).click()
  await page.waitForFunction(() => !window.working && window.files.length === 1)
  assert.equal(
    await page.evaluate(
      () => window.calls.filter((c) => c.path === '/api/attachments/upload').length,
    ),
    1,
  )
  assert.equal(await page.getByRole('textbox', { name: 'Message' }).inputValue(), 'Keep draft')
  await page.evaluate(() => window.publish())
  const originalId = await page.evaluate(() => window.files[0].id)
  await page.evaluate(() => {
    window.operation = window.edit(window.files[0].id)
  })
  await editor.getByRole('button', { name: 'Crop', exact: true }).click()
  const canvas = editor.locator('canvas')
  const bounds = await canvas.boundingBox()
  await page.mouse.move(bounds.x + bounds.width * 0.25, bounds.y + bounds.height * 0.25)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width * 0.75, bounds.y + bounds.height * 0.75, {
    steps: 8,
  })
  await page.mouse.up()
  await editor.getByRole('button', { name: 'Attach image', exact: true }).click()
  await page.waitForFunction(
    () => !window.working && window.calls.some((c) => c.path === '/api/attachments/replace'),
  )
  assert.equal(await page.evaluate(() => window.files.length), 1)
  assert.notEqual(await page.evaluate(() => window.files[0].id), originalId)
  assert.equal(
    await page.evaluate(
      () => window.calls.find((c) => c.path === '/api/attachments/replace').input.replaceId,
    ),
    originalId,
  )
  const dimensions = await page.evaluate(async () => {
    const call = window.calls.find((c) => c.path === '/api/attachments/replace')
    const image = await createImageBitmap(
      await (await fetch('data:image/png;base64,' + call.input.data)).blob(),
    )
    return [image.width, image.height]
  })
  assert.deepEqual(dimensions, [200, 120])
  await page.evaluate(() => window.publish())
  const editedId = await page.evaluate(() => window.files[0].id)
  // Cancel leaves the existing draft in place without a replacement request.
  const before = await page.evaluate(
    () => window.calls.filter((c) => c.path === '/api/attachments/replace').length,
  )
  await page.evaluate(() => {
    window.operation = window.edit(window.files[0].id)
  })
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.waitForFunction(() => !window.working)
  assert.equal(await page.evaluate(() => window.files[0].id), editedId)
  assert.equal(
    await page.evaluate(
      () => window.calls.filter((c) => c.path === '/api/attachments/replace').length,
    ),
    before,
  )
  // Failed replacement preserves the successful prior version.
  await page.evaluate(() => {
    window.failed = true
    window.operation = window.edit(window.files[0].id)
  })
  await editor.getByRole('button', { name: 'Pen', exact: true }).click()
  const b = await canvas.boundingBox()
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.5)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width * 0.8, b.y + b.height * 0.5, { steps: 8 })
  await page.mouse.up()
  await editor.getByRole('button', { name: 'Attach image', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Upload rejected' }).waitFor()
  await page.waitForFunction(() => !window.working)
  assert.equal(await page.evaluate(() => window.files[0].id), editedId)
  assert.equal(await page.evaluate(() => window.files.length), 1)
  await page.evaluate(() => {
    window.failed = false
    window.operation = window.capture(window.source)
  })
  await editor.getByRole('button', { name: 'Use original', exact: true }).click()
  await page.waitForFunction(() => !window.captureBusy && window.rows.length === 2)
  assert.match(await page.evaluate(() => window.rows[1].name), /^screenshot-/)
  assert.equal(await page.getByRole('textbox', { name: 'Message' }).inputValue(), 'Keep draft')
  await page.evaluate(() => {
    window.operation = window.capture(window.source)
  })
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.waitForFunction(() => !window.captureBusy)
  assert.equal(await page.evaluate(() => window.rows.length), 2)
  assert.equal(
    await page.evaluate(async () => {
      try {
        await window.capture('https://external.test/image.png')
        return false
      } catch {
        return true
      }
    }),
    true,
  )
  await page.evaluate(() => window.publish())
  const ordinaryFiles = await page.evaluate(() => window.rows.map((file) => file.id))
  await page.evaluate(() => window.beginEdit())
  await page.waitForFunction(() => !!window.editing)
  await page.evaluate(async () =>
    window.upload([new File(['queued'], 'edit.txt', { type: 'text/plain' })]),
  )
  const queuedUpload = await page.evaluate(() => window.calls.at(-1))
  assert.equal(queuedUpload.input.queuedMessageId, 'queued')
  assert.deepEqual(await page.evaluate(() => window.rows.map((file) => file.id)), ordinaryFiles)
  assert.equal(
    await page.evaluate(() =>
      window.files.some((file) => file.id === window.calls.at(-1).input.id),
    ),
    true,
  )
  await page.evaluate(() => window.remove(window.calls.at(-1).input.id))
  assert.equal(
    await page.evaluate(() =>
      window.files.some((file) => file.id === window.calls.at(-1).input.id),
    ),
    false,
  )
  await page.evaluate(() => window.cancelEdit())
  assert.deepEqual(await page.evaluate(() => window.files.map((file) => file.id)), ordinaryFiles)
  // Sent images create new attachments through the active composer; never replace the source.
  await page.evaluate(() => {
    window.stored.sent = {
      attachment: { id: 'sent', name: 'sent.png', mime: 'image/png', size: 100 },
      data: window.source.split(',')[1],
    }
    window.rows = []
    window.publish()
  })
  await page.getByRole('button', { name: 'Edit and attach Sent image', exact: true }).click()
  await editor.getByRole('button', { name: 'Pen', exact: true }).click()
  const chatBox = await canvas.boundingBox()
  await page.mouse.move(chatBox.x + chatBox.width * 0.2, chatBox.y + chatBox.height * 0.5)
  await page.mouse.down()
  await page.mouse.move(chatBox.x + chatBox.width * 0.8, chatBox.y + chatBox.height * 0.5, {
    steps: 8,
  })
  await page.mouse.up()
  await editor.getByRole('button', { name: 'Attach image', exact: true }).click()
  await page.waitForFunction(() => !window.working && window.rows.length === 1)
  const chatUpload = await page.evaluate(() => window.calls.at(-1))
  assert.equal(chatUpload.path, '/api/attachments/upload')
  assert.equal(chatUpload.input.replaceId, undefined)
  assert.match(chatUpload.input.name, /-edited\.png$/)
  assert.equal(
    await page.evaluate(() => window.stored.sent.data === window.source.split(',')[1]),
    true,
  )
  assert.equal(await page.getByRole('textbox', { name: 'Message' }).inputValue(), 'Keep draft')
  await page.evaluate(() => window.publish())
  await page.getByRole('button', { name: 'Edit and attach Inline image', exact: true }).click()
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.waitForFunction(() => !window.working)
  assert.equal(await page.evaluate(() => window.rows.length), 1)
  assert.deepEqual(
    await page.evaluate(
      () => window.calls.filter((c) => c.path === '/api/tasks/images/read').at(-1).input,
    ),
    { taskId: 'source-thread', path: '/output/chart.png' },
  )
  await page.evaluate(() => window.beginEdit())
  await page.getByRole('button', { name: 'Edit and attach Tool image', exact: true }).click()
  await editor.getByRole('button', { name: 'Use original', exact: true }).click()
  await page.waitForFunction(() => !window.working)
  assert.equal(await page.evaluate(() => window.calls.at(-1).input.queuedMessageId), 'queued')
  assert.deepEqual(
    await page.evaluate(
      () => window.calls.filter((c) => c.path === '/api/tasks/images/read').at(-1).input,
    ),
    { taskId: 'source-thread', eventId: 'generated', index: 0 },
  )
  assert.equal(await page.evaluate(() => window.rows.length), 1)
  await page.evaluate(() => {
    window.cancelEdit()
    window.rows = Array.from({ length: 5 }, (_, i) => ({
      id: 'full-' + i,
      name: 'full.png',
      mime: 'image/png',
      size: 1,
    }))
    window.publish()
  })
  await page.getByRole('button', { name: 'Edit and attach Sent image', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'attach up to 5 files' }).waitFor()
  assert.equal(await page.locator('iframe').count(), 0)
  // Chat GIFs enter the editor as a still frame; ordinary GIF attachments remain untouched.
  await page.evaluate(() => {
    window.rows = []
    window.publish()
    window.stored.sent = {
      attachment: { id: 'sent', name: 'sent.gif', mime: 'image/gif', size: 34 },
      data: 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    }
  })
  await page.getByRole('button', { name: 'Edit and attach Sent image', exact: true }).click()
  await editor.locator('#attach:enabled').waitFor()
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.waitForFunction(() => !window.working)
  assert.equal(await page.evaluate(() => window.rows.length), 0)
  // A direct batch must chain the guard returned by each successful commit.
  await page.evaluate(async () => {
    window.rows = []
    window.publish()
  })
  await page.waitForFunction(() => window.files.length === 0)
  await page.evaluate(async () => {
    window.batchRevision = window.revision
    await window.upload([
      new File(['one'], 'one.txt', { type: 'text/plain' }),
      new File(['two'], 'two.txt', { type: 'text/plain' }),
    ])
  })
  await page.waitForFunction(() => !window.working && window.files.length === 2)
  assert.deepEqual(
    await page.evaluate(() =>
      window.calls
        .filter((call) => call.path === '/api/attachments/upload')
        .slice(-2)
        .map((call) => call.input.draftGuard),
    ),
    await page.evaluate(() => [
      'guard-' + window.batchRevision,
      'guard-' + (window.batchRevision + 1),
    ]),
  )
  await page.evaluate(() => {
    window.holdUpload = true
    window.operation = window.upload([new File(['next'], 'next.txt', { type: 'text/plain' })])
  })
  await page.waitForFunction(() => !!window.releaseUpload)
  await page.evaluate(() => {
    window.revision++
    window.holdUpload = false
    window.releaseUpload()
  })
  await page.evaluate(() => window.operation)
  await page.getByRole('alert').filter({ hasText: 'Draft changed during upload' }).waitFor()
  assert.equal(await page.evaluate(() => window.rows.length), 2)
  // Refuse an older runtime before dispatching an upload it could commit without a guard.
  const uploadCount = await page.evaluate(
    () => window.calls.filter((call) => call.path === '/api/attachments/upload').length,
  )
  await page.evaluate(async () => {
    window.oldRuntime = true
    await window.upload([new File(['old'], 'old.txt', { type: 'text/plain' })])
  })
  await page.getByRole('alert').filter({ hasText: 'Update this computer' }).waitFor()
  assert.equal(
    await page.evaluate(
      () => window.calls.filter((call) => call.path === '/api/attachments/upload').length,
    ),
    uploadCount,
  )
  assert.deepEqual(errors, [])
  console.log(
    'Image attachments: real desktop editor uploads, cropped replacement before snapshot acknowledgement, cancel, failed replacement, screenshot edit/attach/cancel, input validation, chat-image editing into draft/queue, source preservation, limits, GIF still frames and draft preservation passed.',
  )
} finally {
  await browser.close()
}
