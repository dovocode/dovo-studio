import { execFile } from 'node:child_process'
import { mkdtemp, open, readFile, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify, stripVTControlCharacters } from 'node:util'
import {
  decode,
  mutableStruct,
  type DeviceDeployResult,
  type DeviceDeployTarget,
  type PreviewDevice,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { HttpError } from '../errors.js'
import { appleDeviceCommand, appleGuiBuild } from './apple-device-command.js'
import { installNative } from './device-host-install.js'
import { deviceReadiness, iosDeploymentConfigured } from './device-readiness.js'
import { previewDeviceAction, previewDevices } from './devices.js'

const exec = promisify(execFile)
const bundleId = 'com.dovo.studio'
const buildScript = 'scripts/build-ios-device.mjs'
export const allowedIosDeployOrigins = new Set([
  'git@github.com:dovocode/dovo-studio.git',
  'ssh://git@github.com/dovocode/dovo-studio.git',
  'https://github.com/dovocode/dovo-studio.git',
  'https://github.com/dovocode/dovo-studio',
])
const buildErrorLinePattern =
  /(?:^|\s)(?:error:|❌|BUILD FAILED|ERR_PNPM|Command failed|No profiles for|No signing certificate|Provisioning profile|User interaction is not allowed|errSecInternalComponent|errSecInteractionNotAllowed|-25308|Signing for .* requires|xcodebuild: error)/i

export function summarizeBuildLog(raw: string, maxChars = 1200) {
  const stripped = stripVTControlCharacters(raw)
  let cleaned = ''
  for (let i = 0; i < stripped.length; i++) {
    const code = stripped.charCodeAt(i)
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127))
      cleaned += stripped[i]
  }
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (!lines.length) return ''
  const selected = new Set<number>()
  for (let i = Math.max(0, lines.length - 12); i < lines.length; i++) selected.add(i)
  const errorIndices: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (buildErrorLinePattern.test(lines[i]!)) errorIndices.push(i)
  }
  for (const index of errorIndices.slice(-8)) selected.add(index)
  const ordered = [...selected].sort((a, b) => a - b).map((index) => lines[index]!)
  const joined = ordered.join('\n')
  return joined.length > maxChars ? `…${joined.slice(-(maxChars - 1))}` : joined
}

async function readBuildLogTail(logPath: string, maxBytes = 64 * 1024) {
  try {
    const info = await stat(logPath)
    if (info.size === 0) return ''
    const length = Math.min(info.size, maxBytes)
    const offset = info.size - length
    const handle = await open(logPath, 'r')
    try {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, offset)
      return summarizeBuildLog(buffer.subarray(0, bytesRead).toString('utf8'))
    } finally {
      await handle.close()
    }
  } catch {
    return ''
  }
}

function formatBuildFailure(error: unknown, team: string, logTail: string) {
  if (
    error instanceof HttpError &&
    ((error.status === 409 &&
      (error.message.startsWith('Sign in') ||
        error.message.startsWith('macOS blocked Automation'))) ||
      error.status === 504)
  ) {
    return error
  }
  const errorText = error instanceof Error ? error.message : String(error)
  const combined = `${errorText}\n${logTail}`
  let summary =
    'The Mac did not finish signing the build. Check Xcode, CocoaPods and the Apple Development identity on the owning Mac.'
  if (/not authorized to send apple events|-1743/i.test(combined)) {
    summary =
      'macOS blocked Automation access to Terminal. Allow Dovo Studio in System Settings → Privacy & Security → Automation, or unlock the Mac login keychain, then retry.'
  } else if (
    /User interaction is not allowed|errSecInternalComponent|errSecInteractionNotAllowed|-25308/i.test(
      combined,
    )
  ) {
    summary =
      'The Mac login keychain blocked code signing (screen or keychain locked). Unlock the Mac or disable login keychain auto-lock, then retry.'
  } else if (
    /No profiles for|No signing certificate|Signing for .* requires|Provisioning profile/i.test(
      combined,
    )
  ) {
    summary = `Xcode could not find a matching Apple Development signing certificate or provisioning profile for team ${team}.`
  }
  const excerpt = logTail || (error instanceof HttpError ? '' : errorText.trim().slice(0, 600))
  if (!excerpt) return new HttpError(409, summary)
  const full = `${summary}\n\nBuild log tail:\n${excerpt}`
  return new HttpError(409, full.length > 1800 ? `${full.slice(0, 1799)}…` : full)
}
function deploymentProfile() {
  const repository = process.env.DOVO_IOS_DEPLOY_REPOSITORY
  const team = process.env.DOVO_APPLE_TEAM_ID
  if (repository && team && iosDeploymentConfigured()) return { repository, team }
}

