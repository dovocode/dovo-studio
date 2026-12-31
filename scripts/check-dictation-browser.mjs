import { build } from 'esbuild'
import { addDesktopStyles, chromium } from './browser/harness.mjs'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const built = await build({
  stdin: {
    contents: `
      import {createRoot} from 'react-dom/client';
      import {useState,useRef,useSyncExternalStore} from 'react';
      import {TooltipProvider} from '@dovo/studio-ui';
      import {ComposerDictation} from './src/chat/composer/composer-dictation';
      import {QuoteSelection} from './src/chat/thread/quote-selection';
      import {SpeechSettings} from '../studio-shell/src/app-settings/speech';
      import {DictationNotice} from '../studio-shell/src/dictation-notice';
      import {createComposerDraft} from './src/chat/composer/composer-draft';
      window.statusCalls=0;window.cancelled=[];window.installCalls=0;window.audioBytes=0;window.installed=localStorage.getItem('dictation-test-installed')==='true';window.failInstall=false;window.failTranscribe=false;window.downloading=false;
      const listeners=new Map();
      window.dovo={dictation:{
        status:async()=>{window.statusCalls++;return {engine:true,appleSpeech:true,model:window.installed,downloading:window.downloading,downloaded:window.downloading?19365762:0}},
        install:async()=>{window.installCalls++;if(window.failInstall)throw Error('Download failed');window.downloading=true;try {await new Promise((resolve,reject)=>{window.completeInstall=resolve;window.rejectInstall=reject});window.installed=true;localStorage.setItem('dictation-test-installed','true')}finally{window.downloading=false}},
        start:async(id,language,provider)=>{window.language=language;window.speechEngine=provider;window.audioBytes=0;window.sessionId=id},
        feed:async(id,pcm)=>{window.audioBytes+=pcm.byteLength;listeners.get(id)?.({type:'text',text:'Fix de desktop'})},
        finish:()=>new Promise((resolve,reject)=>{window.complete=()=>window.failTranscribe?reject(Error('Transcription failed')):resolve('Fix de desktop app.');window.resolveLate=resolve}),
        subscribe:(id,listener)=>{listeners.set(id,listener);return()=>listeners.delete(id)},
        cancel:async(id)=>{window.cancelled.push(id);if(window.downloading)window.rejectInstall(Error('Download cancelled'))}
      }};
      function Editor({id}){const[controller]=useState(()=>createComposerDraft('Existing text.',()=>{}));const input=useRef(null);const[active,setActive]=useState(false);const[feedback,setFeedback]=useState(null);const[quoting,setQuoting]=useState(false);const text=useSyncExternalStore(controller.subscribe,()=>controller.text);window.edit=(value)=>controller.update(value);window.text=()=>controller.text;return <section aria-label="Active composer"><div ref={setFeedback}/><textarea ref={input} aria-label="Message" value={text} readOnly={active} onChange={event=>controller.update(event.target.value)}/><ComposerDictation taskId={"task-"+id} controller={controller} input={input} disabled={false} onActive={setActive} feedbackTarget={feedback}/><button disabled={active}>Send</button><button onClick={()=>setQuoting(true)}>Quote selection</button>{quoting&&<QuoteSelection taskId={"task-"+id} messageId="reply-1" text="Use an explicit quote." onClose={()=>setQuoting(false)} onQuote={reply=>controller.update(controller.text+'\\n\\n'+reply)}/>}</section>}
      function App(){const[key,setKey]=useState(0);window.switchThread=()=>setKey(value=>value+1);window.navigateThread=id=>setKey(Number(id.replace('task-','')));return <TooltipProvider><SpeechSettings/><DictationNotice/><Editor key={key} id={key}/></TooltipProvider>};
      createRoot(document.getElementById('app')).render(<App/>);
    `,
    resolveDir: fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url)),
    loader: 'tsx',
  },
  plugins: [
    {
      name: 'speech-workspace',
      setup(builder) {
        builder.onResolve({ filter: /^@dovo\/studio-core$/ }, () => ({
          path: 'core',
          namespace: 'speech-workspace',
        }))
        builder.onLoad({ filter: /.*/, namespace: 'speech-workspace' }, () => ({
          contents: `export * from '${fileURLToPath(new URL('../packages/studio-core/src/index.ts', import.meta.url))}';export const useStudioHost=()=>({navigate:target=>window.navigateThread(target.entityId)});export const useWorkspace=()=>({workspace:{tasks:[]},snapshot:{},connection:null,request:async()=>{throw Error('Unexpected runtime request')}});export const useWorkspaceSelector=(select)=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));`,
          loader: 'tsx',
          resolveDir: fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url)),
        }))
      },
    },
  ],
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const browser = await chromium.launch({
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
})
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  page.on('console', (message) => {
    if (message.type() === 'error') console.error(message.text())
  })
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error(error.message)
  })
  await page.route('https://dovo.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<meta charset="utf-8"><div id="app"></div>' }),
  )
  await page.goto('https://dovo.test/')
  await addDesktopStyles(page)
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const mic = page.getByRole('button', { name: 'Dictate message', exact: true })
  const composer = page.getByRole('region', { name: 'Active composer' })
  const notice = page.getByRole('complementary', { name: 'Dictation', exact: true })
  const recording = page.getByRole('button', { name: 'Stop dictation', exact: true }).first()
  const download = page.getByRole('button', {
    name: 'Download TinyASR (Telegram) (38 MB)',
    exact: true,
  })
  const enabled = page.getByRole('switch', { name: 'Enable dictation', exact: true })
  await download.waitFor()
  assert.equal(await mic.count(), 0, 'dictation is opt-in')
  assert.equal(await enabled.isChecked(), false)
  assert.equal(await enabled.isDisabled(), true)
  assert.equal(
    await page.evaluate(() => window.installCalls),
    0,
    'download requires an explicit click',
  )
  await page.evaluate(() => {
    window.failInstall = true
  })
  await download.click()
  await page.getByRole('alert').filter({ hasText: 'Download failed' }).waitFor()
  await page.evaluate(() => {
    window.failInstall = false
  })
  await download.click()
  await page
    .getByRole('status')
    .filter({ hasText: 'Downloading TinyASR (Telegram)… 50%' })
    .waitFor()
  await page.getByRole('button', { name: 'Cancel download', exact: true }).first().click()
  await page.getByRole('alert').filter({ hasText: 'Download cancelled' }).waitFor()
  await download.click()
  await page.waitForFunction(() => window.downloading)
  await page.evaluate(() => window.completeInstall())
  await mic.waitFor()
  assert.equal(await enabled.isChecked(), true)
  await page.getByRole('combobox', { name: 'Dictation language', exact: true }).click()
  await page.getByRole('option', { name: 'Greek', exact: true }).click()
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.app-preferences.v1')).dictationLanguage === 'el-GR',
  )
  await page.getByRole('combobox', { name: 'Dictation language', exact: true }).click()
  await page.getByRole('option', { name: 'Dutch', exact: true }).waitFor({ state: 'visible' })
  await page.waitForFunction(() => document.activeElement?.closest('[role=listbox]'))
  await page.keyboard.type('Dutch')
  await page.waitForFunction(() => document.activeElement?.textContent?.includes('Dutch'))
  await page.keyboard.press('Enter')
  await page.waitForFunction(
    () => JSON.parse(localStorage.getItem('dovo.app-preferences.v1')).dictationLanguage === 'nl-NL',
  )
  await enabled.click()
  await mic.waitFor({ state: 'hidden' })
  await enabled.click()
  await mic.waitFor()
  const record = async () => {
    await mic.click()
    await recording.waitFor()
    assert.equal(await notice.count(), 0, 'the visible composer owns the recording controls')
    assert.equal(await page.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true)
    // Wait for actual worklet PCM rather than calling a mocked recording implementation.
    await composer.getByRole('textbox', { name: 'Live dictation preview', exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.language), 'nl-NL')
    await recording.click()
    await page.waitForFunction(() => window.complete && window.audioBytes > 320)
  }
  const input = page.getByRole('textbox', { name: 'Message', exact: true })
  await input.focus()
  await input.evaluate((field) => field.setSelectionRange(0, 8))
  await record()
  await page.evaluate(() => window.complete())
  await page.waitForFunction(() => window.text() === 'Fix de desktop app. text.')
  assert.equal(await page.getByRole('button', { name: 'Send', exact: true }).isDisabled(), false)

  await page.evaluate(() => {
    window.complete = null
  })
  await record()
  await page.evaluate(() => window.edit('Typed while transcribing'))
  await page.evaluate(() => window.complete())
  await page.getByRole('textbox', { name: 'Dictation transcript', exact: true }).waitFor()
  assert.equal(await input.inputValue(), 'Typed while transcribing')
  await page.getByRole('button', { name: 'Insert transcript', exact: true }).click()
  assert.equal(await input.inputValue(), 'Typed while transcribing Fix de desktop app.')

  await page.evaluate(() => {
    window.complete = null
    window.failTranscribe = true
  })
  await record()
  await page.evaluate(() => window.complete())
  await composer.getByRole('alert').filter({ hasText: 'Transcription failed' }).waitFor()
  assert.equal(await notice.count(), 0)
  assert.equal(await input.inputValue(), 'Typed while transcribing Fix de desktop app.')
  await page.getByRole('button', { name: 'Cancel dictation', exact: true }).click()
  await page.evaluate(() => {
    window.failTranscribe = false
    window.complete = null
  })
  await record()
  await page.evaluate(() => window.resolveLate(''))
  await composer.getByRole('alert').filter({ hasText: 'No speech was detected' }).waitFor()
  assert.equal(await notice.count(), 0)
  await composer.getByRole('button', { name: 'Cancel dictation', exact: true }).click()
  await page.evaluate(() => {
    window.complete = null
  })

  await record()
  await page.getByRole('button', { name: 'Cancel dictation', exact: true }).click()
  await page.evaluate(() => window.resolveLate('MUST NOT APPEAR'))
  assert.equal(await input.inputValue(), 'Typed while transcribing Fix de desktop app.')
  await page.evaluate(() => {
    window.complete = null
  })
  await record()
  await page.evaluate(() => window.switchThread())
  await notice.getByRole('button', { name: 'Return to thread' }).waitFor()
  await page.evaluate(() => window.resolveLate('WRONG THREAD'))
  await page.waitForFunction(() => window.text() === 'Existing text.')
  await page.getByRole('textbox', { name: 'Dictation transcript', exact: true }).waitFor()
  assert.equal(
    await page.getByRole('button', { name: 'Insert transcript', exact: true }).count(),
    0,
  )
  await notice.getByRole('button', { name: 'Return to thread' }).click()
  await composer.getByRole('textbox', { name: 'Dictation transcript', exact: true }).waitFor()
  assert.equal(await notice.count(), 0)
  await composer.getByRole('button', { name: 'Cancel dictation', exact: true }).click()
  await mic.click()
  await recording.waitFor()
  await page.keyboard.press('Escape')
  await mic.waitFor()
  assert.equal(await page.evaluate(() => window.cancelled.length >= 3), true)

  const openQuote = async () => {
    await page.getByRole('button', { name: 'Quote selection', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Quote selection' })
    const source = dialog.getByRole('textbox', { name: 'Response text' })
    await source.focus()
    await source.press('Control+a')
    await dialog.getByRole('button', { name: 'Add quote to draft' }).waitFor()
    return dialog
  }
  await page.evaluate(() => {
    window.complete = null
  })
  await input.focus()
  await input.press('End')
  await record()
  let quote = await openQuote()
  await quote.getByRole('textbox', { name: 'Comment on selected text' }).fill('Discard this')
  await quote.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(await input.inputValue(), 'Existing text.')
  await page.evaluate(() => window.resolveLate('Keep this dictation'))
  await page.waitForFunction(() => window.text() === 'Existing text. Keep this dictation')

  const engine = page.getByRole('combobox', { name: 'Speech engine' })
  await engine.click()
  await page.getByRole('option', { name: 'Apple Speech', exact: true }).click()
  assert.equal(await download.count(), 0)
  quote = await openQuote()
  await page.evaluate(() => {
    window.complete = null
  })
  await quote.getByRole('button', { name: 'Dictate comment', exact: true }).click()
  await page.waitForFunction(() => window.audioBytes > 320 && window.speechEngine === 'apple')
  assert.equal(await quote.getByRole('button', { name: 'Add quote to draft' }).isDisabled(), true)
  await quote.getByRole('button', { name: 'Stop dictation', exact: true }).click()
  await page.waitForFunction(() => window.complete)
  await page.evaluate(() => window.resolveLate('Check this part'))
  await page.waitForFunction(() =>
    [...document.querySelectorAll('textarea')].some((input) => input.value === 'Check this part'),
  )
  await quote.getByRole('button', { name: 'Add quote to draft' }).click()
  assert.match(
    await input.inputValue(),
    /"reply-1".*\n> Use an explicit quote\.\n\nCheck this part/,
  )
  const confirmed = await input.inputValue()
  quote = await openQuote()
  await page.evaluate(() => {
    window.complete = null
  })
  await quote.getByRole('button', { name: 'Dictate comment', exact: true }).click()
  await quote.getByRole('button', { name: 'Stop dictation', exact: true }).click()
  await page.waitForFunction(() => window.complete)
  await quote.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.waitForFunction(() => window.cancelled.includes(window.sessionId))
  await page.evaluate(() => window.resolveLate('Discard late transcript'))
  assert.equal(await input.inputValue(), confirmed)
  await engine.click()
  await page.getByRole('option', { name: 'Local (TinyASR (Telegram))' }).click()
  await page
    .getByRole('status')
    .filter({ hasText: 'Bundled · ready for offline dictation' })
    .waitFor()
  await page.getByRole('button', { name: /^Download selected \(/ }).waitFor()
  await page.getByRole('combobox', { name: 'Speech model', exact: true }).click()
  await page
    .getByRole('option', { name: 'Cohere Transcribe 2.0 (Best accuracy · 2.35 GB)' })
    .click()
  await page.getByRole('button', { name: 'Download Cohere Transcribe 2.0 again' }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Desktop dictation settings, recording, draft recovery, engine selection, and quote cancellation and insertion passed.',
  )
} finally {
  await browser.close()
}
