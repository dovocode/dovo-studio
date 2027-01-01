import { requireInstallReady } from './device-readiness.js'
import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { Schema } from 'effect'
import {
  decode,
  mutableStruct,
  deviceHostSchema,
  deviceHostTransport,
  deviceDeployResultSchema,
  previewDevicesSchema,
  previewResultSchema,
  type DeviceHost,
  type DeviceDeployCommand,
  type DeviceHostTestResult,
  type PreviewDevice,
  type previewActionSchema,
  type deviceHostForwardSchema,
  type deviceHostInstallSchema,
} from '@dovo/protocol'
import {
  DeviceHostSettings,
  savedDeviceHostToken,
  sameDeviceHostConnection,
} from './device-host-settings.js'
import { DeviceHostClient } from './device-host-client.js'
import { connectDeviceHostForwardClient } from './device-host-forward.js'
import {
  testSsh,
  startSsh,
  stopSsh,
  readyReverseForward,
  copyArtifact,
  requireSshHost,
} from './device-host-ssh.js'
import { previewDevices, previewDeviceAction } from './devices.js'
import { installNative } from './device-host-install.js'
import { stageDeviceArtifact } from './device-artifact-staging.js'
import { HttpError } from '../errors.js'
import type { NativeSimulator } from './simulator-native.js'
import { DeviceDeployJobs, type PersistedDeviceDeployReceipt } from './device-deploy-jobs.js'
import { iosDeployDevices, IosDeviceDeploy } from './ios-device-deploy.js'
function remoteDeviceId(hostId: string, id: string) {
  return `remote:${hostId}:${id}`
}
export function splitDeviceId(id: string, hostId?: string) {
  if (id.startsWith('remote:')) {
    const match = /^remote:([a-zA-Z0-9_-]+):(.+)$/.exec(id)
    if (!match || (hostId && hostId !== match[1]))
      throw new HttpError(400, 'Device host does not match the device ID')
    return { hostId: match[1], id: match[2] }
  }
  return { hostId, id }
}
export function foreignDeviceScope(deviceId: string, taskId: string) {
  return `device-host:${JSON.stringify([deviceId, taskId])}`
}
export function assertForeignDeviceScope(scope: string, deviceId: string) {
  if (!scope.startsWith('device-host:'))
    throw new HttpError(403, 'Preview is not a device host session')
  const value: unknown = JSON.parse(scope.slice('device-host:'.length))
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    value[0] !== deviceId ||
    typeof value[1] !== 'string'
  )
    throw new HttpError(403, 'Preview belongs to another paired device')
}
function sameHostAccess(a: DeviceHost, b: DeviceHost) {
  return (
    sameDeviceHostConnection(a, b) &&
    a.identityFile === b.identityFile &&
    a.token === b.token &&
    a.agentAccess === b.agentAccess
  )
}
async function cleanupAll(operations: Promise<unknown>[]) {
  const results = await Promise.allSettled(operations)
  for (const result of results)
    if (result.status === 'rejected') console.warn('Device Hub cleanup failed', result.reason)
}
type PendingForward = {
  taskId: string
  hostId: string
  controller: AbortController
  stop?: () => Promise<void>
}
type Forward = {
  taskId: string
  hostId: string
  stop: () => Promise<void>
  timer: ReturnType<typeof setTimeout>
  url: string
  expiresAt: string
  localPort: number
  remotePort: number
  exposeToNetwork: boolean
}
export class DeviceHosts {
  readonly settings: DeviceHostSettings
  readonly client = new DeviceHostClient()
  readonly iosDeploy = new IosDeviceDeploy()
  private deployments: DeviceDeployJobs
  private forwards = new Map<string, Forward>()
  private pendingForwards = new Map<string, PendingForward>()
  private installs = new Map<
    string,
    { taskId: string; hostId?: string; controller: AbortController }
  >()
  private disposed = false
  private epoch = 0
  private taskEpochs = new Map<string, number>()
  private hostEpochs = new Map<string, number>()
  constructor(
    db: Database.Database,
    private closeHostSessions: (id: string) => Promise<void>,
    private closeAllSessions: () => Promise<void> = async () => {},
    private cancelIncomingInstalls: () => void = () => {},
  ) {
    this.settings = new DeviceHostSettings(db)
    this.deployments = new DeviceDeployJobs({
      load: () => {
        try {
          const row = db
            .prepare('SELECT value FROM documents WHERE id=?')
            .get('device-deploy-receipts')
          if (row && typeof row === 'object' && 'value' in row && typeof row.value === 'string') {
            const parsed: unknown = JSON.parse(row.value)
            if (Array.isArray(parsed)) return parsed as PersistedDeviceDeployReceipt[]
          }
        } catch {
          // Ignore corrupt or missing receipt document on startup.
        }
        return []
      },
      save: (receipts) => {
        db.prepare('INSERT OR REPLACE INTO documents (id, value) VALUES (?, ?)').run(
          'device-deploy-receipts',
          JSON.stringify(receipts),
        )
      },
    })
  }
  assertEnabled() {
    if (!this.settings.get().enabled)
      throw new HttpError(403, 'Enable Device Hub on this runtime first')
  }
  host(id: string, agent = false): DeviceHost {
    const host = this.settings.get().hosts.find((host) => host.id === id)
    if (!host) throw new HttpError(404, 'Device host is not configured')
    if (agent && !host.agentAccess)
      throw new HttpError(403, 'Agent access is disabled for this device host')
    return host
  }
  assertAgentDevice(id: string, hostId?: string) {
    const selected = splitDeviceId(id, hostId)
    if (selected.hostId) this.host(selected.hostId, true)
  }
  deviceId(id: string, hostId?: string) {
    const selected = splitDeviceId(id, hostId)
    return selected.hostId ? remoteDeviceId(selected.hostId, selected.id) : selected.id
  }
  async save(value: unknown) {
    const before = this.settings.get()
    const result = this.settings.save(value)
    const after = this.settings.get()
    if (before.enabled && !after.enabled) {
      this.epoch++
      for (const operation of this.installs.values()) operation.controller.abort()
      this.cancelIncomingInstalls()
      this.deployments.cancel()
      this.iosDeploy.cancel()
      await cleanupAll([
        this.closeAllSessions(),
        this.cancelPendingForwards(() => true),
        ...[...this.forwards].map(([id, entry]) => this.stopForward(id, entry.taskId)),
      ])
      await cleanupAll(before.hosts.map((host) => this.client.closeHost(host.id)))
    }
    await Promise.all(
      before.hosts
        .filter(
          (host) =>
            !after.hosts.some((entry) => entry.id === host.id && sameHostAccess(host, entry)),
        )
        .map((host) => this.closeHost(host.id)),
    )
    return result
  }
  async remove(id: string) {
    const result = this.settings.remove(id)
    await this.closeHost(id)
    return result
  }
  async list(taskId = 'discovery', hostId?: string, agent = false, deviceId?: string) {
    this.assertEnabled()
    if (this.disposed) throw new HttpError(503, 'Runtime is shutting down')
    const hosts = hostId
      ? [this.host(hostId, agent)]
      : this.settings.get().hosts.filter((host) => !agent || host.agentAccess)
    const local = hostId
      ? Promise.resolve({ host: '', devices: [] as PreviewDevice[], diagnostics: [] as string[] })
      : previewDevices(deviceId).then(iosDeployDevices)
    const remoteDiscovery = Promise.all(
      hosts.map(async (host) => {
        try {
          const value = decode(
            previewDevicesSchema,
            await this.client.request(host, '/api/device-host/devices', {
              taskId,
              ...(deviceId ? { id: deviceId } : {}),
            }),
          )
          return {
            devices: value.devices.map((device) => ({
              ...device,
              id: remoteDeviceId(host.id, device.id),
              hostId: host.id,
              hostName: host.name,
            })),
            diagnostics: value.diagnostics.map((message) => `${host.name}: ${message}`),
          }
        } catch (error) {
          if (hostId) throw error
          return {
            devices: [],
            diagnostics: [
              `${host.name}: ${error instanceof HttpError ? error.message : 'Device host discovery failed'}`,
            ],
          }
        }
      }),
    )
    const [result, remote] = await Promise.all([local, remoteDiscovery])
    for (const value of remote) {
      result.devices.push(...value.devices)
      result.diagnostics.push(...value.diagnostics)
    }
    if (hostId) result.host = this.host(hostId, agent).name
    return result
  }
  async deploy(
    input: DeviceDeployCommand,
    owner: string,
    agent: boolean,
    grant: AbortSignal | undefined,
    authorize: () => void,
  ) {
    this.assertEnabled()
    authorize()
    if (this.disposed) throw new HttpError(503, 'Runtime is shutting down')
    if (input.action !== 'start' && input.action !== 'launch-installed')
      return this.deployments.follow(input, owner)
    const launch = input.action === 'launch-installed'
    const target = splitDeviceId(input.id)
    if (!target.id.startsWith('physical-ios:'))
      throw new HttpError(400, 'Choose a physical iPhone from Device Hub.')
    const host = target.hostId ? this.host(target.hostId, agent) : undefined
    return this.deployments.start(input, owner, grant, host?.id, async (value, cancellation) => {
      const controller = new AbortController()
      const signal = AbortSignal.any([cancellation, controller.signal])
      const assertCurrent = () => {
        signal.throwIfAborted()
        authorize()
        this.assertEnabled()
        if (host && !sameHostAccess(this.host(host.id, agent), host))
          throw new HttpError(409, 'Device host access changed during deployment.')
      }
      assertCurrent()
      const { revision, buildNumber } = value
      const selected = { id: target.id, revision, buildNumber, taskId: input.taskId }
      const check = setInterval(() => {
        try {
          assertCurrent()
        } catch {
          controller.abort()
        }
      }, 1000)
      check.unref()
      try {
        if (!host) return await this.iosDeploy.run(selected, signal, assertCurrent, launch)
        return decode(
          deviceDeployResultSchema,
          await this.client.request(
            host,
            launch ? '/api/device-host/launch-installed' : '/api/device-host/deploy',
            selected,
            signal,
            assertCurrent,
          ),
        )
      } catch (error) {
        if (error instanceof HttpError && error.status === 404)
          throw new HttpError(
            409,
            launch
              ? 'Update the device host to verify and launch installed apps.'
              : 'Update the device host to build iPhone apps through Device Hub.',
          )
        throw error
      } finally {
        clearInterval(check)
      }
    })
  }
  async action(
    input: Schema.Schema.Type<typeof previewActionSchema>,
    agent = false,
    signal?: AbortSignal,
    authorize?: () => void,
  ) {
    const selected = splitDeviceId(input.id, input.hostId)
    const epoch = this.epoch
    const taskEpoch = this.taskEpochs.get(input.taskId)
    const hostEpoch = selected.hostId ? this.hostEpochs.get(selected.hostId) : undefined
    const host = selected.hostId ? this.host(selected.hostId, agent) : undefined
    const assertCurrent = () => {
      authorize?.()
      signal?.throwIfAborted()
      this.assertEnabled()
      if (
        this.disposed ||
        this.epoch !== epoch ||
        this.taskEpochs.get(input.taskId) !== taskEpoch ||
        (host &&
          (this.hostEpochs.get(host.id) !== hostEpoch ||
            !sameHostAccess(this.host(host.id, agent), host)))
      )
        throw new HttpError(409, 'Device action was cancelled by cleanup')
    }
    assertCurrent()
    if (!host) return previewDeviceAction(input, signal, assertCurrent)
    return decode(
      previewResultSchema,
      await this.client.request(
        host,
        '/api/device-host/action',
        {
          ...input,
          id: selected.id,
          hostId: undefined,
        },
        signal,
        assertCurrent,
      ),
    )
  }
  async driver(
    taskId: string,
    device: PreviewDevice,
    authorize?: () => void,
    signal?: AbortSignal,
  ): Promise<NativeSimulator | undefined> {
    this.assertEnabled()
    authorize?.()
    signal?.throwIfAborted()
    const selected = splitDeviceId(device.id, device.hostId)
    if (!selected.hostId) return undefined
    return this.client.driver(
      this.host(selected.hostId),
      taskId,
      { ...device, id: selected.id },
      authorize,
      signal,
    )
  }
  async test(value: unknown): Promise<DeviceHostTestResult> {
    const candidate = decode(deviceHostSchema, value)
    const host = {
      ...candidate,
      token: savedDeviceHostToken(
        candidate,
        this.settings.get().hosts.find((host) => host.id === candidate.id),
      ),
    }
    const checks: DeviceHostTestResult['checks'] = []
    const client = new DeviceHostClient()
    const transport = deviceHostTransport(host)
    try {
      if (transport === 'direct') {
        checks.push({
          name: 'transport',
          ok: true,
          message: 'Direct paired runtime transport enabled (no SSH required).',
        })
      } else {
        await testSsh(host)
        checks.push({
          name: 'ssh',
          ok: true,
          message: 'SSH key authentication succeeded; no remote configuration changed.',
        })
      }
      if (!host.token) {
        checks.push({
          name: 'pairing',
          ok: false,
          message: 'A paired runtime device token is required.',
        })
        return { ok: false, checks }
      }
      const startedAt = performance.now()
      const result = decode(
        previewDevicesSchema,
        await client.request(host, '/api/device-host/devices', { taskId: 'readiness' }),
      )
      const rttMs = Math.max(1, Math.round(performance.now() - startedAt))
      const sdks = Array.from(
        new Set(
          [
            ...result.devices.map((device) =>
              device.osVersion ? `${device.platform} ${device.osVersion}` : device.platform,
            ),
            ...result.diagnostics
              .map((line) => {
                const xcode = /Xcode\s+[0-9.]+/i.exec(line)?.[0]
                if (xcode) return xcode
                const adb = /Android Debug Bridge\s+version\s+[0-9.]+/i.exec(line)?.[0]
                if (adb) return adb
                return null
              })
              .filter((value): value is string => Boolean(value)),
          ].filter(Boolean),
        ),
      ).slice(0, 8)
      checks.push({
        name: 'runtime',
        ok: true,
        message:
          transport === 'direct'
            ? `Paired runtime is reachable directly over the network (${rttMs} ms) and accepted the pairing token.`
            : `Existing runtime is reachable through SSH (${rttMs} ms) and accepted the pairing token.`,
      })
      checks.push({
        name: 'devices',
        ok: result.devices.some((device) => device.liveSupported !== false),
        message: result.devices.length
          ? `${result.devices.length} device(s) discovered. ${result.diagnostics.join(' ')}`
          : result.diagnostics.join(' ') || 'No native devices discovered.',
      })
      return {
        ok: checks.filter((check) => check.name !== 'devices').every((check) => check.ok),
        rttMs,
        ...(sdks.length ? { sdks } : {}),
        checks,
      }
    } catch (error) {
      checks.push({
        name: checks.length ? 'runtime' : transport === 'direct' ? 'transport' : 'ssh',
        ok: false,
        message:
          error instanceof HttpError
            ? error.message
            : 'Readiness check failed. Verify the existing runtime version and device tools.',
      })
      return { ok: false, checks }
    } finally {
      await client.dispose()
    }
  }
  async install(
    input: Schema.Schema.Type<typeof deviceHostInstallSchema>,
    checkoutRoot: string,
    agent = false,
    signal?: AbortSignal,
    authorize?: () => void,
  ) {
    this.assertEnabled()
    const selected = splitDeviceId(input.id, input.hostId)
    const epoch = this.epoch,
      taskEpoch = this.taskEpochs.get(input.taskId),
      hostEpoch = selected.hostId ? this.hostEpochs.get(selected.hostId) : undefined
    const host = selected.hostId ? this.host(selected.hostId, agent) : undefined
    const controller = new AbortController(),
      operationId = randomUUID()
    const abort = () => controller.abort()
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    this.installs.set(operationId, { taskId: input.taskId, hostId: selected.hostId, controller })
    const assertCurrent = () => {
      authorize?.()
      if (
        controller.signal.aborted ||
        this.disposed ||
        this.epoch !== epoch ||
        this.taskEpochs.get(input.taskId) !== taskEpoch ||
        (selected.hostId && this.hostEpochs.get(selected.hostId) !== hostEpoch)
      )
        throw new HttpError(409, 'App installation was cancelled by device or task cleanup')
      this.assertEnabled()
      if (host && !sameHostAccess(this.host(host.id, agent), host))
        throw new HttpError(409, 'Device host changed during app installation')
    }
    try {
      assertCurrent()
      if (host && selected.id.startsWith('physical-ios:')) {
        const preflight = await this.action(
          { taskId: input.taskId, id: input.id, hostId: input.hostId, action: 'readiness' },
          agent,
          controller.signal,
          assertCurrent,
        ).catch((error: unknown) => {
          // Older destination runtimes reject the new action before touching the device.
          if (!(error instanceof HttpError) || error.status !== 400) throw error
          return undefined
        })
        const readiness = preflight && decode(previewResultSchema, preflight).readiness
        if (readiness) requireInstallReady(readiness)
      }
      const artifact = await stageDeviceArtifact(input.artifactPath, checkoutRoot)
      try {
        assertCurrent()
        if (!host)
          return await installNative(selected.id, artifact.file, assertCurrent, controller.signal)
        const upload = decode(
          mutableStruct({ id: Schema.String, path: Schema.String }),
          await this.client.request(
            host,
            '/api/device-host/upload',
            { taskId: input.taskId, extension: artifact.extension },
            controller.signal,
            assertCurrent,
          ),
        )
        try {
          assertCurrent()
          if (deviceHostTransport(host) === 'direct') {
            await this.client.uploadArtifactDirect(
              host,
              input.taskId,
              upload.id,
              artifact.file,
              artifact.directory,
              controller.signal,
              assertCurrent,
            )
          } else {
            await copyArtifact(
              host,
              artifact.file,
              upload.path,
              artifact.directory,
              controller.signal,
            )
          }
          assertCurrent()
          return decode(
            previewResultSchema,
            await this.client.request(
              host,
              '/api/device-host/install',
              { taskId: input.taskId, id: selected.id, uploadId: upload.id },
              controller.signal,
              assertCurrent,
            ),
          )
        } finally {
          // Never revive an obsolete connection or kill a replacement tunnel during cleanup.
          const current = this.settings.get()
          if (
            current.enabled &&
            !controller.signal.aborted &&
            !this.disposed &&
            current.hosts.some((saved) => saved.id === host.id && sameHostAccess(saved, host))
          ) {
            try {
              await this.client.request(
                host,
                '/api/device-host/upload/remove',
                { taskId: input.taskId, id: upload.id },
                controller.signal,
                assertCurrent,
              )
            } catch (error) {
              console.warn(
                'Remote artifact cleanup failed',
                error instanceof HttpError ? error.message : 'Device host unavailable',
              )
            }
          }
        }
      } finally {
        await artifact.dispose()
      }
    } catch (error) {
      if (controller.signal.aborted)
        throw new HttpError(409, 'App installation was cancelled by device or task cleanup')
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
      this.installs.delete(operationId)
    }
  }

