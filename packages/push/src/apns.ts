import { connect, type ClientHttp2Session } from 'node:http2'
import { readFile } from 'node:fs/promises'
import { importPKCS8, SignJWT } from 'jose'

export type ApnsConfig = {
  keyPath: string
  keyId: string
  teamId: string
  bundleId: string
  production: boolean
}
export function apnsConfig(
  env = process.env,
  environment?: 'sandbox' | 'production',
): ApnsConfig | undefined {
  const prefix = environment ? `DOVO_APNS_${environment.toUpperCase()}` : 'DOVO_APNS'
  const scoped = !!environment && !!(env[`${prefix}_KEY_PATH`] || env[`${prefix}_KEY_ID`])
  const keyPath = scoped ? env[`${prefix}_KEY_PATH`] : env.DOVO_APNS_KEY_PATH
  const keyId = scoped ? env[`${prefix}_KEY_ID`] : env.DOVO_APNS_KEY_ID
  if (!keyPath || !keyId || !env.DOVO_APNS_TEAM_ID) return undefined
  return {
    keyPath,
    keyId,
    teamId: env.DOVO_APNS_TEAM_ID,
    bundleId: env.DOVO_APNS_BUNDLE_ID || 'com.dovo.studio',
    production: (environment ?? env.DOVO_APNS_ENVIRONMENT) === 'production',
  }
}

const SESSION_IDLE_MS = 120_000
const STREAM_TIMEOUT_MS = 10_000

export class Apns {
  private jwt?: { value: string; expires: number }
  private signing?: Promise<{ value: string; expires: number }>
  private signingKey?: Promise<Awaited<ReturnType<typeof importPKCS8>>>
  private session?: ClientHttp2Session
  private idleTimer?: ReturnType<typeof setTimeout>
  private activeStreams = 0
  private closed = false

  constructor(readonly config: ApnsConfig) {}

  close() {
    this.closed = true
    this.clearIdleTimer()
    const current = this.session
    this.session = undefined
    if (current && !current.destroyed) current.destroy()
  }

  async send(
    token: string,
    payload: object,
    options: { type?: 'alert' | 'liveactivity'; id?: string; priority?: 5 | 10 } = {},
  ): Promise<number> {
    return (await this.deliver(token, payload, options)).status
  }
  sendAlert(token: string, payload: object, id: string) {
    return this.deliver(token, payload, { type: 'alert', id })
  }
  sendLiveActivity(token: string, payload: object, id: string, priority: 5 | 10 = 5) {
    return this.deliver(token, payload, { type: 'liveactivity', id, priority })
  }

  private clearIdleTimer() {
    if (!this.idleTimer) return
    clearTimeout(this.idleTimer)
    this.idleTimer = undefined
  }

  private scheduleIdleClose() {
    this.clearIdleTimer()
    if (this.activeStreams > 0 || !this.session || this.session.destroyed) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined
      if (this.activeStreams === 0 && this.session && !this.session.destroyed) {
        const stale = this.session
        this.session = undefined
        stale.close()
      }
    }, SESSION_IDLE_MS)
    this.idleTimer.unref()
  }

  private getSession(): ClientHttp2Session {
    this.closed = false
    if (this.session && !this.session.closed && !this.session.destroyed) {
      this.clearIdleTimer()
      return this.session
    }
    const client = connect(
      this.config.production ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com',
    )
    this.session = client
    const evict = () => {
      if (this.session === client) {
        this.session = undefined
        this.clearIdleTimer()
      }
    }
    client.once('error', () => {
      evict()
      if (!client.destroyed) client.destroy()
    })
    client.once('goaway', () => {
      evict()
    })
    client.once('close', () => {
      evict()
    })
    return client
  }

  private async deliver(
    token: string,
    payload: object,
    options: { type?: 'alert' | 'liveactivity'; id?: string; priority?: 5 | 10 } = {},
  ): Promise<{ status: number; reason?: string }> {
    if (!this.jwt || this.jwt.expires < Date.now()) {
      const pending = (this.signing ??= (async () => {
        const keyPromise = (this.signingKey ??= readFile(this.config.keyPath, 'utf8')
          .then((pem) => importPKCS8(pem, 'ES256'))
          .catch((error) => {
            if (this.signingKey === keyPromise) this.signingKey = undefined
            throw error
          }))
        const key = await keyPromise
        const value = await new SignJWT({})
          .setProtectedHeader({ alg: 'ES256', kid: this.config.keyId })
          .setIssuer(this.config.teamId)
          .setIssuedAt()
          .sign(key)
        return { value, expires: Date.now() + 45 * 60_000 }
      })())
      try {
        this.jwt = await pending
      } finally {
        if (this.signing === pending) this.signing = undefined
      }
    }
    const authorization = this.jwt.value
    const client = this.getSession()
    return new Promise((resolve, reject) => {
      let reason: string | undefined
      const chunks: Buffer[] = []
      let received = 0
      let settled = false
      this.activeStreams++
      const onSessionError = (error: Error) => finish(error)
      const onSessionGoaway = () => finish(new Error('APNs closed the connection'))
      const onSessionClose = () =>
        finish(new Error('APNs connection closed before response completed'))
      const cleanupSessionListeners = () => {
        client.off('error', onSessionError)
        client.off('goaway', onSessionGoaway)
        client.off('close', onSessionClose)
      }
      const finish = (error?: Error, status = 0) => {
        if (settled) return
        settled = true
        cleanupSessionListeners()
        this.activeStreams = Math.max(0, this.activeStreams - 1)
        if (this.closed && this.activeStreams === 0 && !client.destroyed) client.destroy()
        else this.scheduleIdleClose()
        if (error) reject(error)
        else resolve({ status, reason })
      }
      client.once('error', onSessionError)
      client.once('goaway', onSessionGoaway)
      client.once('close', onSessionClose)
      const request = client.request({
        ':method': 'POST',
        ':path': `/3/device/${token}`,
        authorization: `bearer ${authorization}`,
        'apns-topic':
          options.type === 'alert'
            ? this.config.bundleId
            : `${this.config.bundleId}.push-type.liveactivity`,
        'apns-push-type': options.type ?? 'liveactivity',
        ...(options.id ? { 'apns-collapse-id': options.id } : {}),
        'apns-priority': String(options.priority ?? (options.type === 'alert' ? 10 : 5)),
        'apns-expiration':
          options.type === 'alert' ? String(Math.floor(Date.now() / 1000) + 3600) : '0',
        'content-type': 'application/json',
      })
      request.setTimeout(STREAM_TIMEOUT_MS, () => {
        request.close()
        finish(new Error('APNs connection timed out'))
      })
      let status = 0
      request.on('response', (headers) => {
        status = Number(headers[':status'])
      })
      // Do not log response bodies or device tokens.
      request.on('data', (chunk: Buffer) => {
        received += chunk.length
        if (received <= 4096) chunks.push(chunk)
      })
      request.once('error', (error) => finish(error))
      request.once('aborted', () => finish(new Error('APNs stream aborted')))
      request.once('end', () => {
        if (!status) {
          finish(new Error('APNs stream ended without a response'))
          return
        }
        if (chunks.length && received <= 4096) {
          try {
            const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            if (
              data &&
              typeof data === 'object' &&
              'reason' in data &&
              typeof data.reason === 'string'
            )
              reason = data.reason
          } catch {
            /* An invalid error body leaves the status authoritative. */
          }
        }
        finish(undefined, status)
      })
      request.once('close', () => {
        if (!settled) finish(new Error('APNs stream closed before response completed'))
      })
      request.end(JSON.stringify(payload))
    })
  }
}
