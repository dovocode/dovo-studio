import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startRuntime } from '../packages/runtime/dist/index.js'
import { bundleBrowser, chromium } from './browser/harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const tempDir = mkdtempSync(join(tmpdir(), 'dovo-brief-e2e-'))
const repoDir = join(tempDir, 'repo')
execFileSync('git', ['init', '-b', 'main', repoDir], { stdio: 'pipe' })
writeFileSync(join(repoDir, 'README.md'), '# Brief E2E Repo\n', 'utf8')
execFileSync('git', ['add', 'README.md'], { cwd: repoDir, stdio: 'pipe' })
execFileSync('git', ['commit', '-m', 'init'], {
  cwd: repoDir,
  env: {
    ...process.env,
    GIT_AUTHOR_NAME: 'E2E User',
    GIT_AUTHOR_EMAIL: 'e2e@example.com',
    GIT_COMMITTER_NAME: 'E2E User',
    GIT_COMMITTER_EMAIL: 'e2e@example.com',
  },
  stdio: 'pipe',
})
// Dirty checkout file must stay completely untouched by Brief Git plumbing commits.
writeFileSync(join(repoDir, 'README.md'), '# Dirty local edit\n', 'utf8')

const ownerToken = 'brief-browser-e2e-owner-token-32-chars-min'
const deviceToken = 'brief-browser-e2e-device-token-32-chars-min'

const runtime = await startRuntime({
  databasePath: join(tempDir, 'runtime.sqlite'),
  ownerToken,
  port: 0,
})

