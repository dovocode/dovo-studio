import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  buildLinuxSessionLaunchEnv,
  buildLinuxWindowManagerCommand,
  createLinuxSessionLauncher,
  detectLinuxSessionDesktopCapabilities,
  findLinuxExecutable,
  PHYSICAL_SESSION_ENV_KEYS,
} from './session-desktop-linux.js'

const execFileAsync = promisify(execFile)

async function waitForWindowManagerName(env: NodeJS.ProcessEnv): Promise<string> {
  let wmName = ''
  await vi.waitFor(
    async () => {
      const check = await execFileAsync('xprop', ['-root', '_NET_SUPPORTING_WM_CHECK'], {
        env,
        timeout: 5_000,
      })
      const match = /window id #\s*(0x[0-9a-f]+)/i.exec(check.stdout)
      expect(match).not.toBeNull()
      const nameOut = await execFileAsync('xprop', ['-id', match![1]!, '_NET_WM_NAME'], {
        env,
        timeout: 5_000,
      })
      const nameMatch = /=\s*"([^"]+)"/.exec(nameOut.stdout)
      expect(nameMatch).not.toBeNull()
      wmName = nameMatch![1]!
    },
    { timeout: 8_000, interval: 100 },
  )
  return wmName
}

async function survivingPidsForAuthority(authority: string): Promise<string[]> {
  const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name))
  const found = await Promise.all(
    pids.map(async (pid) =>
      (await readFile(`/proc/${pid}/environ`, 'utf8').catch(() => '')).includes(authority)
        ? pid
        : null,
    ),
  )
  return found.filter((pid): pid is string => pid !== null)
}

