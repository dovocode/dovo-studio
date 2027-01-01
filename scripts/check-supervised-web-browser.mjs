import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { readFile, readdir } from 'node:fs/promises'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const native = `${root}apps/mobile/src/`
const webRequire = createRequire(new URL('../packages/studio-ui/package.json', import.meta.url))
const built = await bundleBrowser(
  {
    alias: {
      react: dirname(webRequire.resolve('react/package.json')),
      'react-dom': dirname(webRequire.resolve('react-dom/package.json')),
      '@dovo/client-runtime': `${root}packages/client-runtime/src/index.ts`,
      '@dovo/protocol': `${root}packages/protocol/src/index.ts`,
    },
    stdin: {
      resolveDir: `${root}packages/studio-ui`,
      loader: 'tsx',
      contents: `
      import {useState} from 'react';import {createRoot} from 'react-dom/client';import {Effect} from 'effect';
      import {TaskApprovals} from '../../apps/mobile/src/tasks/detail/approvals';
      import {ProjectApprovalRules} from '../../apps/mobile/src/tasks/detail/project-approval-rules';
      import {RuntimePreferences} from '../../apps/mobile/src/runtime/connection/runtime-preferences';
      import {RunningTaskPreferences} from '../extension-runtime/src/runtime-preferences';
      import {decode,runtimePreferencesSchema} from '@dovo/protocol';
      import {RunControls} from '../extension-tasks/src/chat/actions/run-controls';
      import {TaskProjectActions} from '../extension-tasks/src/detail/task-project-actions';
      const task={id:'task',repositoryId:'repo',title:'Task',status:'running',messages:[],files:[],draft:'',example:false};
      const initial={id:'approval',taskId:'task',title:'WebSearch',detail:'Search for documentation',rememberRule:'web'};
      window.writes=[];window.ruleCloses=0;
      window.computerPreferences=decode(runtimePreferencesSchema,{});
      function App(){
        const [childRequests,setChildRequests]=useState(false);window.childRequests=setChildRequests;const [mode,setMode]=useState('projects'),[globalWeb,setGlobalWeb]=useState(false),[supported,setSupported]=useState(true);window.webRulesSupported=setSupported;
        window.showSystem=setMode;
        const [extra,setExtra]=useState(false),[approvalDialog,setApprovalDialog]=useState(false);window.extraApprovals=setExtra;window.approvalDialog=setApprovalDialog;
        const [paneHeight,setPaneHeight]=useState(0);window.setApprovalPaneHeight=setPaneHeight;
        const [approvalId,setApprovalId]=useState();window.openApproval=setApprovalId;
        const [approval,setApproval]=useState(initial),[online,setOnline]=useState(true),[project,setProject]=useState({id:'repo',name:'Project',approvedWebRequests:true});
        window.approval=value=>setApproval({...initial,...value});window.online=setOnline;
        const snapshot={allowWebRequests:supported?globalWeb:undefined,workspace:{repositories:[project],tasks:childRequests?[task,{...task,id:'child',title:'Focused worker',delegation:{parentTaskId:task.id,parentRunId:'run',key:'child'}}]:[task],agents:[]},approvals:[childRequests?{...approval,taskId:'child'}:approval,...(extra?[{...approval,id:'approval-extra',title:'Second permission'}]:[])],runs:[]};
        const request=async(path,input,schema,method)=>{
          if(path==='/api/runtime/preferences/read')return window.computerPreferences;
          if(path==='/api/memory/projects/read')return {projects:[]};
          window.writes.push({path,input,method});
          if(path==='/api/runtime/preferences/save'){window.computerPreferences=decode(runtimePreferencesSchema,{...window.computerPreferences,...input});setGlobalWeb(window.computerPreferences.allowWebRequests);return window.computerPreferences};
          if(path==='/api/workspace')setProject(current=>({...current,approvedWebRequests:input.changes.approvedWebRequests.after}));return {ok:true,revision:2}
        };
        const requestEffect=(...args)=>Effect.tryPromise({try:()=>request(...args),catch:error=>error});
        window.native={overviews:[],connected:online,snapshot,profile:{name:'Computer',connection:{address:'http://computer',token:'test-token'}},readEffect:requestEffect,callEffect:requestEffect};
        window.store={connected:online,snapshot,workspace:snapshot.workspace,runtimes:[],request,requestEffect,setWorkspace:update=>setProject(update(snapshot.workspace).repositories[0])};
        window.project=project;
        if(mode==='mobile-system')return <RuntimePreferences/>;
        if(mode==='desktop-system')return <RunningTaskPreferences/>;
        return <><section id="mobile"><TaskApprovals taskId="task"/><ProjectApprovalRules repositoryId="repo" onClose={()=>window.ruleCloses++}/></section><section id="desktop"><div role={approvalDialog?'dialog':undefined} style={paneHeight?{height:paneHeight,containerType:'size',display:'flex',flexDirection:'column'}:undefined}><RunControls task={task} approvalId={approvalId}/>{paneHeight>0&&<textarea aria-label="Prompt draft" defaultValue="Keep my draft"/>}</div><TaskProjectActions task={task} onTerminal={()=>{}}/></section></>;
      }
      createRoot(document.getElementById('app')).render(<App/>);
    `,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [
    {
      path: '../conversation/state/provider',
      importer: `${native}tasks/detail/`,
      contents: 'export const useConversationSelector=select=>select({visible:true});',
    },
    {
      path: '../../screens/remote-desktop',
      importer: native,
      contents: 'export const MobileRemoteDesktop=()=>null;',
    },
    {
      path: 'expo-router',
      contents: 'export const router={push:()=>{}};export const useLocalSearchParams=()=>({});',
    },
    {
      path: '../preferences/settings-target',
      importer: `${native}runtime/connection/`,
      contents: 'export const useSettingsDraft=()=>{};',
    },
    {
      path: 'react-native',
      contents: `
      const css=style=>Object.assign({},...(Array.isArray(style)?style:[style]).flat().filter(Boolean));
      export const AppState={currentState:'active',addEventListener:()=>({remove(){}})};
      export const View=({children,style})=><div style={{display:'flex',flexDirection:'column',minWidth:0,flexShrink:0,...css(style)}}>{children}</div>;
      export const ScrollView=({children,style,contentContainerStyle})=><div style={{...css(style),overflowY:'auto'}}><div style={css(contentContainerStyle)}>{children}</div></div>;
      export const Pressable=({children,onPress,accessibilityRole,accessibilityLabel,accessibilityState,style})=><button role={accessibilityRole==='togglebutton'?'button':accessibilityRole} aria-label={accessibilityLabel} aria-pressed={accessibilityState?.checked} onClick={onPress} style={css(style)}>{children}</button>;
      export const TextInput=({value,onChangeText,multiline,accessibilityLabel,editable,style})=>multiline?<textarea aria-label={accessibilityLabel} value={value} disabled={editable===false} onChange={e=>onChangeText?.(e.target.value)} style={css(style)}/>:<input aria-label={accessibilityLabel} value={value} disabled={editable===false} onChange={e=>onChangeText?.(e.target.value)} style={css(style)}/>;
    `,
    },
    {
      path: '../../runtime/connection/provider',
      importer: native,
      contents: 'export const useRuntime=()=>window.native;',
    },
    {
      path: '../../runtime/state/application-state',
      importer: native,
      contents: "export {useState as useApplicationState} from 'react';",
    },
    {
      path: '../../ui/theme',
      importer: native,
      contents:
        'export const useTheme=()=>({styles:{card:{padding:12,border:"1px solid #444",borderRadius:12,display:"flex",flexDirection:"column",gap:8},text:{color:"#eee"},muted:{color:"#aaa"},row:{display:"flex",flexDirection:"row",gap:6,flexWrap:"wrap"}},colors:{border:"#444",background:"#181818"}});',
    },
    {
      path: '../../ui/content/text',
      importer: native,
      contents:
        'export const Text=({children,style})=>{const flat=Object.assign({},...(Array.isArray(style)?style:[style]).filter(Boolean));return <span style={{...flat,...(typeof flat.lineHeight==="number"?{lineHeight:flat.lineHeight+"px"}:{})}}>{children}</span>};',
    },
    {
      path: '../../ui/content/clipboard',
      importer: `${native}tasks/detail/approval-details.tsx`,
      contents: 'export const copyText=async text=>{window.copied=text;return "copied"};',
    },
    {
      path: '../../ui/layout/sheet',
      importer: native,
      contents: 'export const Sheet=({title,children})=><div><h2>{title}</h2>{children}</div>;',
    },
    {
      path: '../../ui/controls/action',
      importer: native,
      contents:
        'export const Action=({label,onPress,disabled})=><button disabled={disabled} onClick={onPress}>{label}</button>;',
    },
    {
      path: '@dovo/studio-core/state',
      contents: "export {useState as useApplicationState} from 'react';",
    },
    {
      path: '@dovo/studio-core',
      contents:
        "export const useConfirmation=()=>async()=>true;export * from '@dovo/protocol';export {clientTaskScope} from '@dovo/client-runtime';export const useWorkspace=()=>window.store;export const useStudioHost=()=>({openThread:target=>window.openedThread=target});export const useSettingsDraft=()=>{};",
    },
    {
      path: '@dovo/studio-ui',
      contents: `
    export {Badge} from './src/components/ui/badge';export * as Popover from './src/components/ui/popover';
    export {Button} from './src/components/ui/button';
    export const IconButton=({children,label,onClick})=><button aria-label={label} onClick={onClick}>{children}</button>;
    const Wrapper=({children})=><div>{children}</div>;
    export const Dialog=Wrapper,DialogContent=Wrapper,DialogTitle=Wrapper,DialogDescription=Wrapper,Input=()=>null,SearchField=({value,onChange,...props})=><input value={value} onChange={e=>onChange?.(e.target.value)} {...props}/>,Textarea=({value,onChange,...props})=><textarea value={value} onChange={onChange} {...props}/>,Checkbox=({checked,onCheckedChange,...props})=><input type="checkbox" checked={Boolean(checked)} onChange={e=>onCheckedChange?.(e.target.checked)} {...props}/>;
    export const SettingRow=({children,description})=><div><p>{description}</p>{children}</div>;export const SettingsGroup=Wrapper,Select=Wrapper,SelectContent=Wrapper,SelectItem=Wrapper,SelectTrigger=Wrapper,SelectValue=()=>null;
    export const Toggle=({label,checked,onChange,disabled})=><button role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={()=>onChange(!checked)}>{label}</button>;
    export const DropdownMenu={Root:Wrapper,Group:Wrapper,Label:Wrapper,Trigger:Wrapper,Portal:Wrapper,Content:Wrapper,Separator:()=>null,Item:({children,onSelect})=><button onClick={onSelect}>{children}</button>};
  `,
    },
    {
      path: './provider',
      importer: `${native}runtime/connection/`,
      contents: 'export const useRuntime=()=>window.native;',
    },
    {
      path: '../state/application-state',
      importer: `${native}runtime/connection/`,
      contents: "export {useState as useApplicationState} from 'react';",
    },
    {
      path: '../../screens/settings-group',
      importer: `${native}runtime/connection/`,
      contents:
        'export const SettingsGroup=({children})=><div>{children}</div>;export const SettingsSwitchRow=({label,value,onValueChange,disabled})=><button role="switch" aria-label={label} aria-checked={value} disabled={disabled} onClick={()=>onValueChange(!value)}>{label}</button>;',
    },
    {
      path: '../../screens/settings-controls',
      importer: `${native}runtime/connection/`,
      contents:
        'export const SettingsChoice=()=>null,SettingsField=()=>null,SettingsAction=()=>null;',
    },
    ...[
      ['task-templates-dialog', 'TaskTemplatesDialog'],
      ['saved-prompts-dialog', 'SavedPromptsDialog'],
      ['project-instructions-dialog', 'ProjectInstructionsDialog'],
    ].map(([file, name]) => ({
      path: `../dialogs/${file}`,
      importer: `${root}packages/extension-tasks/src/detail`,
      contents: `export const ${name}=()=>null;`,
    })),
  ],
)
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error(error.message)
  })
  await page.setContent('<div id="app"></div>')
  const assetDirectory = new URL('../apps/web/dist/client/assets/', import.meta.url)
  const css = (await readdir(assetDirectory)).filter((path) => path.endsWith('.css'))
  for (const file of css)
    await page.addStyleTag({ content: await readFile(new URL(file, assetDirectory), 'utf8') })
  await page.addStyleTag({
    content: 'html{color-scheme:dark;background:var(--background);color:var(--foreground)}',
  })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  for (const id of ['mobile', 'desktop']) {
    const ui = page.locator(`#${id}`)
    await ui.getByRole('button', { name: 'Always allow web in this project', exact: true }).click()
    await page.waitForFunction((count) => window.writes.length >= count, id === 'mobile' ? 1 : 4)
    assert.deepEqual(await page.evaluate(() => window.writes.at(-1).input), {
      id: 'approval',
      allow: true,
      decision: 'always',
    })
    for (const allow of [true, false]) {
      await ui.getByRole('button', { name: allow ? 'Allow once' : 'Deny', exact: true }).click()
      await page.waitForFunction(({ count }) => window.writes.length >= count, {
        count: (id === 'mobile' ? 1 : 4) + (allow ? 1 : 2),
      })
      assert.deepEqual(await page.evaluate(() => window.writes.at(-1).input), {
        id: 'approval',
        allow,
        decision: allow ? 'approve' : 'deny',
      })
    }
  }
  const desktop = page.locator('#desktop')
  for (const [key, allow] of [
    ['y', true],
    ['Enter', true],
    ['n', false],
  ]) {
    await page.evaluate(() => document.activeElement?.blur())
    const count = await page.evaluate(() => window.writes.length)
    await page.keyboard.press(key)
    assert.equal(
      await page.evaluate(() => window.writes.length),
      count,
      'Unfocused permissions ignore keys',
    )
    await desktop.locator('[data-approval-id="approval"]').focus()
    await page.keyboard.press(key)
    await page.waitForFunction((count) => window.writes.length === count + 1, count)
    assert.deepEqual(await page.evaluate(() => window.writes.at(-1).input), {
      id: 'approval',
      allow,
      decision: allow ? 'approve' : 'deny',
    })
  }
  await page.evaluate(() => {
    window.extraApprovals(true)
    window.setApprovalPaneHeight(280)
    window.approval({ detail: JSON.stringify({ command: 'echo test\n'.repeat(120) }) })
    document.activeElement?.blur()
  })
  await desktop.getByText('Second permission', { exact: true }).waitFor()
  await desktop.getByText('2 requests waiting', { exact: true }).waitFor()
  await page.locator('#mobile').getByText('1 of 2', { exact: true }).waitFor()
  await page.locator('#mobile').getByRole('button', { name: 'Show all 2', exact: true }).click()
  await page.locator('#mobile').getByText('2 requests waiting', { exact: true }).waitFor()
  const scroll = desktop.getByRole('region', { name: 'Pending requests', exact: true })
  assert.ok(
    await scroll.evaluate(
      (element) => element.scrollHeight > element.clientHeight && element.clientHeight <= 146,
    ),
  )
  const prompt = desktop.getByRole('textbox', { name: 'Prompt draft' })
  assert.equal(await prompt.inputValue(), 'Keep my draft')
  assert.ok(
    await prompt.evaluate(
      (element) =>
        element.getBoundingClientRect().bottom <=
        element.parentElement.getBoundingClientRect().bottom,
    ),
  )
  const ambiguous = await page.evaluate(() => window.writes.length)
  await scroll.focus()
  await page.keyboard.press('y')
  await page.keyboard.press('Enter')
  assert.equal(
    await page.evaluate(() => window.writes.length),
    ambiguous,
    'Multiple permissions require a focused request',
  )
  await desktop.locator('[data-approval-id="approval-extra"]').focus()
  await page.keyboard.press('y')
  await page.waitForFunction((count) => window.writes.length === count + 1, ambiguous)
  assert.deepEqual(await page.evaluate(() => window.writes.at(-1).input), {
    id: 'approval-extra',
    allow: true,
    decision: 'approve',
  })
  await page.evaluate(() => {
    window.setApprovalPaneHeight(0)
    window.extraApprovals(false)
    window.openApproval('approval-extra')
  })
  const resolved = desktop.getByText('This approval is no longer pending.', { exact: true })
  await resolved.waitFor()
  assert.equal(await resolved.getAttribute('data-request-id'), 'approval-extra')
  await desktop.getByRole('button', { name: 'Allow once', exact: true }).waitFor()
  await page.evaluate(() => {
    window.openApproval(undefined)
    window.approvalDialog(true)
  })
  await desktop.locator('[role="dialog"] [data-approval-id]').focus()
  const inDialog = await page.evaluate(() => window.writes.length)
  await page.keyboard.press('Enter')
  await page.waitForFunction((count) => window.writes.length === count + 1, inDialog)
  assert.deepEqual(await page.evaluate(() => window.writes.at(-1).input), {
    id: 'approval',
    allow: true,
    decision: 'approve',
  })
  await desktop.getByRole('button', { name: 'Deny', exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction((count) => window.writes.length === count + 2, inDialog)
  assert.equal(
    await page.evaluate(() => window.writes.at(-1).input.allow),
    false,
    'Focused Deny keeps its Enter action',
  )
  await page.evaluate(() => window.approvalDialog(false))
  // A provider without a single-use scope: no Allow once, and Y or Enter submits nothing.
  await page.evaluate(() =>
    window.approval({ scopes: { once: false, session: true, always: false }, rememberRule: null }),
  )
  await desktop.getByRole('button', { name: 'Allow for session', exact: true }).waitFor()
  for (const id of ['mobile', 'desktop']) {
    const ui = page.locator(`#${id}`)
    await ui.getByRole('button', { name: 'Allow for session', exact: true }).waitFor()
    assert.equal(await ui.getByRole('button', { name: /^Allow once/ }).count(), 0)
  }
  assert.equal(await desktop.getByText('Y / Enter', { exact: true }).count(), 0)
  assert.equal(
    await desktop.locator('[data-approval-id="approval"]').getAttribute('aria-keyshortcuts'),
    'N',
  )
  const restricted = await page.evaluate(() => window.writes.length)
  await desktop.locator('[data-approval-id="approval"]').focus()
  await page.keyboard.press('y')
  await page.keyboard.press('Enter')
  assert.equal(
    await page.evaluate(() => window.writes.length),
    restricted,
    'Y and Enter submit nothing without Allow once',
  )
  for (const [id, decision] of [
    ['mobile', 'session'],
    ['desktop', 'session'],
  ]) {
    const count = await page.evaluate(() => window.writes.length)
    await page
      .locator(`#${id}`)
      .getByRole('button', { name: 'Allow for session', exact: true })
      .click()
    await page.waitForFunction((count) => window.writes.length === count + 1, count)
    assert.deepEqual(await page.evaluate(() => window.writes.at(-1).input), {
      id: 'approval',
      allow: true,
      decision,
    })
  }
  await desktop.locator('[data-approval-id="approval"]').focus()
  const denyCount = await page.evaluate(() => window.writes.length)
  await page.keyboard.press('n')
  await page.waitForFunction((count) => window.writes.length === count + 1, denyCount)
  assert.deepEqual(await page.evaluate(() => window.writes.at(-1).input), {
    id: 'approval',
    allow: false,
    decision: 'deny',
  })
  assert.equal(
    await page
      .locator('#desktop [data-approval-id="approval"]')
      .evaluate((element) => element.getAttribute('aria-keyshortcuts')),
    'N',
  )
  await page.evaluate(() => window.approval({}))
  await desktop.getByRole('button', { name: /^Allow once/ }).waitFor()
  assert.equal(
    await desktop.locator('[data-approval-id="approval"]').getAttribute('aria-keyshortcuts'),
    'Y Enter N',
  )
  const writesBeforeDetails = await page.evaluate(() => window.writes.length)
  const requestDetail = {
    threadId: 'provider-thread-id',
    turnId: 'provider-turn-id',
    itemId: 'provider-item-id',
    command: 'pnpm test --filter "mobile app"',
    cwd: '/work/my project',
    reason: 'Verify the mobile changes',
    additionalPermissions: { fileSystem: { write: ['/tmp/test-output'] }, network: false },
    unfamiliar_option: { timeout: 0, mode: null },
  }
  await page.evaluate(
    (detail) => window.approval({ title: 'Run command', detail: JSON.stringify(detail) }),
    requestDetail,
  )
  if (process.env.DOVO_PERMISSION_SCREENSHOTS) {
    await page.locator('#mobile').getByText(requestDetail.command, { exact: true }).waitFor()
    for (const platform of ['desktop', 'mobile']) {
      await page.setViewportSize({ width: platform === 'desktop' ? 1080 : 390, height: 844 })
      const style = await page.addStyleTag({
        content: `#${platform === 'desktop' ? 'mobile' : 'desktop'}{display:none}#${platform}{padding:16px}`,
      })
      await page.screenshot({ path: `/tmp/dovo-permission-${platform}.png` })
      await style.evaluate((element) => element.remove())
    }
  }
  for (const id of ['mobile', 'desktop']) {
    const ui = page.locator(`#${id}`)
    for (const value of [
      'Reason',
      requestDetail.reason,
      requestDetail.command,
      requestDetail.cwd,
      'Additional permissions',
      'File access',
      '/tmp/test-output',
      'Unfamiliar option',
      'Not set',
    ])
      await ui.getByText(value, { exact: true }).waitFor()
    for (const label of ['Command', 'Working folder']) {
      if (id === 'mobile') await ui.getByText(label, { exact: true }).waitFor()
      else await ui.getByRole('region', { name: label, exact: true }).waitFor()
    }
    await ui.getByText('/tmp/test-output', { exact: true }).scrollIntoViewIfNeeded()
    assert.equal(
      await ui.getByRole('button', { name: 'Allow once', exact: true }).isVisible(),
      true,
    )
    assert.equal(
      await ui.getByText(/provider-thread-id/).isVisible(),
      false,
      'Provider metadata stays in the full payload',
    )
    const toggle = ui.getByRole('button', { name: 'Full JSON', exact: true })
    await toggle.click()
    const raw = ui.getByText(/"threadId":"provider-thread-id"/)
    await raw.waitFor()
    assert.deepEqual(JSON.parse(await raw.textContent()), requestDetail)
    await toggle.click()
    assert.equal(await raw.isVisible(), false)
  }
  await page.evaluate(() =>
    window.approval({ detail: JSON.stringify({ command: 'echo test\n'.repeat(300) }) }),
  )
  const card = desktop.locator('[data-approval-id="approval"]')
  const formattedHeight = (await card.boundingBox()).height
  const fullJson = card.getByRole('button', { name: 'Full JSON', exact: true })
  await fullJson.click()
  assert.equal(await fullJson.getAttribute('aria-pressed'), 'true')
  const raw = card.locator('[data-approval-json]')
  assert.equal(
    await raw.evaluate((element) => {
      const scrollArea = element.closest('[data-approval-preview]').firstElementChild
      return (
        scrollArea.scrollHeight > scrollArea.clientHeight &&
        getComputedStyle(scrollArea).overflowY === 'auto'
      )
    }),
    true,
    'Long JSON scrolls inside the thread card',
  )
  assert.ok(
    (await card.boundingBox()).height <= formattedHeight + 100,
    'Opening full JSON keeps the card bounded',
  )
  await fullJson.click()
  for (const detail of [
    'https://example.com/docs\nhttps://example.com/api',
    '{"command":',
    '<script>window.permissionInjected=true</script>',
  ]) {
    await page.evaluate((detail) => window.approval({ detail }), detail)
    for (const id of ['mobile', 'desktop'])
      await page.locator(`#${id}`).getByText(detail, { exact: true }).waitFor()
  }
  assert.equal(await page.evaluate(() => window.permissionInjected), undefined)
  assert.equal(
    await page.evaluate(() => window.writes.length),
    writesBeforeDetails,
    'Inspecting details never approves a request',
  )
  await page.evaluate(() => window.approval({}))
  await page.evaluate(() => window.online(false))
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')]
      .filter((button) => button.textContent === 'Always allow web in this project')
      .every((button) => button.disabled),
  )
  for (const id of ['mobile', 'desktop'])
    assert.equal(
      await page
        .locator(`#${id}`)
        .getByRole('button', { name: 'Always allow web in this project', exact: true })
        .isDisabled(),
      true,
    )
  await page.evaluate(() => {
    window.online(true)
    window.approval({ title: 'Apply file changes', rememberRule: null })
  })
  await page.locator('#mobile').getByText('Apply file changes', { exact: true }).waitFor()
  assert.equal(
    await page
      .locator('#mobile')
      .getByRole('button', { name: /Always allow.*in this project/ })
      .count(),
    0,
  )
  assert.equal(
    await page
      .locator('#desktop')
      .getByRole('button', { name: 'Always allow in this project', exact: true })
      .count(),
    0,
  )
  // Older runtimes still expose their existing command-only remembering behavior.
  await page.evaluate(() => window.approval({ title: 'Run command', rememberRule: undefined }))
  await page
    .locator('#mobile')
    .getByRole('button', { name: 'Always allow in this project', exact: true })
    .waitFor()
  await page
    .locator('#mobile')
    .getByRole('button', { name: 'Ask before web requests', exact: true })
    .click()
  await page.waitForFunction(
    () => window.ruleCloses === 1 && window.project.approvedWebRequests === false,
  )
  assert.deepEqual(await page.evaluate(() => window.writes.at(-1)), {
    path: '/api/workspace',
    method: 'PATCH',
    input: {
      collection: 'repositories',
      id: 'repo',
      changes: { approvedWebRequests: { before: true, after: false } },
    },
  })
  await page.locator('#desktop').getByRole('button', { name: 'Manage approval rules…' }).click()
  await page
    .locator('#desktop')
    .getByRole('button', { name: 'Always allow web requests', exact: true })
    .click()
  await page.waitForFunction(() => window.project.approvedWebRequests === true)
  await page
    .locator('#desktop')
    .getByRole('button', { name: 'Ask before web requests', exact: true })
    .click()
  await page.waitForFunction(() => window.project.approvedWebRequests === false)
  for (const mode of ['mobile-system', 'desktop-system']) {
    await page.evaluate((mode) => window.showSystem(mode), mode)
    const flag = page.getByRole('switch', {
      name: 'Always allow web requests on this computer',
      exact: true,
    })
    await flag.waitFor()
    await page.waitForFunction(
      () =>
        !document.querySelector(
          '[role="switch"][aria-label="Always allow web requests on this computer"]',
        ).disabled,
    )
    assert.equal(await flag.isChecked(), false)
    await flag.click()
    await page.waitForFunction(
      () =>
        document
          .querySelector('[aria-label="Always allow web requests on this computer"]')
          .getAttribute('aria-checked') === 'true',
    )
    assert.deepEqual(await page.evaluate(() => window.writes.at(-1).input), {
      allowWebRequests: true,
    })
    await page.evaluate(() => window.showSystem('projects'))
    await page
      .locator('#mobile')
      .getByText(/always allowed on this computer/)
      .waitFor()
    assert.equal(
      await page
        .locator('#mobile')
        .getByRole('button', { name: 'Always allow web requests', exact: true })
        .isDisabled(),
      true,
    )
    await page.locator('#desktop').getByRole('button', { name: 'Manage approval rules…' }).click()
    assert.equal(
      await page
        .locator('#desktop')
        .getByRole('button', { name: 'Always allow web requests', exact: true })
        .isDisabled(),
      true,
    )
    await page.evaluate((mode) => window.showSystem(mode), mode)
    await flag.waitFor()
    await page.waitForFunction(
      () =>
        !document.querySelector(
          '[role="switch"][aria-label="Always allow web requests on this computer"]',
        ).disabled,
    )
    assert.equal(await flag.isChecked(), true)
    await flag.click()
    await page.waitForFunction(() => window.computerPreferences.allowWebRequests === false)
  }
  await page.evaluate(() => {
    window.webRulesSupported(false)
    window.showSystem('projects')
  })
  await page
    .locator('#mobile')
    .getByText(/Update Dovo on this computer/)
    .waitFor()
  assert.equal(
    await page
      .locator('#mobile')
      .getByRole('button', { name: 'Always allow web requests', exact: true })
      .isDisabled(),
    true,
  )
  await page.locator('#desktop').getByRole('button', { name: 'Manage approval rules…' }).click()
  assert.equal(
    await page
      .locator('#desktop')
      .getByRole('button', { name: 'Always allow web requests', exact: true })
      .isDisabled(),
    true,
  )
  for (const mode of ['mobile-system', 'desktop-system']) {
    await page.evaluate((mode) => window.showSystem(mode), mode)
    await page
      .getByRole('switch', { name: 'Always allow web requests on this computer', exact: true })
      .waitFor()
    await page.getByText(/Update Dovo on this computer/).waitFor()
    assert.equal(
      await page
        .getByRole('switch', { name: 'Always allow web requests on this computer', exact: true })
        .isDisabled(),
      true,
    )
  }
  await page.evaluate(() => {
    window.showSystem('projects')
    window.childRequests(true)
    window.online(true)
    window.approval({ id: 'child-permission', rememberRule: null })
  })
  for (const id of ['mobile', 'desktop']) {
    const container = page.locator('#' + id)
    await container.getByText(/For child thread.*Focused worker/).waitFor()
    await container.getByRole('button', { name: /^Allow once/ }).click()
    await page.waitForFunction(() => window.writes.at(-1)?.input?.id === 'child-permission')
  }
  assert.deepEqual(errors, [])
  console.log(
    'Supervised web approvals: mobile and desktop remembering, once, restricted scopes without Allow once, deny, offline, compatibility, and revocation passed.',
  )
} finally {
  await browser.close()
}
