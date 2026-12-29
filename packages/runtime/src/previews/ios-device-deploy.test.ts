import { afterEach, expect, it, vi } from 'vite-plus/test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const mocks = vi.hoisted(() => ({
  exec: vi.fn<
    (file: string, args: string[], options?: unknown) => Promise<{ stdout: string; stderr: string }>
  >(),
  appleDeviceCommand:
    vi.fn<
      (
        file: string,
        args: string[],
        options?: unknown,
      ) => Promise<{ stdout: string; stderr: string }>
    >(),
  appleGuiBuild:
    vi.fn<
      (
        file: string,
        args: string[],
        options?: unknown,
      ) => Promise<{ stdout: string; stderr: string }>
    >(),
  installNative:
    vi.fn<
      (
        id: string,
        file: string,
        authorize?: () => void,
        signal?: AbortSignal,
      ) => Promise<{ ok: true }>
    >(),
  previewDevices:
    vi.fn<() => Promise<{ host: string; diagnostics: string[]; devices: unknown[] }>>(),
  previewDeviceAction: vi.fn<() => Promise<{ ok: true }>>(),
}))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return {
    ...actual,
    execFile: Object.assign(vi.fn(), {
      [Symbol.for('nodejs.util.promisify.custom')]: mocks.exec,
    }),
  }
})
vi.mock('./apple-device-command', () => ({
  appleDeviceCommand: mocks.appleDeviceCommand,
  appleGuiBuild: mocks.appleGuiBuild,
}))
vi.mock('./device-host-install', () => ({ installNative: mocks.installNative }))
vi.mock('./devices', () => ({
  previewDevices: mocks.previewDevices,
  previewDeviceAction: mocks.previewDeviceAction,
}))

import { IosDeviceDeploy } from './ios-device-deploy'

const revision = 'a'.repeat(40)
const buildNumber = 2026122101
const device = {
  id: 'physical-ios:phone',
  name: 'iPhone',
  kind: 'physical' as const,
  platform: 'ios' as const,
  state: 'stopped' as const,
  connection: 'paired' as const,
  runtime: 'phone',
}

async function setupBuildMocks(
  repository: string,
  lockState: { passcodeRequired: boolean; unlockedSinceBoot: boolean },
) {
  let installedVersion = '100'
  mocks.previewDevices.mockResolvedValue({ host: 'mac', diagnostics: [], devices: [device] })
  mocks.previewDeviceAction.mockResolvedValue({ ok: true })
  mocks.exec.mockImplementation(async (file, args) => {
    if (file === 'git' && args.includes('get-url')) {
      return { stdout: 'git@github.com:dovocode/dovo-studio.git\n', stderr: '' }
    }
    if (file === 'git' && args.includes('ls-remote')) {
      return { stdout: `${revision}\trefs/heads/main\n`, stderr: '' }
    }
    if (file === 'git' && args.includes('worktree') && args.includes('add')) {
      const checkout = args[args.length - 2]!
      await mkdir(join(checkout, 'scripts'), { recursive: true })
      await writeFile(join(checkout, 'scripts/build-ios-device.mjs'), '// build')
      return { stdout: '', stderr: '' }
    }
    if (file === 'plutil') {
      return {
        stdout: JSON.stringify({
          CFBundleIdentifier: 'com.dovo.studio',
          CFBundleVersion: String(buildNumber),
        }),
        stderr: '',
      }
    }
    return { stdout: '', stderr: '' }
  })
  mocks.appleGuiBuild.mockImplementation(async (_file, args) => {
    const checkout = args[3]!
    const configDir = join(
      checkout,
      'work/mobile-update-build/Build/Products/Release-iphoneos/DovoStudio.app/EXConstants.bundle',
    )
    await mkdir(configDir, { recursive: true })
    await writeFile(
      join(configDir, 'app.config'),
      JSON.stringify({ extra: { sourceCommit: revision, releaseChannel: 'nightly' } }),
    )
    return { stdout: '', stderr: '' }
  })
  mocks.installNative.mockImplementation(async () => {
    installedVersion = String(buildNumber)
    return { ok: true as const }
  })
  mocks.appleDeviceCommand.mockImplementation(async (_file, args) => {
    if (args.includes('lockState')) {
      return { stdout: JSON.stringify({ result: lockState }), stderr: '' }
    }
    if (args.includes('apps')) {
      return {
        stdout: JSON.stringify({
          result: {
            apps: [{ bundleIdentifier: 'com.dovo.studio', bundleVersion: installedVersion }],
          },
        }),
        stderr: '',
      }
    }
    return { stdout: '', stderr: '' }
  })
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  vi.stubEnv('DOVO_IOS_DEPLOY_REPOSITORY', repository)
  vi.stubEnv('DOVO_APPLE_TEAM_ID', 'ABCDE12345')
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const fn of Object.values(mocks)) fn.mockReset()
})