export function iosDeployDevices<T extends { devices: PreviewDevice[] }>(result: T): T {
  if (deploymentProfile()) {
    for (const device of result.devices)
      if (device.platform === 'ios' && device.kind === 'physical') device.iosDeploySupported = true
  }
  return result
}

type Build = {
  repository: string
  directory: string
  checkout: string
  app: string
  revision: string
  buildNumber: number
  installedOn: Set<string>
}
type Deployment = DeviceDeployTarget & { taskId: string }
const command = (file: string, args: string[], signal?: AbortSignal) =>
  exec(file, args, { signal, timeout: 120000, maxBuffer: 1024 * 1024 })
const git = (repository: string, args: string[], signal?: AbortSignal) =>
  command('git', ['-C', repository, ...args], signal)

async function removeBuild(build: Build) {
  // The worktree belongs to this operation. Its generated native files are disposable.
  await git(build.repository, ['worktree', 'remove', '--force', build.checkout]).catch(() => {})
  await rm(build.directory, { recursive: true, force: true })
}

function deploymentMessage(error: unknown, signal: AbortSignal, installed: boolean) {
  if (signal.aborted)
    return installed
      ? 'The app was installed before deployment was cancelled. Launch is unconfirmed.'
      : 'Deployment was cancelled. Check the installed build before retrying.'
  if (error instanceof HttpError) return error.message
  return installed
    ? 'The app was installed. Unlock the iPhone and try launching it from Device Hub.'
    : 'Installation could not be confirmed. Connect and unlock the iPhone, then retry.'
}

/** One signed build at a time on the owning Mac. Keep the last artifact for a reconnect. */
export class IosDeviceDeploy {
  private active?: Promise<DeviceDeployResult>
  private controller?: AbortController
  private build?: Build

  run(input: Deployment, signal: AbortSignal, authorize: () => void, launchOnly = false) {
    if (this.active) throw new HttpError(409, 'An iPhone deployment is already running on this Mac')
    const controller = new AbortController()
    this.controller = controller
    const combined = AbortSignal.any([signal, controller.signal])
    const operation = (launchOnly ? this.launchInstalled.bind(this) : this.deploy.bind(this))(
      input,
      combined,
      () => {
        combined.throwIfAborted()
        authorize()
      },
    )
    this.active = operation
    return operation.finally(() => {
      this.active = undefined
      this.controller = undefined
    })
  }

  private async deviceStatus(id: string, signal: AbortSignal, authorize: () => void) {
    authorize()
    const device = (await previewDevices(id)).devices.find((entry) => entry.id === id)
    if (!device) return { blocker: 'unavailable' as const, installReady: false }
    const { state, installReady } = await deviceReadiness(device, signal, authorize)
    const blocker =
      state === 'ready' ? undefined : state === 'trust_required' ? 'unavailable' : state
    return { blocker, installReady }
  }

  private async deviceBlocker(id: string, signal: AbortSignal, authorize: () => void) {
    return (await this.deviceStatus(id, signal, authorize)).blocker
  }

  private async installedBuild(id: string, signal: AbortSignal, authorize: () => void) {
    authorize()
    const { stdout } = await appleDeviceCommand(
      'xcrun',
      [
        'devicectl',
        'device',
        'info',
        'apps',
        '--device',
        id.slice('physical-ios:'.length),
        '--bundle-id',
        bundleId,
        '--quiet',
        '--json-output',
        '-',
        '--timeout',
        '10',
      ],
      { signal, timeout: 15000, maxBuffer: 128 * 1024 },
    )
    authorize()
    const { result } = decode(
      mutableStruct({
        result: mutableStruct({
          apps: Schema.Array(
            mutableStruct({ bundleIdentifier: Schema.String, bundleVersion: Schema.String }),
          ),
        }),
      }),
      JSON.parse(stdout),
    )
    return result.apps.find((item) => item.bundleIdentifier === bundleId)?.bundleVersion
  }

