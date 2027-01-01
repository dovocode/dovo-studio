import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFile, readdir } from 'node:fs/promises'
import { chromium } from './browser/harness.mjs'
const root = new URL('../', import.meta.url).pathname.replace(/\/$/, '')
const native = `
export const Platform={OS:'web'};
import {createPortal} from 'react-dom';
const flat=s=>Array.isArray(s)?Object.assign({},...s.map(flat)):s||{};
const css=s=>{const v=flat(s);return {...v,paddingLeft:v.paddingLeft??v.paddingHorizontal,paddingRight:v.paddingRight??v.paddingHorizontal,paddingTop:v.paddingTop??v.paddingVertical,paddingBottom:v.paddingBottom??v.paddingVertical}};
const base={display:'flex',flexDirection:'column',boxSizing:'border-box',flexShrink:0,minHeight:0};
export const ScrollView=({children,style,horizontal})=><div style={{overflow:'auto',minWidth:0,...css(style)}}>{children}</div>;
export const View=({children,style})=><div style={{...base,...css(style)}}>{children}</div>;
export const KeyboardAvoidingView=({children,style})=><View style={style}>{children}</View>;
export const Text=({children,style,accessibilityRole})=><span role={accessibilityRole} style={{display:'block',overflowWrap:'anywhere',...css(style)}}>{children}</span>;
export const Pressable=({children,style,onPress,disabled,accessibilityLabel,accessibilityRole,accessibilityState})=><button disabled={disabled} aria-label={accessibilityLabel} role={accessibilityRole} aria-pressed={accessibilityState?.selected} aria-checked={accessibilityState?.checked} onClick={onPress} style={{...base,padding:0,border:0,textAlign:'left',font:'inherit',...css(typeof style==='function'?style({pressed:false}):style)}}>{children}</button>;
export const Switch=({value,onValueChange,accessibilityLabel,disabled})=><button role="switch" aria-label={accessibilityLabel} aria-checked={value} disabled={disabled} onClick={()=>onValueChange(!value)} style={{width:51,height:31,flexShrink:0}}>●</button>;
export const TextInput=({value,onChangeText,accessibilityLabel,placeholder,style})=><input aria-label={accessibilityLabel} placeholder={placeholder} value={value} onChange={e=>onChangeText(e.target.value)} style={{boxSizing:'border-box',...css(style)}}/>;
export const Modal=({visible,children})=>visible?createPortal(<div role="dialog" style={{position:'fixed',inset:0,zIndex:200,display:'flex'}}>{children}</div>,document.body):null;
export const SectionList=({sections,renderSectionHeader,renderItem,keyExtractor,ListEmptyComponent})=><div style={{flex:1,overflowY:'auto'}}>{sections.length?sections.map(section=><div key={section.title}>{renderSectionHeader({section})}{section.data.map(item=><div key={keyExtractor(item)}>{renderItem({item})}</div>)}</div>):ListEmptyComponent}</div>;
const listeners=new Set();export const AppState={currentState:'active',addEventListener(_,fn){listeners.add(fn);return {remove(){listeners.delete(fn)}}}};window.mobileForeground=()=>listeners.forEach(fn=>fn('active'));
`
const store = `
import {useSyncExternalStore} from 'react';import {changedFileFingerprint} from '@dovo/protocol';
let files=[{path:'types.ts',before:'export type Props = {}',after:'export type Props = {name:string}',viewed:false},{path:'src/view.tsx',before:'old',after:'new',viewed:false},{path:'src/view.test.ts',before:'old test',after:'new test',viewed:false}];
let revision=0,guide;const listeners=new Set(),marks=new Map();
export const useFiles=()=>{useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>revision);return files};
window.changeFile=()=>{files=files.map(file=>file.path==='types.ts'?{...file,after:file.after+' '} : file);revision++;listeners.forEach(fn=>fn())};
export const request=async(path,input)=>{
 const current=files.map(file=>{const fingerprint=changedFileFingerprint(file);let row=marks.get(file.path);if(!row||row.fingerprint!==fingerprint){row={path:file.path,fingerprint,viewed:false,changedSinceViewed:row?.viewed||row?.changedSinceViewed||undefined,version:(row?.version??0)+1};marks.set(file.path,row)}return row});
 const currentRevision='revision-'+revision;
 if(guide?.revision!==currentRevision)guide=undefined;
 if(path.endsWith('/guide')){
  const move=input.move;
  if(!guide||guide.id!==move.id||guide.version!==move.version)throw new Error('This guide changed. Refresh it.');
  guide={...guide,version:guide.version+1,position:move.position,seen:[...new Set([...guide.seen,...(move.reviewed===undefined?[]:[move.reviewed])])]};
 }

 if(path.endsWith('/organize')){
  window.lastOrganizerSelection=input.selection;
  if(window.failOrganize){window.failOrganize=false;throw new Error('Organizer unavailable. Try again.')}
  const progress={files:files.map(file=>marks.get(file.path)),groups:[{label:'View feature',summary:'Update the shared props and view',impact:'Inspect callers and linked tests',paths:files.map(file=>file.path),basis:'feature'}]};
  if(window.holdOrganize)await new Promise(resolve=>window.finishOrganize=resolve);
  if(input.guided){
   if(currentRevision!=='revision-'+revision)throw new Error('Changes updated during analysis.');
   guide={id:'guide-'+revision,revision:currentRevision,generatedAt:new Date().toISOString(),position:0,seen:[],version:0,steps:[
    {title:'Shared contract',summary:'Check the new public name',impact:'Inspect view callers',paths:['types.ts'],excerpts:[{path:'types.ts',side:'after',start:1,end:1,text:'export type Props = {name:string}'}],questions:['Do all callers provide a name?']},
    {title:'View and tests',summary:'Check the view behavior',impact:'Inspect the regression assertion',paths:['src/view.tsx','src/view.test.ts'],excerpts:[],questions:[]}
   ]};
   return {...progress,revision:currentRevision,guide};
  }
  return {...progress,revision:currentRevision};
 }

 if(path.endsWith('/set') && window.holdReviewSave)await new Promise(resolve=>window.finishReviewSave=resolve);
 if(path.endsWith('/set')){const row=marks.get(input.path);if(!row||row.fingerprint!==input.fingerprint||row.version!==input.version)throw new Error('This file changed. Refresh before marking it again.');marks.set(input.path,{...row,viewed:input.viewed,changedSinceViewed:input.viewed?undefined:row.changedSinceViewed,version:row.version+1})}
 return {files:files.map(file=>marks.get(file.path)),groups:[],revision:currentRevision,...(guide?{guide}:{})};
};
export const workspace={connected:true,activeRuntimeId:'host',request};export const runtime={connected:true,profile:{id:'host'},read:request,call:(path,...args)=>{if(path.endsWith('/read')||path.endsWith('/organize'))throw new Error('Review reads must not refresh workspace snapshots or persist offline caches');return request(path,...args)}};
`
const mocks = {
  expo: 'export const requireOptionalNativeModule=()=>null;',
  '@dovo/studio-core': `import {workspace} from 'test-store';export {providers} from '${root}/packages/studio-core/src/providers.ts';export const useWorkspace=()=>({...workspace,workspace:{agents:[]},snapshot:{}});export const useWorkspaceSelector=(select)=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));`,
  '@dovo/studio-core/state': "export {useState as useApplicationState} from 'react';",
  '../../agents/model-settings': `export const ModelSettings=({agent,onChange,disabled})=><input aria-label="Mobile organizer model" disabled={disabled} value={agent.model} onChange={e=>onChange({...agent,model:e.target.value})}/>;`,
  '../../ui/controls/choice': `export const Choice=({label,value,items,onChange,disabled})=><select aria-label={label} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)}>{items.map(item=><option key={item.id} value={item.id} disabled={item.disabled}>{item.name}</option>)}</select>;`,
  '../../ui/layout/sheet': `import {createPortal} from 'react-dom';export const Sheet=({title,children,onClose})=>createPortal(<div role="dialog" aria-label={title} style={{position:'fixed',inset:0,zIndex:300,overflow:'auto',padding:16,background:'#171717'}}><button onClick={onClose}>Close organizer</button>{children}</div>,document.body);`,
  '../model-settings': `export const ModelSettings=({agent,onChange})=><input aria-label="Organizer model" value={agent.model} onChange={e=>onChange({...agent,model:e.target.value})}/>;`,
  'react-native': native,
  'test-store': store,
  '../../shell/navigation': 'export const useNavigation=()=>({focused:true});',
  'react-native-safe-area-context':
    'import {View} from "react-native";export const useSafeAreaInsets=()=>({top:0,bottom:0});export const SafeAreaProvider=({children})=>children;export const SafeAreaView=({children,style})=><View style={[{flex:1},style]}>{children}</View>;',
  '../workspace/context':
    "import {workspace} from 'test-store';export const useWorkspace=()=>workspace;",
  '../../runtime/connection/provider':
    "import {runtime} from 'test-store';export const useRuntime=()=>runtime;export const useRuntimeSelector=(select)=>select(useRuntime());export const sameRuntimeFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));",
  '../../ui/theme': `export const useTheme=()=>({colors:{background:'#171717',surface:'#262626',text:'#eee',muted:'#aaa',border:'#555',success:'#8ad5b0',error:'#ff7e97'},styles:{row:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:6},muted:{color:'#aaa',fontSize:13},error:{color:'#ff7e97'},input:{border:'1px solid #555',borderRadius:10}}});`,
  '../../ui/content/text': "export {Text} from 'react-native';",
  '../../ui/controls/action': `import {Pressable,Text} from 'react-native';export const Action=({label,onPress,disabled,icon})=><Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled} style={{minHeight:44,minWidth:44,justifyContent:'center',maxWidth:'100%'}}><Text style={{fontSize:14,color:'#8ad5b0'}}>{icon==='back'?'←':icon==='next'?'→':label}</Text></Pressable>;`,
}
mocks['../../ui/controls/icon-button'] = mocks['../../ui/controls/action'].replace(
  'const Action=',
  'const IconButton=',
)
mocks['./text'] = mocks['../../ui/content/text']
mocks['../content/text'] = mocks['../../ui/content/text']
mocks['../theme'] = mocks['../../ui/theme']
mocks['../controls/icon'] = 'export const Icon=({name})=><span aria-hidden data-icon={name} />;'
mocks['./icon'] = mocks['../controls/icon']
mocks['../../ui/controls/icon'] = mocks['../controls/icon']
const bundle = await build({
  stdin: {
    contents: `import {createRoot} from 'react-dom/client';import {useMemo,useState} from 'react';import {useFiles} from 'test-store';import {changedFileFingerprint,reviewFileState,orderReviewFiles} from '@dovo/protocol';import {useFileReview as useDesktopReview} from '${root}/packages/studio-core/src/review/use-file-review.ts';import {useFileReview as useMobileReview} from '${root}/apps/mobile/src/scm/review/use-file-review.ts';import {ReviewFiles,FileReviewControls} from '${root}/packages/studio-ui/src/review/file-review.tsx';import {OrganizeReview} from '${root}/packages/studio-ui/src/review/organize-review.tsx';import {MobileFileReview} from '${root}/apps/mobile/src/scm/review/file-review.tsx';import {MobileOrganizeReview} from '${root}/apps/mobile/src/scm/review/organize-review.tsx';
function Review({mobile=false}){const source=useFiles(),fingerprints=useMemo(()=>new Map(source.map(file=>[file.path,changedFileFingerprint(file)])),[source]);const useReview=mobile?useMobileReview:useDesktopReview;const review=useReview({kind:'task',taskId:'task',source:'working'},JSON.stringify([...fingerprints]));const [related,setRelated]=useState(true),[selected,setSelected]=useState('types.ts'),[editing,setEditing]=useState(false);
 const files=orderReviewFiles(source.map(file=>{const state=reviewFileState(review.progress,file.path,fingerprints.get(file.path));return {...file,viewed:state?.viewed??false,changedSinceViewed:state?.changedSinceViewed}}),review.progress?.groups??[],related);
 const file=files.find(file=>file.path===selected)||files[0];const props={files,groups:review.progress?.groups??[],selected:file.path,onSelect:setSelected,related,onRelatedChange:setRelated,onViewed:viewed=>review.setViewed(file.path,fingerprints.get(file.path),viewed),disabled:!review.ready||!reviewFileState(review.progress,file.path,fingerprints.get(file.path)),busy:review.busy,navigationDisabled:editing,error:review.error,onRetry:review.reload};return <section data-client={mobile?'mobile':'desktop'} style={{width:mobile?320:650,minWidth:0,border:'1px solid #555',padding:8}}><button onClick={()=>setEditing(v=>!v)}>{editing?'Cancel edit':'Edit draft'}</button>{mobile?<><MobileOrganizeReview onOpenFile={setSelected} review={review} disabled={editing} onOrganized={()=>setRelated(true)}/><MobileFileReview {...props}/></>:<><OrganizeReview onOpenFile={setSelected} review={review} onOrganized={()=>setRelated(true)} disabled={editing}/><FileReviewControls {...props}/><div style={{display:'flex',height:400}}><aside style={{display:'flex',flexDirection:'column',width:300,minHeight:0}}><ReviewFiles {...props} disabled={editing}/></aside><pre data-diff>{file.path}</pre></div></>}</section>}
function App(){const [desktop,setDesktop]=useState(true);return <div className="studio dark" style={{display:'flex',gap:12,alignItems:'flex-start'}}><button onClick={()=>setDesktop(v=>!v)}>Reopen desktop</button>{desktop&&<Review/>}<Review mobile/></div>}createRoot(document.getElementById('app')).render(<App/>);`,
    resolveDir: root + '/packages/studio-ui',
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  alias: {
    react: root + '/packages/studio-ui/node_modules/react',
    '@dovo/protocol': root + '/packages/protocol/src/index.ts',
  },
  nodePaths: [root + '/packages/studio-ui/node_modules', root + '/node_modules'],
  plugins: [
    {
      name: 'boundaries',
      setup(b) {
        b.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'mock' } : undefined,
        )
        b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir: root + '/packages/studio-ui',
        }))
      },
    },
  ],
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } }),
    errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent(
    '<style>body{margin:0;background:#171717;color:#eee}button{cursor:pointer}</style><div id="app"></div>',
  )
  for (const name of (await readdir(root + '/apps/desktop/dist/assets')).filter((name) =>
    name.endsWith('.css'),
  ))
    await page.addStyleTag({
      content: await readFile(root + '/apps/desktop/dist/assets/' + name, 'utf8'),
    })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const desktop = page.locator('[data-client="desktop"]'),
    mobile = page.locator('[data-client="mobile"]')
  assert.equal(
    await desktop.getByRole('button', { name: 'Related changes', exact: true }).count(),
    0,
  )
  assert.equal(await desktop.getByRole('button', { name: 'Features', exact: true }).count(), 0)
  await desktop.getByRole('button', { name: 'Tests 1', exact: true }).click()
  assert.equal(
    await desktop
      .getByRole('button', { name: 'src/view.test.ts, Tests, unviewed', exact: true })
      .count(),
    1,
  )
  assert.equal(
    await desktop
      .getByRole('button', { name: 'src/view.tsx, Code, unviewed', exact: true })
      .count(),
    0,
  )
  await desktop.getByRole('button', { name: 'All 3', exact: true }).click()
  await desktop.getByRole('checkbox', { name: 'File viewed', exact: true }).check()
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
    window.mobileForeground()
  })
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-client="mobile"] [role="checkbox"][aria-label="File viewed"]')
        .getAttribute('aria-checked') === 'true',
  )
  await desktop.getByRole('button', { name: 'Next unviewed', exact: true }).click()
  assert.equal(await desktop.locator('[data-diff]').textContent(), 'src/view.test.ts')
  await desktop.getByRole('button', { name: 'src/view.tsx, Code, unviewed', exact: true }).click()
  await desktop.getByRole('checkbox', { name: 'File viewed', exact: true }).check()
  await page.getByRole('button', { name: 'Reopen desktop' }).click()
  await page.getByRole('button', { name: 'Reopen desktop' }).click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-client="desktop"] button[role="checkbox"][aria-label="File viewed"]')
        .getAttribute('aria-checked') === 'true',
  )
  await page.evaluate(() => window.changeFile())
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-client="desktop"] button[role="checkbox"][aria-label="File viewed"]')
        .getAttribute('aria-checked') === 'false',
  )
  await desktop
    .getByRole('status')
    .filter({ hasText: /^Changed since viewed$/ })
    .waitFor()
  await desktop
    .getByRole('button', { name: 'types.ts, Code, changed since viewed', exact: true })
    .waitFor()
  await mobile.getByText('Changed since viewed', { exact: true }).waitFor()
  assert.equal(await mobile.evaluate((element) => element.scrollWidth <= element.clientWidth), true)
  await desktop.getByRole('button', { name: 'Previous file', exact: true }).click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-client="desktop"] button[role="checkbox"][aria-label="File viewed"]')
        .getAttribute('aria-checked') === 'true',
  )
  await desktop.getByRole('button', { name: 'Next unviewed', exact: true }).click()
  assert.equal(await desktop.locator('[data-diff]').textContent(), 'types.ts')
  await desktop.getByRole('button', { name: 'Previous file', exact: true }).click()
  await desktop.getByRole('button', { name: 'Edit draft' }).click()
  assert.equal(
    await desktop.getByRole('button', { name: 'Next file', exact: true }).isDisabled(),
    true,
  )
  await desktop.getByRole('button', { name: 'Cancel edit' }).click()
  await desktop.getByRole('searchbox', { name: 'Search changed files' }).fill('test')
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        '[data-client="desktop"] nav button[data-file-tree-row]:not([aria-expanded])',
      ).length === 1,
  )
  assert.equal(
    await desktop.locator('nav button[data-file-tree-row]:not([aria-expanded])').count(),
    1,
  )
  await mobile.getByRole('button', { name: 'Browse changed files' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Search changed files' }).fill('test')
  await dialog.getByRole('button', { name: 'src/view.test.ts, unviewed', exact: true }).click()
  assert.equal(
    await mobile
      .getByRole('button', { name: 'Browse changed files' })
      .innerText()
      .then((text) => text.includes('view.test.ts')),
    true,
  )
  assert.equal(await mobile.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  await mobile.getByRole('button', { name: 'Browse changed files' }).click()
  await dialog.getByRole('textbox', { name: 'Search changed files' }).fill('')
  await dialog.getByRole('switch', { name: 'Unviewed only' }).click()
  await dialog
    .getByRole('button', { name: 'types.ts, changed since viewed', exact: true })
    .waitFor()
  assert.equal(
    await dialog.getByRole('button', { name: 'src/view.tsx, viewed', exact: true }).count(),
    0,
  )
  await dialog.getByRole('button', { name: 'types.ts, changed since viewed', exact: true }).click()
  await mobile.getByRole('checkbox', { name: 'File viewed' }).click()
  await mobile.getByRole('checkbox', { name: 'File viewed', checked: true }).waitFor()
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await desktop.getByRole('searchbox', { name: 'Search changed files' }).fill('')
  await desktop.getByRole('button', { name: 'types.ts, Code, viewed', exact: true }).waitFor()
  await desktop.locator('summary').filter({ hasText: 'Organize review' }).click()
  assert.equal(
    await desktop
      .getByRole('button', { name: 'Review organizer harness', exact: true })
      .innerText()
      .then((text) => text.includes('Title harness & model (default)')),
    true,
  )
  await desktop.getByRole('button', { name: 'Organize by feature', exact: true }).click()
  await desktop.getByText('Update the shared props and view', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.lastOrganizerSelection), undefined)
  await desktop.getByRole('button', { name: 'Reset to folders', exact: true }).click()
  await desktop.getByRole('button', { name: 'Review organizer harness', exact: true }).click()
  await page.getByRole('option', { name: 'Claude', exact: true }).click()
  await desktop.getByRole('textbox', { name: 'Organizer model' }).fill('review-model')
  await desktop.getByRole('button', { name: 'Organize by feature', exact: true }).click()
  await desktop.getByText('Update the shared props and view', { exact: true }).waitFor()
  assert.equal(await desktop.getByText('Linked impact:', { exact: true }).count(), 1)
  assert.equal(await desktop.getByRole('button', { name: 'Features', exact: true }).count(), 1)
  assert.equal(await page.evaluate(() => window.lastOrganizerSelection.model), 'review-model')
  assert.equal(await page.evaluate(() => window.lastOrganizerSelection.harness.provider), 'claude')
  assert.equal(
    await desktop.getByRole('checkbox', { name: 'File viewed', exact: true }).isChecked(),
    true,
  )
  await desktop.getByRole('button', { name: 'Reset to folders', exact: true }).click()
  assert.equal(
    await desktop.getByText('Update the shared props and view', { exact: true }).count(),
    0,
  )
  await page.evaluate(() => (window.failOrganize = true))
  await desktop.getByRole('button', { name: 'Organize by feature', exact: true }).click()
  await desktop.getByRole('alert').filter({ hasText: 'Organizer unavailable' }).waitFor()
  await page.evaluate(() => (window.holdOrganize = true))
  await desktop.getByRole('button', { name: 'Organize by feature', exact: true }).click()
  await desktop.getByRole('button', { name: 'Organizing…', exact: true }).waitFor()
  assert.equal(
    await desktop
      .getByRole('button', { name: 'Review organizer harness', exact: true })
      .isDisabled(),
    true,
  )
  await page.evaluate(() => {
    window.changeFile()
    window.finishOrganize()
  })
  await desktop.getByRole('button', { name: 'Organize by feature', exact: true }).waitFor()
  assert.equal(
    await desktop.getByText('Update the shared props and view', { exact: true }).count(),
    0,
  )
  await page.evaluate(() => (window.holdOrganize = false))
  await mobile.getByRole('button', { name: 'Edit draft', exact: true }).click()
  assert.equal(
    await mobile.getByRole('button', { name: 'Organize review', exact: true }).isDisabled(),
    true,
  )
  await mobile.getByRole('button', { name: 'Cancel edit', exact: true }).click()
  await mobile.getByRole('button', { name: 'Organize review', exact: true }).click()
  let organizer = page.getByRole('dialog', { name: 'Organize review', exact: true })
  assert.equal(
    await organizer.getByRole('combobox', { name: 'Review organizer harness' }).inputValue(),
    'titles',
  )
  await organizer.getByRole('button', { name: 'Organize by feature', exact: true }).click()
  await organizer.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.lastOrganizerSelection), undefined)
  await mobile.getByRole('button', { name: 'Browse changed files' }).click()
  const mobileFiles = page.getByRole('dialog').filter({ hasText: 'Changed files' })
  await mobileFiles.getByRole('switch', { name: 'Unviewed only' }).click()
  await mobileFiles.getByText('Update the shared props and view', { exact: true }).waitFor()
  assert.equal(
    await mobileFiles
      .getByText('Linked impact: Inspect callers and linked tests', { exact: true })
      .count(),
    1,
  )
  assert.equal(await mobileFiles.getByRole('button', { name: 'Features', exact: true }).count(), 1)
  await mobileFiles.getByRole('button', { name: 'Close', exact: true }).click()
  await mobile
    .getByRole('button', { name: 'Organize review · Features active', exact: true })
    .click()
  organizer = page.getByRole('dialog', { name: 'Organize review', exact: true })
  await organizer.getByRole('button', { name: 'Reset to folders', exact: true }).click()
  await mobile.getByRole('button', { name: 'Organize review', exact: true }).click()
  organizer = page.getByRole('dialog', { name: 'Organize review', exact: true })
  await organizer.getByRole('combobox', { name: 'Review organizer harness' }).selectOption('claude')
  await organizer
    .getByRole('textbox', { name: 'Mobile organizer model' })
    .fill('mobile-review-model')
  await page.evaluate(() => (window.failOrganize = true))
  await organizer.getByRole('button', { name: 'Organize by feature', exact: true }).click()
  await organizer.getByText('Organizer unavailable. Try again.', { exact: true }).waitFor()
  await page.evaluate(() => (window.holdOrganize = true))
  await organizer.getByRole('button', { name: 'Organize by feature', exact: true }).click()
  await organizer.getByRole('button', { name: 'Organizing…', exact: true }).waitFor()
  assert.equal(
    await organizer.getByRole('combobox', { name: 'Review organizer harness' }).isDisabled(),
    true,
  )
  assert.equal(
    await page.evaluate(() => window.lastOrganizerSelection.model),
    'mobile-review-model',
  )
  assert.equal(await page.evaluate(() => window.lastOrganizerSelection.harness.provider), 'claude')
  await page.evaluate(() => {
    window.changeFile()
    window.finishOrganize()
  })
  await organizer.getByRole('button', { name: 'Organize by feature', exact: true }).waitFor()
  assert.equal(
    await organizer.getByRole('button', { name: 'Reset to folders', exact: true }).count(),
    0,
  )
  await organizer.getByRole('button', { name: 'Close organizer', exact: true }).click()
  // Hold actual review mutations to measure the saving state before the response arrives.
  for (const client of [desktop, mobile]) {
    const viewed = client.getByRole('checkbox', { name: 'File viewed', exact: true })
    const geometry = async () => {
      const origin = await client.boundingBox()
      const controls = {
        viewed: await (client === desktop ? viewed.locator('..') : viewed).boundingBox(),
        previous: await client
          .getByRole('button', { name: 'Previous file', exact: true })
          .boundingBox(),
        next: await client.getByRole('button', { name: 'Next file', exact: true }).boundingBox(),
      }
      return Object.fromEntries(
        Object.entries(controls).map(([key, box]) => [
          key,
          {
            x: box.x - origin.x,
            y: box.y - origin.y,
            width: box.width,
            height: box.height,
          },
        ]),
      )
    }
    await page.waitForFunction(
      (selector) => !document.querySelector(selector).disabled,
      client === desktop
        ? '[data-client=desktop] [aria-label="File viewed"]'
        : '[data-client=mobile] [aria-label="File viewed"]',
    )
    const before = await geometry()
    await page.evaluate(() => {
      window.holdReviewSave = true
      window.finishReviewSave = null
    })
    await viewed.click()
    await page.waitForFunction(() => !!window.finishReviewSave)
    assert.equal(await viewed.isDisabled(), true)
    assert.deepEqual(
      await geometry(),
      before,
      'Saving review progress preserves control widths and navigation positions',
    )
    await page.evaluate(() => {
      window.holdReviewSave = false
      window.finishReviewSave()
    })
    await page.waitForFunction(
      (selector) => !document.querySelector(selector).disabled,
      client === desktop
        ? '[data-client=desktop] [aria-label="File viewed"]'
        : '[data-client=mobile] [aria-label="File viewed"]',
    )
    assert.deepEqual(await geometry(), before)
  }
  const changedSearch = desktop.getByRole('searchbox', {
    name: 'Search changed files',
    exact: true,
  })
  await changedSearch.fill('view.test')
  await desktop.getByRole('button', { name: 'Clear file search', exact: true }).click()
  assert.equal(await changedSearch.inputValue(), '')
  assert.equal(await changedSearch.evaluate((node) => node === document.activeElement), true)
  await page.evaluate(() => (window.holdOrganize = false))
  await desktop.getByRole('button', { name: 'Generate guided review', exact: true }).click()
  const tour = desktop.locator('details[aria-label="Guided review"]')
  await tour.getByText('Step 1: Shared contract', { exact: true }).waitFor()
  await tour.getByText('Do all callers provide a name?', { exact: true }).waitFor()
  assert.equal(await tour.locator('code').innerText(), 'export type Props = {name:string}')
  await tour.getByRole('button', { name: 'Open types.ts', exact: true }).click()
  assert.equal(await desktop.locator('[data-diff]').innerText(), 'types.ts')
  const viewedBefore = await desktop
    .getByRole('checkbox', { name: 'File viewed', exact: true })
    .isChecked()
  await tour.getByRole('button', { name: 'Mark reviewed and continue', exact: true }).click()
  await tour.getByText('Step 2: View and tests', { exact: true }).waitFor()
  assert.equal(
    await desktop.getByRole('checkbox', { name: 'File viewed', exact: true }).isChecked(),
    viewedBefore,
  )
  await page.evaluate(() => window.mobileForeground())
  await mobile.getByText('Step 2/2: View and tests', { exact: true }).waitFor()
  await mobile.getByRole('button', { name: 'Mark final step reviewed', exact: true }).click()
  await mobile
    .getByText('Walkthrough complete. File viewed marks and review submission remain separate.', {
      exact: true,
    })
    .waitFor()
  await page.getByRole('button', { name: 'Reopen desktop' }).click()
  await page.getByRole('button', { name: 'Reopen desktop' }).click()
  await tour
    .getByText('Walkthrough complete. File viewed marks and review submission remain separate.', {
      exact: true,
    })
    .waitFor()
  await tour.getByRole('button', { name: 'Open src/view.test.ts', exact: true }).click()
  assert.equal(await desktop.locator('[data-diff]').innerText(), 'src/view.test.ts')
  assert.equal(await mobile.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  await page.evaluate(() => window.changeFile())
  await tour.waitFor({ state: 'detached' })
  assert.equal(await mobile.getByText('Step 2/2: View and tests', { exact: true }).count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Review controls: paired progress, reopen, per-file reset, folder order, search, unviewed filter, draft guard, narrow mobile layout, ephemeral organizer selection/default, feature summaries, reset, errors and stale result guard passed',
  )
} finally {
  await browser.close()
}
