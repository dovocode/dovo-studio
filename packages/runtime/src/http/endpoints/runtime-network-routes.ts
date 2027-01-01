import type { IncomingMessage } from 'node:http'
import { hostname } from 'node:os'
import { Effect, Schema } from 'effect'
import {
  customTurnSchema,
  decode,
  lanDiscoveryResultSchema,
  maxValue,
  minValue,
  mutableStruct,
  peerConfigSchema,
  runtimeConnectionModeSchema,
  uuidSchema,
} from '@dovo/protocol'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import { requireLocalStudioUI } from '../../studio/local-ui.js'
import { discoverLanRuntimes } from '../lan-discovery.js'

const idSchema = maxValue(minValue(Schema.String, 1), 200)

export function isRuntimeNetworkPath(path: string): boolean {
  return (
    path === '/api/runtime/lan-discover' ||
    path === '/api/runtime/connection-mode' ||
    path === '/api/runtime/relay' ||
    path === '/api/runtime/internet' ||
    path === '/api/runtime/internet/remote-mcp' ||
    path === '/api/runtime/internet/setup' ||
    path === '/api/runtime/internet/complete' ||
    path.startsWith('/api/runtime/peer/')
  )
}

/** Handles runtime network, relay, internet, peer upgrade, and LAN mDNS discovery endpoints. */
export function runtimeNetworkRoute(
  request: IncomingMessage,
  path: string,
  context: {
    device: { id: string; owner: boolean }
    token: string
    remoteAddress: string | undefined
    agentDeviceAccess: boolean
    peer?: { claimed(deviceId: string): boolean; relay?: 'cloudflare' | 'dovo' | 'custom' }
    owner: () => void
  },
) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      const { device, token, remoteAddress, agentDeviceAccess, peer, owner } = context

      if (path === '/api/runtime/lan-discover') {
        if (agentDeviceAccess)
          throw new HttpError(403, 'LAN runtime discovery requires a paired human client.')
        const raw = yield* serviceResult(body(request, 4096).catch(() => ({})))
        const input = decode(
          mutableStruct({
            timeoutMs: Schema.optional(
              Schema.Int.check(Schema.isBetween({ minimum: 250, maximum: 3000 })),
            ),
          }),
          raw && typeof raw === 'object' ? raw : {},
        )
        const enabled = s.preferences.get().enableLanDiscovery !== false
        const runtimes = enabled
          ? yield* serviceResult(
              discoverLanRuntimes({
                selfRuntimeId: s.runtimeId,
                timeoutMs: input.timeoutMs,
              }),
            )
          : []
        return decode(lanDiscoveryResultSchema, { enabled, runtimes })
      }
      if (path === '/api/runtime/connection-mode') {
        if (agentDeviceAccess || s.peers.internet.contains(device.id))
          throw new HttpError(403, 'A separately paired human client is required')
        const input = decode(
          mutableStruct({ consent: Schema.Literal(true), mode: runtimeConnectionModeSchema }),
          yield* serviceResult(body(request)),
        )
        return s.peers.setConnectionMode(input.mode)
      }
      if (path === '/api/runtime/relay') {
        if (agentDeviceAccess || s.peers.internet.contains(device.id))
          throw new HttpError(403, 'A separately paired human client is required')
        const input = decode(
          mutableStruct({ consent: Schema.Literal(true), config: Schema.NullOr(customTurnSchema) }),
          yield* serviceResult(body(request, 24_576)),
        )
        return s.peers.relay.set(input.config ?? undefined)
      }
      if (path === '/api/runtime/internet/remote-mcp') {
        if (agentDeviceAccess || s.peers.internet.contains(device.id))
          throw new HttpError(403, 'A separately paired human client is required')
        const input = decode(
          mutableStruct({ consent: Schema.Literal(true), enabled: Schema.Boolean }),
          yield* serviceResult(body(request, 4096)),
        )
        s.devices.authenticate(token)
        return s.peers.internet.setRemoteMcp(input.enabled)
      }
      if (path === '/api/runtime/internet') {
        owner()
        requireLocalStudioUI(remoteAddress)
        const input = decode(
          mutableStruct({
            enabled: Schema.Boolean,
            accountToken: Schema.optional(Schema.String),
            origin: Schema.optional(peerConfigSchema.fields.origin),
          }),
          yield* serviceResult(body(request)),
        )
        if (!input.enabled) return yield* serviceResult(s.peers.internet.disable())
        if (!input.accountToken || !/^[A-Za-z0-9_-]{43}$/.test(input.accountToken))
          throw new HttpError(400, 'Sign in to enable Dovo Connect')
        return yield* serviceResult(
          s.peers.internet.enable(input.accountToken, s.runtimeId, hostname(), input.origin),
        )
      }
      if (path === '/api/runtime/internet/setup' || path === '/api/runtime/internet/complete') {
        if (agentDeviceAccess || s.peers.internet.contains(device.id))
          throw new HttpError(403, 'A separately paired human client is required')
        if (path === '/api/runtime/internet/setup') {
          const input = decode(
            mutableStruct({
              session: Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/))),
              consent: Schema.Literal(true),
              relay: Schema.Literal('dovo'),
              origin: Schema.optional(peerConfigSchema.fields.origin),
            }),
            yield* serviceResult(body(request, 4096)),
          )
          return s.peers.internet.prepareSetup(
            device.id,
            input.session,
            s.runtimeId,
            hostname(),
            input.origin,
          )
        }
        const input = decode(
          mutableStruct({
            id: uuidSchema,
            grant: Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/))),
          }),
          yield* serviceResult(body(request, 4096)),
        )
        return yield* serviceResult(
          s.peers.internet.completeSetup(device.id, input.id, input.grant, () => {
            s.devices.authenticate(token)
          }),
        )
      }
      if (path === '/api/runtime/peer/enable') {
        if (!peer?.claimed(device.id) && !s.peers.enabled(device.id))
          throw new HttpError(
            403,
            'Enable internet access by pairing with a QR code from the computer',
          )
        return yield* serviceResult(s.peers.enable(device.id, peer?.relay))
      }
      if (path === '/api/runtime/peer/upgrade/request') {
        const input = decode(
          mutableStruct({ relay: Schema.optional(Schema.Literals(['dovo', 'custom'])) }),
          yield* serviceResult(body(request)),
        )
        return s.peers.upgrades.request(device.id, input.relay)
      }
      if (path === '/api/runtime/peer/upgrade/approve') {
        owner()
        const input = decode(
          mutableStruct({ id: idSchema, allow: Schema.Boolean }),
          yield* serviceResult(body(request)),
        )
        s.peers.upgrades.approve(input.id, input.allow)
        return { ok: true }
      }
      if (path === '/api/runtime/peer/upgrade/claim') {
        const input = decode(mutableStruct({ id: idSchema }), yield* serviceResult(body(request)))
        return yield* serviceResult(
          s.peers.upgrades.claim(
            device.id,
            input.id,
            (relay) => s.peers.enable(device.id, relay),
            () => s.peers.disable(device.id),
          ),
        )
      }
      if (path === '/api/runtime/peer/upgrade/cancel') {
        const input = decode(mutableStruct({ id: idSchema }), yield* serviceResult(body(request)))
        if (s.peers.upgrades.cancel(device.id, input.id)) s.peers.disable(device.id)
        return { ok: true }
      }
      if (path === '/api/runtime/peer/identity') {
        owner()
        return s.peers.relayIdentity()
      }
      if (path === '/api/runtime/peer/disable') {
        s.peers.disable(device.id)
        return yield* serviceResult({ ok: true })
      }
      throw new HttpError(404, 'Endpoint not found')
    }),
  )
}
