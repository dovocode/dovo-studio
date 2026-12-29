import { randomUUID } from 'node:crypto'
import {
  compiledProtocolServerSchema,
  evaluateSafeProbeLease,
  normalizeBrowserNetworkToWireTraces,
  safeProbeLeaseSchema,
  wireTraceEventSchema,
  type BrowserObservedRequest,
  type CompiledProtocolServer,
  type MealyTransition,
  type SafeProbeLease,
  type SafeProbeMethod,
  type WireTraceEvent,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import type { RuntimeSigner } from '../scm/proof-ledger.js'
import { now, type RuntimeRecordStore } from '../storage/runtime-records.js'

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'resource'
  )
}

function buildSqliteEscapeHatchDdl(host: string, transitions: readonly MealyTransition[]): string {
  const tablePrefix = slugify(host)
  const columns = new Set<string>([
    'id TEXT PRIMARY KEY',
    'state TEXT NOT NULL',
    'observed_at TEXT NOT NULL',
  ])
  for (const tr of transitions) {
    for (const field of tr.outputFields) {
      const col = slugify(field)
      if (col && col !== 'id' && col !== 'state' && col !== 'observed_at') {
        columns.add(`${col} TEXT`)
      }
    }
  }
  const statements = [
    `CREATE TABLE IF NOT EXISTS ${tablePrefix}_records (\n  ${[...columns].join(',\n  ')}\n);`,
    `CREATE TABLE IF NOT EXISTS ${tablePrefix}_transitions (\n  from_state TEXT NOT NULL,\n  input_symbol TEXT NOT NULL,\n  to_state TEXT NOT NULL,\n  status_code INTEGER NOT NULL,\n  PRIMARY KEY (from_state, input_symbol)\n);`,
  ]
  return statements.join('\n\n')
}

export class ProtocolCompiler {
  private readonly leases
  private readonly traces
  private readonly servers

  constructor(
    records: RuntimeRecordStore,
    private readonly signer: RuntimeSigner,
  ) {
    this.leases = records.collection('safe_probe_lease', safeProbeLeaseSchema)
    this.traces = records.collection('wire_trace_event', wireTraceEventSchema)
    this.servers = records.collection('compiled_protocol_server', compiledProtocolServerSchema)
  }

  listServers(): CompiledProtocolServer[] {
    return this.servers.list()
  }

  listLeases(host?: string): SafeProbeLease[] {
    const all = this.leases.list()
    if (!host) return all
    const target = host.trim().toLowerCase()
    return all.filter((lease) => lease.host.trim().toLowerCase() === target)
  }

  listTraces(host?: string): WireTraceEvent[] {
    const all = this.traces.list()
    if (!host) return all
    const target = host.trim().toLowerCase()
    return all.filter((trace) => trace.host.trim().toLowerCase() === target)
  }

  issueProbeLease(input: {
    host: string
    allowedMethods?: readonly SafeProbeMethod[]
    maxRequests?: number
    durationMinutes?: number
    deviceId: string
  }): SafeProbeLease {
    const host = input.host.trim().toLowerCase()
    const allowedMethods: SafeProbeMethod[] =
      input.allowedMethods && input.allowedMethods.length > 0
        ? [...new Set(input.allowedMethods)]
        : ['GET', 'HEAD']
    const maxRequests = Math.max(1, Math.min(500, Math.trunc(input.maxRequests ?? 30)))
    const durationMinutes = Math.max(1, Math.min(240, Math.trunc(input.durationMinutes ?? 15)))
    const createdAt = now()
    const expiresAt = new Date(Date.now() + durationMinutes * 60_000).toISOString()
    const id = `probe-${randomUUID().slice(0, 12)}`
    const signature = this.signer.sign(
      JSON.stringify({
        id,
        host,
        allowedMethods,
        maxRequests,
        expiresAt,
        deviceId: input.deviceId,
      }),
    ).signatureBase64
    return this.leases.put(id, {
      id,
      host,
      allowedMethods,
      maxRequests,
      usedRequests: 0,
      createdAt,
      expiresAt,
      grantedByDeviceId: input.deviceId,
      signature,
    })
  }

  revokeProbeLease(leaseId: string): SafeProbeLease {
    const existing = this.leases.require(leaseId)
    return this.leases.put(existing.id, {
      ...existing,
      revokedAt: existing.revokedAt ?? now(),
    })
  }

