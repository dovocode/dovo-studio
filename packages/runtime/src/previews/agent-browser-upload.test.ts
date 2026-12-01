import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { BROWSER_UPLOAD_MAX_BYTES, BROWSER_UPLOAD_MAX_FILES, decode } from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import { taskToolsServer } from '../agent-tools/config.js'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import { agentBrowserResultSchema } from './agent-browser.js'

it('uploads checkout files and saves a download to the thread draft through the browser MCP tool', async () => {
  const checkout = await fixture()
  const bytes = Buffer.from([0, 27, 255, 13, 10, 128, 28])
  await writeFile(join(checkout.directory, 'sample.bin'), bytes)
  let submitted: Buffer | undefined
  const site = createServer(async (request, response) => {
    if (request.url === '/download') {
      response.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="result.bin"',
      })
      response.end(bytes)
      return
    }
    response.setHeader('Content-Type', 'text/html')
    if (request.method === 'POST') {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(chunk)
      submitted = Buffer.concat(chunks)
      response.end('<h1>Files submitted</h1><a href="/download">Download result</a>')
      return
    }
    response.end(`<form method="post" enctype="multipart/form-data">
      <label>Attachments<input id="attachments" type="file" name="attachments" accept=".txt,.bin" multiple></label>
      <label>Title<input id="title"></label>
      <input type="file" id="custom-input" hidden>
      <output id="selected"></output>
      <button type="submit">Submit</button>
    </form>
    <script>
      const input = document.querySelector('#attachments');
      input.addEventListener('change', () => {
        document.querySelector('#selected').textContent = [...input.files].map(file => file.name).join(', ');
      });
    </script>`)
  })
  site.listen(0, '127.0.0.1')
  await once(site, 'listening')
  const address = site.address()
  if (!address || typeof address === 'string') throw new Error('Missing test server address')
  const ownerToken = 'browser-upload-test-owner-token-with-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', port: 0, ownerToken })
  const client = new Client({ name: 'browser-upload-test', version: '1' })
  try {
    const { store, tasks, runCredentials, attachments } = runtime.services
    store.update(() => checkout.workspace)
    const task = tasks.create({
      title: 'Upload',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: '',
    })
    const runId = 'upload-run'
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
    runCredentials.codeDirectories(token, { cwd: checkout.directory, linked: [] })
    const config = taskToolsServer(task.id, runtime.port, token, '127.0.0.1', false, false, runId)
    await client.connect(
      new StdioClientTransport({
        command: config.command,
        args: config.args,
        env: config.envValues,
        stderr: 'ignore',
      }),
    )
    const call = (args: Record<string, unknown>) =>
      client.callTool({ name: 'browser', arguments: args })
    const run = async (args: Record<string, unknown>) => {
      const result = CallToolResultSchema.parse(await call(args))
      const content = result.content[0]
      if (content?.type !== 'text') throw new Error('Missing browser tool response')
      if (result.isError) throw new Error(content.text)
      return decode(agentBrowserResultSchema, JSON.parse(content.text))
    }
    const select = (paths: string[]) => ({ action: 'upload', selector: '#attachments', paths })

    const initial = await run({ action: 'navigate', url: `http://127.0.0.1:${address.port}/` })
    const ref = initial.snapshot
      ?.split('\n')
      .find((line) => line.includes('button "Attachments"'))
      ?.match(/\[ref=([^\]]+)\]/)?.[1]
    if (!ref) throw new Error(initial.snapshot)
    const observed = await run({ action: 'elements' })
    const selected = await run({ ...select(['hello.txt', 'sample.bin']), selector: `ref=${ref}` })
    const fileInput = observed.elements?.find((field) => field.selector === '#attachments')
    expect(fileInput).toMatchObject({ type: 'file', accept: '.txt,.bin', multiple: true })
    expect(fileInput).not.toHaveProperty('value')
    expect(observed.elements).toContainEqual(
      expect.objectContaining({
        selector: '#custom-input',
        type: 'file',
        hidden: true,
        multiple: false,
      }),
    )
    expect(selected.snapshot).toContain('hello.txt, sample.bin')
    expect(JSON.stringify(selected)).not.toContain(checkout.directory)
    expect(submitted).toBeUndefined()

    const large = join(checkout.directory, 'too-large.bin')
    await writeFile(large, '')
    await truncate(large, BROWSER_UPLOAD_MAX_BYTES + 1)
    for (const invalid of [
      { ...select(['sample.bin']), selector: `ref=${ref}` },
      select(['hello.txt', '../outside.txt']),
      select(['too-large.bin']),
      select(Array(BROWSER_UPLOAD_MAX_FILES + 1).fill('sample.bin')),
      select([join(checkout.directory, 'hello.txt')]),
      { action: 'upload', selector: '#title', paths: ['hello.txt'] },
    ]) {
      expect((await call(invalid)).isError).toBe(true)
    }
    expect((await run({ action: 'snapshot' })).snapshot).toContain('hello.txt, sample.bin')
    expect((await run(select([]))).snapshot).not.toContain('sample.bin')

    await run({ ...select(['sample.bin']), selector: '#custom-input' })
    const customSelection = await run({
      action: 'evaluate',
      script: "document.querySelector('#custom-input').files[0].name",
    })
    expect(customSelection.result).toBe('sample.bin')
    await run(select(['sample.bin']))
    const form = await run({ action: 'click', selector: 'button' })
    expect(form.snapshot).toContain('Files submitted')
    expect(submitted?.includes(bytes)).toBe(true)
    expect(submitted?.toString('latin1')).toContain('filename="sample.bin"')

    await run({ action: 'click', selector: 'a[href="/download"]' })
    const completed = await run({
      action: 'wait',
      condition: { kind: 'download', after: form.eventCursor },
    })
    expect(completed.matched).toBe(true)
    const downloadId = completed.event?.id
    if (!downloadId) throw new Error('Missing completed download ID')
    const requestId = randomUUID()
    const save = { action: 'save_download', downloadId, requestId }
    const saved = await run(save)
    expect(saved.attachment).toMatchObject({
      id: requestId,
      name: 'result.bin',
      size: bytes.length,
    })
    expect(await run(save)).toEqual(saved)
    expect(store.taskSummary(task.id).draftAttachments).toEqual([saved.attachment])
    expect(attachments.read(task.id, requestId).data).toBe(bytes.toString('base64'))
  } finally {
    await client.close()
    await runtime.close()
    site.close()
    await checkout.cleanup()
  }
}, 45000)
