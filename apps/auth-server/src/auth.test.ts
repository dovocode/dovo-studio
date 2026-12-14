import { once } from 'node:events'
import { afterEach, expect, it } from 'vite-plus/test'
import { createAuth } from './auth.js'
import { createAuthServer } from './server.js'

const close: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const cleanup of close.splice(0).reverse()) await cleanup()
})
const options = {
  path: ':memory:',
  origin: 'https://auth.example.test',
  secret: 'test-auth-secret-at-least-thirty-two-characters',
  github: { clientId: 'test-github', clientSecret: 'test-github-secret' },
  connectOrigin: 'https://connect.example.test',
  clientId: 'dovo-connect',
  clientSecret: 'test-connect-client-secret-at-least-thirty-two-characters',
}
async function fixture() {
  const identity = await createAuth(options)
  close.push(identity.close)
  return identity
}
it('serves independent OIDC metadata and keeps only a hashed Connect secret', async () => {
  const identity = await fixture()
  const response = await identity.auth.handler(
    new Request(options.origin + '/api/auth/.well-known/openid-configuration'),
  )
  expect(response.status).toBe(200)
  const metadata = await response.json()
  expect(metadata.issuer).toBe(options.origin + '/api/auth')
  expect(metadata.id_token_signing_alg_values_supported).toEqual(['ES256'])
  expect(metadata.grant_types_supported).toEqual(['authorization_code'])
  expect(JSON.stringify(identity.db.prepare('SELECT * FROM oauthClient').all())).not.toContain(
    options.clientSecret,
  )
})
it('uses Secure HttpOnly cookies only on the auth host', async () => {
  const identity = await fixture()
  const response = await identity.auth.api.signInSocial({
    body: { provider: 'github', callbackURL: options.origin + '/' },
    asResponse: true,
  })
  expect(response.status).toBe(200)
  expect(response.headers.getSetCookie().length).toBeGreaterThan(0)
  for (const cookie of response.headers.getSetCookie()) {
    expect(cookie).toContain('Secure')
    expect(cookie).toContain('HttpOnly')
    expect(cookie).not.toMatch(/Domain=/i)
  }
})
it('rejects unregistered redirects and public client registration', async () => {
  const identity = await fixture()
  const query = new URLSearchParams({
    client_id: options.clientId,
    response_type: 'code',
    redirect_uri: 'https://attacker.example.test/auth/callback',
    scope: 'openid profile',
    state: 'test-state',
    code_challenge: 'x'.repeat(43),
    code_challenge_method: 'S256',
  })
  const response = await identity.auth.handler(
    new Request(options.origin + '/api/auth/oauth2/authorize?' + query),
  )
  expect(response.headers.get('location') ?? (await response.text())).not.toContain(
    'https://attacker.example.test/auth/callback?code=',
  )
  const registered = await identity.auth.handler(
    new Request(options.origin + '/api/auth/oauth2/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['https://attacker.example.test/callback'] }),
    }),
  )
  expect(registered.status).toBeGreaterThanOrEqual(400)
})
it('rejects incomplete credentials before opening storage', async () => {
  await expect(
    createAuth({ ...options, github: { clientId: '', clientSecret: '' } }),
  ).rejects.toThrow('GitHub')
  await expect(createAuth({ ...options, clientSecret: '' })).rejects.toThrow('secrets')
})

