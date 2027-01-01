import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const built = await bundleBrowser(
  {
    stdin: {
      resolveDir: root + 'apps/desktop',
      loader: 'tsx',
      contents: `
    import {createRoot} from 'react-dom/client';
    import {BrowserMediaControls} from '${root}packages/studio-shell/src/browser-media-controls';
    import {decode,browserCommandSchema} from '@dovo/protocol';
    window.runtimes=[];window.commands=[];window.requests=[];window.captures=[];window.callTabs=[];window.failure='';
    window.bridge=async command=>{
      decode(browserCommandSchema,command);window.commands.push(command);
      if(window.failure===command.action)throw Error('Fixture request failed');
      if(command.action==='media'){
        const request=window.requests.find(r=>r.id===command.requestId);
        if(command.decision==='allow' && request.kind==='display')window.captures.push({id:'22222222-2222-4222-8222-222222222222',key:request.key,sourceKey:command.source,profileId:request.profileId,origin:request.origin,audio:command.audio,state:'active'});
        window.requests=window.requests.filter(r=>r.id!==command.requestId);
      }
      if(command.action==='stop-capture')window.captures=window.captures.map(c=>c.id===command.captureId?{...c,state:'stopping'}:c);
      return {url:'',back:false,forward:false,mediaRequests:structuredClone(window.requests),captures:structuredClone(window.captures),callTabs:structuredClone(window.callTabs)};
    };
    window.requestCapture=async(kind='display')=>{
      window.requests=[{id:crypto.randomUUID(),kind,key:'call-tab',profileId:'work',origin:'https://meet.example',video:kind==='display',audio:true,expiresAt:Date.now()+60000,sources:kind==='display'?[{key:'source-tab',title:'Development page',url:'http://localhost:3000',requester:false}]:undefined}];window.emitMediaChanged();
    };
    createRoot(document.getElementById('app')).render(<BrowserMediaControls/>);
  `,
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  },
  [
    {
      path: '@dovo/studio-core',
      contents: `
        export {providers} from '${root}packages/studio-core/src/providers';
        const listeners=new Set();const subscribe=listener=>{listeners.add(listener);return ()=>listeners.delete(listener)};
        window.emitMediaChanged=()=>{for(const listener of listeners)listener()};
        export const useStudioHost=()=>({browser:window.bridge,onBrowserMediaChange:subscribe});
        export const useWorkspace=()=>({runtimes:window.runtimes});
        export const useAppPreferences=()=>window.preferences??{};
      `,
    },
    {
      path: '@dovo/client-runtime',
      contents: `import {Effect} from 'effect';export function startPolling(work,options){window.pollMedia=()=>Effect.runPromise(work).catch(options.onError);void window.pollMedia();return {stop:async()=>{}}}`,
    },
    {
      path: '@dovo/studio-ui',
      contents: `
    export {cn} from '${root}packages/studio-ui/src/lib/utils';
    export {Button} from '${root}packages/studio-ui/src/components/ui/button';
    export {Input} from '${root}packages/studio-ui/src/components/ui/input';
    export {Checkbox} from '${root}packages/studio-ui/src/components/ui/checkbox';
    export {Dialog,DialogContent,DialogTitle,DialogDescription} from '${root}packages/studio-ui/src/components/ui/dialog';
    export {ProjectIcon} from '${root}packages/studio-ui/src/project-icon';
    export {AgentAvatar} from '${root}packages/studio-ui/src/agent-avatar';
    export {PullRequestIcon,pullRequestIconTone} from '${root}packages/studio-ui/src/pull-request-icon';
    export {WorkspaceRowContent} from '${root}packages/studio-ui/src/workspace-row-content';
    export const Tooltip=({children})=><>{children}</>;export const TooltipTrigger=({children})=>children;export const TooltipContent=()=>null;
  `,
    },
  ],
)
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('http://localhost/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<html><body><div id="app"></div></body></html>',
    }),
  )
  await page.goto('http://localhost/media-fixture')
  for (const name of readdirSync(root + 'apps/desktop/dist/assets').filter((name) =>
    name.endsWith('.css'),
  ))
    await page.addStyleTag({
      content: readFileSync(root + 'apps/desktop/dist/assets/' + name, 'utf8'),
    })
  await page.addScriptTag({ content: built.outputFiles[0].text })
  await page.waitForFunction(() => typeof window.pollMedia === 'function')
  assert.equal(await page.getByRole('dialog').count(), 0)
  await page.evaluate(() => {
    window.shareRequestAt = performance.now()
    window.requestCapture()
  })
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  const initialPickerMs = await page.evaluate(() => performance.now() - window.shareRequestAt)
  console.log(
    `Sharing picker native event → visible dialog: ${initialPickerMs.toFixed(1)} ms (local fixture).`,
  )
  assert.deepEqual(await dialog.getByRole('tab').allTextContents(), [
    'Tabs',
    'Threads',
    'Windows',
    'Screens',
  ])
  assert.equal(await dialog.getByRole('tab', { name: /all/i }).count(), 0)
  await dialog.getByRole('tab', { name: 'Tabs', exact: true }).focus()
  await page.keyboard.press('End')
  assert.equal(
    await dialog.getByRole('tab', { name: 'Screens' }).getAttribute('aria-selected'),
    'true',
  )
  assert.equal(await dialog.getByRole('radio').count(), 0)
  await page.keyboard.press('Home')
  assert.equal(
    await dialog.getByRole('tab', { name: 'Tabs', exact: true }).getAttribute('aria-selected'),
    'true',
  )
  assert.equal(await dialog.getByRole('button', { name: 'Share', exact: true }).isEnabled(), false)
  assert.equal(await dialog.getByRole('checkbox', { name: 'Share tab audio' }).isChecked(), false)
  await dialog.getByRole('radio').check()
  await dialog.getByRole('checkbox', { name: 'Share tab audio' }).check()
  mkdirSync(root + 'work/browser-media', { recursive: true })
  await page.screenshot({ path: root + 'work/browser-media/consent-desktop.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.screenshot({ path: root + 'work/browser-media/consent-narrow.png' })
  await page.evaluate(() => {
    window.failure = 'media'
  })
  await dialog.getByRole('button', { name: 'Share', exact: true }).click()
  await dialog.getByRole('alert').getByText('Fixture request failed').waitFor()
  assert.equal(
    await dialog.getByRole('radio').isChecked(),
    true,
    'A failed request preserves selection',
  )
  await page.evaluate(() => {
    window.failure = ''
  })
  await dialog.getByRole('button', { name: 'Share', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('complementary', { name: 'Browser tab sharing' }).waitFor()
  assert.match(await page.getByRole('status').textContent(), /tab audio included/)
  const approved = await page.evaluate(() =>
    window.commands.filter((c) => c.action === 'media').at(-1),
  )
  assert.equal(approved.source, 'source-tab')
  assert.equal(approved.audio, true)
  await page.getByRole('button', { name: 'Stop sharing', exact: true }).click()
  await page.getByText(/Stopping sharing/).waitFor()
  assert.equal(
    await page.getByRole('button', { name: 'Stop sharing', exact: true }).isEnabled(),
    false,
  )
  assert.equal(
    await page.getByRole('complementary', { name: 'Browser tab sharing' }).count(),
    1,
    'Stop does not hide a still-live capture',
  )
  await page.evaluate(async () => {
    window.captures = window.captures.map((capture) => ({
      ...capture,
      unresponsive: true,
      sourceTitle: 'Development server',
      sourceUrl: 'http://localhost:3000',
    }))
    await window.pollMedia()
  })
  await page.getByText('Development server', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.screenshot({ path: root + 'work/browser-media/stopping-narrow.png' })
  await page
    .getByRole('alert')
    .getByText(/Sharing is still active/)
    .waitFor()
  assert.equal(
    await page.getByRole('button', { name: 'Stop sharing', exact: true }).isEnabled(),
    true,
  )
  const stopCount = await page.evaluate(
    () => window.commands.filter((command) => command.action === 'stop-capture').length,
  )
  await page.getByRole('button', { name: 'Stop sharing', exact: true }).click()
  assert.equal(
    await page.evaluate(
      () => window.commands.filter((command) => command.action === 'stop-capture').length,
    ),
    stopCount + 1,
  )
  assert.equal(await page.getByRole('complementary', { name: 'Browser tab sharing' }).count(), 1)
  await page.evaluate(async () => {
    window.captures = []
    await window.pollMedia()
  })
  await page
    .getByRole('complementary', { name: 'Browser tab sharing' })
    .waitFor({ state: 'hidden' })
  await page.evaluate(() => window.requestCapture('user-media'))
  await dialog.getByRole('heading', { name: 'Allow microphone?' }).waitFor()
  assert.equal(await dialog.getByRole('radio').count(), 0)
  assert.equal(await dialog.getByRole('checkbox').count(), 0)
  await dialog.getByRole('button', { name: 'Always allow', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(
    (await page.evaluate(() => window.commands.filter((c) => c.action === 'media').at(-1)))
      .remember,
    true,
  )
  await page.evaluate(() => window.requestCapture('user-media'))
  await dialog.getByRole('button', { name: 'Allow this time', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(
    (await page.evaluate(() => window.commands.filter((c) => c.action === 'media').at(-1)))
      .remember,
    false,
  )
  await page.evaluate(() => window.requestCapture('user-media'))
  await dialog.getByRole('heading', { name: 'Allow microphone?' }).waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(
    (await page.evaluate(() => window.commands.filter((c) => c.action === 'media').at(-1)))
      .decision,
    'deny',
  )
  await page.evaluate(() => window.requestCapture())
  await dialog.waitFor()
  assert.equal(await dialog.getByRole('radio').isChecked(), false, 'Never reuse the prior grant')
  await page.evaluate(async () => {
    window.requests = []
    await window.pollMedia()
  })
  await dialog.waitFor({ state: 'hidden' })
  // Open Teams pages must not add a persistent call/PiP banner to the workbench.
  await page.evaluate(async () => {
    window.callTabs = [
      {
        key: 'teams-work',
        title: 'Work call',
        url: 'https://teams.microsoft.com/call',
        profileId: 'work',
        teams: true,
        pictureInPicture: false,
      },
      {
        key: 'teams-personal',
        title: 'Personal call',
        url: 'https://teams.microsoft.com/call',
        profileId: 'personal',
        teams: true,
        pictureInPicture: false,
      },
    ]
    await window.pollMedia()
  })
  assert.equal(
    await page.getByRole('complementary', { name: 'Browser calls and Picture-in-Picture' }).count(),
    0,
    'Teams pages do not add a global return-to-call banner',
  )
  await page.evaluate(async () => {
    window.callTabs = []
    await window.pollMedia()
  })

  // Fieldsets default to min-content width: long titles and thumbnails must not widen the dialog.
  await page.evaluate(async () => {
    await window.requestCapture()
    window.requests[0].origin = 'https://' + 'verylonghostname'.repeat(15) + '.example'
    window.requests[0].sourceError = 'unavailable-' + 'detail'.repeat(80)
    window.requests[0].sources = Array.from({ length: 30 }, (_, i) => ({
      key: 'long-' + i,
      title: 'UnbrokenTitle'.repeat(40),
      url: 'http://localhost/' + 'path'.repeat(100),
      thumbnail:
        'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="80" height="48"/>',
      requester: false,
    }))
    await window.pollMedia()
  })
  for (const viewport of [
    { width: 1000, height: 800 },
    { width: 390, height: 600 },
    { width: 320, height: 400 },
  ]) {
    await page.setViewportSize(viewport)
    await dialog.waitFor()
    const geometry = await dialog.evaluate((element) => {
      const box = element.getBoundingClientRect()
      const fieldset = element.querySelector('fieldset')
      return {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        width: innerWidth,
        height: innerHeight,
        overflow: element.scrollWidth - element.clientWidth,
        sourceOverflow: fieldset.scrollWidth - fieldset.clientWidth,
      }
    })
    assert.ok(
      geometry.left >= 0 &&
        geometry.right <= geometry.width &&
        geometry.top >= 0 &&
        geometry.bottom <= geometry.height,
      JSON.stringify(geometry),
    )
    assert.ok(geometry.overflow <= 1 && geometry.sourceOverflow <= 1, JSON.stringify(geometry))
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).scrollIntoViewIfNeeded()
    await page.screenshot({
      path: root + 'work/browser-media/long-sources-' + viewport.width + '.png',
    })
  }
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 390, height: 844 })
  // A thread after the first 200 must be searchable and shareable without pre-registering it.
  await page.evaluate(async () => {
    window.runtimes = [
      {
        connected: true,
        profile: { id: 'computer', name: 'Work Mac', nameIsCustom: true },
        snapshot: {
          workspace: {
            tasks: Array.from({ length: 250 }, (_, i) => ({
              id: 'thread-' + i,
              title: 'Thread ' + i,
            })),
          },
        },
      },
    ]
    await window.requestCapture()
    window.requests[0].sources.push(
      {
        key: 'remote-tab',
        kind: 'remote',
        title: 'Remote browser page',
        url: 'https://remote.example',
        audioSupported: false,
      },
      { key: 'window-source', kind: 'window', title: 'App window', url: '', audioSupported: false },
      {
        key: 'screen-source',
        kind: 'screen',
        title: 'Main screen',
        url: '',
        audioSupported: false,
      },
    )
    await window.pollMedia()
  })
  await dialog.waitFor()
  assert.equal(
    await dialog.getByRole('radio').count(),
    2,
    'Local and remote tabs share the Tabs category',
  )
  await dialog.getByText('Remote browser page', { exact: true }).waitFor()
  await dialog.getByRole('radio').nth(1).check()
  await dialog.getByRole('tab', { name: 'Windows', exact: true }).click()
  assert.equal(await dialog.getByRole('radio').count(), 1)
  await dialog.getByText('App window', { exact: true }).waitFor()
  assert.equal(
    await dialog.getByRole('button', { name: 'Share', exact: true }).isEnabled(),
    false,
    'Changing source type clears the old selection',
  )
  await dialog.getByRole('radio').check()
  await dialog.getByRole('tab', { name: 'Screens', exact: true }).click()
  assert.equal(await dialog.getByRole('radio').count(), 1)
  await dialog.getByText('Main screen', { exact: true }).waitFor()
  await dialog.getByRole('tab', { name: 'Threads', exact: true }).click()
  await dialog.getByText('Showing 200 of 250 matches.', { exact: false }).waitFor()
  await dialog.getByLabel('Search sharing sources').fill('Thread 249')
  assert.equal(await dialog.getByRole('radio').count(), 1)
  await dialog.getByRole('radio').check()
  assert.equal(await dialog.getByRole('checkbox').count(), 0, 'Threads never offer tab audio')
  await page.evaluate(() => {
    window.failure = 'thread-media-sources'
  })
  await dialog.getByRole('button', { name: 'Share', exact: true }).click()
  await dialog.getByRole('alert').getByText('Fixture request failed').waitFor()
  assert.equal(await dialog.getByRole('radio').isChecked(), true)
  await page.evaluate(() => {
    window.failure = ''
  })
  await dialog.getByRole('button', { name: 'Share', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  const commands = await page.evaluate(() =>
    window.commands.slice(-3).filter((c) => c.action !== 'media-status'),
  )
  assert.equal(commands[0].action, 'thread-media-sources')
  assert.equal(commands[0].sources.length, 1)
  assert.equal(commands[0].sources[0].taskId, 'thread-249')
  assert.equal(commands[1].source, 'thread:computer:thread-249')
  assert.equal(commands[1].audio, false)

  // Threads tab renders sidebar-overview rows (project, branch, PR badge, status, sections).
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.evaluate(async () => {
    const nowIso = new Date(Date.now() - 5 * 60_000).toISOString()
    const olderIso = new Date(Date.now() - 3 * 60 * 60_000).toISOString()
    window.runtimes = [
      {
        connected: true,
        profile: { id: 'mac', name: 'mac-studio-van-dominic', nameIsCustom: true, icon: 'desktop' },
        snapshot: {
          workspace: {
            repositories: [
              {
                id: 'repo-1',
                name: 'dovo-studio',
                path: '/repos/dovo-studio',
                branch: 'main',
                kind: 'git',
              },
              {
                id: 'scratch-1',
                name: 'General',
                path: '/tmp/scratch',
                branch: '',
                kind: 'scratch',
              },
            ],
            agents: [
              { id: 'a1', name: 'Claude Code', provider: 'claude', model: 'claude-sonnet-4' },
            ],
            tasks: [
              {
                id: 't-active',
                title: 'Address Jira issue SWE-560',
                repositoryId: 'repo-1',
                agentId: 'a1',
                status: 'review',
                checkoutBranch: 'dovo/address-jira-issue-swe-560',
                createdAt: nowIso,
                updatedAt: nowIso,
                messages: [{ id: 'm1', role: 'user', text: 'Work on SWE-560', createdAt: nowIso }],
                linkedPullRequests: [
                  {
                    url: 'https://github.com/org/repo/pull/1064',
                    number: 1064,
                    title: 'SWE-560 fix',
                  },
                ],
                pullStatus: {
                  url: 'https://github.com/org/repo/pull/1064',
                  state: 'open',
                  draft: false,
                },
              },
              {
                id: 't-general',
                title: 'Prepare daily digest of open PRs',
                repositoryId: 'scratch-1',
                agentId: 'a1',
                status: 'running',
                createdAt: olderIso,
                updatedAt: olderIso,
                messages: [{ id: 'm2', role: 'user', text: 'Digest', createdAt: olderIso }],
              },
              {
                id: 't-settled',
                title: 'Settled migration thread',
                repositoryId: 'repo-1',
                agentId: 'a1',
                status: 'done',
                archived: true,
                createdAt: olderIso,
                updatedAt: olderIso,
                messages: [{ id: 'm3', role: 'user', text: 'Done', createdAt: olderIso }],
              },
            ],
          },
          questions: [],
          approvals: [],
          terminals: [],
        },
      },
    ]
    await window.requestCapture()
    await window.pollMedia()
  })
  await dialog.waitFor()
  await dialog.getByRole('tab', { name: 'Threads', exact: true }).click()
  await dialog.getByText('Address Jira issue SWE-560', { exact: true }).waitFor()
  await dialog.getByText('dovo-studio', { exact: true }).waitFor()
  await dialog.getByText('address-jira-issue-swe-560', { exact: true }).waitFor()
  await dialog.getByText('#1064', { exact: true }).waitFor()
  await dialog.getByText('No Project', { exact: true }).waitFor()
  // Settled section is collapsed by default, keeping open threads uncluttered.
  assert.equal(await dialog.getByText('Settled migration thread').count(), 0)
  await dialog.locator('details[data-section="settled"] > summary').click()
  await dialog.getByText('Settled migration thread', { exact: true }).waitFor()
  await dialog.getByRole('radio').first().check()
  await page.screenshot({ path: root + 'work/browser-media/threads-overview-desktop.png' })
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log(
    'Browser media UI passed: explicit tab/audio consent, preserved failed selection, microphone request, cancellation, expiry and confirmed-stop indicator.',
  )
} finally {
  await browser.close()
}