  captureTrace(
    input: {
      host: string
      method: string
      pathTemplate: string
      fromState: string
      toState: string
      statusCode: number
      requestFields?: readonly string[]
      responseFields?: readonly string[]
    },
    options?: { leaseId?: string; nowMs?: number },
  ): WireTraceEvent {
    const host = input.host.trim().toLowerCase()
    const method = input.method.trim().toUpperCase()
    if (options?.leaseId) {
      const lease = this.leases.get(options.leaseId)
      const check = evaluateSafeProbeLease(lease, { host, method }, options.nowMs ?? Date.now())
      if (!check.allowed || !lease) {
        throw new HttpError(403, check.reason)
      }
      this.leases.put(lease.id, { ...lease, usedRequests: lease.usedRequests + 1 })
    }
    const id = `trace-${randomUUID().slice(0, 12)}`
    return this.traces.put(id, {
      id,
      host,
      method,
      pathTemplate: input.pathTemplate.trim(),
      fromState: input.fromState.trim(),
      toState: input.toState.trim(),
      statusCode: input.statusCode,
      requestFields: [...(input.requestFields ?? [])].slice(0, 32),
      responseFields: [...(input.responseFields ?? [])].slice(0, 32),
      observedAt: now(),
    })
  }

  /** Capture redacted wire traces directly from live Browser CDP network observations for one host. */
  captureFromBrowserObservations(input: {
    host: string
    entries: readonly BrowserObservedRequest[]
    leaseId?: string
    nowMs?: number
  }): WireTraceEvent[] {
    const normalized = normalizeBrowserNetworkToWireTraces(input.entries, input.host)
    if (!normalized.length) return []
    const captured: WireTraceEvent[] = []
    for (const item of normalized) {
      captured.push(
        this.captureTrace(item, {
          leaseId: input.leaseId,
          nowMs: input.nowMs,
        }),
      )
    }
    return captured
  }

  /**
   * L*-style breadth-first active probing strictly governed by a signed read-only SafeProbeLease.
   * Supports plain HTTP LAN/VPN and HTTPS hosts, blocks cross-host redirects, and records top-level
   * sanitized JSON keys only (never response values or headers).
   */
  async runActiveProbe(input: {
    leaseId: string
    baseUrl: string
    seedPaths?: readonly string[]
    maxDepth?: number
    autoCompile?: boolean
    name?: string
    fetchImpl?: typeof fetch
  }): Promise<{
    host: string
    probedCount: number
    remainingBudget: number
    traces: WireTraceEvent[]
    server?: CompiledProtocolServer
  }> {
    let origin: URL
    try {
      origin = new URL(input.baseUrl.trim())
    } catch {
      throw new HttpError(400, 'Provide a valid http:// or https:// baseUrl for active probing.')
    }
    if (origin.protocol !== 'http:' && origin.protocol !== 'https:') {
      throw new HttpError(400, 'Active probing supports http:// and https:// URLs only.')
    }
    const host = origin.hostname.toLowerCase()
    const fetchFn = input.fetchImpl ?? fetch
    const maxDepth = Math.max(0, Math.min(3, Math.trunc(input.maxDepth ?? 2)))
    const seeds =
      input.seedPaths && input.seedPaths.length > 0
        ? input.seedPaths
        : ['/', '/api/health', '/api/status']
    const queue: Array<{ path: string; fromState: string; depth: number }> = seeds.map((p) => ({
      path: p.startsWith('/') ? p : `/${p}`,
      fromState: 'idle',
      depth: 0,
    }))
    const visited = new Set<string>()
    const sensitiveKey =
      /(?:auth|cookie|token|secret|password|passwd|apikey|api_key|session|bearer|private)/i
    const traces: WireTraceEvent[] = []

    while (queue.length > 0) {
      const next = queue.shift()!
      if (visited.has(next.path)) continue
      const lease = this.leases.get(input.leaseId)
      const check = evaluateSafeProbeLease(lease, { host, method: 'GET' }, Date.now())
      if (!check.allowed || !lease) {
        if (traces.length === 0) throw new HttpError(403, check.reason)
        break
      }
      visited.add(next.path)

      const targetUrl = new URL(next.path, origin)
      if (targetUrl.hostname.toLowerCase() !== host) continue

      let statusCode = 0
      const responseFields: string[] = []
      const discoveredPaths: string[] = []
      try {
        const res = await fetchFn(targetUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(5000),
          headers: { Accept: 'application/json' },
        })
        statusCode = res.status
        const contentType = res.headers.get('content-type') ?? ''
        if (contentType.includes('application/json')) {
          const parsed: unknown = await res.json().catch(() => undefined)
          const extractFromObject = (obj: Record<string, unknown>) => {
            for (const [k, v] of Object.entries(obj)) {
              if (
                !sensitiveKey.test(k) &&
                responseFields.length < 24 &&
                !responseFields.includes(k)
              ) {
                responseFields.push(k.slice(0, 64))
              }
              if (
                next.depth < maxDepth &&
                typeof v === 'string' &&
                (k === 'href' || k === 'next' || k === 'url' || k.endsWith('_url') || k === 'path')
              ) {
                try {
                  const candidate = new URL(v, origin)
                  if (
                    candidate.hostname.toLowerCase() === host &&
                    candidate.pathname.startsWith('/')
                  ) {
                    discoveredPaths.push(candidate.pathname)
                  }
                } catch {
                  // Ignore malformed link strings.
                }
              }
            }
          }
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            extractFromObject(parsed as Record<string, unknown>)
            const links = (parsed as Record<string, unknown>).links
            if (Array.isArray(links)) {
              for (const item of links.slice(0, 10)) {
                if (typeof item === 'string' && item.startsWith('/')) discoveredPaths.push(item)
                else if (item && typeof item === 'object' && !Array.isArray(item)) {
                  extractFromObject(item as Record<string, unknown>)
                }
              }
            }
          } else if (
            Array.isArray(parsed) &&
            parsed.length > 0 &&
            parsed[0] &&
            typeof parsed[0] === 'object'
          ) {
            extractFromObject(parsed[0] as Record<string, unknown>)
          }
        }
      } catch {
        statusCode = 502
      }

