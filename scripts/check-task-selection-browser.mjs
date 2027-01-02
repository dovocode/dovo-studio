import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { chromium } from './browser/harness.mjs'
const root = fileURLToPath(new URL('../packages/extension-tasks/', import.meta.url))
const mocks = {
  './bot-create-dialog': 'export const BotCreateDialog=()=>null;',
  './race/model-race-dialog': 'export const ModelRaceDialog=()=>null;',
  './task-list-view-state': `export const readTaskListViewState=()=>({environment:JSON.stringify('removed-computer')});export const saveTaskListViewState=()=>{};`,
  './section-order-dialog': 'export const SectionOrderDialog=()=>null;',
  '@dovo/studio-core/state': `import {useState,useRef} from 'react'; export function useApplicationState(initial){const [value,setValue]=useState(initial);const ref=useRef(value);ref.current=value;return [value,setValue,ref];}`,
  '@dovo/studio-core': `export {clientScopeKey} from '../client-runtime/src/effects/request-scope';export const useConfirmation=()=>async options=>window.confirmationResponse?.(options)??true;
export {hasUnviewedTaskCompletion,responses} from '@dovo/protocol';
import {useSyncExternalStore} from 'react';
let preferences = {taskSort:'created',taskGrouping:'none',confirmArchive:false,collapsedThreadSections:['working','waiting','snoozed','settled']};
const preferenceListeners = new Set();
const subscribePreferences = listener => {preferenceListeners.add(listener);return () => preferenceListeners.delete(listener)};
export const readAppPreferences = () => preferences;
export const useAppPreferences = () => useSyncExternalStore(subscribePreferences,readAppPreferences);
export const updateAppPreferences = changes => {preferences={...preferences,...changes};preferenceListeners.forEach(listener=>listener())};
export const useStudioHost = () => ({});
export const useToast = () => ({notify() {}});
export const createTask = () => ({});
export const resolveTaskDefaults = () => ({});
export const resolveTaskAgent = () => null;
export const compareTasks = (a,b) => a.title.localeCompare(b.title);
export const isSnoozed = () => false;
export const taskSortOptions = [];
export const taskGroupOptions = [];
export const latestCompletedTaskTurn = task => task.turns?.at(-1);
const store = { activeRuntimeId:null, connection:null, runtimeRegistry:{profiles:[]}, request:async(path,input)=>{window.requests.push({path,input});return {ok:true}}, refreshRuntimes:async()=>{} };
window.store=store;export const useWorkspace = () => store;
export const useWorkspaceSelector = select => select(store);
export const sameWorkspaceFields = () => false;`,
  '@dovo/studio-ui': `export {cn} from './src/lib/utils';
export const SidebarHeader=()=>null;export const BotAvatar=()=>null;export const useSidebarKeyboard=()=>({searchRef:{current:null},onKeyDown:()=>{}});

import React from 'react';
export * as ContextMenu from '../studio-ui/src/components/ui/context-menu';
export * as DropdownMenu from '../studio-ui/src/components/ui/dropdown-menu';
export * as Popover from '../studio-ui/src/components/ui/popover';
export const Button = ({variant,size,children,...props}) => React.createElement('button',props,children);
export const IconButton = ({label,children,...props}) => React.createElement('button',{'aria-label':label,...props},children);
export const Input = props => React.createElement('input',props);
export const Textarea = props => React.createElement('textarea',props);
export const Checkbox = ({checked,onCheckedChange,...props}) => React.createElement('input',{type:'checkbox',checked:Boolean(checked),onChange:e=>onCheckedChange?.(e.target.checked),...props});
const Box = ({children,...props}) => React.createElement('div',props,children);
export const Dialog = ({open,children}) => open ? React.createElement('div',{role:'dialog'},children) : null;
export const DialogContent = Box, DialogHeader = Box, DialogFooter = Box, DialogTitle = Box, DialogDescription = Box;
export const Select = Box, SelectTrigger = Box, SelectContent = Box, SelectItem = Box, SelectValue = () => null;
export const ChoicePicker = ({onValueChange,children,...props})=>React.createElement('select',{...props,onChange:event=>onValueChange(event.target.value)},children);`,
  '@dovo/extension-scm/project-transfer': 'export const ProjectTransferDialog=()=>null;',
  '@dovo/extension-scm/projects': `export const ProjectsMenu = () => null;`,
  './task-row': `import React from 'react'; export const TaskRow = ({task,onSelect,selected,multiSelected,disabled}) => React.createElement('button',{'aria-current':selected?'true':undefined,'data-multi-selected':multiSelected?'true':'false',disabled,onClick:onSelect},task.title);`,
  '../detail/task-context-menu': `import React from 'react';import * as Menu from '../studio-ui/src/components/ui/context-menu';export const TaskContextMenu = ({children,selectionMenu})=>React.createElement(Menu.Root,null,React.createElement(Menu.Trigger,{asChild:true},React.createElement('div',null,children)),React.createElement(Menu.Content,null,selectionMenu));`,
}
const built = await build({
  conditions: ['development'],
  stdin: {
    contents: `
import {createRoot} from 'react-dom/client';import {useState} from 'react';import {TaskList} from './src/list/task-list.tsx';import {taskCollectionKey} from './src/list/task-collection.ts';
window.requests=[];
const tasks=['A','B','C'].map(title=>({id:title,title,repositoryId:'r',agentId:'',status:'completed',messages:[],files:[],draft:'',createdAt:'',turns:[{id:'turn-'+title,status:'completed'}]}));
function App(){const [runtime,setRuntime]=useState(null);window.renderedRuntime=runtime;window.switchRuntime=id=>{window.store.activeRuntimeId=id;setRuntime(id)};const [selected,setSelected]=useState(taskCollectionKey(null,'A'));const [waiting,setWaiting]=useState(true);window.reviveWaiting=()=>setWaiting(false);const watched={...tasks[0],id:'watched',title:'Watched thread',status:'review',waitingForFeedback:waiting};const sources=[{runtimeId:null,name:'Local',online:true,snapshot:null,workspace:{tasks:[...tasks,watched],repositories:[],agents:[]}}];return <TaskList projectId="" onProjectChange={()=>{}} selectedId={selected} onSelect={entry=>setSelected(entry.key)} onCreate={()=>{}} onCreateNoProject={()=>{}} onDeselect={()=>setSelected('')} sources={sources} activeRuntimeId={runtime} busy={false} error=""/>;}
createRoot(document.getElementById('app')).render(<App/>);`,
    resolveDir: root,
    loader: 'tsx',
  },
  plugins: [
    {
      name: 'sidebar-environment',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'sidebar-environment' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'sidebar-environment' }, ({ path }) => ({
          contents: mocks[path],
          resolveDir: fileURLToPath(new URL('../packages/studio-ui/', import.meta.url)),
          loader: 'js',
        }))
      },
    },
  ],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<div id="app"></div>')
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.getByRole('button', { name: 'A', exact: true }).waitFor()
  if (await page.getByLabel('Filter threads by computer', { exact: true }).count())
    throw new Error('A single computer hides the picker and ignores the old computer filter')
  await page.getByRole('button', { name: 'A', exact: true }).click()
  await page.getByRole('button', { name: 'B', exact: true }).click({ modifiers: ['Meta'] })
  await page.waitForFunction(
    () => document.querySelectorAll('[data-multi-selected=true]').length === 2,
  )
  await page.getByRole('button', { name: 'C', exact: true }).click({ modifiers: ['Meta', 'Shift'] })
  await page.waitForFunction(
    () => document.querySelectorAll('[data-multi-selected=true]').length === 3,
  )
  await page.getByRole('button', { name: 'B', exact: true }).click({ button: 'right' })
  await page.getByText('3 threads selected', { exact: true }).waitFor()
  for (const name of ['Archive', 'Reopen', 'Snooze', 'Mark as unread', 'Mark as read', 'Delete'])
    await page.getByRole('menuitem', { name, exact: true }).waitFor()
  await page.getByRole('menuitem', { name: 'Mark as read', exact: true }).click()
  await page.waitForFunction(() => window.requests.length === 3)
  const requests = await page.evaluate(() => window.requests)
  if (
    requests.some(({ path, input }) => path !== '/api/tasks/viewed' || input.viewed !== true) ||
    requests.map(({ input }) => input.id).join('') !== 'ABC' ||
    errors.length
  )
    throw new Error(JSON.stringify({ requests, errors }))

  // Consent is an async application decision; no native browser dialog is used.
  for (const [name, path] of [
    ['Archive', '/api/tasks/lifecycle'],
    ['Reopen', '/api/workspace'],
    ['Snooze', '/api/workspace'],
    ['Mark as unread', '/api/tasks/viewed'],
    ['Delete', '/api/tasks/lifecycle'],
  ]) {
    await page.evaluate(() => {
      window.requests = []
    })
    await page.getByRole('button', { name: 'A', exact: true }).click()
    await page.getByRole('button', { name: 'B', exact: true }).click({ modifiers: ['Meta'] })
    await page
      .getByRole('button', { name: 'C', exact: true })
      .click({ modifiers: ['Meta', 'Shift'] })
    await page.getByRole('button', { name: 'B', exact: true }).click({ button: 'right' })
    if (name === 'Snooze') {
      await page.getByRole('menuitem', { name, exact: true }).hover()
      await page.getByRole('menuitem', { name: 'For 24 hours', exact: true }).click()
    } else await page.getByRole('menuitem', { name, exact: true }).click()
    await page.waitForFunction(() => window.requests.length === 3)
    const batch = await page.evaluate(() => window.requests)
    if (
      batch.some((request) => request.path !== path) ||
      batch.map(({ input }) => input.id).join('') !== 'ABC'
    )
      throw new Error(`${name}: ${JSON.stringify(batch)}`)
  }
  // Bulk consent holds the lock before awaiting, and cancellation retains selection.
  await page.evaluate(() => {
    window.requests = []
    window.confirmationResponse = (options) =>
      new Promise((resolve) => {
        window.pendingConfirmation = { options, resolve }
      })
  })
  for (const decision of ['cancel', 'stale', 'accept']) {
    if (decision === 'cancel') {
      await page.getByRole('button', { name: 'A', exact: true }).click()
      await page.getByRole('button', { name: 'B', exact: true }).click({ modifiers: ['Meta'] })
    }
    await page.getByRole('button', { name: 'B', exact: true }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await page.waitForFunction(() => !!window.pendingConfirmation)
    assert.equal(await page.evaluate(() => window.requests.length), 0)
    if (decision === 'stale') {
      await page.evaluate(() => window.switchRuntime('other'))
      await page.waitForFunction(() => window.renderedRuntime === 'other')
    }
    await page.evaluate(
      (accepted) => window.pendingConfirmation.resolve(accepted),
      decision !== 'cancel',
    )
    await page.waitForFunction(
      () =>
        ![...document.querySelectorAll('button')].some((b) => b.textContent === 'A' && b.disabled),
    )
    if (decision === 'accept') await page.waitForFunction(() => window.requests.length === 2)
    else assert.equal(await page.evaluate(() => window.requests.length), 0)
    if (decision === 'stale') {
      await page.evaluate(() => window.switchRuntime(null))
      await page.waitForFunction(() => window.renderedRuntime === null)
    }
    await page.evaluate(() => (window.pendingConfirmation = null))
  }
  await page.evaluate(() => {
    delete window.confirmationResponse
    window.requests = []
  })
  await page.getByRole('button', { name: 'A', exact: true }).click()
  await page.getByRole('button', { name: 'B', exact: true }).click({ modifiers: ['Meta'] })
  await page.waitForFunction(
    () => document.querySelectorAll('[data-multi-selected=true]').length === 2,
  )
  await page.getByRole('button', { name: 'C', exact: true }).click()
  await page.waitForFunction(
    () => document.querySelectorAll('[data-multi-selected=true]').length === 0,
  )
  await page.getByRole('button', { name: 'A', exact: true }).click({ modifiers: ['Shift'] })
  await page.waitForFunction(
    () => document.querySelectorAll('[data-multi-selected=true]').length === 3,
  )
  await page.getByRole('button', { name: 'A', exact: true }).click()
  await page.waitForFunction(
    () => document.querySelectorAll('[data-multi-selected=true]').length === 0,
  )
  if (await page.getByRole('button', { name: 'Select tasks', exact: true }).count())
    throw new Error('The explicit selection-mode icon must be removed.')
  if (await page.getByRole('button', { name: 'Archive', exact: true }).count())
    throw new Error('Bulk actions must stay inside the context menu.')
  const waitingGroup = page
    .locator('details')
    .filter({ has: page.locator('summary').filter({ hasText: /^Waiting/ }) })
  await waitingGroup.waitFor()
  if (await page.getByRole('button', { name: 'Watched thread', exact: true }).isVisible())
    throw new Error('Waiting threads should start in the collapsed Waiting area.')
  await waitingGroup.locator('summary').click()
  await waitingGroup.getByRole('button', { name: 'Watched thread', exact: true }).waitFor()
  await page.evaluate(() => window.reviveWaiting())
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll('summary')].some((element) =>
        element.textContent.startsWith('Waiting'),
      ),
  )
  await page.getByRole('button', { name: 'Watched thread', exact: true }).waitFor()
  if (errors.length) throw new Error(errors.join('\n'))
  console.log(
    'Modifier and range selection, right-click retention, all six bulk actions, and the Waiting area with revival passed.',
  )
} finally {
  await browser.close()
}
