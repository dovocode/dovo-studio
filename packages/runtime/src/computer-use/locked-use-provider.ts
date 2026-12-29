import {
  generateKeyPairSync,
  sign,
  createHash,
  createPublicKey,
  randomBytes,
  randomUUID,
  verify,
} from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Schema } from 'effect'
import {
  decode,
  decodeResult,
  lockedUseCanonicalPayload,
  lockedUseChallengeSchema,
  mutableStruct,
  type CuaLockedUseStatus,
  type DesktopReadiness,
  type LockedUseApproveRequest,
  type LockedUseChallenge,
  type LockedUseDenyRequest,
  type LockedUseEnrolledDevice,
  type LockedUseEnrollRequest,
  type LockedUseGrantStatus,
  type LockedUseRevokeRequest,
} from '@dovo/protocol'
import { errorMessage, HttpError } from '../errors.js'
import { desktopReadiness } from './desktop-lock.js'

export const LOCKED_USE_RULE = 'com.dovo.studio.locked-use'
const LOGIN_WINDOW_RULE = 'use-login-window-ui'
const CHALLENGE_TTL_MS = 2 * 60_000
const MAX_GRANT_TTL_MS = 5 * 60_000
const POLL_MS = 1000

export type AuthorizationRule = Readonly<Record<string, unknown>>
/** Keys macOS writes on a stock rule list. Any other key means someone else manages the rule. */
const stockRuleKeys = new Set([
  'class',
  'comment',
  'created',
  'identifier',
  'k-of-n',
  'modified',
  'rule',
  'shared',
  'tries',
  'version',
])

function ruleNames(rule: AuthorizationRule): string[] {
  const names = typeof rule.rule === 'string' ? [rule.rule] : rule.rule
  if (
    rule.class !== 'rule' ||
    !Array.isArray(names) ||
    !names.length ||
    !names.every((name): name is string => typeof name === 'string')
  )
    throw new Error('The macOS screen unlock rule is not a rule list, so Dovo left it unchanged.')
  return names
}

/**
 * Puts Dovo's rule before the normal login window. `k-of-n: 1` makes any listed entry sufficient,
 * so a denial from Dovo falls through to peer unlock rules or Touch ID, Apple Watch and the
 * password. Refuses rules that require multiple approvals, add unknown keys, or omit the login
 * window fallback at the end.
 */
export function mergeAuthorizationRule(
  currentRule: AuthorizationRule,
  entryName: string,
): AuthorizationRule {
  const names = ruleNames(currentRule)
  const others = names.filter((name) => name !== entryName)
  const unknownKey = Object.keys(currentRule).find((key) => !stockRuleKeys.has(key))
  if (unknownKey || others.at(-1) !== LOGIN_WINDOW_RULE)
    throw new Error(
      'Another product or a management profile changed the macOS screen unlock rule, so Dovo left it unchanged.',
    )
  const required = currentRule['k-of-n']
  if (required !== undefined && required !== 1)
    throw new Error(
      'The macOS screen unlock rule needs several approvals, so Dovo left it unchanged.',
    )
  // Without k-of-n every entry is required. Adding it is safe only for a single entry or an
  // existing k-of-n: 1 list ending in use-login-window-ui.
  if (names.length > 1 && required !== 1)
    throw new Error(
      'The macOS screen unlock rule needs several approvals, so Dovo left it unchanged.',
    )
  const rule =
    names.includes(entryName) && names.at(-1) === LOGIN_WINDOW_RULE
      ? [...new Set(names)]
      : [entryName, ...others]
  return { ...currentRule, rule, 'k-of-n': 1, tries: 1 }
}

/** Removes only Dovo's entry. Entries another product added later keep their order and settings. */
export function removeAuthorizationRule(
  currentRule: AuthorizationRule,
  entryName: string,
): AuthorizationRule {
  const names = ruleNames(currentRule)
  if (!names.includes(entryName)) return currentRule
  const rule = names.filter((name) => name !== entryName)
  if (!rule.length)
    throw new Error('Removing Dovo would leave macOS without a way to unlock the screen.')
  if (rule.length > 1) return { ...currentRule, rule }
  const { 'k-of-n': _required, tries: _tries, ...stock } = currentRule
  return { ...stock, rule }
}