      const normalizedTemplate =
        '/' +
        targetUrl.pathname
          .split('/')
          .filter(Boolean)
          .map((seg) => (/^\d+$/.test(seg) ? ':id' : seg.slice(0, 48)))
          .join('/')
      const slug =
        normalizedTemplate
          .replace(/^\/+/, '')
          .replace(/[^a-zA-Z0-9]+/g, '_')
          .toLowerCase()
          .slice(0, 40) || 'root'
      const toState = statusCode >= 400 ? `err_${statusCode}_${slug}` : `get_${slug}`
      const trace = this.captureTrace(
        {
          host,
          method: 'GET',
          pathTemplate: normalizedTemplate,
          fromState: next.fromState,
          toState,
          statusCode: Math.max(100, Math.min(599, statusCode || 502)),
          requestFields: [],
          responseFields,
        },
        { leaseId: input.leaseId },
      )
      traces.push(trace)

      for (const path of discoveredPaths) {
        if (!visited.has(path) && queue.length < 32) {
          queue.push({ path, fromState: toState, depth: next.depth + 1 })
        }
      }
    }

    const updatedLease = this.leases.get(input.leaseId)
    const remainingBudget = updatedLease
      ? Math.max(0, updatedLease.maxRequests - updatedLease.usedRequests)
      : 0
    const server =
      input.autoCompile && traces.length > 0
        ? this.compileServer({ host, name: input.name })
        : undefined
    return {
      host,
      probedCount: traces.length,
      remainingBudget,
      traces,
      ...(server ? { server } : {}),
    }
  }

  /** Learn a typed Mealy state machine, local MCP tool manifest, and SQLite DDL from traces. */
  compileServer(input: { host: string; name?: string }): CompiledProtocolServer {
    const host = input.host.trim().toLowerCase()
    const hostTraces = this.listTraces(host).reverse()
    if (!hostTraces.length) {
      throw new HttpError(404, `No wire traces captured yet for host ${host}.`)
    }
    const states = new Set<string>()
    const transitionMap = new Map<string, MealyTransition>()
    const toolNames = new Set<string>()
    const hostSlug = slugify(host)

    for (const trace of hostTraces) {
      states.add(trace.fromState)
      states.add(trace.toState)
      const inputSymbol = `${trace.method} ${trace.pathTemplate}`
      const key = `${trace.fromState}::${inputSymbol}`
      const existing = transitionMap.get(key)
      const mergedFields = new Set<string>([
        ...(existing?.outputFields ?? []),
        ...trace.responseFields,
      ])
      transitionMap.set(key, {
        fromState: trace.fromState,
        inputSymbol,
        method: trace.method,
        pathTemplate: trace.pathTemplate,
        toState: trace.toState,
        statusCode: trace.statusCode,
        outputFields: [...mergedFields].sort().slice(0, 32),
      })
      toolNames.add(`${hostSlug}_${slugify(trace.method)}_${slugify(trace.pathTemplate)}`)
    }

    const transitions = [...transitionMap.values()]
    const id = `proto-${slugify(host)}-${randomUUID().slice(0, 8)}`
    return this.servers.put(id, {
      id,
      name: input.name?.trim() || `${host} Local MCP`,
      host,
      initialState: hostTraces[0]!.fromState,
      states: [...states],
      transitions,
      generatedMcpTools: [...toolNames].sort(),
      sqliteExportDdl: buildSqliteEscapeHatchDdl(host, transitions),
      traceCount: hostTraces.length,
      createdAt: now(),
    })
  }

  /** Fast offline behavioral twin executing the learned Mealy machine without touching the network. */
  simulateOfflineTwin(
    serverId: string,
    currentState: string,
    inputSymbol: string,
  ):
    | { matched: true; nextState: string; statusCode: number; outputFields: string[] }
    | { matched: false; reason: string } {
    const server = this.servers.require(serverId)
    const transition = server.transitions.find(
      (entry) => entry.fromState === currentState && entry.inputSymbol === inputSymbol,
    )
    if (!transition) {
      return {
        matched: false,
        reason: `No learned transition from ${currentState} on ${inputSymbol}.`,
      }
    }
    return {
      matched: true,
      nextState: transition.toState,
      statusCode: transition.statusCode,
      outputFields: transition.outputFields,
    }
  }

  exportSqliteSchema(serverId: string): { serverId: string; host: string; ddl: string } {
    const server = this.servers.require(serverId)
    return { serverId: server.id, host: server.host, ddl: server.sqliteExportDdl }
  }

  /** Lift an inverse-compiled Mealy state machine directly into a runnable Meshware QuickJS kernel. */
  compileToMeshwareKernelSource(
    serverId: string,
    options?: {
      invariants?: readonly { id: string; label: string; checkCode: string }[]
      requireOracleGateFor?: readonly string[]
    },
  ): {
    name: string
    allowedTransitions: string[]
    sourceCode: string
    server: CompiledProtocolServer
  } {
    const server = this.servers.require(serverId)
    const table = server.transitions.map((t) => ({
      from: t.fromState,
      symbol: t.inputSymbol,
      to: t.toState,
    }))
    const allowedTransitions = [...new Set(server.transitions.map((t) => t.inputSymbol))]
    const oracleRequired = [...new Set(options?.requireOracleGateFor ?? [])]
    const invariantLines = (options?.invariants ?? []).map(
      (inv) =>
        `  if (!((state, op, nextState) => Boolean(${inv.checkCode}))(state, op, nextState)) return { accepted: false, reason: ${JSON.stringify(`Witness invariant failed (${inv.id}): ${inv.label}`)} };`,
    )
    const sourceCode = [
      `const INITIAL_STATE = ${JSON.stringify(server.initialState)};`,
      `const TRANSITIONS = ${JSON.stringify(table)};`,
      `const ORACLE_REQUIRED = ${JSON.stringify(oracleRequired)};`,
      'function transition(state, op) {',
      '  const current = typeof state.state === "string" ? state.state : INITIAL_STATE;',
      '  const edge = TRANSITIONS.find((e) => e.from === current && e.symbol === op.transition);',
      '  if (!edge) return { accepted: false, reason: "Illegal state transition " + current + " -> " + op.transition };',
      '  if (ORACLE_REQUIRED.includes(op.transition) && state.oraclePassed !== true) return { accepted: false, reason: "Blinded Oracle Gate required before " + op.transition };',
      '  const nextState = Object.assign({}, state, op.payload || {}, { state: edge.to });',
      ...invariantLines,
      '  return { accepted: true, nextState };',
      '}',
    ].join('\n')
    return { name: `${server.name} Kernel`, allowedTransitions, sourceCode, server }
  }
}
