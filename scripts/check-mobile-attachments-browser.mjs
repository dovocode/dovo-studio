import assert from 'node:assert/strict'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = new URL('../', import.meta.url).pathname
const mobile = root + 'apps/mobile'
const component = mobile + '/src/tasks/conversation/components'
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: mobile,
      loader: 'tsx',
      contents: `
import {useState} from 'react';import {createRoot} from 'react-dom/client';
import {MessageAttachments} from './src/tasks/conversation/components/message-attachments';
window.edited=[];window.calls=[];window.connected=true;window.disabled=false;window.thumbnailFail=false;window.fail=false;window.sharingAvailable=true;window.shared=[];window.writes=[];
const image={id:'photo',name:'Schermafbeelding 2026-10-24 om 09.01 — a very long filename.jpg',mime:'image/jpeg',size:2048};
const doc={id:'notes',name:'Notes for the release.txt',mime:'text/plain',size:32};
const notebook={id:'notebook',name:'results.ipynb',mime:'application/x-ipynb+json',size:128};
const book={id:'book',name:'reader.epub',mime:'application/zip',size:256};
const notebookData=btoa(JSON.stringify({nbformat:4,cells:[{cell_type:'code',outputs:[{data:{'text/markdown':'**Notebook result**'}}]}]}));
const zip={id:'archive',name:'Build artifacts and supporting reports.zip',mime:'application/zip',size:2048};
const audio={id:'audio',name:'recording.wav',mime:'audio/wav',size:8044};const video={id:'video',name:'movie.mp4',mime:'video/mp4',size:100};
const wav=new Uint8Array(8044), wavView=new DataView(wav.buffer);for(const [offset,text] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']])for(let index=0;index<text.length;index++)wav[offset+index]=text.charCodeAt(index);wavView.setUint32(4,8036,true);wavView.setUint32(16,16,true);wavView.setUint16(20,1,true);wavView.setUint16(22,1,true);wavView.setUint32(24,8000,true);wavView.setUint32(28,8000,true);wavView.setUint16(32,1,true);wavView.setUint16(34,8,true);wavView.setUint32(40,8000,true);wav.fill(128,44);
window.archiveEntries=[{path:'reports/deep/results.txt',size:15,directory:false},{path:'reports/other.txt',size:12,directory:false},{path:'image.png',size:32,directory:false},{path:'empty/',size:0,directory:true}];window.uploads=[];

window.files=[image,doc,zip];window.mediaFiles=[audio,video];window.notebook=notebook;window.book=book;window.request=async(path,input)=>{window.calls.push({path,input});
if(path==='/api/attachments/ocr'){if(window.failOcr)throw Error('Local vision is busy');return {text:window.ocrText??'Release notes'}};
if(path==='/api/attachments/archive/list'){if(window.archiveFail)throw Error('Expanded ZIP exceeds preview limits');return {entries:window.archiveEntries}};
if(path==='/api/attachments/archive/read'){if(window.holdEntry){window.holdEntry=false;await new Promise(resolve=>window.releaseEntry=resolve)}if(window.entryFail)throw Error('Entry unavailable');const image=input.path==='image.png';return {path:input.path,name:input.path.split('/').at(-1),mime:image?'image/png':'text/plain',size:15,data:image?window.png.split(',')[1]:btoa(input.path==='reports/other.txt'?'Other result':'Selected result')}};
if(path==='/api/attachments/draft-guard')return {guard:'guard'};
if(path==='/api/attachments/commit-upload'){window.committed=(window.committed||[]).concat(input);const upload=window.uploads.find(item=>item.id===input.id);return {attachment:{id:input.id,name:upload.name,mime:'text/plain',size:15},revision:1,nextGuard:'next-guard'}};
if(path==='/api/attachments/recoverable-upload'){window.uploads.push(input);if(window.holdUpload){window.holdUpload=false;await new Promise(resolve=>window.releaseUpload=resolve)}if(window.preflightFail){window.preflightFail=false;throw Error('Upload not dispatched')}if(window.uploadFail){window.uploadFail=false;throw Error('Upload response lost')}return {attachment:{id:input.id,name:input.name,mime:'text/plain',size:15},revision:1}};
if(window.fail)throw Error('Attachment unavailable');if(path==='/api/tasks/images/read'){if(window.thumbnailFail)throw Error('Thumbnail unavailable');return {uri:window.png}};if(window.holdRead){await new Promise(resolve=>window.releaseRead=resolve)}return {documentPreview:input.previewDocument&&input.id==='book'?'Chapter on mobile':undefined,attachment:[...window.files,...window.mediaFiles,notebook,book].find(file=>file.id===input.id),data:input.id==='photo'?window.png.split(',')[1]:input.id==='audio'?btoa(String.fromCharCode(...wav)):input.id==='notebook'?notebookData:btoa('Release notes')}};
import {ConversationVisibilityContext} from './src/ui/content/conversation-visibility'
function App(){const [visible,setVisible]=useState(true);window.setVisible=setVisible;const [files,setFiles]=useState([image]),[revision,setRevision]=useState(0);window.refresh=()=>setRevision(value=>value+1);window.setFiles=setFiles;return <ConversationVisibilityContext.Provider value={visible}><main data-visible={visible} data-revision={revision} style={{padding:12}}><MessageAttachments taskId="task" files={files} removable edit={async id=>{window.edited.push(id)}} attachText={async(text,name)=>{window.ocrAttached={text,name}}} remove={id=>setFiles(files=>files.filter(file=>file.id!==id))} disabled={window.disabled}/><textarea aria-label="Message" defaultValue="Keep my draft"/></main></ConversationVisibilityContext.Provider>};createRoot(document.getElementById('app')).render(<App/>);`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    alias: {
      '@dovo/protocol': root + 'packages/protocol/src/index.ts',
      '@dovo/client-runtime': root + 'packages/client-runtime/src/index.ts',
    },
  },
  [
    {
      path: '../../composer/chat-image-edit-context',
      importer: component,
      contents:
        "import {createContext} from 'react';export const ChatImageEditContext=createContext(null);export const EditChatImage=()=>null;",
    },
    {
      path: 'expo-router',
      contents: `import {useSyncExternalStore} from 'react';export const useIsFocused=()=>useSyncExternalStore(callback=>{window.focusChanged=callback;return()=>{}},()=>window.focused!==false);`,
    },
    {
      path: 'react-native-webview',
      contents: `import {useEffect} from 'react';export const WebView=({source,accessibilityLabel,onMessage})=>{useEffect(()=>{const listener=event=>onMessage({nativeEvent:{data:event.detail}});window.addEventListener('media-probe',listener);return()=>window.removeEventListener('media-probe',listener)},[onMessage]);return <iframe title={accessibilityLabel} srcDoc={source.html.replace('<head>','<head><script>window.ReactNativeWebView={postMessage:value=>parent.dispatchEvent(new CustomEvent("media-probe",{detail:value}))}</script>')}/>};`,
    },
    {
      path: 'react-native',
      contents: `import {useEffect,useRef} from 'react';
export const AppState={currentState:'active',addEventListener:(_event,callback)=>{window.appListeners=(window.appListeners||0)+1;window.appStateChanged=callback;return {remove(){window.appListeners--}}}};
export const ActivityIndicator=({accessibilityLabel})=><span role="status" aria-label={accessibilityLabel}/>;
export const TextInput=({accessibilityLabel,value,onChangeText,style})=><textarea aria-label={accessibilityLabel} value={value} onChange={event=>onChangeText(event.target.value)} style={style}/>;
const css=s=>{const value=Array.isArray(s)?Object.assign({},...s):s;return {...value,...(value?.paddingHorizontal!==undefined?{paddingLeft:value.paddingHorizontal,paddingRight:value.paddingHorizontal}:{}),...(value?.paddingVertical!==undefined?{paddingTop:value.paddingVertical,paddingBottom:value.paddingVertical}:{})}};
export const View=({children,style,accessibilityLabel,onLayout})=>{const ref=useRef(null),callback=useRef(onLayout);callback.current=onLayout;useEffect(()=>{if(!callback.current)return;const observer=new ResizeObserver(([entry])=>callback.current?.({nativeEvent:{layout:entry.contentRect}}));observer.observe(ref.current);return()=>observer.disconnect()},[]);return <div ref={ref} aria-label={accessibilityLabel} style={{display:'flex',flexDirection:'column',minHeight:0,boxSizing:'border-box',borderStyle:'solid',borderWidth:0,...css(style)}}>{children}</div>};
export const Pressable=({children,onPress,disabled,style,accessibilityLabel})=><button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress} style={{display:'flex',border:0,font:'inherit',background:'transparent',boxSizing:'border-box',...css(typeof style==='function'?style({pressed:false}):style)}}>{children}</button>;
export const ScrollView=({children,style,contentContainerStyle,accessibilityLabel,keyboardShouldPersistTaps,maximumZoomScale,minimumZoomScale,horizontal})=><div aria-label={accessibilityLabel} data-keyboard-taps={keyboardShouldPersistTaps} data-max-zoom={maximumZoomScale} data-min-zoom={minimumZoomScale} style={{minHeight:0,overflowX:horizontal?'auto':undefined,overflowY:horizontal?'hidden':'auto',...css(style)}}><div style={{display:'flex',flexDirection:horizontal?'row':'column',width:horizontal?'max-content':undefined,...css(contentContainerStyle)}}>{children}</div></div>;
export const Image=({source,accessibilityLabel,style})=><img src={source?.uri} alt={accessibilityLabel} style={{objectFit:'contain',...css(style)}}/>;`,
    },
    {
      path: '../../../runtime/state/application-state',
      importer: component,
      contents: `export {useState as useApplicationState} from 'react';`,
    },
    {
      path: '../../runtime/state/application-state',
      importer: mobile + '/src/ui/controls',
      contents: `export {useState as useApplicationState} from 'react';`,
    },
    {
      path: '../../../runtime/connection/provider',
      importer: component,
      contents: `import {Effect} from 'effect';const request=(path,input)=>Effect.tryPromise({try:()=>window.request(path,input),catch:error=>error});export const useRuntime=()=>({connected:window.connected,snapshot:{documentAttachmentPreviewSupported:true},profile:{id:'host',connection:{address:'host',token:'token'}},callEffect:request,readEffect:request,readRuntimeEffect:(_profile,path,input)=>request(path,input),refreshRuntimeEffect:()=>Effect.void,finishAttachmentEffect:()=>Effect.void,reviewAttachments:()=>{window.reviews=(window.reviews||0)+1},attachmentPendingEffect:()=>window.pendingReadFail?Effect.fail(Error('Storage unavailable')):Effect.succeed(!window.noPending),requestAttachmentEffect:(_profile,input)=>request('/api/attachments/recoverable-upload',input)});`,
    },
    {
      path: '../../../ui/theme',
      importer: component,
      contents: `export const useTheme=()=>({colors:{text:'#eee',muted:'#aaa',surface:'#202020',border:'#333',selection:'#444'},styles:{screen:{flex:1,backgroundColor:'#111'},content:{padding:16,gap:12},text:{color:'#eee'},error:{color:'#f88'}}});`,
    },
    {
      path: '../../../ui/content/markdown',
      importer: component,
      contents:
        'export const Markdown=({text,taskId})=><div data-markdown-owner={taskId}>{text}</div>;',
    },
    {
      path: '../../../ui/content/text',
      importer: component,
      contents: `export const Text=({children,style,numberOfLines,accessibilityRole})=><span role={accessibilityRole} style={{...(Array.isArray(style)?Object.assign({},...style):style),...(numberOfLines===1?{whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}:{})}}>{children}</span>;`,
    },
    {
      path: '../../../ui/controls/icon',
      importer: component,
      contents: `export const Icon=({name,size})=><svg aria-hidden="true" data-icon={name} width={size} height={size} style={{flexShrink:0}}/>;`,
    },
    {
      path: '../../../ui/controls/icon-button',
      importer: component,
      contents: `export const IconButton=({label,icon,onPress,disabled,variant})=><button aria-label={label} data-icon={icon} data-variant={variant} disabled={disabled} onClick={onPress} style={{width:44,height:44,flexShrink:0,borderRadius:22}}/>;`,
    },
    {
      path: '../../../ui/controls/action',
      importer: component,
      contents: `export const Action=({label,onPress,disabled})=><button aria-label={label} disabled={disabled} onClick={onPress}>{label}</button>;`,
    },
    {
      path: '../../../ui/layout/safe-modal',
      importer: component,
      contents: `export const SafeModal=({visible,children})=>visible?<div role="dialog" style={{position:"fixed",inset:0,display:"flex",flexDirection:"column"}}>{children}</div>:null;`,
    },
    {
      path: 'expo-file-system',
      contents: `export const Paths={cache:'cache'};
const entries=new Map();window.shareExports=entries;
const uri=(parent,name)=>[typeof parent==='string'?parent:parent.uri,name].filter(value=>value!==undefined).join('/');
export class Directory{
  constructor(parent,name){this.uri=uri(parent,name)}
  get exists(){return entries.has(this.uri)}
  create({intermediates}={}){if(intermediates){const parts=this.uri.split('/');for(let i=1;i<parts.length;i++){const parent=new Directory(parts.slice(0,i).join('/'));if(!parent.exists)parent.create()}}entries.set(this.uri,{entry:this,modificationTime:Date.now()})}
  list(){return [...entries.values()].map(value=>value.entry).filter(entry=>entry.uri.slice(0,entry.uri.lastIndexOf('/'))===this.uri)}
  info(){return entries.get(this.uri)}
  delete(){for(const path of entries.keys())if(path===this.uri||path.startsWith(this.uri+'/'))entries.delete(path);window.deleted=(window.deleted||[]).concat(this.uri)}
}
export class File{
  constructor(parent,name){this.uri=uri(parent,name)}
  get exists(){return entries.has(this.uri)}
  async write(data,options){await Promise.resolve();entries.set(this.uri,{entry:this,modificationTime:Date.now()});window.writes.push({uri:this.uri,data,options})}
  info(){return entries.get(this.uri)}
}`,
    },
    {
      path: 'expo-sharing',
      contents: `export const isAvailableAsync=async()=>window.sharingAvailable;export const shareAsync=async(uri,options)=>{window.shared.push({uri,options});if(window.holdShare)await new Promise(resolve=>window.finishShare=resolve);if(window.shareError)throw Error('Share cancelled by system')};`,
    },
  ],
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent(
    '<style>body{margin:0;background:#111;font-family:system-ui}button{padding:0}textarea{margin-top:8px}</style><div id="app"></div>',
  )
  await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 32
    window.png = canvas.toDataURL()
  })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const rows = page.getByLabel('Draft attachments', { exact: true })
  const preview = rows.getByRole('button', { name: /^Preview / }).first()
  const edit = rows.getByRole('button', { name: /^Edit / })
  const remove = rows.getByRole('button', { name: /^Remove / }).first()
  await preview.waitFor()
  await rows.getByRole('button', { name: /^Extract text from / }).click()
  const extracted = page.getByRole('textbox', { name: 'Extracted text' })
  await extracted.waitFor()
  assert.equal(await extracted.inputValue(), 'Release notes')
  await extracted.fill('Checked release notes')
  await page.getByRole('button', { name: 'Attach text file' }).click()
  assert.deepEqual(await page.evaluate(() => window.ocrAttached), {
    text: 'Checked release notes',
    name: 'Schermafbeelding 2026-10-24 om 09.01 — a very long filename-ocr.txt',
  })
  assert.equal(
    await page.getByRole('textbox', { name: 'Message', exact: true }).inputValue(),
    'Keep my draft',
  )
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 844 })
    const tile = await preview.evaluate((node) => {
      const box = node.parentElement.getBoundingClientRect()
      return { width: box.width, height: box.height }
    })
    assert.ok(tile.width >= 72 && tile.width <= 74, `Unexpected image tile width ${tile.width}`)
    assert.ok(tile.height >= 72 && tile.height <= 74, `Unexpected image tile height ${tile.height}`)
    assert.ok((await edit.boundingBox()).width >= 20)
    assert.ok((await remove.boundingBox()).height >= 20)
    assert.equal(await edit.innerText(), '')
    assert.equal(await remove.innerText(), '')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
  assert.equal(await rows.getAttribute('data-keyboard-taps'), 'always')
  await edit.click()
  assert.deepEqual(await page.evaluate(() => window.edited), ['photo'])
  await preview.click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  const close = dialog.getByRole('button', { name: 'Close preview', exact: true })
  const share = dialog.getByRole('button', { name: 'Share file', exact: true })
  const imagePreview = dialog.getByLabel('Image preview', { exact: true })
  for (const size of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 1024, height: 768 },
  ]) {
    await page.setViewportSize(size)
    await page.waitForFunction(
      () =>
        Math.abs(document.querySelector('[aria-label="Image preview"] img').width - innerWidth) <
          1 &&
        Math.abs(
          document.querySelector('[aria-label="Image preview"] img').height - (innerHeight - 60),
        ) < 1,
    )
    const closeBox = await close.boundingBox()
    const shareBox = await share.boundingBox()
    const imageBox = await imagePreview.getByRole('img').boundingBox()
    assert.equal(closeBox.width, 44)
    assert.equal(closeBox.height, 44)
    assert.equal(closeBox.x + closeBox.width, size.width - 16)
    assert.equal(closeBox.y, 8)
    assert.equal(shareBox.y, closeBox.y)
    assert.equal(shareBox.x + shareBox.width + 8, closeBox.x)
    assert.equal(imageBox.y, 60)
    assert.equal(imageBox.height, size.height - 60)
    assert.equal(await close.innerText(), '')
    assert.equal(await share.innerText(), '')
    assert.equal(await close.getAttribute('data-variant'), 'bordered')
    assert.equal(await share.getAttribute('data-variant'), 'bordered')
    assert.equal(await dialog.evaluate((node) => node.scrollWidth), size.width)
  }
  assert.equal(await imagePreview.getAttribute('data-max-zoom'), '4')
  assert.equal(await imagePreview.getAttribute('data-min-zoom'), '1')
  assert.equal(
    await share.evaluate((node) => !!node.closest('[aria-label="Image preview"]')),
    false,
  )
  // Simulate image zoom/pan without changing the independent toolbar's frame.
  const toolbarBox = await close.boundingBox()
  await imagePreview.getByRole('img').evaluate((node) => {
    node.style.transform = 'scale(3) translate(-40px, 20px)'
  })
  assert.deepEqual(await close.boundingBox(), toolbarBox)
  await page.evaluate(() => {
    window.sharingAvailable = false
  })
  await share.click()
  await dialog.getByRole('alert').waitFor()
  assert.match(await dialog.getByRole('alert').innerText(), /sharing is unavailable/)
  await page.evaluate(() => {
    window.sharingAvailable = true
    window.holdShare = true
  })
  await share.click()
  await page.waitForFunction(() => !!window.finishShare)
  assert.equal(await share.isDisabled(), true)
  assert.equal(await close.isEnabled(), true)
  const sharedImage = await page.evaluate(() => window.shared)
  assert.equal(sharedImage.length, 1)
  assert.match(
    sharedImage[0].uri,
    /^cache\/attachment-share-exports\/[^/]+\/Schermafbeelding 2026-10-24 om 09\.01 — a very long filename\.jpg$/,
  )
  assert.deepEqual(sharedImage[0].options, { mimeType: 'image/jpeg' })
  assert.deepEqual(await page.evaluate(() => window.writes[0].options), { encoding: 'base64' })
  assert.equal(await page.evaluate(() => window.writes[0].data === window.png.split(',')[1]), true)
  await close.click()
  await dialog.waitFor({ state: 'detached' })
  await page.evaluate(() => {
    window.finishShare()
    window.holdShare = false
  })
  await page.waitForFunction(() => !document.querySelector('[aria-label^="Preview "]').disabled)
  await page.waitForFunction(() =>
    window.shareExports.has(window.shared[0].uri.replace(/[^/]+$/, '.shared')),
  )
  assert.equal(await page.evaluate(() => window.shareExports.has(window.shared[0].uri)), true)
  await page.evaluate(() => window.setFiles(window.files.slice(0, 2)))
  await rows.getByRole('button', { name: 'Preview Notes for the release.txt' }).click()
  await dialog.getByText('Release notes').waitFor()
  assert.equal(await dialog.getByRole('img').count(), 0)
  await page.evaluate(() => {
    window.shareError = true
  })
  await share.click()
  await dialog
    .getByRole('alert')
    .getByText(/Share cancelled by system/)
    .waitFor()
  assert.equal(await share.isEnabled(), true)
  assert.equal(await page.evaluate(() => window.shareExports.has(window.shared.at(-1).uri)), false)
  await close.click()
  await page.evaluate(() =>
    window.setFiles([...window.files.slice(0, 2), window.notebook, window.book]),
  )
  await rows.getByRole('button', { name: 'Preview results.ipynb' }).click()
  await dialog.locator('[data-markdown-owner="task"]').getByText('**Notebook result**').waitFor()
  await close.click()
  await rows.getByRole('button', { name: 'Preview reader.epub' }).click()
  await dialog.getByText('Chapter on mobile').waitFor()
  assert.equal(await page.evaluate(() => window.calls.at(-1).input.previewDocument), true)
  await close.click()
  await page.evaluate(() => {
    window.fail = true
  })
  await preview.click()
  await page
    .getByRole('alert')
    .getByText(/Attachment unavailable/)
    .waitFor()
  await page.evaluate(() => {
    window.fail = false
    window.disabled = true
    window.refresh()
  })
  await page.waitForFunction(() => document.querySelector('[aria-label^="Preview "]')?.disabled)
  assert.equal(await preview.isDisabled(), true)
  assert.equal(await edit.isDisabled(), true)
  await page.evaluate(() => {
    window.disabled = false
    window.connected = false
    window.refresh()
  })
  await page.waitForFunction(() => document.querySelector('[aria-label^="Remove "]')?.disabled)
  assert.equal(await remove.isDisabled(), true)
  await page.evaluate(() => {
    window.connected = true
    window.thumbnailFail = true
    window.setFiles([
      ...window.files.slice(0, 2),
      ...Array.from({ length: 5 }, (_, i) => ({ ...window.files[1], id: 'extra-' + i })),
    ])
  })
  await page.waitForFunction(() => {
    const strip = document.querySelector('[aria-label="Draft attachments"]')
    return Boolean(strip && strip.scrollWidth > strip.clientWidth)
  })
  assert.ok((await rows.boundingBox()).height <= 146)
  await page.getByLabel('Preview unavailable: Thumbnail unavailable', { exact: true }).waitFor()
  assert.equal(await page.getByRole('textbox', { name: 'Message' }).inputValue(), 'Keep my draft')
  await remove.click()
  await edit.waitFor({ state: 'detached' })
  assert.equal(await edit.count(), 0)
  assert.equal(await rows.getByText('32 B').count(), 6)
  // ZIP browsing loads only directory metadata until an entry is selected.
  await page.evaluate(() => {
    window.thumbnailFail = false
    window.shareError = false
    window.setFiles(window.files)
  })
  await rows
    .getByRole('button', { name: 'Preview Build artifacts and supporting reports.zip' })
    .click()
  const archive = page.getByRole('dialog')
  await archive.getByRole('button', { name: 'Open folder reports' }).waitFor()
  assert.equal(
    await page.evaluate(() =>
      window.calls.some(
        (call) => call.path === '/api/attachments/read' && call.input.id === 'archive',
      ),
    ),
    false,
  )
  await archive.getByRole('button', { name: 'Open folder reports' }).click()
  await archive.getByRole('button', { name: 'Open folder deep' }).click()
  await archive.getByRole('button', { name: 'Preview file results.txt' }).click()
  await archive.getByText('Selected result', { exact: true }).waitFor()
  for (const size of [
    { width: 320, height: 400 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(size)
    assert.equal(await archive.evaluate((node) => node.scrollWidth), size.width)
    for (const label of [
      'Back to archive folder',
      'Share selected file',
      'Close archive',
      'Attach selected file to draft',
    ]) {
      const box = await archive.getByRole('button', { name: label, exact: true }).boundingBox()
      assert.ok(box.height >= 44)
      assert.ok(box.x >= 0 && box.x + box.width <= size.width)
      assert.ok(box.y >= 0 && box.y + box.height <= size.height)
    }
  }
  await page.evaluate(() => {
    window.preflightFail = true
    window.noPending = true
  })
  await archive.getByRole('button', { name: 'Attach selected file to draft' }).click()
  await archive.getByRole('alert').getByText('Upload not dispatched').waitFor()
  assert.equal(
    await archive.getByRole('button', { name: 'Attach selected file to draft' }).isEnabled(),
    true,
  )
  await page.evaluate(() => {
    window.uploadFail = true
    window.noPending = false
  })
  await archive.getByRole('button', { name: 'Attach selected file to draft' }).click()
  await archive.getByRole('alert').getByText('Upload response lost').waitFor()
  await archive.getByRole('button', { name: 'Check saved uploads' }).waitFor()
  assert.equal(
    await archive.getByRole('button', { name: 'Check saved uploads' }).isDisabled(),
    true,
  )
  const uploads = await page.evaluate(() => window.uploads)
  assert.equal(uploads.length, 2)
  assert.equal(uploads[0].id, uploads[1].id)
  assert.equal(uploads[0].detached, true)
  assert.equal(uploads[0].name, 'results.txt')
  assert.equal(uploads[0].data, Buffer.from('Selected result').toString('base64'))
  assert.equal(await page.getByRole('textbox', { name: 'Message' }).inputValue(), 'Keep my draft')
  await archive.getByRole('button', { name: 'Share selected file' }).click()
  await page.waitForFunction(() =>
    window.shared.some((share) => share.uri.endsWith('/results.txt')),
  )
  await page.waitForFunction(() =>
    window.writes.some(
      (write) => write.uri === window.shared.at(-1).uri.replace(/[^/]+$/, '.shared'),
    ),
  )
  assert.equal(await page.evaluate(() => window.shareExports.has(window.shared.at(-1).uri)), true)
  await archive.getByRole('button', { name: 'Back to archive folder' }).click()
  await archive.getByRole('button', { name: 'Parent archive folder' }).click()
  await archive.getByRole('button', { name: 'Preview file other.txt' }).waitFor()
  await archive.getByRole('button', { name: 'Preview file other.txt' }).click()
  await archive.getByText('Other result', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.preflightFail = true
    window.pendingReadFail = true
  })
  await archive.getByRole('button', { name: 'Attach selected file to draft' }).click()
  await archive.getByRole('alert').getByText('Upload not dispatched').waitFor()
  assert.equal(
    await archive.getByRole('button', { name: 'Check saved uploads' }).isDisabled(),
    true,
  )
  await page.evaluate(() => {
    window.pendingReadFail = false
  })
  await archive.getByRole('button', { name: 'Back to archive folder' }).click()
  await page.evaluate(() => (window.holdEntry = true))
  await archive.getByRole('button', { name: 'Preview file other.txt' }).click()
  await page.waitForFunction(() => !!window.releaseEntry)
  await archive.getByRole('button', { name: 'Back to archive folder' }).click()
  await archive.getByRole('button', { name: 'Open folder deep' }).click()
  await archive.getByRole('button', { name: 'Preview file results.txt' }).click()
  await archive.getByText('Selected result', { exact: true }).waitFor()
  await page.evaluate(() => window.releaseEntry())
  await archive.getByText('Selected result', { exact: true }).waitFor()
  assert.equal(await archive.getByText('Other result', { exact: true }).count(), 0)
  await archive.getByRole('button', { name: 'Back to archive folder' }).click()
  await archive.getByRole('button', { name: 'Parent archive folder' }).click()
  await archive.getByRole('button', { name: 'Parent archive folder' }).click()
  await archive.getByRole('button', { name: 'Preview file image.png' }).click()
  await archive.getByRole('img', { name: 'image.png' }).waitFor()
  await archive.getByRole('button', { name: 'Attach selected file to draft' }).click()
  await archive.getByRole('button', { name: 'Attached to draft' }).waitFor()
  assert.equal(await page.evaluate(() => window.committed.length), 1)
  await page.evaluate(() => {
    window.connected = false
    window.refresh()
  })
  await archive.getByRole('alert').getByText('Reconnect to browse this ZIP.').waitFor()
  assert.equal(await archive.getByRole('button', { name: 'Share ZIP' }).isDisabled(), true)
  assert.equal(await archive.getByRole('button', { name: 'Close archive' }).isEnabled(), true)
  await archive.getByRole('button', { name: 'Close archive' }).click()
  await page.evaluate(() => {
    window.connected = true
    window.archiveFail = true
    window.refresh()
  })
  await rows
    .getByRole('button', { name: 'Preview Build artifacts and supporting reports.zip' })
    .click()
  await archive.getByRole('alert').getByText('Expanded ZIP exceeds preview limits').waitFor()
  await archive.getByRole('button', { name: 'Share ZIP' }).click()
  await page.waitForFunction(() =>
    window.shared.some((share) =>
      share.uri.endsWith('/Build artifacts and supporting reports.zip'),
    ),
  )
  await page.evaluate(() => (window.archiveFail = false))
  await archive.getByRole('button', { name: 'Retry archive' }).click()
  await archive.getByRole('button', { name: 'Open folder empty' }).click()
  await archive.getByText('This folder is empty.').waitFor()
  await archive.getByRole('button', { name: 'Close archive' }).click()
  await rows
    .getByRole('button', { name: 'Preview Build artifacts and supporting reports.zip' })
    .click()
  await archive.getByRole('button', { name: 'Preview file image.png' }).click()
  await archive.getByRole('img', { name: 'image.png' }).waitFor()
  const reviewsBeforeClose = await page.evaluate(() => window.reviews || 0)
  await page.evaluate(() => {
    window.holdUpload = true
  })
  await archive.getByRole('button', { name: 'Attach selected file to draft' }).click()
  await page.waitForFunction(() => !!window.releaseUpload)
  await archive.getByRole('button', { name: 'Close archive' }).click()
  await page.evaluate(() => window.releaseUpload())
  await page.waitForFunction((previous) => window.reviews > previous, reviewsBeforeClose)
  assert.equal(await page.evaluate(() => window.committed.length), 1)
  await page.evaluate(() => window.setFiles(window.mediaFiles))
  await page.clock.install()
  assert.equal(await page.evaluate(() => window.appListeners || 0), 0)
  for (const [name, tag] of [
    ['recording.wav', 'audio'],
    ['movie.mp4', 'video'],
  ]) {
    await rows.getByRole('button', { name: `Preview ${name}` }).click()
    const frame = dialog.locator('iframe')
    await frame.waitFor()
    const media = frame.contentFrame().locator(tag)
    await media.waitFor()
    assert.equal(await media.getAttribute('controls'), '')
    assert.equal(await media.getAttribute('autoplay'), null)
    assert.equal(await media.getAttribute('playsinline'), '')
    await page.waitForFunction((label) => {
      const frame = document.querySelector(`iframe[title="Play ${label}"]`)
      return frame?.contentDocument?.querySelector('audio, video')?.src.startsWith('blob:')
    }, name)
    if (tag === 'audio') {
      await media.evaluate(async (element) => {
        await element.play()
      })
      assert.equal(await media.evaluate((element) => element.paused), false)
      await media.dispatchEvent('waiting')
      await page.clock.fastForward(10001)
      await dialog
        .getByRole('alert')
        .getByText('Unable to play this file. Share it to open elsewhere.')
        .waitFor()
      await media.dispatchEvent('playing')
      await dialog.getByRole('alert').waitFor({ state: 'detached' })
    } else {
      await dialog
        .getByRole('alert')
        .getByText('Unable to play this file. Share it to open elsewhere.')
        .waitFor()
    }
    await dialog.getByRole('button', { name: 'Close preview' }).click()
    await dialog.waitFor({ state: 'detached' })
  }
  await rows.getByRole('button', { name: 'Preview recording.wav' }).click()
  await dialog.locator('iframe').waitFor()
  await page.evaluate(() => window.appStateChanged('background'))
  await dialog.waitFor({ state: 'detached' })
  await rows.getByRole('button', { name: 'Preview movie.mp4' }).click()
  await dialog.locator('iframe').waitFor()
  await page.evaluate(() => window.setVisible(false))
  await page.locator('main[data-visible="false"]').waitFor()
  await page.evaluate(() => window.setVisible(true))
  await page.locator('main[data-visible="true"]').waitFor()
  assert.equal(
    await dialog.count(),
    0,
    'Returning to a retained thread must leave the video closed',
  )
  await rows.getByRole('button', { name: 'Preview movie.mp4' }).click()
  await dialog.locator('iframe').waitFor()
  await page.evaluate(() => {
    window.focused = false
    window.focusChanged()
  })
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.appListeners), 0)
  await page.evaluate(() => {
    window.focused = true
    window.holdRead = true
  })
  await rows.getByRole('button', { name: 'Preview movie.mp4' }).click()
  await page.waitForFunction(() => !!window.releaseRead && window.appListeners === 1)
  await page.evaluate(() => window.setVisible(false))
  await page.locator('main[data-visible="false"]').waitFor()
  await page.evaluate(() => window.setVisible(true))
  await page.locator('main[data-visible="true"]').waitFor()
  await page.evaluate(() => {
    window.releaseRead()
    window.releaseRead = null
  })
  await page.waitForFunction(() => window.appListeners === 0)
  assert.equal(await dialog.count(), 0, 'A delayed video read must not reopen the preview')

  await rows.getByRole('button', { name: 'Preview recording.wav' }).click()
  await page.waitForFunction(() => !!window.releaseRead && window.appListeners === 1)
  await page.evaluate(() => window.appStateChanged('background'))
  await page.evaluate(() => window.releaseRead())
  await page.waitForFunction(() => window.appListeners === 0)
  assert.equal(await dialog.count(), 0)
  await page.evaluate(() => {
    window.releaseRead = null
  })
  await rows.getByRole('button', { name: 'Preview recording.wav' }).click()
  await page.waitForFunction(() => !!window.releaseRead && window.appListeners === 1)
  await page.evaluate(() => {
    window.focused = false
    window.focusChanged()
    window.releaseRead()
  })
  await page.waitForFunction(() => window.appListeners === 0)
  assert.equal(await dialog.count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Mobile attachment rows: responsive geometry, bounded list, icon actions, fixed preview toolbar, responsive zoom viewport, native sharing, bounded ZIP browsing, folder navigation, file/image previews, draft attachment retry identity, stale-reply isolation, fallbacks, disabled/offline controls and draft preservation passed (browser adapters).',
  )
} finally {
  await browser.close()
}