const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex')

function strictBase64(value: string) {
  const bytes = Buffer.from(value, 'base64')
  return bytes.toString('base64').replace(/=+$/, '') === value.replace(/=+$/, '') ? bytes : null
}

/** Accepts a raw 32-byte key or its SPKI form, both in base64, and returns SPKI base64. */
export function normalizeEd25519PublicKey(value: string): string {
  const bytes = strictBase64(value)
  const spki = bytes?.length === 32 ? Buffer.concat([spkiPrefix, bytes]) : bytes
  if (spki?.length !== 44 || !spki.subarray(0, spkiPrefix.length).equals(spkiPrefix))
    throw new HttpError(400, 'Send an Ed25519 public key as base64.')
  return spki.toString('base64')
}

export function verifyLockedUseSignature(
  challenge: LockedUseChallenge,
  publicKey: string,
  signature: string,
): boolean {
  const bytes = strictBase64(signature)
  if (bytes?.length !== 64) return false
  const key = createPublicKey({
    key: Buffer.from(publicKey, 'base64'),
    format: 'der',
    type: 'spki',
  })
  return verify(null, Buffer.from(lockedUseCanonicalPayload(challenge)), key, bytes)
}

export const lockedUseHostSnapshotSchema = mutableStruct({
  supported: Schema.Boolean,
  pluginInstalled: Schema.Boolean,
  brokerRunning: Schema.Boolean,
  inputMonitoringGranted: Schema.Boolean,
  accessibilityGranted: Schema.Boolean,
  screenLockImmediate: Schema.Boolean,
  version: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  grant: mutableStruct({
    state: Schema.Literals(['none', 'preparing', 'prepared', 'active', 'relocking', 'failed']),
    grantId: Schema.NullOr(Schema.String),
    expiresAt: Schema.NullOr(Schema.String),
    message: Schema.NullOr(Schema.String),
  }),
})
export type LockedUseHostSnapshot = typeof lockedUseHostSnapshotSchema.Type

export type LockedUseHostRequest =
  | { action: 'status' | 'install' | 'uninstall' }
  | {
      action: 'enroll'
      body: { runtimeId: string; deviceId: string; deviceName: string; publicKey: string }
    }
  | { action: 'unenroll'; body: { deviceId: string } }
  | {
      action: 'prepare'
      body: { grantId: string; deviceId: string; challenge: LockedUseChallenge; signature: string }
    }
  | { action: 'activate'; body: { grantId: string } }
  | { action: 'revoke'; body: { grantId?: string; reason: string } }

/** Resolves with null when no Dovo desktop app on this computer offers locked use. */
export type LockedUseHostTransport = (request: LockedUseHostRequest) => Promise<unknown>

const discoverySchema = mutableStruct({ url: Schema.String, token: Schema.String })

function isLoopback(url: string) {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(hostname)
  } catch {
    return false
  }
}

async function discoverHost() {
  const { DOVO_CUA_HOST_URL: url, DOVO_CUA_HOST_TOKEN: token } = process.env
  if (url && token && isLoopback(url)) return { url, token }
  const database = process.env.DOVO_DATABASE_PATH
  const file =
    process.env.DOVO_CUA_HOST_FILE ||
    (database && database !== ':memory:' ? join(dirname(resolve(database)), 'cua-host.json') : '')
  if (!file) return null
  try {
    const found = decodeResult(discoverySchema, JSON.parse(await readFile(file, 'utf8')))
    return found.success && isLoopback(found.data.url) ? found.data : null
  } catch {
    return null
  }
}

/** Install and enrollment wait for a person at the Mac. Other calls must answer quickly. */
const hostTimeouts: Record<LockedUseHostRequest['action'], number> = {
  status: 5000,
  install: 300_000,
  uninstall: 300_000,
  enroll: 120_000,
  unenroll: 15_000,
  prepare: 30_000,
  activate: 45_000,
  revoke: 45_000,
}

