import { randomBytes } from 'node:crypto'
import { scrubSecretsFromText, type OtlpExportConfig, type OtlpSpan } from '@dovo/protocol'

const MAX_BUFFERED_SPANS = 256
const OTLP_TIMEOUT_MS = 5000

/** #58: Opt-in local-first OTLP/HTTP JSON exporter (supports plain http:// LAN/VPN collectors). */
export class LocalOtlpExporter {
  private config: OtlpExportConfig
  private readonly buffer: OtlpSpan[] = []

  constructor(initial?: Partial<OtlpExportConfig>) {
    const envEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()
    this.config = {
      enabled: initial?.enabled ?? Boolean(envEndpoint),
      endpointUrl: initial?.endpointUrl ?? envEndpoint ?? '',
      source: initial?.source ?? (envEndpoint ? 'env' : 'settings'),
      includeTokenUsage: initial?.includeTokenUsage ?? true,
      includeToolLatencies: initial?.includeToolLatencies ?? true,
      includePluginErrors: initial?.includePluginErrors ?? true,
    }
  }

  getConfig(): OtlpExportConfig {
    return { ...this.config }
  }

  setConfig(next: OtlpExportConfig): OtlpExportConfig {
    if (next.endpointUrl && !/^https?:\/\//i.test(next.endpointUrl)) {
      throw new Error('OTLP endpoint URL must use http:// or https://.')
    }
    this.config = { ...next }
    return this.getConfig()
  }

  recordSpan(
    span: Omit<OtlpSpan, 'traceId' | 'spanId' | 'timestampIso'> & {
      traceId?: string
      spanId?: string
      timestampIso?: string
    },
    knownSecrets: readonly string[] = [],
  ): OtlpSpan {
    const scrub = (text?: string) =>
      text && knownSecrets.length ? scrubSecretsFromText(text, knownSecrets) : text
    const entry: OtlpSpan = {
      traceId: span.traceId ?? randomBytes(16).toString('hex'),
      spanId: span.spanId ?? randomBytes(8).toString('hex'),
      name: scrub(span.name) ?? span.name,
      ...(span.canonicalModel ? { canonicalModel: span.canonicalModel } : {}),
      durationMs: Math.max(0, Math.round(span.durationMs)),
      ...(span.costUsd !== undefined ? { costUsd: span.costUsd } : {}),
      ...(span.contextWindowSize !== undefined
        ? { contextWindowSize: span.contextWindowSize }
        : {}),
      ...(span.error ? { error: scrub(span.error) } : {}),
      timestampIso: span.timestampIso ?? new Date().toISOString(),
    }
    this.buffer.push(entry)
    if (this.buffer.length > MAX_BUFFERED_SPANS) {
      this.buffer.splice(0, this.buffer.length - MAX_BUFFERED_SPANS)
    }
    return entry
  }

  peekSpans(): OtlpSpan[] {
    return [...this.buffer]
  }

  /** Flush buffered spans to the configured local/LAN/VPN HTTP(S) OTLP collector. */
  async flush(): Promise<{ sent: number; skippedReason?: string; status?: number }> {
    if (!this.config.enabled) return { sent: 0, skippedReason: 'disabled' }
    if (!this.config.endpointUrl) return { sent: 0, skippedReason: 'no_endpoint' }
    if (this.buffer.length === 0) return { sent: 0, skippedReason: 'empty' }

    const batch = this.buffer.splice(0, this.buffer.length)
    const target = this.config.endpointUrl.endsWith('/v1/traces')
      ? this.config.endpointUrl
      : `${this.config.endpointUrl.replace(/\/+$/, '')}/v1/traces`
    const payload = {
      resourceSpans: [
        {
          resource: {
            attributes: [{ key: 'service.name', value: { stringValue: 'dovo-studio-runtime' } }],
          },
          scopeSpans: [
            {
              scope: { name: 'dovo.runtime' },
              spans: batch.map((s) => ({
                traceId: s.traceId,
                spanId: s.spanId,
                name: s.name,
                attributes: [
                  ...(s.canonicalModel
                    ? [{ key: 'gen_ai.canonical_model', value: { stringValue: s.canonicalModel } }]
                    : []),
                  ...(s.costUsd !== undefined
                    ? [{ key: 'gen_ai.cost_usd', value: { doubleValue: s.costUsd } }]
                    : []),
                  ...(s.contextWindowSize !== undefined
                    ? [
                        {
                          key: 'gen_ai.context_window_size',
                          value: { intValue: s.contextWindowSize },
                        },
                      ]
                    : []),
                  ...(s.error ? [{ key: 'error.message', value: { stringValue: s.error } }] : []),
                ],
                durationMs: s.durationMs,
                timestampIso: s.timestampIso,
              })),
            },
          ],
        },
      ],
    }

    let res: Response
    try {
      res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(OTLP_TIMEOUT_MS),
      })
    } catch (error) {
      const room = Math.max(0, MAX_BUFFERED_SPANS - this.buffer.length)
      if (room > 0) this.buffer.unshift(...batch.slice(0, room))
      throw error
    }
    void res.body?.cancel().catch(() => {})
    if (!res.ok) {
      const room = Math.max(0, MAX_BUFFERED_SPANS - this.buffer.length)
      if (room > 0) this.buffer.unshift(...batch.slice(0, room))
      return { sent: 0, status: res.status, skippedReason: `http_${res.status}` }
    }
    return { sent: batch.length, status: res.status }
  }
}
