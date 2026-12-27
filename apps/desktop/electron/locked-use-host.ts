import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Schema } from 'effect'
import { decodeResult, lockedUseChallengeSchema, mutableStruct } from '@dovo/protocol'

/** A signed challenge is about 1 KB. Anything much larger is not a locked-use request. */
const MAX_BODY_BYTES = 16 * 1024
/** The runtime polls every second while a grant is active. Silence means it is gone. */
const RUNTIME_LEASE_MS = 10_000
const RELOCK_TIMEOUT_MS = 30_000

const factsSchema = mutableStruct({
  pluginInstalled: Schema.Boolean,
  brokerRunning: Schema.Boolean,
  inputMonitoringGranted: Schema.Boolean,
  accessibilityGranted: Schema.Boolean,
  screenLockImmediate: Schema.Boolean,
  version: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
})
type Facts = typeof factsSchema.Type

const eventSchema = mutableStruct({
  state: Schema.Literals(['prepared', 'active', 'relocking', 'ended', 'failed']),
  expiresAt: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
})
type GuardEvent = typeof eventSchema.Type

const enrollSchema = mutableStruct({
  runtimeId: Schema.String,
  deviceId: Schema.String,
  deviceName: Schema.String,
  publicKey: Schema.String,
})
const unenrollSchema = mutableStruct({ deviceId: Schema.String })
const prepareSchema = mutableStruct({
  grantId: Schema.String,
  deviceId: Schema.String,
  challenge: lockedUseChallengeSchema,
  signature: Schema.String,
})
const activateSchema = mutableStruct({ grantId: Schema.String })
const revokeSchema = mutableStruct({
  grantId: Schema.optional(Schema.String),
  reason: Schema.String,
})

export type LockedUseGrantSnapshot = {
  state: 'none' | 'preparing' | 'prepared' | 'active' | 'relocking' | 'failed'
  grantId: string | null
  expiresAt: string | null
  message: string | null
}
export type LockedUseHostSnapshot = Facts & { supported: boolean; grant: LockedUseGrantSnapshot }

/** One running `dovo-locked-use-guard session`. Closing it makes the guard lock the Mac. */
export type GuardSession = {
  send(message: unknown): void
  close(): void
  onLine(listener: (line: string) => void): void
  exited: Promise<string>
}
export type LockedUseNative = {
  available(): boolean
  guard(command: 'status' | 'enroll' | 'unenroll', input?: unknown): Promise<string>
  startSession(): GuardSession
  runAsAdministrator(script: 'install' | 'uninstall'): Promise<void>
}

export type LockedUseHost = {
  /** Resolves with undefined when the path is not a locked-use route. */
  handle(
    method: string,
    path: string,
    body: AsyncIterable<unknown>,
  ): Promise<LockedUseHostSnapshot | undefined>
  dispose(): Promise<void>
}

function run(file: string, args: string[], { input = '', timeout = 15_000 } = {}) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      file,
      args,
      { timeout, maxBuffer: 256 * 1024 },
      (error, stdout, stderr) =>
        error ? reject(new Error(stderr.trim() || error.message)) : resolve(stdout),
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

export function nativeLockedUse(directory: string): LockedUseNative {
  const guard = join(directory, 'dovo-locked-use-guard')
  return {
    available: () => existsSync(guard),
    guard: (command, input) =>
      run(guard, [command], {
        input: input === undefined ? '' : JSON.stringify(input),
        // Enrollment waits for Touch ID or the Mac password.
        timeout: command === 'enroll' ? 110_000 : 10_000,
      }),
    startSession() {
      const child = spawn(guard, ['session'], { stdio: ['pipe', 'pipe', 'pipe'] })
      let stderr = ''
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + String(chunk)).slice(-500)
      })
      child.stdin.on('error', () => {})
      const lines = createInterface({ input: child.stdout })
      return {
        send: (message) => child.stdin.write(`${JSON.stringify(message)}\n`),
        close: () => child.stdin.end(),
        onLine: (listener) => lines.on('line', listener),
        exited: new Promise((resolve) => {
          child.once('error', (error) => resolve(error.message))
          child.once('close', () => resolve(stderr.trim() || 'The privacy guard stopped.'))
        }),
      }
    },
    async runAsAdministrator(script) {
      // The path travels as an argument, so its characters never become script source.
      await run(
        '/usr/bin/osascript',
        [
          '-e',
          'on run argv',
          '-e',
          `do shell script "/bin/bash " & quoted form of (item 1 of argv) with prompt "Dovo Studio wants to ${script} locked computer use." with administrator privileges`,
          '-e',
          'end run',
          join(directory, `${script}-locked-use.sh`),
        ],
        { timeout: 280_000 },
      )
    },
  }
}

const noGrant: LockedUseGrantSnapshot = {
  state: 'none',
  grantId: null,
  expiresAt: null,
  message: null,
}
const noFacts: Facts = {
  pluginInstalled: false,
  brokerRunning: false,
  inputMonitoringGranted: false,
  accessibilityGranted: false,
  screenLockImmediate: false,
  version: null,
  error: null,
}

async function readBody(body: AsyncIterable<unknown>): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of body) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += bytes.length
    if (size > MAX_BODY_BYTES) throw new Error('The locked-use request is too large.')
    chunks.push(bytes)
  }
  return size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
}

function parse<A>(schema: Schema.Codec<A, unknown>, value: unknown): A {
  const result = decodeResult(schema, value)
  if (!result.success) throw new Error('The locked-use request is not valid.')
  return result.data
}

