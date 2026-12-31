import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { BROWSER_UPLOAD_MAX_FILES, decode } from '@dovo/protocol'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { taskToolsServer } from '../agent-tools/config.js'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import { agentBrowserResultSchema } from './agent-browser.js'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function spySandboxDisabled() {
  // Some Linux test hosts disallow Chromium user namespaces. Keep the override inside the fixture.
  const launch = chromium.launch.bind(chromium)
  vi.spyOn(chromium, 'launch').mockImplementation((options) =>
    launch({ ...options, chromiumSandbox: false }),
  )
}

async function createBrowserMcpFixture(html: string) {
  spySandboxDisabled()
  const checkout = await fixture()
  cleanups.push(checkout.cleanup)
  const linked = await fixture()
  cleanups.push(linked.cleanup)
  await writeFile(join(checkout.directory, 'note.md'), 'hello from checkout\n')
  await writeFile(join(linked.directory, 'linked.txt'), 'hello from linked checkout\n')

  const downloadBytes = Buffer.from('downloaded-report-bytes\n')
  const site = createServer((request, response) => {
    if (request.url === '/download') {
      response.writeHead(200, {
        'Content-Type': 'text/plain',
        'Content-Disposition': 'attachment; filename="summary.txt"',
      })
      response.end(downloadBytes)
      return
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(html)
  })
  site.listen(0, '127.0.0.1')
  await once(site, 'listening')
  cleanups.push(async () => {
    site.close()
  })
  const address = site.address()
  if (!address || typeof address === 'string') throw new Error('Missing test server address')

  const ownerToken = 'browser-mcp-test-owner-token-with-at-least-32-chars'
  const runtime = await startRuntime({ databasePath: ':memory:', port: 0, ownerToken })
  cleanups.push(runtime.close)
  Object.defineProperty(runtime.services.browsers, 'executable', {
    value: async () => ({ chromium, executablePath: chromium.executablePath() }),
  })
  const { store, tasks, runCredentials, attachments } = runtime.services
  store.update(() => ({
    ...checkout.workspace,
    repositories: [
      ...checkout.workspace.repositories,
      { id: 'linked-repo', name: 'Linked', path: linked.directory, branch: 'main' },
    ],
  }))
  const task = tasks.create({
    title: 'Browser MCP',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
    linkedCheckouts: [
      { id: 'link-1', repositoryId: 'linked-repo', execution: 'main', access: 'read-only' },
    ],
  })
  const otherTask = tasks.create({
    title: 'Other Task',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  const runId = 'browser-mcp-run'
  store.updateTask(task.id, (value) => ({ ...value, activeRunId: runId, status: 'running' }))
  const token = runCredentials.issue(
    {
      taskId: task.id,
      runId,
      permissions: { provider: 'codex', permission: 'ask' },
      readOnly: false,
      artifacts: false,
      pipelineWatching: false,
      pullRequestWatching: false,
      deviceHub: false,
      memoryScopes: [],
    },
    new AbortController().signal,
  )
  runCredentials.codeDirectories(token, {
    cwd: checkout.directory,
    linked: [
      { id: 'link-1', repositoryId: 'linked-repo', access: 'read-only', path: linked.directory },
    ],
  })
  const config = taskToolsServer(task.id, runtime.port, token, '127.0.0.1', false, false, runId)
  const client = new Client({ name: 'browser-mcp-test', version: '1' })
  const transport = new StdioClientTransport({
    command: config.command,
    args: config.args,
    env: config.envValues,
    stderr: 'ignore',
  })
  await client.connect(transport)
  cleanups.push(async () => {
    await client.close()
    await transport.close()
  })

  const call = (args: Record<string, unknown>) =>
    client.callTool({ name: 'browser', arguments: args })
  const run = async (args: Record<string, unknown>) => {
    const result = CallToolResultSchema.parse(await call(args))
    const textPart = result.content.find((part) => part.type === 'text')
    if (!textPart || textPart.type !== 'text') throw new Error('Missing browser tool response')
    if (result.isError) throw new Error(textPart.text)
    const imagePart = result.content.find((part) => part.type === 'image')
    return {
      data: decode(agentBrowserResultSchema, JSON.parse(textPart.text)),
      image: imagePart?.type === 'image' ? imagePart.data : undefined,
    }
  }

  return {
    url: `http://127.0.0.1:${address.port}/`,
    downloadBytes,
    checkout,
    linked,
    runtime,
    task,
    otherTask,
    store,
    attachments,
    call,
    run,
  }
}

it('fulfills dynamic file choosers, supports dropzones, attachments, linked checkouts, and upload batches', async () => {
  const html = `<!doctype html>
  <html>
    <body>
      <button id="choose-single" type="button">Choose single</button>
      <button id="choose-multi" type="button">Choose multiple</button>
      <input id="direct-file" type="file" multiple>
      <div id="dropzone" style="width:240px;height:120px;border:2px dashed #888;">Drop files here</div>
      <output id="chooser-out"></output>
      <output id="drop-out"></output>
      <script>
        async function report(target, files) {
          const parts = [];
          for (const file of files) {
            parts.push(file.name + ':' + (await file.text()).trim());
          }
          document.querySelector(target).textContent = parts.join('|');
        }
        document.querySelector('#choose-single').addEventListener('click', () => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.txt';
          input.addEventListener('change', () => report('#chooser-out', [...input.files]));
          input.click();
        });
        document.querySelector('#choose-multi').addEventListener('click', () => {
          const input = document.createElement('input');
          input.type = 'file';
          input.multiple = true;
          input.addEventListener('change', () => report('#chooser-out', [...input.files]));
          input.click();
        });
        const dropzone = document.querySelector('#dropzone');
        dropzone.addEventListener('dragover', (event) => event.preventDefault());
        dropzone.addEventListener('drop', (event) => {
          event.preventDefault();
          report('#drop-out', [...(event.dataTransfer?.files ?? [])]);
        });
      </script>
    </body>
  </html>`

  const ctx = await createBrowserMcpFixture(html)

  // Save a thread attachment on this task and another on an unrelated task.
  const ownAttachmentId = randomUUID()
  await ctx.attachments.upload({
    taskId: ctx.task.id,
    draftGuard: ctx.attachments.draftUploadGuard(ctx.task.id),
    id: ownAttachmentId,
    name: 'brief.txt',
    data: Buffer.from('from thread attachment\n').toString('base64'),
  })
  const foreignAttachmentId = randomUUID()
  await ctx.attachments.upload({
    taskId: ctx.otherTask.id,
    draftGuard: ctx.attachments.draftUploadGuard(ctx.otherTask.id),
    id: foreignAttachmentId,
    name: 'secret.txt',
    data: Buffer.from('other thread secret\n').toString('base64'),
  })

  await ctx.run({ action: 'navigate', url: ctx.url })

  // 1. Dynamic file_chooser interception, validation, cancel, and fulfillment.
  const opened = await ctx.run({ action: 'click', selector: '#choose-single' })
  expect(opened.data.fileChooser).toMatchObject({ multiple: false, accept: '.txt' })
  expect(opened.data.events?.some((event) => event.kind === 'file_chooser')).toBe(true)
  const chooserId = opened.data.fileChooser!.id

  // Reject wrong chooserId and >1 file on single chooser.
  expect(
    (await ctx.call({ action: 'upload', chooserId: randomUUID(), paths: ['hello.txt'] })).isError,
  ).toBe(true)
  expect(
    (await ctx.call({ action: 'upload', chooserId, paths: ['hello.txt', 'note.md'] })).isError,
  ).toBe(true)

  // Empty paths cancels the pending chooser cleanly.
  const cancelled = await ctx.run({ action: 'upload', chooserId, paths: [] })
  expect(cancelled.data.fileChooser).toBeUndefined()

  // Re-open chooser and fulfill without selector.
  const reopened = await ctx.run({ action: 'click', selector: '#choose-single' })
  expect(reopened.data.fileChooser?.id).toBeTruthy()
  await ctx.run({ action: 'upload', paths: ['hello.txt'] })
  const singleOut = await ctx.run({
    action: 'evaluate',
    script: "document.querySelector('#chooser-out').textContent",
  })
  expect(singleOut.data.result).toBe('hello.txt:original')

  // 2. Upload inside batch with multi-file dynamic chooser.
  const batchRes = await ctx.run({
    action: 'batch',
    steps: [
      { action: 'click', selector: '#choose-multi' },
      { action: 'upload', paths: ['hello.txt', 'note.md'] },
      { action: 'evaluate', script: "document.querySelector('#chooser-out').textContent" },
    ],
  })
  expect(batchRes.data.batch?.completed).toBe(true)
  expect(batchRes.data.result).toBe('hello.txt:original|note.md:hello from checkout')

  // 3. Direct file input exposes selected basenames in elements without leaking host paths.
  await ctx.run({
    action: 'upload',
    selector: '#direct-file',
    paths: ['note.md'],
    attachmentIds: [ownAttachmentId],
  })
  const elements = await ctx.run({ action: 'elements' })
  const fileEl = elements.data.elements?.find((entry) => entry.selector === '#direct-file')
  expect(fileEl?.fileNames).toEqual(['note.md', 'brief.txt'])
  expect(fileEl).not.toHaveProperty('value')
  expect(JSON.stringify(elements.data)).not.toContain(ctx.checkout.directory)

  // 4. Drag-and-drop file upload onto dropzone combining checkout path and thread attachment.
  await ctx.run({
    action: 'upload',
    selector: '#dropzone',
    drop: true,
    paths: ['hello.txt'],
    attachmentIds: [ownAttachmentId],
  })
  const dropOut = await ctx.run({
    action: 'evaluate',
    script: "document.querySelector('#drop-out').textContent",
  })
  expect(dropOut.data.result).toBe('hello.txt:original|brief.txt:from thread attachment')

  // 5. Linked checkout upload via checkoutId.
  await ctx.run({
    action: 'upload',
    selector: '#dropzone',
    drop: true,
    checkoutId: 'link-1',
    paths: ['linked.txt'],
  })
  const linkedOut = await ctx.run({
    action: 'evaluate',
    script: "document.querySelector('#drop-out').textContent",
  })
  expect(linkedOut.data.result).toBe('linked.txt:hello from linked checkout')

  // 6. Security and validation boundaries.
  for (const invalid of [
    { action: 'upload', selector: '#direct-file' },
    { action: 'upload', drop: true, paths: ['hello.txt'] },
    { action: 'upload', selector: '#dropzone', drop: true, paths: [] },
    { action: 'upload', selector: '#direct-file', chooserId: randomUUID(), paths: ['hello.txt'] },
    { action: 'upload', selector: '#direct-file', attachmentIds: [foreignAttachmentId] },
    {
      action: 'upload',
      selector: '#direct-file',
      checkoutId: 'unknown-link',
      paths: ['hello.txt'],
    },
    {
      action: 'upload',
      selector: '#direct-file',
      paths: Array(BROWSER_UPLOAD_MAX_FILES).fill('hello.txt'),
      attachmentIds: [ownAttachmentId],
    },
    { action: 'upload', selector: '#direct-file', paths: ['../outside.txt'] },
    {
      action: 'upload',
      selector: '#direct-file',
      paths: [join(ctx.checkout.directory, 'hello.txt')],
    },
  ]) {
    expect((await ctx.call(invalid)).isError).toBe(true)
  }

  // Revoking linked checkout access on the live task blocks subsequent linked uploads.
  ctx.store.updateTask(ctx.task.id, (current) => ({ ...current, linkedCheckouts: [] }))
  expect(
    (
      await ctx.call({
        action: 'upload',
        selector: '#direct-file',
        checkoutId: 'link-1',
        paths: ['linked.txt'],
      })
    ).isError,
  ).toBe(true)
}, 45_000)

it('handles dialogs, logs, incremental typing, label selects, viewport resize, scoped screenshots, and auto-id downloads', async () => {
  const html = `<!doctype html>
  <html>
    <body style="margin:0;height:1800px;">
      <main>
        <input id="note" aria-label="Note" value="Hello">
        <select id="env">
          <option value="dev">Development</option>
          <option value="prod">Production</option>
        </select>
        <button id="prompt-btn" type="button" onclick="document.querySelector('#dialog-out').textContent = String(window.prompt('Who?', 'guest'))">Ask prompt</button>
        <button id="confirm-btn" type="button" onclick="document.querySelector('#dialog-out').textContent = String(window.confirm('Continue?'))">Ask confirm</button>
        <button id="log-btn" type="button" onclick="console.log('info-line'); console.error('boom-error'); setTimeout(() => { throw new Error('uncaught-page-error') }, 0)">Emit logs</button>
        <div id="card" style="width:160px;height:80px;background:#2563eb;color:#fff;">Target card</div>
        <a id="dl" href="/download">Download summary</a>
        <output id="dialog-out"></output>
      </main>
    </body>
  </html>`

  const ctx = await createBrowserMcpFixture(html)
  const initial = await ctx.run({ action: 'navigate', url: ctx.url, filter: 'full' })

  const refFor = (snapshot: string | undefined, role: string, name: string) => {
    const line = snapshot
      ?.split('\n')
      .find((entry) => entry.includes(`- ${role} ${JSON.stringify(name)}`))
    const ref = line && /\[ref=([^\]]+)\]/.exec(line)?.[1]
    if (!ref) throw new Error(`Missing ref for ${role} ${name} in:\n${snapshot}`)
    return `ref=${ref}`
  }

  // 1. Arm dialog WITHOUT invalidating existing AX refs, then click prompt using prior ref.
  const promptRef = refFor(initial.data.snapshot, 'button', 'Ask prompt')
  const armed = await ctx.run({ action: 'dialog', accept: true, text: 'Dominic' })
  expect(armed.data.dialogArmed).toEqual({ accept: true, hasText: true })
  const prompted = await ctx.run({ action: 'click', selector: promptRef })
  expect(
    prompted.data.events?.some(
      (event) => event.kind === 'dialog' && event.message?.includes('accepted'),
    ),
  ).toBe(true)
  expect(
    (
      await ctx.run({
        action: 'evaluate',
        script: "document.querySelector('#dialog-out').textContent",
      })
    ).data.result,
  ).toBe('Dominic')

  // Arm dismiss on confirm, then verify unarmed confirm auto-dismisses without deadlocking.
  await ctx.run({ action: 'dialog', accept: false })
  await ctx.run({ action: 'click', selector: '#confirm-btn' })
  expect(
    (
      await ctx.run({
        action: 'evaluate',
        script: "document.querySelector('#dialog-out').textContent",
      })
    ).data.result,
  ).toBe('false')
  await ctx.run({ action: 'click', selector: '#confirm-btn' })
  expect(
    (
      await ctx.run({
        action: 'evaluate',
        script: "document.querySelector('#dialog-out').textContent",
      })
    ).data.result,
  ).toBe('false')

  // Live open dialog (when a viewer is attached) can be answered immediately by action:'dialog'.
  const resourceId = `agent-browser:${ctx.task.id}`
  const detach = await ctx.runtime.services.browsers.attach(resourceId, () => {})
  try {
    const clickPromise = ctx.run({ action: 'click', selector: '#prompt-btn' })
    const session = await ctx.runtime.services.browsers['sessions'].get(resourceId)
    await expect.poll(() => Boolean(session?.dialog), { timeout: 5000 }).toBe(true)
    const liveReply = await ctx.run({ action: 'dialog', accept: true, text: 'LiveViewer' })
    expect(liveReply.data.ok).toBe(true)
    await clickPromise
    expect(
      (
        await ctx.run({
          action: 'evaluate',
          script: "document.querySelector('#dialog-out').textContent",
        })
      ).data.result,
    ).toBe('LiveViewer')
  } finally {
    detach()
  }

  // 2. Logs capture info, console:error, and pageerror; filter:'errors' narrows to errors only,
  // and reading logs preserves AX refs.
  const afterLogClick = await ctx.run({ action: 'click', selector: '#log-btn', filter: 'full' })
  const noteRef = refFor(afterLogClick.data.snapshot, 'textbox', 'Note')
  await expect
    .poll(
      async () =>
        (await ctx.run({ action: 'logs' })).data.logs?.some((entry) =>
          entry.message.includes('uncaught-page-error'),
        ),
      { timeout: 5000 },
    )
    .toBe(true)
  const allLogs = await ctx.run({ action: 'logs' })
  expect(allLogs.data.logs?.some((entry) => entry.message.includes('info-line'))).toBe(true)
  const errorLogs = await ctx.run({ action: 'logs', filter: 'errors' })
  expect(errorLogs.data.logs?.some((entry) => entry.message.includes('boom-error'))).toBe(true)
  expect(errorLogs.data.logs?.some((entry) => entry.message.includes('uncaught-page-error'))).toBe(
    true,
  )
  expect(errorLogs.data.logs?.some((entry) => entry.message.includes('info-line'))).toBe(false)

  // 3. Incremental type preserves existing value and still works with pre-logs AX ref.
  await ctx.run({ action: 'type', selector: noteRef, text: ' World' })
  expect(
    (await ctx.run({ action: 'evaluate', script: "document.querySelector('#note').value" })).data
      .result,
  ).toBe('Hello World')

  // 4. Select matches by visible label as well as option value.
  await ctx.run({ action: 'select', selector: '#env', option: 'Production' })
  expect(
    (await ctx.run({ action: 'evaluate', script: "document.querySelector('#env').value" })).data
      .result,
  ).toBe('prod')
  await ctx.run({ action: 'select', selector: '#env', option: 'dev' })
  expect(
    (await ctx.run({ action: 'evaluate', script: "document.querySelector('#env').value" })).data
      .result,
  ).toBe('dev')

  // 5. Viewport resize updates window dimensions.
  await ctx.run({ action: 'viewport', width: 640, height: 480 })
  expect(
    (
      await ctx.run({
        action: 'evaluate',
        script: '({ width: window.innerWidth, height: window.innerHeight })',
      })
    ).data.result,
  ).toEqual({ width: 640, height: 480 })

  // 6. Element screenshot and fullPage screenshot produce distinct PNG dimensions.
  const pngSize = (base64: string) => {
    const buf = Buffer.from(base64, 'base64')
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }
  const viewportShot = await ctx.run({ action: 'screenshot' })
  const cardShot = await ctx.run({ action: 'screenshot', selector: '#card' })
  const fullShot = await ctx.run({ action: 'screenshot', fullPage: true })
  expect(viewportShot.image).toBeTruthy()
  expect(cardShot.image).toBeTruthy()
  expect(fullShot.image).toBeTruthy()
  const vpDims = pngSize(viewportShot.image!)
  const cardDims = pngSize(cardShot.image!)
  const fullDims = pngSize(fullShot.image!)
  expect(cardDims.width).toBeLessThan(vpDims.width)
  expect(cardDims.height).toBeLessThan(vpDims.height)
  expect(fullDims.height).toBeGreaterThan(vpDims.height)

  // 7. save_download works without an explicit requestId.
  const beforeDownload = await ctx.run({ action: 'snapshot' })
  await ctx.run({ action: 'click', selector: '#dl' })
  const waitDl = await ctx.run({
    action: 'wait',
    condition: { kind: 'download', after: beforeDownload.data.eventCursor },
  })
  expect(waitDl.data.matched).toBe(true)
  const downloadId = waitDl.data.event?.id
  if (!downloadId) throw new Error('Missing download ID')
  const saved = await ctx.run({ action: 'save_download', downloadId })
  expect(saved.data.attachment).toMatchObject({
    name: 'summary.txt',
    size: ctx.downloadBytes.length,
  })
  expect(ctx.attachments.read(ctx.task.id, saved.data.attachment!.id).data).toBe(
    ctx.downloadBytes.toString('base64'),
  )
}, 45_000)