describe('Linux session desktop backend', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  })

  it('reports unavailable with fallback when required tools are missing', () => {
    const caps = detectLinuxSessionDesktopCapabilities((tool) =>
      tool === 'Xvfb' ? '/usr/bin/Xvfb' : undefined,
    )
    expect(caps.isolation).toBe('unavailable')
    expect(caps.backend).toBe('none')
    expect(caps.available).toBe(false)
    expect(caps.linux?.missingTools).toEqual(['xauth', 'dbus-run-session'])
    expect(caps.fallback).toContain('Browser tab')
  })

  it('reports isolated linux-xvfb capabilities when required tools and WM exist', () => {
    const caps = detectLinuxSessionDesktopCapabilities((tool) =>
      ['Xvfb', 'xauth', 'dbus-run-session', 'openbox'].includes(tool)
        ? `/usr/bin/${tool}`
        : undefined,
    )
    expect(caps.isolation).toBe('isolated')
    expect(caps.backend).toBe('linux-xvfb')
    expect(caps.available).toBe(true)
    expect(caps.sharedInput).toBe(false)
    expect(caps.terminalRouting).toBe(true)
    expect(caps.cuaRouting).toBe(true)
    expect(caps.linux?.windowManager).toBe('openbox')
  })

  it('detects xfwm4 when only xfwm4 is installed and builds --compositor=off command', async () => {
    const findXfwm4Only = (tool: string) =>
      ['Xvfb', 'xauth', 'dbus-run-session', 'xfwm4'].includes(tool) ? `/usr/bin/${tool}` : undefined
    const caps = detectLinuxSessionDesktopCapabilities(findXfwm4Only)
    expect(caps.isolation).toBe('isolated')
    expect(caps.backend).toBe('linux-xvfb')
    expect(caps.available).toBe(true)
    expect(caps.linux?.windowManager).toBe('xfwm4')
    expect(caps.detail).toContain('xfwm4')

    const runtimeDir = await mkdtemp(join(tmpdir(), 'dovo-wm-cmd-'))
    tempDirs.push(runtimeDir)
    expect(await buildLinuxWindowManagerCommand('xfwm4', findXfwm4Only, runtimeDir)).toEqual([
      '/usr/bin/xfwm4',
      '--compositor=off',
      '--sm-client-disable',
    ])
    expect(
      await buildLinuxWindowManagerCommand('openbox', () => '/usr/bin/openbox', runtimeDir),
    ).toEqual(['/usr/bin/openbox', '--sm-disable'])
    expect(
      await buildLinuxWindowManagerCommand('fluxbox', () => '/usr/bin/fluxbox', runtimeDir),
    ).toEqual(['/usr/bin/fluxbox'])
    const twmCmd = await buildLinuxWindowManagerCommand('twm', () => '/usr/bin/twm', runtimeDir)
    expect(twmCmd[0]).toBe('/usr/bin/twm')
    expect(twmCmd[1]).toBe('-f')
  })

  it('strips host physical display variables when building session launch env', () => {
    const env = buildLinuxSessionLaunchEnv({
      display: ':99',
      authority: '/tmp/sd-1/Xauthority',
      bus: 'unix:path=/tmp/sd-1/bus',
      sessionId: 'sd-1',
      browserProfileDir: '/tmp/sd-1/browser-profile',
    })
    expect(env.DISPLAY).toBe(':99')
    expect(env.XAUTHORITY).toBe('/tmp/sd-1/Xauthority')
    expect(env.DBUS_SESSION_BUS_ADDRESS).toBe('unix:path=/tmp/sd-1/bus')
    expect(env.DOVO_SESSION_DESKTOP_ID).toBe('sd-1')
    expect(env.DOVO_SESSION_BROWSER_PROFILE_DIR).toBe('/tmp/sd-1/browser-profile')
    expect(env.WAYLAND_DISPLAY).toBe('')
    expect(env.WAYLAND_SOCKET).toBe('')
    expect(env.XDG_SESSION_ID).toBe('')
    for (const key of PHYSICAL_SESSION_ENV_KEYS) {
      expect(Object.hasOwn(env, key)).toBe(true)
    }
  })

  const canRunRealXvfb =
    process.platform === 'linux' &&
    Boolean(findLinuxExecutable('Xvfb')) &&
    Boolean(findLinuxExecutable('xauth')) &&
    Boolean(findLinuxExecutable('dbus-run-session'))

  it.skipIf(!canRunRealXvfb)(
    'launches two concurrent authenticated private Xvfb displays with isolated xauth and cleans up cleanly',
    async () => {
      const baseDir = await mkdtemp(join(tmpdir(), 'dovo-sd-linux-test-'))
      tempDirs.push(baseDir)
      const launcher = createLinuxSessionLauncher()

      const [sessionA, sessionB] = await Promise.all([
        launcher.start({
          taskId: 'task-a',
          sessionId: 'sd-a',
          sessionDir: join(baseDir, 'sd-a'),
          browserProfileDir: join(baseDir, 'sd-a', 'browser-profile'),
          resolution: '1280x800',
        }),
        launcher.start({
          taskId: 'task-b',
          sessionId: 'sd-b',
          sessionDir: join(baseDir, 'sd-b'),
          browserProfileDir: join(baseDir, 'sd-b', 'browser-profile'),
          resolution: '1440x900',
        }),
      ])

      try {
        expect(sessionA.display).toMatch(/^:\d+$/)
        expect(sessionB.display).toMatch(/^:\d+$/)
        expect(sessionA.display).not.toBe(sessionB.display)
        expect(sessionA.authority).not.toBe(sessionB.authority)
        expect(sessionA.browserProfileDir).not.toBe(sessionB.browserProfileDir)
        expect(sessionA.bus).not.toBe(sessionB.bus)

        // Xauthority files must be private (0600).
        const modeA = (await stat(sessionA.authority)).mode & 0o777
        const modeB = (await stat(sessionB.authority)).mode & 0o777
        expect(modeA).toBe(0o600)
        expect(modeB).toBe(0o600)

        // Verify X11 auth isolation when xdpyinfo is installed.
        if (findLinuxExecutable('xdpyinfo')) {
          const okA = await execFileAsync('xdpyinfo', ['-display', sessionA.display], {
            env: { ...process.env, ...sessionA.launchEnv() },
            timeout: 5_000,
          })
          expect(okA.stdout).toContain('1280x800')

          const okB = await execFileAsync('xdpyinfo', ['-display', sessionB.display], {
            env: { ...process.env, ...sessionB.launchEnv() },
            timeout: 5_000,
          })
          expect(okB.stdout).toContain('1440x900')

          // Cross-session Xauthority must be rejected by Xvfb.
          await expect(
            execFileAsync('xdpyinfo', ['-display', sessionA.display], {
              env: {
                ...process.env,
                DISPLAY: sessionA.display,
                XAUTHORITY: sessionB.authority,
              },
              timeout: 5_000,
            }),
          ).rejects.toThrow()
        }
      } finally {
        await Promise.all([sessionA.stop(), sessionB.stop()])
      }

      // Processes and Xauthority files should be cleaned up after stop().
      await expect(stat(sessionA.authority)).rejects.toThrow()
      await expect(stat(sessionB.authority)).rejects.toThrow()
    },
    20_000,
  )

  const canRunRealXfwm4 =
    canRunRealXvfb && Boolean(findLinuxExecutable('xfwm4')) && Boolean(findLinuxExecutable('xprop'))

  it.skipIf(!canRunRealXfwm4)(
    'launches two simultaneous xfwm4-only isolated sessions with WM readiness and full cleanup',
    async () => {
      const baseDir = await mkdtemp(join(tmpdir(), 'dovo-sd-xfwm4-test-'))
      tempDirs.push(baseDir)
      const xfwm4OnlyLookup = (name: string) =>
        name === 'openbox' || name === 'fluxbox' || name === 'twm'
          ? undefined
          : findLinuxExecutable(name)
      const launcher = createLinuxSessionLauncher(xfwm4OnlyLookup)
      expect(launcher.detect().linux?.windowManager).toBe('xfwm4')

      const [sessionA, sessionB] = await Promise.all([
        launcher.start({
          taskId: 'task-xfwm-a',
          sessionId: 'sd-xfwm-a',
          sessionDir: join(baseDir, 'sd-xfwm-a'),
          browserProfileDir: join(baseDir, 'sd-xfwm-a', 'browser-profile'),
          resolution: '1280x800',
        }),
        launcher.start({
          taskId: 'task-xfwm-b',
          sessionId: 'sd-xfwm-b',
          sessionDir: join(baseDir, 'sd-xfwm-b'),
          browserProfileDir: join(baseDir, 'sd-xfwm-b', 'browser-profile'),
          resolution: '1440x900',
        }),
      ])

      try {
        expect(sessionA.windowManager).toBe('xfwm4')
        expect(sessionB.windowManager).toBe('xfwm4')
        expect(sessionA.display).not.toBe(sessionB.display)
        expect(sessionA.authority).not.toBe(sessionB.authority)
        expect(sessionA.bus).not.toBe(sessionB.bus)

        const [wmNameA, wmNameB] = await Promise.all([
          waitForWindowManagerName({ ...process.env, ...sessionA.launchEnv() }),
          waitForWindowManagerName({ ...process.env, ...sessionB.launchEnv() }),
        ])
        expect(wmNameA.toLowerCase()).toBe('xfwm4')
        expect(wmNameB.toLowerCase()).toBe('xfwm4')
      } finally {
        await Promise.all([sessionA.stop(), sessionB.stop()])
      }

      await expect(stat(sessionA.authority)).rejects.toThrow(/ENOENT/)
      await expect(stat(sessionB.authority)).rejects.toThrow(/ENOENT/)
      await vi.waitFor(
        async () => {
          expect(await survivingPidsForAuthority(sessionA.authority)).toEqual([])
          expect(await survivingPidsForAuthority(sessionB.authority)).toEqual([])
        },
        { timeout: 5_000, interval: 100 },
      )
    },
    30_000,
  )
})