export const loopbackLockedUseTransport: LockedUseHostTransport = async (request) => {
  const host = await discoverHost()
  if (!host) return null
  const response = await fetch(`${host.url}/locked-use/${request.action}`, {
    method: request.action === 'status' ? 'GET' : 'POST',
    redirect: 'error',
    headers: { authorization: `Bearer ${host.token}`, 'content-type': 'application/json' },
    ...('body' in request ? { body: JSON.stringify(request.body) } : {}),
    signal: AbortSignal.timeout(hostTimeouts[request.action]),
  })
  if (response.status === 404) return null
  const value: unknown = await response.json().catch(() => null)
  if (response.ok) return value
  const message = value && typeof value === 'object' && 'error' in value ? value.error : null
  throw new HttpError(
    response.status === 409 ? 409 : 502,
    typeof message === 'string' ? message : `The Dovo desktop app failed (${response.status}).`,
  )
}

const hostMissing = 'Open the Dovo Studio desktop app to use this Mac locked.'
class HostMissingError extends HttpError {}

type Grant = {
  grantId: string
  taskId: string
  turnId: string
  scope: LockedUseChallenge['scope']
  deviceId: string
  expiresAt: number
  state: 'preparing' | 'active' | 'relocking'
  ending?: Promise<void>
}

export type LockedUseProviderOptions = {
  runtimeId: string
  loadDevices: () => readonly LockedUseEnrolledDevice[]
  saveDevices: (devices: LockedUseEnrolledDevice[]) => void | Promise<void>
  enabled?: boolean
  platform?: NodeJS.Platform
  readiness?: () => Promise<DesktopReadiness>
  transport?: LockedUseHostTransport
  now?: () => number
  audit?: (action: string, actor: string, detail: string) => void
  onChange?: () => void
}

/**
 * Device-signed macOS unlocks. Each unlock needs a paired device to sign one new challenge with a
 * key that was enrolled at the unlocked Mac. The root broker repeats every check made here.
 */
export class LockedUseProvider {
  private readonly platform: NodeJS.Platform
  private readonly readiness: () => Promise<DesktopReadiness>
  private readonly transport: LockedUseHostTransport
  private readonly now: () => number
  private readonly changed: () => void
  private readonly challenges = new Map<string, LockedUseChallenge>()
  private devices: LockedUseEnrolledDevice[]
  private enabled: boolean
  private disposed = false
  private grant: Grant | null = null
  private failure: string | null = null
  private host: LockedUseHostSnapshot | null = null
  private hostError: string | null = null
  private deadline: NodeJS.Timeout | undefined
  private poll: NodeJS.Timeout | undefined

  constructor(private readonly options: LockedUseProviderOptions) {
    this.platform = options.platform ?? process.platform
    this.readiness = options.readiness ?? (() => desktopReadiness())
    this.transport = options.transport ?? loopbackLockedUseTransport
    this.now = options.now ?? Date.now
    this.changed = options.onChange ?? (() => {})
    this.enabled = options.enabled ?? false
    this.devices = [...options.loadDevices()]
  }

  async setEnabled(enabled: boolean): Promise<void> {
    this.enabled = enabled
    if (!enabled) await this.revoke({ reason: 'Locked use was turned off.' })
    this.changed()
  }

  async install(): Promise<CuaLockedUseStatus> {
    this.requireMac()
    await this.requirePersonAtDesktop('install the locked-use plug-in')
    await this.call({ action: 'install' })
    return this.status()
  }

  async uninstall(): Promise<CuaLockedUseStatus> {
    this.requireMac()
    await this.revoke({ reason: 'The locked-use plug-in is being removed.' })
    await this.call({ action: 'uninstall' })
    await this.saveDevices([])
    return this.status()
  }

