import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const resolveDir = new URL('../packages/studio-ui/', import.meta.url).pathname
const built = await build({
  stdin: {
    resolveDir,
    loader: 'tsx',
    contents: `
      import {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {createTask} from '@dovo/studio-core';
      import {ComposerWorkspace} from '../extension-tasks/src/chat/composer/composer-workspace';
      import {ComposerProject} from '../extension-tasks/src/chat/composer/composer-project';
      const repo=(id,name,gitIdentity)=>({id,name,path:'/'+id,branch:'main',gitIdentity,organization:['local','remote','notes'].includes(id)?'Studio Engineering':undefined});
      const scratch=id=>({...repo(id,'Private folder'),kind:'scratch'});
      window.projectIcon='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      const inventory={
        local:[scratch('scratch'),repo('local','Shared project','github.com/team/project'),{...repo('other','Other project'),iconOverride:window.projectIcon},{...repo('invalid','Invalid project'),gitIdentityError:'Invalid identity'}],
        remote:[scratch('remote-scratch'),repo('remote','Shared project','github.com/team/project'),repo('notes','Remote notes')],
        offline:[scratch('offline-scratch'),repo('offline-project','Offline project')],
        empty:[scratch('empty-scratch')],
      };
      const profiles=['local','remote','offline','empty'].map(id=>({id,name:id+' machine',connection:{address:'http://'+id,token:'token'}}));
      const task={...createTask({title:'Draft',objective:'',agentId:'',repositoryId:'local'}),draft:'Keep my draft'};
      window.selected=[];window.moving=[];window.fail=false;
      function App(){
        const [workspace,setWorkspace]=useState({tasks:[task],repositories:inventory.local,agents:[]});
        const [prominent,setProminent]=useState(false),[moving,setMoving]=useState(false);
        const [multiple,setMultiple]=useState(false),[disabled,setDisabled]=useState(false),[online,setOnline]=useState(true),[active,setActive]=useState('local'),[remoteOnline,setRemoteOnline]=useState(true),[defaultServer,setDefaultServer]=useState(),[revision,setRevision]=useState(0),[autoEnabled,setAutoEnabled]=useState(false);
        const defaults={scopedSettings:{environment:{},shared:[{key:'project:github.com/team/project',updatedAt:1,changeId:'one',value:{taskDefaults:{defaultServerId:defaultServer}}}]}};
        const runtimes=multiple?profiles.map(profile=>({profile,connected:profile.id==='local'?online:profile.id==='remote'?remoteOnline:profile.id!=='offline',snapshot:{defaults,workspace:{repositories:inventory[profile.id],tasks:[],agents:[]}}})):[];
        window.configure=changes=>{if('prominent' in changes)setProminent(changes.prominent);if('autoEnabled' in changes)setAutoEnabled(changes.autoEnabled);if('multiple' in changes)setMultiple(changes.multiple);if('disabled' in changes)setDisabled(changes.disabled);if('online' in changes)setOnline(changes.online);if('remoteOnline' in changes)setRemoteOnline(changes.remoteOnline);if('defaultServer' in changes)setDefaultServer(changes.defaultServer);setRevision(value=>value+1)};
        window.store={workspace,setWorkspace,activeRuntimeId:active,connected:active==='local'?online:remoteOnline,runtimes,snapshot:{defaults,autoProjectSelectionEnabled:autoEnabled},runtimeRegistry:{profiles},connection:{address:'http://'+active}};
        window.workspace=workspace;window.active=active;
        const onMoving=value=>{window.moving.push(value);setMoving(value)};
        const onSelectRemote=(source,target,autoProject,autoProjectExecution)=>new Promise((resolve,reject)=>{
          window.selected.push({runtimeId:source.runtimeId,repositoryId:target.id});
          window.finish=()=>{
            if(window.fail){reject(new Error('Could not move draft'));return}
            setWorkspace(current=>({...current,repositories:inventory[source.runtimeId],tasks:[{...current.tasks[0],repositoryId:target.id,autoProject,autoProjectExecution}]}));
            setActive(source.runtimeId);resolve();
          };
        });
        const props={task:workspace.tasks[0],disabled:disabled||moving,onSelectRemote};
        return <div data-revision={revision}><ComposerProject {...props} controls="project" prominent={prominent} onMoving={onMoving}/><ComposerWorkspace {...props} onMachineMoving={onMoving}/><button type="button">Outside</button></div>;

      }
      createRoot(document.getElementById('app')).render(<App/>);
    `,
  },
  plugins: [
    {
      name: 'project-picker-environment',
      setup(builder) {
        const mocks = {
          '@dovo/studio-core': `export * from '../protocol/src/index';export {createTask,updateTask} from '../studio-core/src/workspace/actions';export const useWorkspace=()=>window.store;export const useWorkspaceSelector=(select)=>select(useWorkspace());export const sameWorkspaceFields=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>Object.is(a[k],b[k]));export const useStudioHost=()=>({});export const WorkspaceScope=({profile,children})=><div data-runtime-scope={profile.id}>{children}</div>;`,
          '@dovo/studio-ui': `export {ProjectIcon} from '../studio-ui/src/project-icon';export const ComposerWorkspaceBar=({children})=><div role="group" aria-label="Project and checkout">{children}</div>;export {LinkedCheckoutEditor} from '../studio-ui/src/linked-checkouts';export {ChoicePicker} from '../studio-ui/src/choice-picker';export * from '../studio-ui/src/components/ui/dialog';export * as DropdownMenu from '@radix-ui/react-dropdown-menu';export {Button} from '../studio-ui/src/components/ui/button';export {Checkbox} from '../studio-ui/src/components/ui/checkbox';export {Input} from '../studio-ui/src/components/ui/input';export * as Popover from '@radix-ui/react-popover';`,
          '@dovo/extension-scm/project-transfer': `export const ProjectTransferDialog=({repository,onClose})=><div role="dialog" aria-label="Add to another computer"><output>{repository.id}</output><button onClick={onClose}>Close transfer</button></div>;`,
          '@dovo/extension-scm/repository-dialog': `export const RepositoryDialog=({onClose})=><div role="dialog" aria-label="Add project"><button onClick={onClose}>Cancel adding</button></div>;`,
        }
        builder.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(mocks, path) ? { path, namespace: 'mock' } : undefined,
        )
        builder.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({
          contents: mocks[path],
          loader: 'tsx',
          resolveDir,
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setContent('<div id="app" style="margin-top:400px"></div>')
  await page.addStyleTag({
    content:
      'svg{width:16px;height:16px}button{font:14px system-ui} [role=dialog]{max-width:calc(100vw - 24px)}',
  })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  const trigger = page.getByRole('button', { name: 'Thread project', exact: true })
  const search = page.getByRole('textbox', { name: 'Search projects', exact: true })
  const server = page.getByRole('button', { name: 'Thread server', exact: true })
  const panel = page.getByRole('dialog', { name: 'Choose a project', exact: true })
  const serverPanel = page.getByRole('dialog', { name: 'Choose a server', exact: true })

  // One server goes directly to projects; General stays first even during search.
  await trigger.click()
  await search.waitFor()
  assert.equal(await search.evaluate((input) => input === document.activeElement), true)
  assert.equal(await server.count(), 1)
  assert.equal(
    await page
      .getByRole('group', { name: 'Projects' })
      .getByRole('button')
      .first()
      .getAttribute('aria-label'),
    'No Project',
  )
  assert.equal(
    await page.getByRole('button', { name: 'Invalid project', exact: true }).isDisabled(),
    true,
  )
  await search.fill('Other')
  assert.equal(
    await page.getByRole('button', { name: 'No Project', exact: true }).isVisible(),
    true,
  )
  for (const shape of [{ isComposing: true }, { keyCode: 229 }]) {
    await search.evaluate(
      (element, shape) =>
        element.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'ArrowDown',
            bubbles: true,
            cancelable: true,
            ...shape,
          }),
        ),
      shape,
    )
    assert.equal(
      await search.evaluate((element) => element === document.activeElement),
      true,
      'Candidate navigation stays in project search',
    )
  }
  await search.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].repositoryId), 'other')
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].draft), 'Keep my draft')

  // All projects are visible without choosing a server; matching copies appear once.
  await page.evaluate(() => window.configure({ multiple: true }))
  await server.click()
  await page.getByRole('button', { name: 'Add to another computer', exact: true }).click()
  const transfer = page.getByRole('dialog', { name: 'Add to another computer', exact: true })
  await transfer.waitFor()
  assert.equal(await transfer.locator('output').textContent(), 'other')
  assert.equal(await page.getByLabel('Choose a server', { exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Close transfer', exact: true }).click()
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].draft), 'Keep my draft')

  await trigger.click()
  await page.getByText('Studio Engineering', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Shared project', exact: true }).count(), 1)
  assert.equal(await page.getByRole('button', { name: 'No Project', exact: true }).count(), 1)
  assert.equal(
    await page.getByRole('button', { name: 'Remote notes', exact: true }).isVisible(),
    true,
  )
  assert.equal(
    await page.getByRole('button', { name: 'Offline project', exact: true }).isDisabled(),
    true,
  )
  await search.fill('Remote')
  await page.getByRole('button', { name: 'Remote notes', exact: true }).hover()
  await search.click()
  assert.equal(await page.evaluate(() => window.active), 'local')
  assert.equal(await page.evaluate(() => window.selected.length), 0)
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await trigger.click()
  assert.equal(await search.inputValue(), '')
  await search.fill('Missing')
  assert.equal(await page.getByRole('status').textContent(), 'No matching projects.')
  assert.equal(
    await page.getByRole('button', { name: 'No Project', exact: true }).isVisible(),
    true,
  )
  await search.fill('')
  await page.getByRole('button', { name: 'Add project on local machine', exact: true }).click()
  await panel.waitFor({ state: 'hidden' })
  await page.getByRole('dialog', { name: 'Add project', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Cancel adding' }).click()

  // A remote project moves only on click, keeps failures retryable, and preserves the draft.
  await trigger.click()
  await page.evaluate(() => {
    window.fail = true
  })
  await page.getByRole('button', { name: 'Remote notes', exact: true }).click()
  assert.equal(await search.isDisabled(), true)
  await page.keyboard.press('Escape')
  assert.equal(await panel.isVisible(), true)
  await page.evaluate(() => window.finish())
  await page.getByRole('alert').waitFor()
  assert.equal(await page.getByRole('alert').textContent(), 'Could not move draft')
  assert.equal(await search.isDisabled(), false)
  await page.evaluate(() => {
    window.fail = false
  })
  await page.getByRole('button', { name: 'Remote notes', exact: true }).click()
  await page.evaluate(() => window.finish())
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => window.active === 'remote')
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].repositoryId), 'notes')
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].draft), 'Keep my draft')
  await server.click()
  assert.equal(await page.getByRole('button', { name: 'local machine', exact: true }).count(), 0)
  await page.keyboard.press('Escape')

  // Selecting a project uses its saved default; explicit server changes keep that project.
  await page.evaluate(() => window.configure({ defaultServer: 'local' }))
  await trigger.click()
  await page.getByRole('button', { name: 'Shared project', exact: true }).click()
  await page.evaluate(() => window.finish())
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => window.active === 'local')
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].repositoryId), 'local')
  await server.click()
  assert.equal(await serverPanel.getByRole('button').count(), 3)
  await page.getByRole('button', { name: 'remote machine', exact: true }).click()
  await page.evaluate(() => window.finish())
  await serverPanel.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => window.active === 'remote')
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].repositoryId), 'remote')

  // An offline default automatically falls back to another online copy.
  await page.evaluate(() => window.configure({ defaultServer: 'remote', remoteOnline: false }))
  await trigger.click()
  await page.getByRole('button', { name: 'Shared project', exact: true }).click()
  await page.evaluate(() => window.finish())
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => window.active === 'local')
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].repositoryId), 'local')
  await trigger.click()
  await search.fill('Nothing matches')
  await page.getByRole('button', { name: 'No Project', exact: true }).click()
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].repositoryId), 'scratch')
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].draft), 'Keep my draft')

  await trigger.click()
  assert.equal(await page.getByRole('button', { name: 'Scope mode', exact: true }).count(), 0)
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.configure({ autoEnabled: true }))
  // Scope is local to the chosen machine and manual General exits the mode.
  await trigger.click()
  assert.equal(
    await page
      .getByRole('button', { name: 'Scope mode', exact: true })
      .locator('svg.lucide-scan-search')
      .count(),
    1,
  )
  await page.getByRole('button', { name: 'Scope mode', exact: true }).click()
  assert.equal(await trigger.locator('svg.lucide-scan-search').count(), 1)
  assert.match(await trigger.textContent(), /Scope/)
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].autoProject), true)
  assert.equal(await page.evaluate(() => window.active), 'local')
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].draft), 'Keep my draft')
  await server.click()
  assert.equal(await serverPanel.getByRole('button').count(), 4)
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.configure({ autoEnabled: false }))
  await trigger.filter({ hasText: 'Scope (disabled)' }).waitFor()
  assert.match(await trigger.textContent(), /Scope \(disabled\)/)
  await trigger.click()
  assert.equal(await page.getByRole('button', { name: 'Scope mode', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'No Project', exact: true }).click()
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].autoProject), undefined)
  assert.match(await trigger.textContent(), /No Project/)

  await page.getByRole('button', { name: 'Link projects', exact: true }).click()
  const linking = page.getByRole('dialog', { name: 'Linked projects', exact: true })
  await linking.getByRole('button', { name: 'Add checkout', exact: true }).click()
  await linking.getByRole('button', { name: 'Linked checkout', exact: true }).click()
  await page.getByRole('option', { name: 'Main checkout', exact: true }).click()
  await linking.getByRole('button', { name: 'Linked project access', exact: true }).click()
  await page.getByRole('option', { name: 'Allow edits', exact: true }).click()
  assert.equal(
    await page.evaluate(() => window.workspace.tasks[0].linkedCheckouts[0].access),
    'edit',
  )
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].repositoryId), 'scratch')
  await linking.getByRole('button', { name: 'Done', exact: true }).click()
  await page.evaluate(() => window.configure({ multiple: false, online: false }))
  await page.waitForFunction(() => document.querySelector('[aria-label="Link projects"]').disabled)
  assert.equal(
    await page.getByRole('button', { name: 'Link projects', exact: true }).isDisabled(),
    true,
  )
  await trigger.click()
  assert.equal(
    await page.getByRole('button', { name: 'Other project', exact: true }).isDisabled(),
    true,
  )
  assert.equal(
    await page.getByRole('button', { name: 'Add project', exact: true }).isDisabled(),
    true,
  )
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.configure({ disabled: true }))
  await page.waitForFunction(() => document.querySelector('[aria-label="Thread project"]').disabled)
  assert.equal(await trigger.isDisabled(), true)
  // The start screen reuses selection/transfer logic with a joined Scope/project trigger.
  await page.evaluate(() =>
    window.configure({
      prominent: true,
      disabled: false,
      online: true,
      remoteOnline: true,
      multiple: true,
      autoEnabled: true,
    }),
  )
  const generalStart = page.getByRole('button', { name: 'Start without a project', exact: true })
  const scopeStart = page.getByRole('button', { name: 'Start in Scope', exact: true })
  const projectStart = page.getByRole('button', { name: 'Choose project', exact: true })
  await scopeStart.click()
  assert.equal(await scopeStart.getAttribute('aria-pressed'), 'true')
  assert.equal(await panel.count(), 0)
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].draft), 'Keep my draft')
  await scopeStart.click()
  await generalStart.click()
  assert.equal(await generalStart.getAttribute('aria-pressed'), 'true')
  await projectStart.click()
  assert.equal(
    await page
      .getByRole('button', { name: 'Other project', exact: true })
      .locator('img')
      .getAttribute('src'),
    await page.evaluate(() => window.projectIcon),
  )
  await page.getByRole('button', { name: 'Other project', exact: true }).click()
  const selectedProject = page.getByRole('button', {
    name: 'Selected project: Other project',
    exact: true,
  })
  await selectedProject.waitFor()
  assert.equal(await selectedProject.locator('span.truncate').textContent(), 'Other project')
  assert.equal(
    await selectedProject.locator('img').getAttribute('src'),
    await page.evaluate(() => window.projectIcon),
  )
  assert.equal(await scopeStart.count(), 0)
  await selectedProject.click()
  await page.getByRole('button', { name: 'Scope mode', exact: true }).click()
  await scopeStart.waitFor()
  await server.click()
  await page.getByRole('button', { name: 'remote machine', exact: true }).click()
  await page.waitForFunction(() => window.moving.at(-1) === true)
  assert.equal(await generalStart.isDisabled(), true)
  assert.equal(await projectStart.isDisabled(), true)
  await page.evaluate(() => window.finish())
  await serverPanel.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.active), 'remote')
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].autoProject), true)
  assert.equal(await page.evaluate(() => window.workspace.tasks[0].draft), 'Keep my draft')
  assert.equal(await scopeStart.getAttribute('aria-pressed'), 'true')
  await page.evaluate(() => window.configure({ autoEnabled: false }))
  await scopeStart.waitFor({ state: 'detached' })
  assert.equal(await projectStart.textContent(), 'Choose project')
  assert.equal(await projectStart.isDisabled(), false)
  await projectStart.click()
  assert.equal(await page.getByRole('button', { name: 'Scope mode', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Remote notes', exact: true }).click()
  await projectStart.filter({ hasText: 'Remote notes' }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Composer projects: all servers, grouped copies, pinned General during search, keyboard navigation, explicit server changes, saved defaults, offline fallback, draft preservation and move failure/retry passed.',
  )
} finally {
  await browser.close()
}
