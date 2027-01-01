import type { DeleteIdentity } from './delete-identity.js'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { hash, type AccountStore } from './store.js'
import type { IdentityProvider } from './oidc.js'
import { drainUpload } from './drain-upload.js'
import { bearerToken, hostedStylesHash, json, RequestError } from './http.js'
import { browserAuth } from './browser-auth.js'
import { InternetStore } from './internet-store.js'
import { internetApi } from './internet-api.js'
import { accountApi } from './account-api.js'
import { pushApi } from './push-api.js'
import type { PushDelivery } from './push-relay.js'
import { ValidationError } from '@dovo/protocol'
import { rateLimit } from './rate-limit.js'
import { clientAddress } from '@dovo/protocol/client-address'
import { PushStore } from './push-store.js'
import { attachPeerSignaling } from './peer-signaling.js'
import { pendingDeletions } from './account-deletion.js'
import type { PeerRelayIssuer } from './relay-credentials.js'
import type { PeerRelayAdmission } from './relay-admission.js'
import type { PeerRelayProvider } from '@dovo/protocol'
import { organizationRelay, type Organization } from './organizations.js'
import { artifactApi, artifactServiceToken, type ArtifactService } from './artifact-api.js'
import { sharingKeySyncApi } from './sharing-key-sync.js'
import { sharingRecoveryApi } from './sharing-recovery.js'
import { RemoteMcp } from './remote-mcp.js'