export function createLockedUseHost(options: {
  directory: string
  native?: LockedUseNative
  leaseMs?: number
  relockTimeoutMs?: number
}): LockedUseHost {
  const native = options.native ?? nativeLockedUse(options.directory)
  const leaseMs = options.leaseMs ?? RUNTIME_LEASE_MS
  const relockTimeoutMs = options.relockTimeoutMs ?? RELOCK_TIMEOUT_MS
  let facts = noFacts
  let grant = noGrant
  let session: GuardSession | null = null
  let listeners: (() => void)[] = []
  let lease: NodeJS.Timeout | undefined
  let disposed = false

  const update = (next: LockedUseGrantSnapshot) => {
    grant = next
    for (const listener of listeners) listener()
  }
  /** Waits for a grant change. The guard reports every step, including its own failure. */
  const until = (done: () => boolean, timeoutMs: number) =>
    new Promise<void>((resolve, reject) => {
      const finish = (settle: () => void) => {
        clearTimeout(timer)
        listeners = listeners.filter((entry) => entry !== check)
        settle()
      }
      const check = () => {
        if (done()) finish(resolve)
      }
      const timer = setTimeout(
        () => finish(() => reject(new Error('The Mac did not answer in time.'))),
        timeoutMs,
      )
      listeners = [...listeners, check]
      check()
    })
  const renewLease = () => {
    clearTimeout(lease)
    if (grant.state === 'active')
      lease = setTimeout(() => endSession('The Dovo runtime stopped responding.'), leaseMs)
  }

  function endSession(reason: string) {
    clearTimeout(lease)
    if (!session) return
    if (grant.state !== 'relocking') update({ ...grant, state: 'relocking', message: reason })
    session.send({ action: 'revoke', reason })
    session.close()
  }

  const readFacts = async () => {
    // The guard already holds the Mac during a session, so do not start a second one to ask.
    if (session) return
    if (!native.available()) {
      facts = { ...noFacts, error: 'This Dovo Studio build does not include locked use.' }
      return
    }
    try {
      facts = parse(factsSchema, JSON.parse(await native.guard('status')))
    } catch (error) {
      facts = { ...noFacts, error: error instanceof Error ? error.message : String(error) }
    }
  }
  const snapshot = async (): Promise<LockedUseHostSnapshot> => {
    await readFacts()
    return { supported: native.available(), ...facts, grant }
  }

  const accept = (event: GuardEvent, grantId: string) => {
    // A guard that already started locking cannot become usable again.
    if (grant.state === 'relocking' && (event.state === 'prepared' || event.state === 'active'))
      return
    if (event.state === 'ended') {
      // The Mac is locked. The guard process may still need a moment to exit.
      session = null
      clearTimeout(lease)
      return update(noGrant)
    }
    const { expiresAt = grant.expiresAt, message = null } = event
    update({ state: event.state, grantId, expiresAt, message })
    if (event.state === 'active') renewLease()
  }

  const prepare = async (body: typeof prepareSchema.Type) => {
    if (disposed || session) throw new Error('Another task is using this locked Mac.')
    const current = native.startSession()
    session = current
    update({ state: 'preparing', grantId: body.grantId, expiresAt: null, message: null })
    current.onLine((line) => {
      if (session !== current) return
      try {
        accept(parse(eventSchema, JSON.parse(line)), body.grantId)
      } catch {
        endSession('The privacy guard sent an unknown message.')
      }
    })
    void current.exited.then((reason) => {
      if (session !== current) return
      session = null
      clearTimeout(lease)
      // Only `ended` proves that the Mac locked. The root broker locks it after a guard crash.
      update({ ...grant, state: 'failed', message: grant.message ?? reason })
    })
    current.send({ action: 'prepare', ...body })
    await step('prepared', 25_000)
  }

  const step = async (expected: 'prepared' | 'active', timeoutMs: number) => {
    const waiting = expected === 'prepared' ? 'preparing' : 'prepared'
    try {
      await until(() => grant.state !== waiting, timeoutMs)
    } catch (error) {
      endSession('The Mac did not answer in time.')
      throw error
    }
    if (grant.state !== expected) throw new Error(grant.message ?? 'The unlock was canceled.')
  }

  const relock = async (reason: string) => {
    if (!session) return
    endSession(reason)
    await until(() => session === null, relockTimeoutMs)
  }

  return {
    async handle(method, path, request) {
      const action = path.slice('/locked-use/'.length)
      if (method === 'GET' && action === 'status') {
        renewLease()
        return snapshot()
      }
      if (method !== 'POST') return undefined
      switch (action) {
        case 'install':
          if (session) throw new Error('End the locked session first.')
          await native.runAsAdministrator('install')
          break
        case 'uninstall':
          await relock('Locked use is being removed.')
          await native.runAsAdministrator('uninstall')
          break
        case 'enroll': {
          const body = parse(enrollSchema, await readBody(request))
          if (session) throw new Error('Unlock this Mac yourself before you enroll a device.')
          await native.guard('enroll', body)
          break
        }
        case 'unenroll':
          await native.guard('unenroll', parse(unenrollSchema, await readBody(request)))
          break
        case 'prepare':
          await prepare(parse(prepareSchema, await readBody(request)))
          break
        case 'activate': {
          const { grantId } = parse(activateSchema, await readBody(request))
          if (!session || grant.grantId !== grantId || grant.state !== 'prepared')
            throw new Error('This approval is no longer waiting for an unlock.')
          session.send({ action: 'activate' })
          await step('active', 40_000)
          break
        }
        case 'revoke': {
          const { grantId, reason } = parse(revokeSchema, await readBody(request))
          if (!grantId || grant.grantId === grantId) await relock(reason)
          break
        }
        default:
          return undefined
      }
      return snapshot()
    },
    async dispose() {
      disposed = true
      await relock('Dovo Studio is closing.').catch(() => {})
    },
  }
}
