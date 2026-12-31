import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { SessionDesktopListResponse, SessionDesktopResponse } from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { findLinuxExecutable } from './session-desktop-linux.js'

const execFileAsync = promisify(execFile)
const OWNER_TOKEN = 'session-desktop-integration-owner-token-at-least-32-chars'

async function waitForWmReady(env: NodeJS.ProcessEnv): Promise<string> {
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

describe('Session desktop runtime HTTP integration', () => {
  const canAllocateOnHost =
    process.platform === 'linux' &&
    Boolean(findLinuxExecutable('Xvfb')) &&
    Boolean(findLinuxExecutable('xauth')) &&
    Boolean(findLinuxExecutable('dbus-run-session'))

  it('publishes snapshot capability, supports lazy status/allocate/takeover/handback/release, and blocks agent takeover', async () => {
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: OWNER_TOKEN,
      port: 0,
    })
    const baseUrl = `http://127.0.0.1:${runtime.port}`
    const humanHeaders = {
      authorization: `Bearer ${OWNER_TOKEN}`,
      'content-type': 'application/json',
    }
    const agentHeaders = {
      ...humanHeaders,
      'x-dovo-agent-access': '1',
    }

    try {
      // 1. Snapshot advertises sessionDesktopsSupported and capabilities.
      const snapRes = await fetch(`${baseUrl}/api/snapshot`, { headers: humanHeaders })
      expect(snapRes.status).toBe(200)
      const snapshot = (await snapRes.json()) as {
        sessionDesktopsSupported?: boolean
        sessionDesktopCapabilities?: {
          platform: string
          isolation: string
          available: boolean
        }
      }
      expect(snapshot.sessionDesktopsSupported).toBe(true)
      expect(snapshot.sessionDesktopCapabilities?.platform).toBe(process.platform)

      // 2. Listing returns capabilities and no allocated desktops initially (lazy).
      const listRes = await fetch(`${baseUrl}/api/session-desktops/list`, {
        method: 'POST',
        headers: humanHeaders,
        body: '{}',
      })
      expect(listRes.status).toBe(200)
      const listBody = (await listRes.json()) as SessionDesktopListResponse
      expect(listBody.ok).toBe(true)
      expect(listBody.desktops).toHaveLength(0)

      // 3. Status check does not lazily allocate.
      const statusRes = await fetch(`${baseUrl}/api/session-desktops/action`, {
        method: 'POST',
        headers: humanHeaders,
        body: JSON.stringify({ taskId: 'thread-1', action: 'status' }),
      })
      expect(statusRes.status).toBe(200)
      const statusBody = (await statusRes.json()) as SessionDesktopResponse
      expect(statusBody.desktop.state).toBe(
        listBody.capabilities.available ? 'unallocated' : 'unavailable',
      )

      // 4. Agent callers are blocked (403) from human-only takeover/handback/resume.
      for (const action of ['takeover', 'handback', 'resume'] as const) {
        const blocked = await fetch(`${baseUrl}/api/session-desktops/action`, {
          method: 'POST',
          headers: agentHeaders,
          body: JSON.stringify({ taskId: 'thread-1', action }),
        })
        expect(blocked.status).toBe(403)
      }

      if (canAllocateOnHost) {
        // 5. Allocate two concurrent threads on Linux Xvfb and verify isolation + env routing.
        const [alloc1Res, alloc2Res] = await Promise.all([
          fetch(`${baseUrl}/api/session-desktops/action`, {
            method: 'POST',
            headers: humanHeaders,
            body: JSON.stringify({
              taskId: 'thread-1',
              action: 'allocate',
              resolution: '1280x800',
            }),
          }),
          fetch(`${baseUrl}/api/session-desktops/action`, {
            method: 'POST',
            headers: humanHeaders,
            body: JSON.stringify({
              taskId: 'thread-2',
              action: 'allocate',
              resolution: '1440x900',
            }),
          }),
        ])
        expect(alloc1Res.status).toBe(200)
        expect(alloc2Res.status).toBe(200)
        const alloc1 = (await alloc1Res.json()) as SessionDesktopResponse
        const alloc2 = (await alloc2Res.json()) as SessionDesktopResponse
        expect(alloc1.desktop.isolation).toBe('isolated')
        expect(alloc1.desktop.state).toBe('running')
        expect(alloc2.desktop.state).toBe('running')
        expect(alloc1.desktop.display).not.toBe(alloc2.desktop.display)
        expect(alloc1.desktop.browserProfileId).not.toBe(alloc2.desktop.browserProfileId)

        // Verify runtime terminal/browser routing hooks reflect each thread's isolated session.
        const env1 = runtime.services.sessionDesktops.launchEnvForTask('thread-1')
        const env2 = runtime.services.sessionDesktops.launchEnvForTask('thread-2')
        expect(env1?.DISPLAY).toBe(alloc1.desktop.display)
        expect(env2?.DISPLAY).toBe(alloc2.desktop.display)
        expect(env1?.XAUTHORITY).not.toBe(env2?.XAUTHORITY)

        // Verify window manager readiness on both simultaneously allocated real displays.
        if (
          findLinuxExecutable('xprop') &&
          alloc1.desktop.windowManager &&
          alloc2.desktop.windowManager
        ) {
          const [wm1, wm2] = await Promise.all([
            waitForWmReady({ ...process.env, ...env1 }),
            waitForWmReady({ ...process.env, ...env2 }),
          ])
          expect(wm1.toLowerCase()).toBe(alloc1.desktop.windowManager.toLowerCase())
          expect(wm2.toLowerCase()).toBe(alloc2.desktop.windowManager.toLowerCase())
        }

        const profile1 = runtime.services.sessionDesktops.browserProfileForTask('thread-1')
        const profile2 = runtime.services.sessionDesktops.browserProfileForTask('thread-2')
        expect(profile1?.profileId).toBe(alloc1.desktop.browserProfileId)
        expect(profile2?.profileId).toBe(alloc2.desktop.browserProfileId)
        expect(profile1?.profileDir).not.toBe(profile2?.profileDir)

        // 6. Human takeover pauses agent control; handback reverses cleanly; extend updates TTL.
        const takeoverRes = await fetch(`${baseUrl}/api/session-desktops/action`, {
          method: 'POST',
          headers: humanHeaders,
          body: JSON.stringify({
            taskId: 'thread-1',
            action: 'takeover',
            reason: 'Reviewing form',
          }),
        })
        expect(takeoverRes.status).toBe(200)
        const takeoverBody = (await takeoverRes.json()) as SessionDesktopResponse
        expect(takeoverBody.desktop.humanTakeover).toBe(true)
        expect(takeoverBody.desktop.controlOwner).toBe('human')
        expect(takeoverBody.desktop.paused).toBe(true)

        const handbackRes = await fetch(`${baseUrl}/api/session-desktops/action`, {
          method: 'POST',
          headers: humanHeaders,
          body: JSON.stringify({ taskId: 'thread-1', action: 'handback' }),
        })
        expect(handbackRes.status).toBe(200)
        const handbackBody = (await handbackRes.json()) as SessionDesktopResponse
        expect(handbackBody.desktop.humanTakeover).toBe(false)
        expect(handbackBody.desktop.needsObservation).toBe(true)

        const extendRes = await fetch(`${baseUrl}/api/session-desktops/action`, {
          method: 'POST',
          headers: humanHeaders,
          body: JSON.stringify({
            taskId: 'thread-1',
            action: 'extend',
            extraMinutes: 30,
          }),
        })
        expect(extendRes.status).toBe(200)
        const extendBody = (await extendRes.json()) as SessionDesktopResponse
        expect(Date.parse(extendBody.desktop.expiresAt!)).toBeGreaterThan(
          Date.parse(handbackBody.desktop.expiresAt!),
        )

        // 7. Release cleans up both sessions cleanly with zero surviving processes.
        for (const taskId of ['thread-1', 'thread-2']) {
          const relRes = await fetch(`${baseUrl}/api/session-desktops/action`, {
            method: 'POST',
            headers: humanHeaders,
            body: JSON.stringify({ taskId, action: 'release' }),
          })
          expect(relRes.status).toBe(200)
          const relBody = (await relRes.json()) as SessionDesktopResponse
          expect(relBody.desktop.state).toBe('unallocated')
        }
        await vi.waitFor(
          async () => {
            expect(await survivingPidsForAuthority(env1!.XAUTHORITY!)).toEqual([])
            expect(await survivingPidsForAuthority(env2!.XAUTHORITY!)).toEqual([])
          },
          { timeout: 5_000, interval: 100 },
        )
      }
    } finally {
      await runtime.close()
    }
  }, 30_000)

  const canAllocateXfwm4Only =
    canAllocateOnHost &&
    Boolean(findLinuxExecutable('xfwm4')) &&
    Boolean(findLinuxExecutable('xprop'))

  it.skipIf(!canAllocateXfwm4Only)(
    'allocates simultaneous xfwm4-only displays through real runtime HTTP API with --compositor=off, WM readiness, and cleanup',
    async () => {
      const binDir = await mkdtemp(join(tmpdir(), 'dovo-xfwm4-only-bin-'))
      const requiredBins = [
        'Xvfb',
        'xauth',
        'dbus-run-session',
        'dbus-daemon',
        'xfwm4',
        'cat',
        'sh',
      ]
      for (const name of requiredBins) {
        const target = findLinuxExecutable(name)
        if (target) await symlink(target, join(binDir, name))
      }
      const originalPath = process.env.PATH ?? ''
      vi.stubEnv('PATH', binDir)

      const runtime = await startRuntime({
        databasePath: ':memory:',
        ownerToken: OWNER_TOKEN,
        port: 0,
      })
      const baseUrl = `http://127.0.0.1:${runtime.port}`
      const headers = {
        authorization: `Bearer ${OWNER_TOKEN}`,
        'content-type': 'application/json',
      }

      try {
        const listRes = await fetch(`${baseUrl}/api/session-desktops/list`, {
          method: 'POST',
          headers,
          body: '{}',
        })
        expect(listRes.status).toBe(200)
        const listBody = (await listRes.json()) as SessionDesktopListResponse
        expect(listBody.capabilities.isolation).toBe('isolated')
        expect(listBody.capabilities.linux?.windowManager).toBe('xfwm4')

        const [alloc1Res, alloc2Res] = await Promise.all([
          fetch(`${baseUrl}/api/session-desktops/action`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              taskId: 'xfwm-thread-1',
              action: 'allocate',
              resolution: '1280x800',
            }),
          }),
          fetch(`${baseUrl}/api/session-desktops/action`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              taskId: 'xfwm-thread-2',
              action: 'allocate',
              resolution: '1440x900',
            }),
          }),
        ])
        expect(alloc1Res.status).toBe(200)
        expect(alloc2Res.status).toBe(200)
        const alloc1 = (await alloc1Res.json()) as SessionDesktopResponse
        const alloc2 = (await alloc2Res.json()) as SessionDesktopResponse
        expect(alloc1.desktop.windowManager).toBe('xfwm4')
        expect(alloc2.desktop.windowManager).toBe('xfwm4')
        expect(alloc1.desktop.display).not.toBe(alloc2.desktop.display)

        const env1 = runtime.services.sessionDesktops.launchEnvForTask('xfwm-thread-1')!
        const env2 = runtime.services.sessionDesktops.launchEnvForTask('xfwm-thread-2')!

        const probeEnv = (sessionEnv: Record<string, string>) => ({
          ...process.env,
          PATH: originalPath,
          ...sessionEnv,
        })
        const [wm1, wm2] = await Promise.all([
          waitForWmReady(probeEnv(env1)),
          waitForWmReady(probeEnv(env2)),
        ])
        expect(wm1.toLowerCase()).toBe('xfwm4')
        expect(wm2.toLowerCase()).toBe('xfwm4')

        // Verify live xfwm4 processes were launched with --compositor=off.
        const pids1 = await survivingPidsForAuthority(env1.XAUTHORITY!)
        const pids2 = await survivingPidsForAuthority(env2.XAUTHORITY!)
        const cmdlines = await Promise.all(
          [...pids1, ...pids2].map((pid) =>
            readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => ''),
          ),
        )
        const xfwm4Cmdlines = cmdlines.filter(
          (line) => line.includes('xfwm4') && line.includes('--compositor=off'),
        )
        expect(xfwm4Cmdlines.length).toBeGreaterThanOrEqual(2)

        // Release both sessions and confirm zero surviving processes.
        for (const taskId of ['xfwm-thread-1', 'xfwm-thread-2']) {
          const relRes = await fetch(`${baseUrl}/api/session-desktops/action`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ taskId, action: 'release' }),
          })
          expect(relRes.status).toBe(200)
        }
        await vi.waitFor(
          async () => {
            expect(await survivingPidsForAuthority(env1.XAUTHORITY!)).toEqual([])
            expect(await survivingPidsForAuthority(env2.XAUTHORITY!)).toEqual([])
          },
          { timeout: 5_000, interval: 100 },
        )
      } finally {
        vi.unstubAllEnvs()
        await runtime.close()
        await rm(binDir, { recursive: true, force: true }).catch(() => {})
      }
    },
    30_000,
  )
})