const browser = await chromium.launch()
try {
  runtime.services.devices.add('Browser E2E', deviceToken)
  runtime.services.store.update((w) => ({
    ...w,
    repositories: [
      {
        id: 'repo-e2e',
        name: 'e2e-repo',
        path: repoDir,
        branch: 'main',
      },
    ],
    tasks: [],
  }))

  const built = await bundleBrowser(
    {
      stdin: {
        resolveDir: root + 'packages/extension-tasks',
        loader: 'tsx',
        contents: `
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { decode } from '@dovo/protocol'
import { TooltipProvider } from '${root}packages/studio-ui/src/components/ui/tooltip'
import { BriefPane } from '${root}packages/extension-tasks/src/briefs/brief-pane.tsx'
import { PromoteToBriefDialog } from '${root}packages/extension-tasks/src/briefs/promote-to-brief-dialog.tsx'

const baseUrl = window.__BRIEF_BASE_URL__
const token = window.__BRIEF_TOKEN__

window.__SET_CONNECTED__ = () => {}
window.__REMOUNT__ = () => {}

const requestFn = async (path, body, schema) => {
  const res = await fetch(baseUrl + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + token,
    },
    body: JSON.stringify(body ?? {}),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(text || 'HTTP ' + res.status)
  const json = text ? JSON.parse(text) : {}
  return schema ? decode(schema, json) : json
}

function Harness() {
  const [connected, setConnected] = useState(true)
  const [mountKey, setMountKey] = useState(0)
  const [promoteOpen, setPromoteOpen] = useState(true)
  const [activeBriefId, setActiveBriefId] = useState('')
  window.__SET_CONNECTED__ = setConnected
  window.__REMOUNT__ = () => setMountKey((k) => k + 1)
  window.__WORKSPACE_MOCK__ = {
    connected,
    activeRuntimeId: 'local-e2e',
    request: requestFn,
  }
  return (
    <TooltipProvider>
      <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
        <PromoteToBriefDialog
          open={promoteOpen}
          onOpenChange={setPromoteOpen}
          repositoryId="repo-e2e"
          defaultBriefTitle="Offline Sync"
          mode={{
            kind: 'decision',
            title: 'Store prototypes in SQLite',
            ruling: 'Keep immutable prototype files inside runtime SQLite.',
            body: 'Atomic with RuntimeBackups.',
          }}
          onPromoted={(id) => setActiveBriefId(id)}
        />
        <BriefPane key={mountKey + ':' + activeBriefId} briefId={activeBriefId || undefined} repositoryId="repo-e2e" />
      </div>
    </TooltipProvider>
  )
}
createRoot(document.getElementById('app')).render(<Harness />)
`,
      },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      jsx: 'automatic',
      conditions: ['development'],
      alias: { react: root + 'packages/studio-ui/node_modules/react' },
      nodePaths: [root + 'packages/studio-ui/node_modules', root + 'node_modules'],
    },
    [
      {
        path: '@dovo/studio-core',
        contents: `
export const sameWorkspaceFields = () => false
export const useWorkspaceSelector = (selector) => selector(window.__WORKSPACE_MOCK__)
`,
      },
      {
        path: '@dovo/studio-ui',
        contents: `
export { Button } from '${root}packages/studio-ui/src/components/ui/button'
export * as DropdownMenu from '${root}packages/studio-ui/src/components/ui/dropdown-menu'
export { MenuContent, MenuItem } from '${root}packages/studio-ui/src/components/ui/menu'
export { Input } from '${root}packages/studio-ui/src/components/ui/input'
export { Textarea } from '${root}packages/studio-ui/src/components/ui/textarea'
export { IconButton } from '${root}packages/studio-ui/src/components/icon-button'
export { EmptyState } from '${root}packages/studio-ui/src/components/empty-state'
export { Dialog, DialogContent, DialogDescription, DialogTitle } from '${root}packages/studio-ui/src/components/ui/dialog'
export { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '${root}packages/studio-ui/src/components/ui/select'
export { cn } from '${root}packages/studio-ui/src/lib/utils'
export const MessageResponse = ({ children }) => <div>{children}</div>
`,
      },
    ],
  )

  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } })
  page.setDefaultTimeout(15000)
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error('[browser console error]', msg.text())
  })
  page.on('pageerror', (err) => console.error('[browser pageerror]', err))
  // Serve the harness on the same origin as the runtime via a virtual path so fetch has zero CORS issues.
  await page.route(`http://127.0.0.1:${runtime.port}/__brief-e2e__`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><body><div id="app"></div></body></html>',
    })
  })
  await page.goto(`http://127.0.0.1:${runtime.port}/__brief-e2e__`)
  await page.evaluate(
    ({ baseUrl, token }) => {
      window.__BRIEF_BASE_URL__ = baseUrl
      window.__BRIEF_TOKEN__ = token
    },
    { baseUrl: `http://127.0.0.1:${runtime.port}`, token: deviceToken },
  )
  await page.addScriptTag({ content: built.outputFiles[0].text })

  // 1. Promote decision via PromoteToBriefDialog (creates Brief + decision #0001).
  await page.getByRole('button', { name: 'Save to Brief' }).click()
  await page.getByText('Store prototypes in SQLite').waitFor()

  // 2. Commit decision to branch via Git plumbing and verify checkout stays untouched.
  await page.getByRole('button', { name: 'Commit to branch' }).click()
  await page.getByText(/Committed docs\/decisions\/0001-/).waitFor()
  const gitStatus = execFileSync('git', ['status', '--porcelain'], { cwd: repoDir }).toString(
    'utf8',
  )
  assert.equal(gitStatus.trim(), 'M README.md', 'Dirty local edit must remain untouched')

  // 3. Supersede decision #0001 with #0002.
  assert.equal(
    await page.getByLabel('Decision title').count(),
    0,
    'The decision form starts closed',
  )
  await page.getByRole('button', { name: 'Supersede' }).click()
  await page.getByLabel('Decision title').fill('Keep prototypes in SQLite with 8 MiB cap')
  await page
    .getByLabel('Decision ruling')
    .fill('Enforce 8 MiB cap per immutable prototype version.')
  await page.getByRole('button', { name: 'Supersede & accept' }).click()
  await page.getByText('Superseded by #0002').waitFor()

  // 4. Add a Work item referencing superseded decision #0001 and verify stale-decision badge.
  await page.getByRole('tab', { name: /Work \(0\)/ }).click()
  await page.getByRole('button', { name: 'Add work item' }).click()
  await page.getByLabel('Work item title').fill('Wire prototype viewer')
  await page.getByLabel('Referenced decision keys').fill('0001')
  await page.getByRole('button', { name: 'Add work item' }).click()
  await page.getByText('Stale decisions: #0001').waitFor()

  // 5. Verify offline draft recovery on Pages tab across remount. The saved draft reopens the form.
  await page.getByRole('tab', { name: /Pages \(0\)/ }).click()
  await page.evaluate(() => window.__SET_CONNECTED__(false))
  await page.getByText(/Offline\. Local drafts are preserved/).waitFor()
  await page.getByRole('button', { name: 'Add page' }).click()
  await page.getByLabel('Page title').fill('Offline Architecture Draft')
  await page.getByLabel('Page body').fill('Draft body survives offline reload.')
  await page.evaluate(() => window.__REMOUNT__())
  await page.getByRole('tab', { name: /Pages \(0\)/ }).click()
  assert.equal(await page.getByLabel('Page title').inputValue(), 'Offline Architecture Draft')
  assert.equal(
    await page.getByLabel('Page body').inputValue(),
    'Draft body survives offline reload.',
  )
  await page.evaluate(() => window.__SET_CONNECTED__(true))

  // 6. Save an immutable prototype via HTTP and verify sandboxed iframe + approve action.
  const briefsList = runtime.services.briefs.listSummaries()
  const briefId = briefsList[0].brief.id
  runtime.services.briefs.store.savePrototypeVersion({
    briefId,
    title: 'Checkout Flow',
    entryPath: 'index.html',
    files: [
      { path: 'index.html', mediaType: 'text/html', content: '<h1>Hello Brief Prototype</h1>' },
    ],
  })
  await page.evaluate(() => window.__REMOUNT__())
  await page.getByRole('tab', { name: /Prototypes \(1\)/ }).click()
  await page.getByRole('button', { name: 'Mark approved' }).click()
  const frame = page
    .frameLocator('iframe[title="Checkout Flow v1"]')
    .frameLocator('iframe#artifact-preview')
  await frame.getByText('Hello Brief Prototype').waitFor()

  // 7. Create & revoke per-Brief external MCP grant.
  await page.getByRole('tab', { name: 'MCP & Share' }).click()
  await page.getByRole('button', { name: 'Create grant' }).click()
  await page.getByText(/^dovo_brief_/).waitFor()
  await page.getByRole('button', { name: 'Revoke' }).click()
  await page.getByText('Revoked').first().waitFor()

  console.log(
    'PASS: check-briefs-browser.mjs (all 7 Brief E2E flows verified against live HTTP runtime)',
  )
} finally {
  await browser.close()
  await runtime.close()
  rmSync(tempDir, { recursive: true, force: true })
}