export function createConnectServer(
  options: {
    store: AccountStore
    origin: string
    push?: PushDelivery
    deleteIdentity?: DeleteIdentity
    trustedProxies?: readonly string[]
    peerRelays?: Partial<Record<PeerRelayProvider, PeerRelayIssuer>>
    peerRelayAdmission?: PeerRelayAdmission
    organizations?: readonly Organization[]
    artifacts?: ArtifactService
    sharing?: ArtifactService
    sharingRecoverySecret?: Uint8Array
    remoteMcp?: boolean
  } & IdentityProvider,
) {
  const origin = new URL(options.origin).origin
  options.store.configureOrganizations(
    new Map(
      (options.organizations ?? []).map((organization) => [organization.id, organization.policy]),
    ),
  )
  const identityOrigin = new URL(options.authorizationOrigin).origin
  const artifacts = artifactApi(options.store, origin, options.artifacts)
  const sharing = artifactApi(
    options.store,
    origin,
    options.sharing ?? options.artifacts,
    'sharing',
  )
  const sharingKeys = sharingKeySyncApi(options.store)
  const sharingRecovery = sharingRecoveryApi(options.store, origin, options.sharingRecoverySecret)
  const pushStore = new PushStore(options.store)
  const push = pushApi(options.store, pushStore, options.push)
  const internetStore = new InternetStore(options.store, origin)
  const remoteMcp = options.remoteMcp
    ? new RemoteMcp(options.store, internetStore, origin)
    : undefined
  const authenticate = browserAuth({ ...options, origin, remoteMcp })
  const internet = internetApi(
    internetStore,
    (host) => organizationRelay(options.organizations ?? [], options.store, host),
    remoteMcp?.mailbox,
  )
  const account = accountApi(options.store, origin, options.deleteIdentity, internetStore)
  const limit = rateLimit(options.store.now)
  const artifactLimit = rateLimit(options.store.now, 3000)
  const address = clientAddress(options.trustedProxies ?? [])
  const startedAt = options.store.now()
  let active = 0
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', origin)
    if (req.method === 'OPTIONS') return json(res, 204, {})
    const token = bearerToken(req)
    const user = options.store.sessionUser(token, true)
    const grant =
      req.method === 'POST' &&
      ((url.pathname === '/v1/push/send' && pushStore.subscription(token)) ||
        (url.pathname === '/v1/push/activities/send' && pushStore.activity(token)))
    const internetHost = url.pathname.startsWith('/v1/internet/host')
      ? internetStore.host(token)
      : undefined
    const artifactUser = /^\/v1\/(?:artifacts|sharing)\//.test(url.pathname)
      ? (options.store.artifactSession(token) ?? options.store.artifactSession(token, true))?.user
          .id
      : undefined
    if (
      (url.pathname === '/v1/artifacts/owners' && artifactServiceToken(token, options.artifacts)) ||
      (url.pathname === '/v1/sharing/owners' &&
        artifactServiceToken(token, options.sharing ?? options.artifacts))
    )
      artifactLimit('artifact-service')
    else
      limit(
        artifactUser
          ? `artifact:${hash(artifactUser)}`
          : user
            ? `account:${hash(user)}`
            : internetHost
              ? `internet:${hash(token)}`
              : grant
                ? `push:${hash(token)}`
                : `ip:${address(req)}`,
      )
    if (await authenticate(req, res, url)) return
    if (await remoteMcp?.handle(req, res, url)) return
    if (await sharingKeys(req, res, url)) return
    if (await sharingRecovery(req, res, url)) return
    if (url.pathname.startsWith('/v1/sharing/')) {
      const mapped = new URL(url)
      mapped.pathname = mapped.pathname.replace('/v1/sharing/', '/v1/artifacts/')
      if (await sharing(req, res, mapped)) return
    }
    if (await artifacts(req, res, url)) return
    if (await push(req, res, url)) return
    if (url.pathname.startsWith('/v1/internet/')) return internet(req, res, url)
    return account(req, res, url)
  }
  const server = createServer((req, res) => {
    // Set these before any refusal, so clients can read why Connect refused a request.
    if (req.url?.startsWith('/v1/')) {
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; style-src 'sha256-${hostedStylesHash}'; form-action 'self' ${[identityOrigin, ...(options.organizations ?? []).flatMap((organization) => [organization.provider.authorizationOrigin, ...organization.endpointOrigins])].join(' ')}; frame-ancestors 'none'; base-uri 'none'`,
    )
    // A busy service is still alive. Its health check must not restart it and drop every socket.
    if (req.method === 'GET' && req.url?.split('?', 1)[0] === '/health') {
      const url = new URL(req.url ?? '/health', origin)
      const wantsDetail = url.searchParams.get('detail') === '1'
      const clientIp = address(req)
      const token = bearerToken(req)
      const detailAuthorized =
        wantsDetail &&
        (clientIp === '127.0.0.1' ||
          clientIp === '::1' ||
          Boolean(options.store.sessionUser(token, true)) ||
          artifactServiceToken(token, options.artifacts) ||
          artifactServiceToken(token, options.sharing ?? options.artifacts))
      json(res, 200, {
        ok: true,
        service: 'dovo-connect',
        accountRequired: false,
        ...(detailAuthorized
          ? {
              detail: {
                uptimeSeconds: Math.max(0, Math.floor((options.store.now() - startedAt) / 1000)),
                activeRequests: active,
                maxRequests: 64,
                ready: active < 64,
              },
            }
          : {}),
      })
      return
    }
    if (active >= 64) {
      res.setHeader('Retry-After', '5')
      json(res, 503, { error: 'Service is busy' })
      return
    }
    active++
    void handle(req, res)
      .catch((error) => {
        if (!res.headersSent) {
          if (error instanceof RequestError && error.retryAfterSeconds)
            res.setHeader('Retry-After', String(error.retryAfterSeconds))
          json(
            res,
            error instanceof RequestError
              ? error.status
              : error instanceof ValidationError
                ? 400
                : 502,
            {
              error:
                error instanceof ValidationError
                  ? 'Invalid request'
                  : error instanceof RequestError
                    ? error.message
                    : 'Account service could not complete this request. Try again.',
            },
          )
        } else res.destroy()
      })
      .then(() => (res.statusCode === 413 ? drainUpload(req) : undefined))
      .finally(() => active--)
  })
  server.requestTimeout = 15_000
  server.headersTimeout = 10_000
  server.maxHeadersCount = 40
  const closeSignaling = attachPeerSignaling(
    server,
    options.trustedProxies,
    options.peerRelays,
    (key, payload, signature) => options.peerRelayAdmission?.(key, payload, signature) ?? false,
    options.origin,
    (grant, identity) => internetStore.host(grant)?.identity === identity,
  )
  const deletions = options.deleteIdentity
    ? pendingDeletions(options.store, options.deleteIdentity)
    : undefined
  server.on('listening', () => deletions?.start())
  // Stop long-lived work first. Node waits for every open socket, including upgraded
  // signaling sockets, before it closes. The callback runs after any deletion attempt ends,
  // so the caller can close the store.
  const closeServer = server.close.bind(server)
  server.close = (callback) => {
    closeSignaling()
    remoteMcp?.mailbox.close()
    const stopped = deletions?.stop()
    return closeServer((error) => void Promise.resolve(stopped).then(() => callback?.(error)))
  }
  return server
}