  /** `deviceId` must come from the paired device's authenticated session, never from its request. */
  async enroll(
    deviceId: string,
    request: LockedUseEnrollRequest,
  ): Promise<LockedUseEnrolledDevice> {
    this.requireMac()
    const publicKey = normalizeEd25519PublicKey(request.publicKey)
    await this.requirePersonAtDesktop('enroll a device')
    const device: LockedUseEnrolledDevice = {
      deviceId,
      deviceName: request.deviceName?.trim() || 'Paired device',
      algorithm: 'ed25519',
      publicKey,
      keyFingerprint: `SHA256:${createHash('sha256')
        .update(Buffer.from(publicKey, 'base64'))
        .digest('base64url')}`,
      enrolledAt: new Date(this.now()).toISOString(),
    }
    // The broker stores the key first, after a person confirms it at the Mac.
    await this.call({
      action: 'enroll',
      body: {
        runtimeId: this.options.runtimeId,
        deviceId,
        deviceName: device.deviceName,
        publicKey,
      },
    })
    await this.saveDevices([...this.devices.filter((entry) => entry.deviceId !== deviceId), device])
    return device
  }

  async unenroll(deviceId: string): Promise<void> {
    await this.saveDevices(this.devices.filter((entry) => entry.deviceId !== deviceId))
    if (this.grant?.deviceId === deviceId)
      await this.revoke({
        grantId: this.grant.grantId,
        reason: 'The approving device was removed.',
      })
    if (this.platform === 'darwin') await this.call({ action: 'unenroll', body: { deviceId } })
  }

