import { randomUUID } from 'node:crypto'
import {
  createServer,
  request as httpRequest,
  validateHeaderName,
  type OutgoingHttpHeaders,
} from 'node:http'
import { request as httpsRequest } from 'node:https'
import { connect, type Socket } from 'node:net'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { Schema } from 'effect'
import {
  decodeResult,
  egressPolicySchema,
  egressAuditEntrySchema,
  egressProxyToolInputSchema,
  evaluateEgressRequest,
  type EgressPolicy,
  type EgressProxyToolInput,
} from '@dovo/protocol'
import { now, type RuntimeRecordStore } from '../storage/runtime-records.js'
import { HttpError } from '../errors.js'

type PolicyScope = Pick<EgressPolicy, 'scopeKind' | 'scopeId'>
const policyKey = (scope: PolicyScope) => scope.scopeKind + ':' + scope.scopeId

export const egressPromptSchema = Schema.Struct({
  scopeKind: Schema.Literals(['bot', 'sandbox']),
  scopeId: egressPolicySchema.fields.scopeId,
  host: egressAuditEntrySchema.fields.host,
  protocol: egressAuditEntrySchema.fields.protocol,
})
export type EgressPrompt = typeof egressPromptSchema.Type

export interface ContainerProxyBinding {
  socketHostDir: string
  socketContainerPath: string
  proxyUrl: string
  noProxy: string
  close: () => void
}

