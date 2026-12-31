import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { promisify } from 'node:util'
import { PrivateDesktopManager } from './private-desktop.js'

const run = promisify(execFile)
const managers: PrivateDesktopManager[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  for (const manager of managers.splice(0)) await manager.dispose()
})
function managerWith(options?: ConstructorParameters<typeof PrivateDesktopManager>[0]) {
  const manager = new PrivateDesktopManager(options)
  managers.push(manager)
  return manager
}
const tools = (...names: string[]) => ({
  platform: 'linux' as const,
  findExecutable: (name: string) => (names.includes(name) ? `/usr/bin/${name}` : undefined),
})

describe('private desktop detection', () => {
  it('names the missing packages and refuses to start', async () => {
    const manager = managerWith(tools('xauth', 'openbox'))
    expect(manager.status()).toMatchObject({
      supported: true,
      available: false,
      running: false,
      detail: 'Install Xvfb, dbus-run-session to use a private desktop.',
    })
    await expect(manager.ensureStarted()).rejects.toThrow('Install Xvfb')
    expect(manager.launchEnv()).toBeNull()
  })

  it('prefers openbox, supports xfwm4-only hosts, and stays available without a window manager', () => {
    const required = ['Xvfb', 'xauth', 'dbus-run-session']
    expect(managerWith(tools(...required, 'twm', 'xfwm4', 'openbox')).status().windowManager).toBe(
      'openbox',
    )
    expect(managerWith(tools(...required, 'xfwm4')).status()).toMatchObject({
      available: true,
      windowManager: 'xfwm4',
      detail: null,
    })
    expect(managerWith(tools(...required)).status()).toMatchObject({
      available: true,
      windowManager: null,
      detail: expect.stringContaining('No window manager'),
    })
  })

  it('is unsupported outside Linux', async () => {
    const manager = managerWith({ platform: 'darwin' })
    expect(manager.detect()).toMatchObject({ supported: false, available: false })
    await expect(manager.ensureStarted()).rejects.toThrow('needs a Linux computer')
  })
})

const installed =
  process.platform === 'linux' &&
  ['Xvfb', 'xauth', 'dbus-run-session', 'openbox', 'xprop'].every(
    (tool) => spawnSync('sh', ['-c', `command -v ${tool}`]).status === 0,
  )

/** With -displayfd Xvfb writes no lock file, so find it by its private cookie path. */
function serverPid(authority: string) {
  const line = execFileSync('pgrep', ['-ax', 'Xvfb'], { encoding: 'utf8' })
    .split('\n')
    .find((entry) => entry.includes(authority))
  return Number(line?.split(' ')[0])
}

/** Every process of one desktop inherits its cookie path, including services D-Bus activates. */
async function survivors(authority: string) {
  const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name))
  const found = await Promise.all(
    pids.map(async (pid) =>
      (await readFile(`/proc/${pid}/environ`, 'utf8').catch(() => '')).includes(authority)
        ? pid
        : null,
    ),
  )
  return found.filter((pid) => pid !== null)
}

describe.skipIf(!installed)('real Xvfb desktop', { timeout: 30_000 }, () => {
  it('runs an isolated authenticated desktop and removes every trace on stop', async () => {
    vi.stubEnv('WAYLAND_DISPLAY', 'wayland-physical')
    vi.stubEnv('XDG_SESSION_ID', 'physical')
    const manager = managerWith({ enabled: true })
    const [first, second] = await Promise.all([manager.ensureStarted(), manager.ensureStarted()])
    expect(first).toMatchObject({ running: true, windowManager: 'openbox', detail: null })
    expect(second.display).toBe(first.display)

    const launch = manager.launchEnv()!
    expect(launch).toMatchObject({ WAYLAND_DISPLAY: '', XDG_SESSION_ID: '' })
    const env = { ...process.env, ...launch }
    // The window manager announces itself on the root window once it manages the display.
    await vi.waitFor(
      async () => {
        const { stdout } = await run('xprop', ['-root', '_NET_SUPPORTING_WM_CHECK'], { env })
        expect(stdout).toContain('window id')
      },
      { timeout: 5000, interval: 50 },
    )
    expect(launch.DBUS_SESSION_BUS_ADDRESS).not.toBe(process.env.DBUS_SESSION_BUS_ADDRESS)
    await run(
      'dbus-send',
      [
        '--session',
        '--print-reply',
        '--dest=org.freedesktop.DBus',
        '/',
        'org.freedesktop.DBus.GetId',
      ],
      { env },
    )
    await expect(
      run('xprop', ['-root'], { env: { ...env, XAUTHORITY: '/dev/null' } }),
    ).rejects.toThrow(/Authorization required|unable to open display/)

    const authority = launch.XAUTHORITY!
    expect((await stat(authority)).mode & 0o777).toBe(0o600)
    const cookie = execFileSync('xauth', ['-f', authority, 'list'], { encoding: 'utf8' })
      .trim()
      .split(/\s+/)
      .at(-1)!
    expect(cookie).toMatch(/^[0-9a-f]{32}$/)
    const pid = serverPid(authority)
    const command = await readFile(`/proc/${pid}/cmdline`, 'utf8')
    expect(command).toContain('-nolisten\0tcp')
    expect(command).not.toContain(cookie)

    expect((await survivors(authority)).length).toBeGreaterThan(1)
    await manager.stop()
    await vi.waitFor(async () => expect(await survivors(authority)).toEqual([]))
    expect(manager.status()).toMatchObject({ running: false, display: null })
    expect(manager.launchEnv()).toBeNull()
    expect(existsSync(`/proc/${pid}`)).toBe(false)
    expect(existsSync(dirname(authority))).toBe(false)
  })

  it('reports a crashed display server and starts again', async () => {
    const changed = vi.fn<() => void>()
    const manager = managerWith({ enabled: true, onChange: changed })
    await manager.ensureStarted()
    process.kill(serverPid(manager.launchEnv()!.XAUTHORITY!), 'SIGKILL')
    await vi.waitFor(() =>
      expect(manager.status()).toMatchObject({
        running: false,
        detail: expect.stringContaining('The private desktop stopped'),
      }),
    )
    expect(await manager.ensureStarted()).toMatchObject({ running: true, detail: null })
  })

  it('cancels a start that is still in progress', async () => {
    const manager = managerWith({ enabled: true })
    const starting = manager.ensureStarted().catch((error: unknown) => error)
    await manager.setEnabled(false)
    expect(await starting).toMatchObject({ message: 'Private desktop start was canceled.' })
    expect(manager.status()).toMatchObject({ enabled: false, running: false, detail: null })
  })
})
