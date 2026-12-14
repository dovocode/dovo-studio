import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vite-plus/test'
import { createRuntimeClient, quickAiAnswerSchema } from '@dovo/protocol'
import { startRuntime } from '../index'
import type { AgentAdapter } from '../agents/execution/types'

it('answers paired Quick AI questions without a task, checkout or tool access', async () => {
  const server = await startRuntime({ databasePath: ':memory:', port: 0, ownerToken: randomUUID() })
  const { services } = server
  const token = randomUUID()
  services.devices.add('Launcher', token)
  const address = 'http://127.0.0.1:' + server.port
  const path = '/api/desktop/quick-ai'
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
  const ask = (body: unknown, extra = {}, signal?: AbortSignal) =>
    fetch(address + path, {
      method: 'POST',
      headers: { ...headers, ...extra },
      body: JSON.stringify(body),
      signal,
    })
  try {
    expect(
      await (await fetch(address + '/api/snapshot?scope=overview', { headers })).json(),
    ).toMatchObject({ quickAiSupported: true })
    services.titles.save({ harness: { provider: 'codex', endpoint: '' }, model: 'fast' })
    const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('A short reply.'))
    vi.spyOn(services.agents, 'get').mockResolvedValue({
      run,
      probe: vi.fn<AgentAdapter['probe']>(),
    })
    const options = await (await fetch(address + path, { headers })).json()
    expect(options.models[0].name).toContain('fast')
    const question = {
      model: options.models[0].id,
      question: 'Explain',
      context: 'quoted text',
      history: [{ question: 'Hi', answer: 'Hello' }],
    }
    expect((await ask(question, { Authorization: 'Bearer invalid' })).ok).toBe(false)
    expect((await ask(question, { 'X-Dovo-Agent-Access': '1' })).status).toBe(403)
    for (const invalid of [
      { taskId: 'forged' },
      { question: '  ' },
      { history: Array(9).fill(question.history[0]) },
      { context: 'a'.repeat(16001) },
    ])
      expect((await ask({ ...question, ...invalid })).status).toBe(400)
    expect(run).not.toHaveBeenCalled()
    const before = services.store.get().tasks
    const reply = await ask(question)
    expect(await reply.json()).toEqual({ answer: 'A short reply.' })
    expect(run).toHaveBeenCalledOnce()
    const session = run.mock.calls[0]![0]
    expect(session).toMatchObject({
      ephemeral: true,
      tools: 'none',
      isolateSettings: true,
      agent: { model: 'fast', permission: 'read-only' },
    })
    expect(JSON.parse(session.prompt)).toEqual({
      question: question.question,
      context: question.context,
      history: question.history,
    })
    expect(services.store.get().tasks).toEqual(before)
    run.mockImplementationOnce(async (input) => {
      input.onActivity?.('tool')
      input.onText('ignored')
    })
    expect((await ask(question)).ok).toBe(false)
    let started!: (signal: AbortSignal) => void
    const ready = new Promise<AbortSignal>((resolve) => {
      started = resolve
    })
    run.mockImplementationOnce(async (input) => {
      started(input.signal)
      await new Promise<void>((resolve) =>
        input.signal.addEventListener('abort', () => resolve(), { once: true }),
      )
    })
    const stop = new AbortController()
    const pending = ask(question, {}, stop.signal)
    const signal = await ready
    stop.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(signal.aborted).toBe(true))
    let finish!: () => void
    const release = new Promise<void>((resolve) => {
      finish = resolve
    })
    const frames: string[] = []
    run.mockImplementationOnce(async (input) => {
      input.onText('A📝')
      await release
      input.onText(' final answer')
    })
    const streaming = createRuntimeClient({ address, token }).request(
      path + '?stream=1',
      question,
      quickAiAnswerSchema,
      {
        onAnswerPreview: (text) => {
          frames.push(text)
          finish()
        },
      },
    )
    try {
      await vi.waitFor(() => expect(frames[0]).toBe('A📝'))
    } finally {
      finish()
    }
    expect(await streaming).toEqual({ answer: 'A📝 final answer' })
    const ocr = await fetch(address + '/api/desktop/ocr', {
      method: 'POST',
      headers,
      body: JSON.stringify({ data: 'bm90YW5pbWFnZQ==' }),
    })
    expect(ocr.status).toBe(400)
    services.titles.save({ harness: { provider: 'codex', endpoint: '' }, model: 'another' })
    expect((await ask(question)).status).toBe(409)
    expect(run).toHaveBeenCalledTimes(4)
  } finally {
    await server.close()
  }
})
it('sends only an explicit selection to the local Quick AI server and never falls back when removed', async () => {
  const requests: { url?: string; authorization?: string; body: string }[] = []
  const local = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ url: req.url, authorization: req.headers.authorization, body })
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content: 'Local answer' } }] }))
  })
  local.listen(0, '127.0.0.1')
  await once(local, 'listening')
  const runtime = await startRuntime({
    databasePath: ':memory:',
    port: 0,
    ownerToken: randomUUID(),
  })
  try {
    const addr = local.address()
    if (!addr || typeof addr === 'string') throw new Error('Missing local server')
    const token = randomUUID()
    runtime.services.devices.add('Test phone', token)
    runtime.services.titles.save({ harness: { provider: 'codex', endpoint: '' }, model: 'default' })
    const url = 'http://127.0.0.1:' + runtime.port + '/api/desktop/quick-ai'
    const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' }
    vi.stubEnv('DOVO_QUICK_AI_LOCAL_MODEL', 'fixture-local')
    vi.stubEnv('DOVO_QUICK_AI_LOCAL_PORT', String(addr.port))
    const options = await (await fetch(url, { headers })).json()
    expect(options.models[0].name).toContain('default')
    const option = options.models.find((m: { name: string }) => m.name.includes('fixture-local'))
    expect(option.name).toContain('Local server')
    expect(requests).toEqual([])
    const send = () =>
      fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: option.id, question: 'Hello', history: [] }),
      })
    expect(await (await send()).json()).toEqual({ answer: 'Local answer' })
    expect(requests[0].authorization).toBeUndefined()
    expect(requests[0].url).toBe('/v1/chat/completions')
    expect(JSON.parse(requests[0].body)).toMatchObject({ model: 'fixture-local' })
    expect(requests[0].body).not.toContain(token)
    vi.stubEnv('DOVO_QUICK_AI_LOCAL_PORT', '70000')
    expect((await send()).status).toBe(409)
    expect(requests).toHaveLength(1)
  } finally {
    vi.unstubAllEnvs()
    local.close()
    await runtime.close()
  }
})