async function serverFixture(serverOptions: Partial<Parameters<typeof createAuthServer>[1]> = {}) {
  const identity = await fixture()
  const serviceKey = serverOptions.serviceKey ?? 'test-service-key-at-least-thirty-two-characters'
  const server = createAuthServer(identity, {
    origin: options.origin,
    serviceKey,
    ...serverOptions,
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  close.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  )
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing port')
  const base = `http://127.0.0.1:${address.port}`
  return {
    identity,
    server,
    base,
    serviceKey,
    get: (path: string) => fetch(base + path),
  }
}

it('separates /ready dependency checks from /health liveness and recovers when dependencies return', async () => {
  const f = await serverFixture()

  const live = await f.get('/health')
  expect(live.status).toBe(200)
  expect(live.headers.get('content-type')).toBe('application/json')
  expect(live.headers.get('cache-control')).toBe('no-store')
  expect(await live.json()).toEqual({ ok: true })

  const ready = await f.get('/ready')
  expect(ready.status).toBe(200)
  expect(ready.headers.get('content-type')).toBe('application/json')
  expect(ready.headers.get('cache-control')).toBe('no-store')
  expect(await ready.json()).toEqual({
    ok: true,
    ready: true,
    checks: { database: true, oauthClient: true, auth: true },
  })

  // Disabling the registered Connect OAuth client makes /ready fail while /health stays 200.
  f.identity.db.prepare('UPDATE oauthClient SET disabled=1 WHERE clientId=?').run(options.clientId)
  expect((await f.get('/health')).status).toBe(200)
  const disabledClient = await f.get('/ready')
  expect(disabledClient.status).toBe(503)
  expect(await disabledClient.json()).toEqual({
    ok: false,
    ready: false,
    checks: { database: true, oauthClient: false, auth: true },
  })

  // Re-enabling restores readiness.
  f.identity.db.prepare('UPDATE oauthClient SET disabled=0 WHERE clientId=?').run(options.clientId)
  expect((await f.get('/ready')).status).toBe(200)

  // Closing the database makes /ready return 503 JSON while /health still reports process liveness.
  f.identity.close()
  const stillLive = await f.get('/health')
  expect(stillLive.status).toBe(200)
  expect(await stillLive.json()).toEqual({ ok: true })

  const dbDown = await f.get('/ready')
  expect(dbDown.status).toBe(503)
  expect(dbDown.headers.get('content-type')).toBe('application/json')
  expect(await dbDown.json()).toEqual({
    ok: false,
    ready: false,
    checks: { database: false, oauthClient: false, auth: false },
  })
})

it('fails /ready closed on dependency check failure or timeout without affecting /health', async () => {
  let mode: 'ok' | 'degraded' | 'throw' | 'hang' = 'ok'
  let abortedOnTimeout = false
  const f = await serverFixture({
    readinessTimeoutMs: 50,
    checkDependencies: async (signal) => {
      if (mode === 'degraded') return { upstream: false }
      if (mode === 'throw') throw new Error('sensitive internal failure details')
      if (mode === 'hang') {
        await new Promise<void>((_, reject) => {
          signal.addEventListener('abort', () => {
            abortedOnTimeout = true
            reject(new Error('aborted'))
          })
        })
      }
      return { upstream: true }
    },
  })

  expect((await f.get('/ready')).status).toBe(200)

  mode = 'degraded'
  expect((await f.get('/health')).status).toBe(200)
  const degraded = await f.get('/ready')
  expect(degraded.status).toBe(503)
  expect(await degraded.json()).toEqual({
    ok: false,
    ready: false,
    checks: { database: true, oauthClient: true, auth: true, upstream: false },
  })

  mode = 'throw'
  const thrown = await f.get('/ready')
  expect(thrown.status).toBe(503)
  const thrownBody = await thrown.text()
  expect(thrownBody).not.toContain('sensitive internal failure details')
  expect(JSON.parse(thrownBody)).toEqual({
    ok: false,
    ready: false,
    checks: { database: true, oauthClient: true, auth: true },
  })

  mode = 'hang'
  const timedOut = await f.get('/ready')
  expect(timedOut.status).toBe(503)
  expect(abortedOnTimeout).toBe(true)
  expect((await f.get('/health')).status).toBe(200)

  mode = 'ok'
  const recovered = await f.get('/ready')
  expect(recovered.status).toBe(200)
  expect(await recovered.json()).toEqual({
    ok: true,
    ready: true,
    checks: { database: true, oauthClient: true, auth: true, upstream: true },
  })
})

it('returns 400 for malformed percent-encoded identity deletion paths', async () => {
  const f = await serverFixture()
  const response = await fetch(`${f.base}/internal/identities/%E0%A4%A`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${f.serviceKey}` },
  })
  expect(response.status).toBe(400)
})

it('requires the Bearer scheme prefix on internal service routes', async () => {
  const f = await serverFixture()
  const withoutBearer = await fetch(`${f.base}/internal/identities/user-missing`, {
    method: 'DELETE',
    headers: { Authorization: f.serviceKey },
  })
  expect(withoutBearer.status).toBe(401)

  const withBearer = await fetch(`${f.base}/internal/identities/user-missing`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${f.serviceKey}` },
  })
  expect(withBearer.status).toBe(204)
})