  async createChallenge(
    input: Pick<LockedUseChallenge, 'taskId' | 'turnId' | 'purpose' | 'scope'>,
  ): Promise<LockedUseChallenge> {
    // The signed payload separates fields with newlines, so no field may contain one.
    const ids = [this.options.runtimeId, input.taskId, input.turnId]
    if (ids.some((id) => !/^[\x21-\x7e]{1,120}$/.test(id)))
      throw new HttpError(400, 'The computer, task or turn ID cannot be signed.')
    const status = await this.status()
    if (!status.enabled || status.state !== 'ready')
      throw new HttpError(409, status.error ?? 'Locked computer use is not ready on this Mac.')
    if ((await this.readiness()).state !== 'locked')
      throw new HttpError(409, 'This Mac is not locked, so no unlock approval is needed.')
    if (!this.enabled || this.disposed) throw new HttpError(409, 'Locked computer use is off.')
    if (this.grant) throw new HttpError(409, 'Another task is using this locked Mac.')

    const pending = this.listPendingChallenges().filter((entry) => entry.taskId === input.taskId)
    const same = pending.find(
      (entry) => entry.turnId === input.turnId && entry.scope === input.scope,
    )
    if (same) return same
    // A task waits for one approval at a time. A newer turn or scope replaces the older request.
    for (const entry of pending) this.challenges.delete(entry.challengeId)
    const now = this.now()
    const challenge = decode(lockedUseChallengeSchema, {
      challengeId: randomUUID(),
      nonce: randomBytes(32).toString('base64url'),
      runtimeId: this.options.runtimeId,
      taskId: input.taskId,
      turnId: input.turnId,
      purpose: input.purpose.slice(0, 300),
      scope: input.scope,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + CHALLENGE_TTL_MS).toISOString(),
    })
    this.challenges.set(challenge.challengeId, challenge)
    this.changed()
    return challenge
  }

  /** Resolves once the Mac is unlocked behind its privacy screen. */
  async approve(deviceId: string, request: LockedUseApproveRequest): Promise<LockedUseGrantStatus> {
    const challenge = this.pendingChallenge(request.challengeId)
    if (!this.enabled || this.disposed) throw new HttpError(409, 'Locked computer use is off.')
    const device = this.devices.find((entry) => entry.deviceId === deviceId)
    if (!device) throw new HttpError(403, 'This device is not enrolled for locked computer use.')
    if (this.grant) throw new HttpError(409, 'Another task is using this locked Mac.')
    if (!verifyLockedUseSignature(challenge, device.publicKey, request.signature))
      throw new HttpError(403, 'The signature does not match this request and device.')
    // Spend the challenge before the first await, so two copies of one approval cannot both pass.
    this.challenges.delete(challenge.challengeId)
    const grant: Grant = {
      grantId: randomUUID(),
      taskId: challenge.taskId,
      turnId: challenge.turnId,
      scope: challenge.scope,
      deviceId,
      expiresAt: this.now() + MAX_GRANT_TTL_MS,
      state: 'preparing',
    }
    this.grant = grant
    this.failure = null
    this.deadline = setTimeout(
      () => void this.revoke({ grantId: grant.grantId, reason: 'The approval expired.' }),
      MAX_GRANT_TTL_MS,
    )
    this.changed()
    const { grantId } = grant
    try {
      await this.grantStep(grant, 'prepared', {
        action: 'prepare',
        body: { grantId, deviceId, challenge, signature: request.signature },
      })
      const active = await this.grantStep(grant, 'active', {
        action: 'activate',
        body: { grantId },
      })
      const hostExpiry = Date.parse(active.grant.expiresAt ?? '')
      if (hostExpiry < grant.expiresAt) grant.expiresAt = hostExpiry
    } catch (error) {
      // The host may have finished a step after a cancellation, so always ask it to lock again.
      await grant.ending
      if (this.grant === null || this.grant === grant) {
        this.grant = { ...grant, ending: undefined }
        await this.revoke({ grantId, reason: 'The unlock did not finish.' })
      }
      this.failure ??= errorMessage(error)
      this.changed()
      throw error
    }
    grant.state = 'active'
    this.options.audit?.('unlock', deviceId, grant.taskId)
    this.schedulePoll(grant)
    this.changed()
    return this.grantStatus()
  }

  async deny(deviceId: string, request: LockedUseDenyRequest): Promise<void> {
    this.pendingChallenge(request.challengeId)
    if (!this.devices.some((entry) => entry.deviceId === deviceId))
      throw new HttpError(403, 'This device is not enrolled for locked computer use.')
    this.challenges.delete(request.challengeId)
    this.changed()
  }

  /** Ends one grant, or every challenge and grant when no grant is named. */
  async revoke({ grantId, reason }: LockedUseRevokeRequest = {}): Promise<void> {
    if (!grantId && this.challenges.size) {
      this.challenges.clear()
      this.changed()
    }
    const grant = this.grant
    if (!grant || (grantId && grant.grantId !== grantId)) return
    grant.ending ??= this.relock(grant, reason ?? 'Locked use ended.')
    await grant.ending
  }

  async endTurn(turnId: string): Promise<void> {
    for (const entry of this.challenges.values())
      if (entry.turnId === turnId) this.challenges.delete(entry.challengeId)
    this.changed()
    if (this.grant?.turnId === turnId)
      await this.revoke({ grantId: this.grant.grantId, reason: 'The turn ended.' })
  }

  /** Name the turn and scope before an action. An observe grant never allows input. */
  isGrantActive(request: { turnId?: string; scope?: LockedUseChallenge['scope'] } = {}): boolean {
    const grant = this.grant
    return (
      grant?.state === 'active' &&
      this.now() < grant.expiresAt &&
      (request.turnId === undefined || request.turnId === grant.turnId) &&
      (request.scope !== 'input' || grant.scope === 'input')
    )
  }

  listPendingChallenges(): LockedUseChallenge[] {
    for (const entry of this.challenges.values())
      if (Date.parse(entry.expiresAt) <= this.now()) this.challenges.delete(entry.challengeId)
    return [...this.challenges.values()]
  }

  async status(): Promise<CuaLockedUseStatus> {
    if (this.platform === 'darwin') {
      // Judge only a grant that was active when asked. An older reply may predate the unlock.
      const grant = this.grant?.state === 'active' ? this.grant : null
      try {
        const host = await this.call({ action: 'status' })
        if (grant && this.isLive(grant)) this.observe(grant, host)
      } catch (error) {
        this.host = null
        this.hostError = error instanceof HostMissingError ? null : errorMessage(error)
        // Without the host nobody can confirm the privacy screen, so stop at once.
        if (grant && this.isLive(grant))
          await this.revoke({ grantId: grant.grantId, reason: 'The Dovo desktop app is gone.' })
      }
    }
    return this.snapshot()
  }

  /** The last known status without asking the desktop app. Grant and enrollment are always live. */
  snapshot(): CuaLockedUseStatus {
    const host = this.host
    const supported = this.platform === 'darwin' && host?.supported === true
    const problem = this.setupProblem(host, supported)
    return {
      provider: supported ? 'macos' : 'none',
      authModel: 'device-signed',
      state: problem.state,
      enabled: this.enabled,
      pluginInstalled: host?.pluginInstalled ?? false,
      brokerRunning: host?.brokerRunning ?? false,
      ...(host
        ? {
            inputMonitoringGranted: host.inputMonitoringGranted,
            screenLockImmediate: host.screenLockImmediate,
          }
        : {}),
      enrolledDevices: this.devices.map((device) => ({ ...device })),
      version: host?.version ?? null,
      error: problem.error,
      grant: this.grantStatus(),
    }
  }

  async selfTest() {
    const status = await this.status()
    const testedAt = new Date(this.now()).toISOString()
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const challenge: LockedUseChallenge = {
      challengeId: randomUUID(),
      runtimeId: this.options.runtimeId,
      taskId: 'self-test',
      turnId: randomUUID(),
      purpose: 'Self-test',
      scope: 'observe',
      nonce: randomBytes(32).toString('base64url'),
      createdAt: testedAt,
      expiresAt: new Date(this.now() + 60000).toISOString(),
    }
    const signature = sign(
      null,
      Buffer.from(lockedUseCanonicalPayload(challenge)),
      privateKey,
    ).toString('base64')
    const verified = verifyLockedUseSignature(
      challenge,
      publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      signature,
    )
    const check = (id: string, label: string, pass: boolean, detail: string) => ({
      id,
      label,
      status: pass ? 'pass' : 'fail',
      detail: pass ? 'OK' : detail,
    })
    const checks = [
      check(
        'plugin',
        'SecurityAgent plug-in',
        status.pluginInstalled,
        'Install locked computer use from the Mac desktop app.',
      ),
      check(
        'broker',
        'Broker health',
        status.brokerRunning && this.host?.error === null,
        'Reinstall the Dovo LaunchDaemon on the Mac.',
      ),
      check(
        'permissions',
        'Mac privacy permissions',
        !!this.host?.inputMonitoringGranted && this.host.accessibilityGranted,
        'Allow Input Monitoring and Accessibility for Dovo Studio in System Settings.',
      ),
      check(
        'enrollment',
        'Paired signing device',
        status.enrolledDevices.length > 0,
        'Enroll a paired device for locked computer use while the Mac is unlocked.',
      ),
      check(
        'signature',
        'Local signed challenge',
        verified,
        'Restart Studio and enroll this device again.',
      ),
      check(
        'relock',
        'Immediate relock policy and idle broker',
        !!status.screenLockImmediate &&
          this.host?.grant.state === 'none' &&
          status.grant.state === 'none',
        'End any active grant and require a password immediately after display sleep.',
      ),
    ]
    return { ok: checks.every((c) => c.status === 'pass'), checks, testedAt }
  }
  async dispose(): Promise<void> {
    this.disposed = true
    await this.revoke({ reason: 'The Dovo runtime is closing.' })
  }

  private setupProblem(
    host: LockedUseHostSnapshot | null,
    supported: boolean,
  ): Pick<CuaLockedUseStatus, 'state' | 'error'> {
    if (this.platform !== 'darwin') return { state: 'unsupported', error: null }
    if (!host || !supported)
      return {
        state: this.hostError ? 'error' : 'unsupported',
        error: this.hostError ?? host?.error ?? hostMissing,
      }
    if (!host.pluginInstalled) return { state: 'not_installed', error: host.error }
    if (host.error) return { state: 'error', error: host.error }
    if (!host.brokerRunning)
      return {
        state: 'approval_required',
        error: 'Allow the Dovo Studio background item in System Settings.',
      }
    if (!host.inputMonitoringGranted || !host.accessibilityGranted)
      return {
        state: 'approval_required',
        error: 'Allow Input Monitoring and Accessibility for Dovo Studio in System Settings.',
      }
    if (!host.screenLockImmediate)
      return {
        state: 'error',
        error: 'Set macOS to require the password immediately after the display turns off.',
      }
    return { state: this.devices.length ? 'ready' : 'not_enrolled', error: null }
  }

  private grantStatus(): LockedUseGrantStatus {
    const grant = this.grant
    if (grant) {
      const { grantId, taskId, deviceId } = grant
      const expiresAt = new Date(grant.expiresAt).toISOString()
      if (grant.state === 'relocking') return { state: 'relocking', grantId }
      if (grant.state === 'preparing') return { state: 'preparing', grantId, taskId, expiresAt }
      return { state: 'active', grantId, taskId, deviceId, expiresAt }
    }
    const [challenge] = this.listPendingChallenges()
    if (challenge) return { state: 'pending_signature', challenge }
    return this.failure ? { state: 'failed', message: this.failure } : { state: 'none' }
  }

  private requireMac() {
    if (this.platform !== 'darwin')
      throw new HttpError(409, 'Locked computer use needs the Dovo Studio desktop app on a Mac.')
  }

  /** An active grant also unlocks the desktop, but then an agent holds it instead of a person. */
  private async requirePersonAtDesktop(action: string) {
    const { state } = await this.readiness()
    if (this.grant || state !== 'ready')
      throw new HttpError(409, `Unlock this Mac yourself before you ${action}.`)
  }

  private pendingChallenge(challengeId: string) {
    const challenge = this.listPendingChallenges().find(
      (entry) => entry.challengeId === challengeId,
    )
    if (!challenge) throw new HttpError(409, 'This unlock request expired or was already used.')
    return challenge
  }

  private async saveDevices(devices: LockedUseEnrolledDevice[]) {
    this.devices = devices
    await this.options.saveDevices(devices)
    this.changed()
  }

  private async call(request: LockedUseHostRequest): Promise<LockedUseHostSnapshot> {
    const value = await this.transport(request)
    if (value === null) {
      this.host = null
      this.hostError = null
      throw new HostMissingError(409, hostMissing)
    }
    const decoded = decodeResult(lockedUseHostSnapshotSchema, value)
    if (!decoded.success) throw new HttpError(502, 'The Dovo desktop app sent an unknown status.')
    this.host = decoded.data
    this.hostError = null
    return decoded.data
  }

  private async grantStep(
    grant: Grant,
    expected: 'prepared' | 'active',
    request: LockedUseHostRequest,
  ) {
    const host = await this.call(request)
    if (this.grant !== grant || grant.state !== 'preparing')
      throw new HttpError(409, 'The unlock was canceled.')
    if (host.grant.state !== expected || host.grant.grantId !== grant.grantId)
      throw new HttpError(409, host.grant.message ?? 'The Mac did not accept the unlock.')
    return host
  }

  private isLive(grant: Grant) {
    return this.grant === grant && grant.state === 'active'
  }

  private schedulePoll(grant: Grant) {
    this.poll = setTimeout(() => {
      void this.status().then(() => {
        if (this.isLive(grant)) this.schedulePoll(grant)
      })
    }, POLL_MS)
  }

  /** The guard ends a grant by itself after local input. Follow it instead of assuming success. */
  private observe(grant: Grant, host: LockedUseHostSnapshot) {
    if (host.grant.state === 'active' && host.grant.grantId === grant.grantId) return
    void this.revoke({
      grantId: grant.grantId,
      reason: host.grant.message ?? 'The Mac ended locked use.',
    })
  }

  private async relock(grant: Grant, reason: string) {
    grant.state = 'relocking'
    clearTimeout(this.deadline)
    clearTimeout(this.poll)
    this.changed()
    let failure: string | null = null
    try {
      const host = await this.call({
        action: 'revoke',
        body: { grantId: grant.grantId, reason },
      })
      if (host.grant.state !== 'none')
        failure = host.grant.message ?? 'The Mac did not confirm that it locked again.'
    } catch (error) {
      failure = `The Mac did not confirm that it locked again: ${errorMessage(error)}`
    }
    if (this.grant === grant) this.grant = null
    this.failure = failure
    this.options.audit?.(failure ? 'relock-failed' : 'relock', grant.deviceId, grant.taskId)
    this.changed()
  }
}