  private async launchInstalled(
    input: Deployment,
    signal: AbortSignal,
    authorize: () => void,
  ): Promise<DeviceDeployResult> {
    if (!input.id.startsWith('physical-ios:'))
      throw new HttpError(400, 'Choose a physical iPhone from Device Hub.')
    const blocker = await this.deviceBlocker(input.id, signal, authorize)
    const stalled = {
      built: true,
      installed: true,
      launched: false,
      verification: 'unknown' as const,
    }
    if (blocker)
      return {
        ...stalled,
        blocker,
        message: 'Connect and unlock the iPhone to verify the installed build.',
      }
    const installedBuild = await this.installedBuild(input.id, signal, authorize).catch(
      () => undefined,
    )
    authorize()
    if (!installedBuild)
      return { ...stalled, message: 'Installed version unverified. No launch attempted.' }
    if (installedBuild !== String(input.buildNumber))
      return {
        ...stalled,
        installed: false,
        installedBuild,
        verification: 'replaced',
        message: `Expected build ${input.buildNumber}, found ${installedBuild}. No launch attempted.`,
      }
    await previewDeviceAction(
      { taskId: input.taskId, id: input.id, action: 'relaunch', bundleId },
      signal,
      authorize,
    )
    return {
      built: true,
      installed: true,
      launched: true,
      installedBuild,
      verification: 'matched',
      message: 'Verified and launched the installed Dovo Studio build.',
    }
  }

  private async deploy(input: Deployment, signal: AbortSignal, authorize: () => void) {
    authorize()
    const profile = deploymentProfile()
    if (!profile)
      throw new HttpError(409, 'Set up signed iPhone deployment on the owning Mac first.')
    const { repository, team } = profile
    if (!input.id.startsWith('physical-ios:'))
      throw new HttpError(400, 'Choose a physical iPhone from Device Hub.')

    let signedBuild = false
    let installed = false
    try {
      const device = (await previewDevices(input.id)).devices.find((entry) => entry.id === input.id)
      if (!device || device.kind !== 'physical' || device.platform !== 'ios')
        throw new HttpError(404, 'This iPhone is no longer paired with the Mac.')
      const origin = (await git(repository, ['remote', 'get-url', 'origin'], signal)).stdout.trim()
      if (!allowedIosDeployOrigins.has(origin))
        throw new HttpError(409, 'The Mac deployment checkout must use the Dovo Studio origin.')

      let build = this.build
      if (
        build?.revision !== input.revision ||
        build.buildNumber !== input.buildNumber ||
        build.repository !== repository
      ) {
        authorize()
        if (build) await removeBuild(build)
        this.build = undefined
        build = await this.prepare(repository, team, input, signal)
        this.build = build
      }
      signedBuild = true
      authorize()
      const readiness = await this.deviceStatus(device.id, signal, authorize)
      if (!readiness.installReady)
        return {
          built: true,
          installed: build.installedOn.has(device.id),
          launched: false,
          blocker: readiness.blocker ?? 'unavailable',
          message:
            readiness.blocker === 'locked'
              ? 'Signed app is ready. Unlock the iPhone after restarting and resume.'
              : 'Signed app is ready. Connect the iPhone and resume.',
        }
      if (
        !build.installedOn.has(device.id) ||
        (await this.installedBuild(device.id, signal, authorize)) !== String(build.buildNumber)
      ) {
        await installNative(device.id, build.app, authorize, signal)
        build.installedOn.add(device.id)
      }
      installed = true
      if ((await this.installedBuild(device.id, signal, authorize)) !== String(build.buildNumber))
        throw new HttpError(409, 'The iPhone did not report the expected build after installation.')
      if (readiness.blocker)
        return {
          built: true,
          installed: true,
          verification: 'matched' as const,
          installedBuild: String(input.buildNumber),
          launched: false,
          blocker: readiness.blocker,
          message:
            readiness.blocker === 'locked'
              ? 'Installed Dovo Studio while the iPhone was locked. Unlock the iPhone and resume to launch it.'
              : 'Installed Dovo Studio. Connect the iPhone and resume to launch it.',
        }
      authorize()
      await previewDeviceAction(
        { taskId: input.taskId, id: input.id, action: 'relaunch', bundleId },
        signal,
        authorize,
      )
      return {
        built: true,
        installed,
        launched: true,
        verification: 'matched' as const,
        installedBuild: String(input.buildNumber),
        message: 'Installed and launched Dovo Studio.',
      }
    } catch (error) {
      const blocker =
        !signal.aborted && signedBuild
          ? await this.deviceBlocker(input.id, signal, authorize).catch(() => undefined)
          : undefined
      return {
        built: signedBuild,
        installed,
        launched: false,
        blocker,
        message: deploymentMessage(error, signal, installed),
      }
    }
  }