export class EgressProxy {
  private policies
  private sockets = new Map<string, { path: string; close: () => void }>()
  private bridges = new Map<string, { url: string; port: number; close: () => void }>()
  constructor(
    private store: RuntimeRecordStore,
    private resolveRef: (ref: string) => string | undefined,
    private onPrompt?: (prompt: EgressPrompt) => void,
  ) {
    this.policies = store.collection('egress', egressPolicySchema)
  }
  hasPolicy(scope: PolicyScope): boolean {
    return Boolean(this.policies.get(policyKey(scope)))
  }
  get(scope: PolicyScope): EgressPolicy {
    return (
      this.policies.get(policyKey(scope)) ?? {
        ...scope,
        mode: 'strict',
        allowedDomains: [],
        blockedDomains: [],
        allowLocalNetwork: true,
        credentialInjections: [],
        updatedAt: now(),
      }
    )
  }
  set(
    scope: PolicyScope,
    cmd: EgressProxyToolInput,
    credentialInjections?: EgressPolicy['credentialInjections'],
  ) {
    const current = this.get(scope)
    for (const entry of credentialInjections ?? []) {
      try {
        validateHeaderName(entry.headerName)
      } catch {
        throw new HttpError(400, 'Invalid header')
      }
      if (
        !/^(authorization|x-api-key|x-auth-token)$/i.test(entry.headerName) ||
        entry.hostPattern.includes('*')
      )
        throw new HttpError(400, 'Choose an exact credential host and an authorization header')
    }
    // Running containers keep their proxy endpoints. Each HTTP request and CONNECT reads the policy.
    return this.policies.put(policyKey(scope), {
      ...current,
      mode: cmd.mode ?? current.mode,
      allowedDomains: cmd.allowedDomains ?? current.allowedDomains,
      blockedDomains: cmd.blockedDomains ?? current.blockedDomains,
      allowLocalNetwork: cmd.allowLocalNetwork ?? current.allowLocalNetwork,
      credentialInjections: credentialInjections ?? current.credentialInjections,
      updatedAt: now(),
    })
  }
  audit(scope: PolicyScope, limit = 50) {
    return this.store
      .collection('audit:' + policyKey(scope), egressAuditEntrySchema)
      .list()
      .slice(0, limit)
  }
  approveDomain({ scopeKind, scopeId, host, protocol }: EgressPrompt) {
    const scope = { scopeKind, scopeId }
    const policy = this.get(scope)
    const { decision } = evaluateEgressRequest(policy, { host, protocol })
    if (policy.mode !== 'allowlisted' || decision === 'blocked')
      throw new HttpError(409, 'Egress policy changed. Review the current policy first.')
    if (decision === 'allowed') return
    const patch = decodeResult(egressProxyToolInputSchema, {
      action: 'set_policy',
      allowedDomains: [...policy.allowedDomains, host],
    })
    if (!patch.success) throw new HttpError(409, 'The domain allowlist is full.')
    this.set(scope, patch.data)
  }
  evaluate(
    scope: PolicyScope,
    host: string,
    protocol: 'http' | 'https',
    method = 'GET',
    port = protocol === 'http' ? 80 : 443,
  ) {
    const policy = this.get(scope)
    const result = evaluateEgressRequest(policy, { host, protocol, port })
    const id = randomUUID()
    this.store.collection('audit:' + policyKey(scope), egressAuditEntrySchema).put(id, {
      id,
      timestamp: now(),
      scopeId: scope.scopeId,
      method,
      port,
      host,
      protocol,
      decision: result.decision,
      reason: result.reason,
      injectedCredentialId: method === 'CONNECT' ? undefined : result.injectedCredential?.id,
    })
    const { scopeKind, scopeId } = scope
    if (
      result.decision === 'prompted' &&
      policy.mode === 'allowlisted' &&
      (scopeKind === 'bot' || scopeKind === 'sandbox') &&
      /^(?:[\w.-]+|\[[a-f\d:]+\])$/i.test(host.trim())
    ) {
      this.onPrompt?.({ scopeKind, scopeId, host: host.trim().toLowerCase(), protocol })
    }
    return result
  }
  stop(scope: PolicyScope) {
    const key = policyKey(scope)
    this.sockets.get(key)?.close()
    this.bridges.get(key)?.close()
  }
  close() {
    for (const socket of this.sockets.values()) socket.close()
    for (const bridge of this.bridges.values()) bridge.close()
  }
  private createProxyServer(scope: PolicyScope) {
    const connections = new Set<Socket>()
    const server = createServer((req, res) => {
      const fail = () => {
        if (!res.headersSent) res.writeHead(502)
        res.end()
      }
      try {
        const target = new URL(req.url ?? '')
        if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
          throw new Error()
        const protocol = target.protocol === 'http:' ? 'http' : 'https'
        const decision = this.evaluate(
          scope,
          target.hostname,
          protocol,
          req.method,
          Number(target.port) || (protocol === 'http' ? 80 : 443),
        )
        if (decision.decision !== 'allowed') {
          res.writeHead(403).end()
          return
        }
        const headers: OutgoingHttpHeaders = { ...req.headers, host: target.host }
        delete headers['proxy-authorization']
        delete headers['proxy-connection']
        delete headers.connection
        const credential = decision.injectedCredential
        if (credential) {
          const value = this.resolveRef(credential.secretRef)
          if (!value) throw new Error()
          headers[credential.headerName.toLowerCase()] =
            credential.scheme === 'Raw' ? value : (credential.scheme ?? 'Bearer') + ' ' + value
        }
        const outgoing = (protocol === 'http' ? httpRequest : httpsRequest)(
          target,
          { method: req.method, headers, agent: false },
          (response) => {
            res.writeHead(response.statusCode ?? 502, response.headers)
            response.on('error', () => res.destroy()).pipe(res)
          },
        )
        res.on('close', () => outgoing.destroy())
        outgoing.setTimeout(30000, () => outgoing.destroy())
        req.pipe(outgoing.on('error', fail))
      } catch {
        fail()
      }
    })
    server.on('connection', (client) => {
      connections.add(client)
      client.on('close', () => connections.delete(client))
    })
    server.on('connect', (req, client, head) => {
      try {
        const address = req.url ?? ''
        if (!/^(?:\[[a-f\d:]+\]|[\w.-]+):\d+$/i.test(address)) throw new Error()
        const target = new URL('https://' + address),
          port = Number(target.port) || 443
        const decision = this.evaluate(scope, target.hostname, 'https', 'CONNECT', port)
        if (decision.decision !== 'allowed') throw new Error()
        const upstream = connect(port, target.hostname.replace(/^\[|\]$/g, ''), () => {
          client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
          upstream.write(head)
          upstream.pipe(client).pipe(upstream)
        })
        upstream.on('error', () => client.destroy()).on('close', () => client.destroy())
        client.on('error', () => upstream.destroy()).on('close', () => upstream.destroy())
      } catch {
        client.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      }
    })
    return { server, connections }
  }
  async listen(scope: PolicyScope) {
    const key = policyKey(scope),
      existing = this.sockets.get(key)
    if (existing) return existing.path
    if (!this.policies.get(key)) throw new HttpError(409, 'Set a policy before starting the proxy')
    const dir = mkdtempSync(join(tmpdir(), 'dovo-proxy-')),
      path = join(dir, 'http.sock')
    const { server, connections } = this.createProxyServer(scope)
    const close = () => {
      this.sockets.delete(key)
      for (const client of connections) client.destroy()
      server.close()
      rmSync(dir, { recursive: true, force: true })
    }
    this.sockets.set(key, { path, close })
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(path, resolve)
      })
      chmodSync(path, 0o600)
      return path
    } catch (error) {
      close()
      throw error
    }
  }
  async listenLoopback(scope: PolicyScope) {
    const key = policyKey(scope)
    const existing = this.bridges.get(key)
    if (existing) return existing
    if (!this.policies.get(key)) throw new HttpError(409, 'Set a policy before starting the proxy')
    const { server, connections } = this.createProxyServer(scope)
    let entry: { url: string; port: number; close: () => void } | undefined
    const close = () => {
      this.bridges.delete(key)
      for (const client of connections) client.destroy()
      server.close()
    }
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolve)
      })
      const port = (server.address() as AddressInfo).port
      entry = { url: `http://127.0.0.1:${port}`, port, close }
      this.bridges.set(key, entry)
      return entry
    } catch (error) {
      close()
      throw error
    }
  }
  /** Start and return Unix-socket + loopback proxy bindings for Bot Docker sandboxes when a policy exists. */
  async prepareContainerProxy(scope: PolicyScope): Promise<ContainerProxyBinding | undefined> {
    if (!this.hasPolicy(scope)) return undefined
    const socketPath = await this.listen(scope)
    const bridge = await this.listenLoopback(scope)
    const noProxy = this.get(scope).allowLocalNetwork
      ? 'localhost,127.0.0.1,::1,host.docker.internal'
      : 'host.docker.internal'
    return {
      socketHostDir: dirname(socketPath),
      socketContainerPath: '/run/dovo-egress/http.sock',
      proxyUrl: `http://host.docker.internal:${bridge.port}`,
      noProxy,
      close: () => {
        this.stop(scope)
      },
    }
  }
}
