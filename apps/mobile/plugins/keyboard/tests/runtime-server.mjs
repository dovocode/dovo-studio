import { createServer } from 'node:http'

/** Fake computers for the keyboard client. `GET /requests` returns what each one received. */
const token = 'device-token'

async function start({ runtimeId, respond }) {
  const requests = []
  const server = createServer(async (request, response) => {
    if (request.url === '/requests') {
      response.end(JSON.stringify(requests))
      return
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    requests.push({
      method: request.method,
      path: request.url,
      authorized: request.headers.authorization === `Bearer ${token}`,
      credentials: request.headers.authorization !== undefined,
      body: Buffer.concat(chunks).toString(),
    })
    if (request.url === '/health') {
      response.end(JSON.stringify({ ok: true, service: 'dovo-runtime', version: 1, runtimeId }))
      return
    }
    respond(request, response)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, address: `http://127.0.0.1:${server.address().port}` }
}

const answer = (_request, response) =>
  response.end(
    JSON.stringify({ answer: 'forty-two', text: ' hello ', models: [{ id: 'quick', name: 'Q' }] }),
  )
const good = await start({
  runtimeId: 'mac',
  respond: (request, response) =>
    request.url === '/api/locked-use/panic-relock'
      ? response.end(JSON.stringify({ ok: true, relocked: true }))
      : answer(request, response),
})
const other = await start({ runtimeId: 'other', respond: answer })
const dropping = await start({ runtimeId: 'mac', respond: (request) => request.socket.destroy() })
const redirecting = await start({
  runtimeId: 'mac',
  respond: (request, response) => {
    response.writeHead(307, { location: other.address + request.url })
    response.end()
  },
})
const pausing = await start({
  runtimeId: 'mac',
  respond: (_request, response) =>
    response.end(JSON.stringify({ ok: true, relocked: true, pausedAllAgents: true })),
})
const refusing = await start({
  runtimeId: 'mac',
  respond: (_request, response) =>
    response.end(JSON.stringify({ ok: false, error: 'Relock is not confirmed' })),
})
const down = await start({ runtimeId: 'mac', respond: answer })
await new Promise((resolve) => down.server.close(resolve))

console.log(
  JSON.stringify({
    good: good.address,
    other: other.address,
    dropping: dropping.address,
    redirecting: redirecting.address,
    down: down.address,
    pausing: pausing.address,
    refusing: refusing.address,
  }),
)
