import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { RuntimeProfile, RuntimeSnapshot } from '@dovo/protocol'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { companionCopy } from './companion-copy'
import { fetchQuickAiOptions, requestQuickAiAnswer } from './quick-ai-client'

type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void

let activeServer: ReturnType<typeof createServer> | null = null

async function startStubRuntime(handler: Handler): Promise<{
  profile: RuntimeProfile
  requests: Array<{ method: string; url: string; authorization?: string; body: string }>
}> {
  const requests: Array<{ method: string; url: string; authorization?: string; body: string }> = []
  const server = createServer((req, res) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      if (req.url === '/health' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ service: 'dovo-runtime', runtimeId: 'runtime-1' }))
        return
      }
      requests.push({
        method: req.method ?? '',
        url: req.url ?? '',
        authorization: req.headers.authorization,
        body,
      })
      handler(req, res, body)
    })
  })
  activeServer = server
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    requests,
    profile: {
      id: 'rt-local',
      name: 'LAN Studio',
      connection: {
        address: `http://127.0.0.1:${port}`,
        token: 'device-token-123',
        runtimeId: 'runtime-1',
      },
    },
  }
}

function baseSnapshot(extra: Record<string, unknown> = {}) {
  return {
    runtimeId: 'runtime-1',
    revision: 1,
    workspace: {
      version: 1,
      repositories: [],
      tasks: [],
      agents: [],
      automations: [],
      runtimeAddress: 'http://127.0.0.1:51464',
    },
    approvals: [],
    questions: [],
    runs: [],
    devices: [],
    pendingDevices: [],
    owner: false,
    terminals: [],
    ...extra,
  }
}

afterEach(async () => {
  if (!activeServer) return
  const closing = activeServer
  activeServer = null
  await new Promise<void>((resolve) => closing.close(() => resolve()))
})

describe('quick-ai-client', () => {
  it('gates GET /api/desktop/quick-ai behind quickAiSupported and falls back cleanly on older runtimes over HTTP', async () => {
    const { profile, requests } = await startStubRuntime((req, res) => {
      if (req.url === '/api/snapshot?scope=overview') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(baseSnapshot()))
        return
      }
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Not found' }))
    })

    const result = await fetchQuickAiOptions(profile, { verifySnapshot: true })
    expect(result).toEqual({
      status: 'unsupported',
      message: companionCopy.olderRuntimeFallback,
    })
    // Older runtime must never receive a GET /api/desktop/quick-ai request.
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      'GET /api/snapshot?scope=overview',
    ])
    expect(requests[0]?.authorization).toBe('Bearer device-token-123')
  })

  it('loads models and answers follow-up questions via GET and POST /api/desktop/quick-ai over HTTP with device token', async () => {
    const { profile, requests } = await startStubRuntime((req, res, body) => {
      if (req.url === '/api/snapshot?scope=overview') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(baseSnapshot({ quickAiSupported: true })))
        return
      }
      if (req.url === '/api/desktop/quick-ai' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ models: [{ id: 'codex:fast', name: 'Codex Fast' }] }))
        return
      }
      if (req.url === '/api/desktop/quick-ai' && req.method === 'POST') {
        const parsed = JSON.parse(body) as { question: string; history: unknown[] }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            answer: `Reply to "${parsed.question}" with ${parsed.history.length} prior turns`,
          }),
        )
        return
      }
      res.writeHead(404)
      res.end()
    })

    const options = await fetchQuickAiOptions(profile, { verifySnapshot: true })
    expect(options).toEqual({
      status: 'ready',
      models: [{ id: 'codex:fast', name: 'Codex Fast' }],
    })

    const answer = await requestQuickAiAnswer(profile, [profile], {
      model: 'codex:fast',
      question: 'Summarize this',
      context: 'Attached context text',
      history: [{ question: 'Hi', answer: 'Hello' }],
    })
    expect(answer).toBe('Reply to "Summarize this" with 1 prior turns')
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      'GET /api/snapshot?scope=overview',
      'GET /api/desktop/quick-ai',
      'POST /api/desktop/quick-ai',
    ])
    expect(requests.every((r) => r.authorization === 'Bearer device-token-123')).toBe(true)
  })

  it('reports no-models guidance when a supported runtime returns an empty model list', async () => {
    const { profile } = await startStubRuntime((req, res) => {
      if (req.url === '/api/desktop/quick-ai' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ models: [] }))
        return
      }
      res.writeHead(404)
      res.end()
    })

    const cachedSnapshot = baseSnapshot({ quickAiSupported: true }) as unknown as RuntimeSnapshot
    const result = await fetchQuickAiOptions(profile, { cachedSnapshot })
    expect(result).toEqual({
      status: 'no-models',
      message: companionCopy.noModelsConfigured,
    })
  })

  it('rejects requests when the runtime pairing changed and respects abort signals', async () => {
    const { profile } = await startStubRuntime((_req, _res) => {
      // Hold open until aborted.
    })

    await expect(
      requestQuickAiAnswer(profile, [], {
        model: 'codex:fast',
        question: 'Hello',
        history: [],
      }),
    ).rejects.toThrow(companionCopy.connectionChanged)

    const controller = new AbortController()
    controller.abort()
    await expect(
      requestQuickAiAnswer(
        profile,
        [profile],
        {
          model: 'codex:fast',
          question: 'Hello',
          history: [],
        },
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })
})