  async forward(
    input: Schema.Schema.Type<typeof deviceHostForwardSchema>,
    agent = false,
    signal?: AbortSignal,
    authorize?: () => void,
  ) {
    this.assertEnabled()
    if (this.disposed) throw new HttpError(503, 'Runtime is shutting down')
    if (this.forwards.size + this.pendingForwards.size >= 20)
      throw new HttpError(409, 'Stop an unused dev server forward first (maximum 20)')
    const epoch = this.epoch,
      taskEpoch = this.taskEpochs.get(input.taskId),
      hostEpoch = this.hostEpochs.get(input.hostId),
      host = this.host(input.hostId, agent),
      id = randomUUID(),
      controller = new AbortController()
    const operation: PendingForward = { taskId: input.taskId, hostId: input.hostId, controller }
    this.pendingForwards.set(id, operation)
    const abort = () => {
      controller.abort()
      if (operation.stop) void operation.stop().catch(() => {})
    }
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    const assertCurrent = () => {
      authorize?.()
      this.assertEnabled()
      if (
        controller.signal.aborted ||
        this.disposed ||
        this.epoch !== epoch ||
        this.taskEpochs.get(input.taskId) !== taskEpoch ||
        this.hostEpochs.get(input.hostId) !== hostEpoch ||
        !sameHostAccess(this.host(input.hostId, agent), host)
      )
        throw new HttpError(409, 'Dev server forwarding was cancelled by cleanup')
    }
    let registered = false
    try {
      if (!host.token)
        throw new HttpError(409, 'Pair this device host before forwarding a dev server')
      assertCurrent()
      // A pairing check should not run simulator/native-tool discovery.
      try {
        await this.client.request(
          host,
          '/api/device-host/ready',
          { taskId: input.taskId },
          controller.signal,
          assertCurrent,
        )
      } catch (error) {
        // Earlier Device Hub runtimes expose discovery but not the lightweight readiness endpoint.
        if (!(error instanceof HttpError) || error.status !== 404) throw error
        assertCurrent()
        await this.client.request(
          host,
          '/api/device-host/devices',
          { taskId: input.taskId },
          controller.signal,
          assertCurrent,
        )
      }
      assertCurrent()
      const duration = input.durationSeconds ?? 600
      const expiresAt = new Date(Date.now() + duration * 1000).toISOString()
      if (deviceHostTransport(host) === 'direct') {
        let opened: { ticket: string }
        try {
          opened = decode(
            mutableStruct({ ticket: Schema.String }),
            await this.client.request(
              host,
              '/api/device-host/forward/open',
              {
                taskId: input.taskId,
                remotePort: input.remotePort,
                exposeToNetwork: Boolean(input.exposeToNetwork),
              },
              controller.signal,
              assertCurrent,
            ),
          )
        } catch (error) {
          if (error instanceof HttpError && error.status === 404) {
            throw new HttpError(
              409,
              'Update the destination Dovo runtime to support direct dev-server forwarding, or switch this device host to SSH.',
            )
          }
          throw error
        }
        assertCurrent()
        const socketUrl = this.client.directSocketUrl(
          host,
          `/ws/device-host/forward?ticket=${encodeURIComponent(opened.ticket)}`,
        )
        const fallbackHost = new URL(host.runtimeAddress).hostname.replace(/^\[|\]$/g, '')
        const active = await connectDeviceHostForwardClient({
          socketUrl,
          localPort: input.localPort,
          exposeToNetwork: Boolean(input.exposeToNetwork),
          fallbackHost,
          signal: controller.signal,
        })
        operation.stop = active.stop
        assertCurrent()
        const timer = setTimeout(() => {
          void this.stopForward(id, input.taskId).catch((error) =>
            console.warn('Dev server forward cleanup failed', error),
          )
        }, duration * 1000)
        timer.unref()
        this.forwards.set(id, {
          taskId: input.taskId,
          hostId: input.hostId,
          stop: active.stop,
          timer,
          url: active.url,
          expiresAt,
          localPort: input.localPort,
          remotePort: input.remotePort,
          exposeToNetwork: input.exposeToNetwork ?? false,
        })
        active.onExit(() => {
          clearTimeout(timer)
          this.forwards.delete(id)
        })
        registered = true
        return { ok: true as const, id, url: active.url, expiresAt }
      }
      const { sshHost } = requireSshHost(host)
      const child = startSsh(
        host,
        `${input.exposeToNetwork ? '0.0.0.0' : '127.0.0.1'}:${input.remotePort}:localhost:${input.localPort}`,
        true,
        true,
      )
      const stopChild = () => stopSsh(child)
      operation.stop = stopChild
      await readyReverseForward(child)
      assertCurrent()
      if (input.exposeToNetwork)
        await this.client.request(
          host,
          '/api/device-host/forward/check',
          {
            taskId: input.taskId,
            port: input.remotePort,
          },
          controller.signal,
          assertCurrent,
        )
      assertCurrent()
      if (child.exitCode !== null || child.signalCode !== null)
        throw new HttpError(502, 'SSH forwarding stopped during startup')
      const timer = setTimeout(() => {
        void this.stopForward(id, input.taskId).catch((error) =>
          console.warn('Dev server forward cleanup failed', error),
        )
      }, duration * 1000)
      timer.unref()
      const url = `http://${input.exposeToNetwork ? (sshHost.includes(':') ? `[${sshHost}]` : sshHost) : '127.0.0.1'}:${input.remotePort}`
      this.forwards.set(id, {
        taskId: input.taskId,
        hostId: input.hostId,
        stop: stopChild,
        timer,
        url,
        expiresAt,
        localPort: input.localPort,
        remotePort: input.remotePort,
        exposeToNetwork: input.exposeToNetwork ?? false,
      })
      child.once('exit', () => {
        clearTimeout(timer)
        this.forwards.delete(id)
      })
      // Check again after registering so an already emitted exit cannot leave a stale entry.
      if (child.exitCode !== null || child.signalCode !== null) {
        await this.stopForward(id, input.taskId)
        throw new HttpError(502, 'SSH forwarding stopped during startup')
      }
      registered = true
      return { ok: true as const, id, url, expiresAt }
    } catch (error) {
      if (controller.signal.aborted)
        throw new HttpError(409, 'Dev server forwarding was cancelled by cleanup')
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
      this.pendingForwards.delete(id)
      if (!registered && operation.stop) await operation.stop()
    }
  }
  private async cancelPendingForwards(predicate: (operation: PendingForward) => boolean) {
    await cleanupAll(
      [...this.pendingForwards.values()].filter(predicate).map(async (operation) => {
        operation.controller.abort()
        if (operation.stop) await operation.stop()
      }),
    )
  }
  listForwards(taskId: string, agent = false) {
    return {
      forwards: [...this.forwards]
        .filter(
          ([, entry]) =>
            entry.taskId === taskId &&
            (!agent ||
              this.settings
                .get()
                .hosts.some((host) => host.id === entry.hostId && host.agentAccess)),
        )
        .map(([id, entry]) => ({
          ok: true as const,
          id,
          hostId: entry.hostId,
          url: entry.url,
          expiresAt: entry.expiresAt,
          localPort: entry.localPort,
          remotePort: entry.remotePort,
          exposeToNetwork: entry.exposeToNetwork,
        })),
    }
  }
  async stopForward(id: string, taskId: string, agent = false) {
    const entry = this.forwards.get(id)
    if (!entry) return { ok: true as const }
    if (entry.taskId !== taskId)
      throw new HttpError(403, 'Dev server forward belongs to another task')
    if (agent) this.host(entry.hostId, true)
    this.forwards.delete(id)
    clearTimeout(entry.timer)
    await entry.stop()
    return { ok: true as const }
  }
  async closeTask(taskId: string) {
    this.deployments.cancel((job) => job.input.taskId === taskId)
    for (const operation of this.installs.values())
      if (operation.taskId === taskId) operation.controller.abort()
    this.taskEpochs.set(taskId, (this.taskEpochs.get(taskId) ?? 0) + 1)
    await this.cancelPendingForwards((operation) => operation.taskId === taskId)
    await cleanupAll(
      [...this.forwards]
        .filter(([, entry]) => entry.taskId === taskId)
        .map(([id]) => this.stopForward(id, taskId)),
    )
  }
  private async closeHost(id: string) {
    this.deployments.cancel((job) => job.hostId === id)
    for (const operation of this.installs.values())
      if (operation.hostId === id) operation.controller.abort()
    this.hostEpochs.set(id, (this.hostEpochs.get(id) ?? 0) + 1)
    await cleanupAll([
      this.closeHostSessions(id),
      this.cancelPendingForwards((operation) => operation.hostId === id),
      ...[...this.forwards]
        .filter(([, entry]) => entry.hostId === id)
        .map(([key, entry]) => this.stopForward(key, entry.taskId)),
    ])
    await cleanupAll([this.client.closeHost(id)])
  }
  async dispose() {
    this.disposed = true
    this.deployments.cancel()
    for (const operation of this.installs.values()) operation.controller.abort()
    this.epoch++
    this.cancelIncomingInstalls()
    await cleanupAll([
      this.iosDeploy.dispose(),
      this.cancelPendingForwards(() => true),
      ...[...this.forwards].map(([id, entry]) => this.stopForward(id, entry.taskId)),
      this.closeAllSessions(),
    ])
    await this.client.dispose()
  }
}