  private async prepare(
    repository: string,
    team: string,
    input: DeviceDeployTarget,
    signal: AbortSignal,
  ) {
    const { revision, buildNumber } = input
    try {
      const { stdout } = await git(
        repository,
        ['ls-remote', '--exit-code', 'origin', 'refs/heads/main'],
        signal,
      )
      const tip = stdout.trim().split(/\s+/)[0]
      if (!/^[a-f0-9]{40}$/.test(tip)) throw new Error('Missing main revision')
      await git(repository, ['fetch', '--no-tags', '--no-write-fetch-head', 'origin', tip], signal)
      await git(repository, ['merge-base', '--is-ancestor', revision, tip], signal)
    } catch {
      signal.throwIfAborted()
      throw new HttpError(409, 'Could not verify the requested commit on Dovo Studio main.')
    }
    // Resolve macOS /tmp and /var symlinks to /private/* so Xcode / ExpoWidgets PROJECT_ROOT matches.
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'dovo-ios-deploy-')))
    const checkout = join(directory, 'source')
    const app = join(
      checkout,
      'work/mobile-update-build/Build/Products/Release-iphoneos/DovoStudio.app',
    )
    const build = {
      repository,
      directory,
      checkout,
      app,
      revision,
      buildNumber,
      installedOn: new Set<string>(),
    }
    try {
      await git(repository, ['worktree', 'prune'], signal).catch(() => {})
      await git(repository, ['worktree', 'add', '--detach', checkout, revision], signal)
      if (!(await stat(join(checkout, buildScript)).catch(() => undefined))?.isFile())
        throw new HttpError(409, 'Choose a revision with Device Hub iPhone build support.')
      const log = join(directory, 'build.log')
      await appleGuiBuild(
        '/bin/zsh',
        [
          '-c',
          'cd "$1" && { pnpm install --frozen-lockfile && node scripts/build-ios-device.mjs; } > "$2" 2>&1',
          'dovo-ios-build',
          checkout,
          log,
        ],
        {
          signal,
          timeout: 20 * 60 * 1000,
          maxBuffer: 64 * 1024,
          logFile: log,
          env: {
            CI: '1',
            DOVO_APPLE_TEAM_ID: team,
            DOVO_MOBILE_BUILD_NUMBER: String(buildNumber),
            DOVO_MOBILE_CHANNEL: 'nightly',
            DOVO_MOBILE_DISTRIBUTION: '0',
            DOVO_APNS_ENVIRONMENT: 'sandbox',
          },
        },
      ).catch(async (error: unknown) => {
        signal.throwIfAborted()
        const logTail = await readBuildLogTail(log)
        if (logTail) console.error(`[ios-device-deploy] build failed:\n${logTail}`)
        throw formatBuildFailure(error, team, logTail)
      })
      const { stdout } = await command(
        'plutil',
        ['-convert', 'json', '-o', '-', join(app, 'Info.plist')],
        signal,
      )
      const info = JSON.parse(stdout)
      const config = JSON.parse(await readFile(join(app, 'EXConstants.bundle/app.config'), 'utf8'))
      if (
        info.CFBundleIdentifier !== bundleId ||
        info.CFBundleVersion !== String(buildNumber) ||
        config.extra?.sourceCommit !== revision ||
        config.extra?.releaseChannel !== 'nightly'
      )
        throw new HttpError(
          409,
          'The signed iPhone app does not match the requested commit and build.',
        )
      await command('codesign', ['--verify', '--deep', '--strict', app], signal)
      return build
    } catch (error) {
      await removeBuild(build)
      signal.throwIfAborted()
      if (error instanceof HttpError) throw error
      throw new HttpError(409, 'The Mac could not prepare the requested iPhone build.')
    }
  }

  async dispose() {
    this.cancel()
    await this.active?.catch(() => undefined)
    if (this.build) await removeBuild(this.build)
    this.build = undefined
  }

  cancel() {
    this.controller?.abort()
  }
}