it('installs while passcode-locked after first unlock, defers launch, and relaunches on resume without rebuilding', async () => {
  const repository = await mkdtemp(join(tmpdir(), 'dovo-ios-deploy-repo-'))
  const lockState = { passcodeRequired: true, unlockedSinceBoot: true }
  await setupBuildMocks(repository, lockState)
  const deploy = new IosDeviceDeploy()
  try {
    const first = await deploy.run(
      { taskId: 'task', id: device.id, revision, buildNumber },
      new AbortController().signal,
      () => {},
    )
    expect(first).toMatchObject({
      installed: true,
      launched: false,
      blocker: 'locked',
    })
    expect(mocks.appleGuiBuild).toHaveBeenCalledTimes(1)
    expect(mocks.installNative).toHaveBeenCalledTimes(1)
    expect(mocks.previewDeviceAction).not.toHaveBeenCalled()

    lockState.passcodeRequired = false
    const resumed = await deploy.run(
      { taskId: 'task', id: device.id, revision, buildNumber },
      new AbortController().signal,
      () => {},
    )
    expect(resumed).toMatchObject({
      installed: true,
      launched: true,
    })
    expect(mocks.appleGuiBuild).toHaveBeenCalledTimes(1)
    expect(mocks.installNative).toHaveBeenCalledTimes(1)
    expect(mocks.previewDeviceAction).toHaveBeenCalledWith(
      { taskId: 'task', id: device.id, action: 'relaunch', bundleId: 'com.dovo.studio' },
      expect.any(AbortSignal),
      expect.any(Function),
    )
  } finally {
    await deploy.dispose()
    await rm(repository, { recursive: true, force: true })
  }
})

it('still blocks installation before first unlock after reboot', async () => {
  const repository = await mkdtemp(join(tmpdir(), 'dovo-ios-deploy-repo-'))
  const lockState = { passcodeRequired: true, unlockedSinceBoot: false }
  await setupBuildMocks(repository, lockState)
  const deploy = new IosDeviceDeploy()
  try {
    const result = await deploy.run(
      { taskId: 'task', id: device.id, revision, buildNumber },
      new AbortController().signal,
      () => {},
    )
    expect(result).toMatchObject({
      installed: false,
      launched: false,
      blocker: 'locked',
    })
    expect(mocks.installNative).not.toHaveBeenCalled()
    expect(mocks.previewDeviceAction).not.toHaveBeenCalled()
  } finally {
    await deploy.dispose()
    await rm(repository, { recursive: true, force: true })
  }
})

it('surfaces build.log failure lines and specific diagnosis before removing the temp build directory', async () => {
  const repository = await mkdtemp(join(tmpdir(), 'dovo-ios-deploy-repo-'))
  const lockState = { passcodeRequired: false, unlockedSinceBoot: true }
  await setupBuildMocks(repository, lockState)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.appleGuiBuild.mockImplementation(async (_file, args) => {
    const logPath = args[4]!
    await writeFile(
      logPath,
      [
        'Resolving packages...',
        'Running pod install...',
        'error: No profiles for "com.dovo.studio.keyboard" were found',
        '** BUILD FAILED **',
      ].join('\n'),
    )
    throw new Error('Apple build command failed (exit 65)')
  })
  const deploy = new IosDeviceDeploy()
  try {
    const result = await deploy.run(
      { taskId: 'task', id: device.id, revision, buildNumber },
      new AbortController().signal,
      () => {},
    )
    expect(result).toMatchObject({
      installed: false,
      launched: false,
    })
    expect(result.message).toContain('team ABCDE12345')
    expect(result.message).toContain('Build log tail:')
    expect(result.message).toContain('No profiles for "com.dovo.studio.keyboard"')
    expect(result.message).toContain('** BUILD FAILED **')
  } finally {
    await deploy.dispose()
    await rm(repository, { recursive: true, force: true })
  }
})

it('checks the installed bundle before a launch-only request and never installs a replacement', async () => {
  await setupBuildMocks('/unused', { passcodeRequired: false, unlockedSinceBoot: true })
  const deploy = new IosDeviceDeploy()
  const run = (buildNumber: number) =>
    deploy.run(
      { taskId: 'thread', id: device.id, revision, buildNumber },
      new AbortController().signal,
      () => {},
      true,
    )
  await expect(run(101)).resolves.toMatchObject({
    verification: 'replaced',
    installedBuild: '100',
    launched: false,
  })
  expect(mocks.previewDeviceAction).not.toHaveBeenCalled()
  await expect(run(100)).resolves.toMatchObject({ verification: 'matched', launched: true })
  expect(mocks.previewDeviceAction).toHaveBeenCalledOnce()
  expect(mocks.installNative).not.toHaveBeenCalled()
  expect(mocks.appleGuiBuild).not.toHaveBeenCalled()
})
