import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { captureWindow } from './launcher-windows.js'
import { ApplicationContextError, readApplicationContext } from './launcher-context.js'

type ExecMock = (
  file: string,
  args: string[],
  options: Record<string, unknown>,
  stdin?: string,
) => Promise<{ stdout: string; stderr: string }>

const state = vi.hoisted(() => ({
  useRealExec: false,
  run: vi.fn<ExecMock>(),
}))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const { promisify: promisifyUtil } = await import('node:util')
  const realExecFile = promisifyUtil(actual.execFile)

  const execute = vi.fn<(...callArgs: unknown[]) => ChildProcess>((...callArgs: unknown[]) => {
    const file = callArgs[0] as string
    const args = callArgs[1] as string[]
    const options = (callArgs[2] ?? {}) as Record<string, unknown>
    const callback = callArgs[3] as
      | ((error: Error | null, stdout: string, stderr: string) => void)
      | undefined

    if (state.useRealExec) {
      return (actual.execFile as (...a: unknown[]) => ChildProcess)(...callArgs)
    }

    let stdinText: string | undefined
    const dispatch = () => {
      void state.run(file, args, options, stdinText).then(
        (res) => callback?.(null, res.stdout, res.stderr),
        (err: unknown) => callback?.(err as Error, '', ''),
      )
    }

    let dispatched = false
    const scheduleDispatch = () => {
      if (dispatched) return
      dispatched = true
      queueMicrotask(dispatch)
    }

    const stdin = new EventEmitter() as EventEmitter & {
      end: (chunk?: string) => void
    }
    stdin.end = (chunk?: string) => {
      if (chunk !== undefined) stdinText = chunk
      scheduleDispatch()
    }

    queueMicrotask(scheduleDispatch)
    return { stdin } as unknown as ChildProcess
  })

  Object.defineProperty(execute, promisifyUtil.custom, {
    value: (file: string, args: string[], options: Record<string, unknown>) =>
      state.useRealExec
        ? realExecFile(file, args, options)
        : state.run(file, args, options, undefined),
  })

  return { ...actual, execFile: execute }
})

afterEach(() => {
  state.useRealExec = false
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  state.run.mockReset()
})

function encodeToken(payload: Record<string, unknown>): string {
  return 'dovo-win:v1:' + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

function enoent(command: string): NodeJS.ErrnoException {
  const err = new Error(`spawn ${command} ENOENT`) as NodeJS.ErrnoException
  err.code = 'ENOENT'
  return err
}

async function expectContextError(
  promise: Promise<unknown>,
  code: ApplicationContextError['code'],
): Promise<ApplicationContextError> {
  const error = await promise.then(
    () => null,
    (err: unknown) => err,
  )
  expect(error).toBeInstanceOf(ApplicationContextError)
  expect((error as ApplicationContextError).code).toBe(code)
  return error as ApplicationContextError
}

describe('Cross-platform validation and environment guards', () => {
  it('rejects Wayland and missing DISPLAY without spawning subprocesses', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    vi.stubEnv('WAYLAND_DISPLAY', 'wayland-0')
    vi.stubEnv('DISPLAY', ':0')

    const err = await expectContextError(readApplicationContext('anything'), 'unsupported')
    expect(err.message).toMatch(/Wayland/)

    vi.stubEnv('WAYLAND_DISPLAY', '')
    vi.stubEnv('XDG_SESSION_TYPE', 'x11')
    vi.stubEnv('DISPLAY', '')
    await expectContextError(readApplicationContext('anything'), 'unsupported')

    expect(state.run).not.toHaveBeenCalled()
  })

  it('rejects unsupported platforms without spawning subprocesses', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('freebsd')
    const err = await expectContextError(readApplicationContext('anything'), 'unsupported')
    expect(err.message).toMatch(/freebsd/)
    expect(state.run).not.toHaveBeenCalled()
  })

  it('rejects malformed, shell-injection, and cross-platform tokens before running OS commands', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    vi.stubEnv('WAYLAND_DISPLAY', '')
    vi.stubEnv('XDG_SESSION_TYPE', 'x11')
    vi.stubEnv('DISPLAY', ':99')

    const darwinToken = encodeToken({
      v: 1,
      platform: 'darwin',
      pid: 123,
      bundleId: 'com.apple.Safari',
      launchTimeMs: 1000,
      windowNumber: 1,
    })

    for (const bad of ['', '0x1234', '; rm -rf /', 'dovo-win:v1:!!!', darwinToken]) {
      await expectContextError(readApplicationContext(bad), 'stale')
    }
    expect(state.run).not.toHaveBeenCalled()
  })
})

describe('macOS application context (mocked)', () => {
  const vscodeToken = encodeToken({
    v: 1,
    platform: 'darwin',
    pid: 2001,
    bundleId: 'com.microsoft.VSCode',
    launchTimeMs: 1700000000000,
    windowNumber: 42,
  })

  const chromeToken = encodeToken({
    v: 1,
    platform: 'darwin',
    pid: 2002,
    bundleId: 'com.google.Chrome',
    launchTimeMs: 1700000000000,
    windowNumber: 77,
  })

  it('reads app, sanitized title, and local file path via stdin JSON without script interpolation', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')

    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: true,
        app: 'Visual Studio Code',
        title: 'incognito.test.ts \u202e — dovo-studio\n',
        document: 'file:///Users/alice/My%20Repo/incognito.test.ts?ignored=1#L10',
        webAreaUrl: '',
        addressBarUrl: '',
      }),
      stderr: '',
    })

    const ctx = await readApplicationContext(vscodeToken)
    expect(ctx).toEqual({
      app: 'Visual Studio Code',
      title: 'incognito.test.ts — dovo-studio',
      file: '/Users/alice/My Repo/incognito.test.ts',
    })

    const [file, args, , stdin] = state.run.mock.calls[0]
    expect(file).toBe('/usr/bin/osascript')
    expect(args[0]).toBe('-l')
    expect(args[1]).toBe('JavaScript')
    expect(args[3]).not.toContain('com.microsoft.VSCode')
    expect(JSON.parse(stdin ?? '')).toEqual({
      pid: 2001,
      bundleId: 'com.microsoft.VSCode',
      launchTimeMs: 1700000000000,
      windowNumber: 42,
      isBrowser: false,
    })
  })

  it('strips userinfo, query, and hash from browser URLs and omits non-http schemes and vault files', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')

    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: true,
        app: 'Google Chrome',
        title: 'PR #42 - https://bob:secret@github.com/org/repo/pull/42?token=xyz#diff',
        document: '',
        webAreaUrl: 'https://bob:secret@github.com/org/repo/pull/42?token=xyz#diff-1',
        addressBarUrl: '',
      }),
      stderr: '',
    })

    expect(await readApplicationContext(chromeToken)).toEqual({
      app: 'Google Chrome',
      title: 'PR #42 - https://github.com/org/repo/pull/42',
      url: 'https://github.com/org/repo/pull/42',
    })

    // Non-http URL + remote file URL -> omitted
    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: true,
        app: 'Google Chrome',
        title: 'Settings',
        document: 'file://remote-host/share/doc.txt',
        webAreaUrl: 'chrome://settings/passwords',
        addressBarUrl: 'javascript:alert(1)',
      }),
      stderr: '',
    })

    expect(await readApplicationContext(chromeToken)).toEqual({
      app: 'Google Chrome',
      title: 'Settings',
    })

    // Vault file extension omitted
    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: true,
        app: 'Visual Studio Code',
        title: 'vault.kdbx',
        document: 'file:///Users/alice/vault.kdbx',
      }),
      stderr: '',
    })

    expect(await readApplicationContext(vscodeToken)).toEqual({
      app: 'Visual Studio Code',
      title: 'vault.kdbx',
    })
  })

  it('blocks private windows, focused password fields, and password manager bundles', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')

    const passwordManagerToken = encodeToken({
      v: 1,
      platform: 'darwin',
      pid: 3001,
      bundleId: 'com.1password.1password',
      launchTimeMs: 1700000000000,
      windowNumber: 9,
    })

    await expectContextError(readApplicationContext(passwordManagerToken), 'private')
    expect(state.run).not.toHaveBeenCalled()

    // Focused AXSecureTextField reported by script
    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: false,
        code: 'private',
        message: 'Password fields are excluded from application context.',
      }),
      stderr: '',
    })
    await expectContextError(readApplicationContext(chromeToken), 'private')

    // Private window detected by title
    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: true,
        app: 'Google Chrome',
        title: 'New Tab - Google Chrome (Incognito)',
        webAreaUrl: 'https://secret.example.com/private',
      }),
      stderr: '',
    })
    await expectContextError(readApplicationContext(chromeToken), 'private')

    // Permission denied & stale & missing osascript
    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({ ok: false, code: 'permission-denied', message: 'No AX' }),
      stderr: '',
    })
    await expectContextError(readApplicationContext(vscodeToken), 'permission-denied')

    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({ ok: false, code: 'stale', message: 'Closed' }),
      stderr: '',
    })
    await expectContextError(readApplicationContext(vscodeToken), 'stale')

    state.run.mockRejectedValueOnce(enoent('/usr/bin/osascript'))
    await expectContextError(readApplicationContext(vscodeToken), 'unsupported')
  })
})

describe('Windows application context (mocked)', () => {
  const explorerToken = encodeToken({
    v: 1,
    platform: 'win32',
    hwnd: '0x200a0',
    pid: 4100,
    startTicks: '638500000000000000',
    className: 'CabinetWClass',
  })

  const edgeToken = encodeToken({
    v: 1,
    platform: 'win32',
    hwnd: '0x300b0',
    pid: 4200,
    startTicks: '638500000000000000',
    className: 'Chrome_WidgetWin_1',
  })

  it('reads File Explorer path and passes window identity via stdin JSON', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    vi.stubEnv('SystemRoot', 'C:\\Windows')

    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: true,
        app: 'Windows Explorer',
        processName: 'explorer',
        title: 'Projects',
        document: 'file:///C:/Users/alice/My%20Projects',
        url: '',
      }),
      stderr: '',
    })

    expect(await readApplicationContext(explorerToken)).toEqual({
      app: 'Windows Explorer',
      title: 'Projects',
      file: 'C:\\Users\\alice\\My Projects',
    })

    const [file, args, , stdin] = state.run.mock.calls[0]
    expect(file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(args).toContain('-NonInteractive')
    expect(args.at(-1)).not.toContain('0x200a0')
    expect(JSON.parse(stdin ?? '')).toEqual({
      hwnd: '0x200a0',
      pid: 4100,
      startTicks: '638500000000000000',
      className: 'CabinetWClass',
    })
  })

  it('strips query/hash from schemeless browser address bar URL and blocks InPrivate, password fields, and vaults', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')

    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: true,
        app: 'Microsoft Edge',
        processName: 'msedge',
        title: 'Issues - GitHub',
        document: '',
        url: 'github.com/org/repo/issues/9?auth=secret#top',
      }),
      stderr: '',
    })

    expect(await readApplicationContext(edgeToken)).toEqual({
      app: 'Microsoft Edge',
      title: 'Issues - GitHub',
      url: 'https://github.com/org/repo/issues/9',
    })

    // Typed search draft (contains spaces) is not returned as URL
    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: true,
        app: 'Microsoft Edge',
        processName: 'msedge',
        title: 'New Tab',
        document: '',
        url: 'my secret search query',
      }),
      stderr: '',
    })
    expect(await readApplicationContext(edgeToken)).toEqual({
      app: 'Microsoft Edge',
      title: 'New Tab',
    })

    // InPrivate window blocked
    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: true,
        app: 'Microsoft Edge',
        processName: 'msedge',
        title: 'Bank Login - InPrivate',
        url: 'https://bank.example.com/login',
      }),
      stderr: '',
    })
    await expectContextError(readApplicationContext(edgeToken), 'private')

    // Password manager process blocked
    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: true,
        app: 'KeePassXC',
        processName: 'KeePassXC',
        title: 'Personal.kdbx - KeePassXC',
      }),
      stderr: '',
    })
    await expectContextError(readApplicationContext(edgeToken), 'private')

    // Password field blocked
    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: false,
        code: 'private',
        message: 'Password fields are excluded from application context.',
      }),
      stderr: '',
    })
    await expectContextError(readApplicationContext(edgeToken), 'private')

    // Stale window & missing PowerShell
    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({ ok: false, code: 'stale', message: 'Gone' }),
      stderr: '',
    })
    await expectContextError(readApplicationContext(edgeToken), 'stale')

    state.run.mockRejectedValueOnce(enoent('powershell.exe'))
    await expectContextError(readApplicationContext(edgeToken), 'unsupported')
  })
})

describe('Linux X11 application context (mocked)', () => {
  function setupLinuxEnv() {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    vi.stubEnv('WAYLAND_DISPLAY', '')
    vi.stubEnv('XDG_SESSION_TYPE', 'x11')
    vi.stubEnv('DISPLAY', ':99')
  }

  const codeToken = encodeToken({
    v: 1,
    platform: 'linux',
    wid: '0x400101',
    pid: 5100,
    wmClass: 'code Code',
  })

  const firefoxToken = encodeToken({
    v: 1,
    platform: 'linux',
    wid: '0x400202',
    pid: 5200,
    wmClass: 'Navigator firefox',
  })

  it('verifies X11 identity via launcher-windows and sanitizes octal/UTF-8 titles and embedded URLs', async () => {
    setupLinuxEnv()

    state.run
      .mockResolvedValueOnce({
        stdout: [
          '_NET_WM_PID(CARDINAL) = 5100',
          'WM_CLASS(STRING) = "code", "Code"',
          '_NET_WM_STATE(ATOM) = ',
          '_NET_WM_WINDOW_TYPE(ATOM) = _NET_WM_WINDOW_TYPE_NORMAL',
        ].join('\n'),
        stderr: '',
      })
      .mockResolvedValueOnce({
        stdout: [
          '_NET_WM_NAME(UTF8_STRING) = "launcher-context.ts \\342\\200\\224 https://u:p@example.com/a?tok=1#h"',
          'WM_NAME(STRING) = "fallback"',
          'WM_CLASS(STRING) = "code", "Code"',
        ].join('\n'),
        stderr: '',
      })

    const ctx = await readApplicationContext(codeToken)
    expect(ctx).toEqual({
      app: 'Code',
      title: 'launcher-context.ts — https://example.com/a',
    })
    expect(state.run).toHaveBeenCalledTimes(2)
    expect(state.run.mock.calls[0][0]).toBe('xprop')
    expect(state.run.mock.calls[1][1]).toEqual([
      '-id',
      '0x400101',
      '_NET_WM_NAME',
      'WM_NAME',
      'WM_CLASS',
    ])
  })

  it('decodes the same octal class bytes for identity and context', async () => {
    setupLinuxEnv()
    const stdout = '_NET_WM_PID(CARDINAL) = 5100\nWM_CLASS(STRING) = "code", "Caf\\303\\251"'
    state.run
      .mockResolvedValueOnce({ stdout, stderr: '' })
      .mockResolvedValueOnce({ stdout, stderr: '' })
    const token = encodeToken({
      v: 1,
      platform: 'linux',
      wid: '0x400101',
      pid: 5100,
      wmClass: 'code Café',
    })
    expect(await readApplicationContext(token)).toMatchObject({ app: 'Café' })
  })

  it('rejects private browser windows, password managers, stale windows, and missing xprop', async () => {
    setupLinuxEnv()

    // Password manager token fast-rejected without calling xprop
    const keepassToken = encodeToken({
      v: 1,
      platform: 'linux',
      wid: '0x400303',
      pid: 5300,
      wmClass: 'org.keepassxc.KeePassXC org.keepassxc.KeePassXC',
    })
    await expectContextError(readApplicationContext(keepassToken), 'private')
    expect(state.run).not.toHaveBeenCalled()

    // Private browsing title on Firefox
    state.run
      .mockResolvedValueOnce({
        stdout: [
          '_NET_WM_PID(CARDINAL) = 5200',
          'WM_CLASS(STRING) = "Navigator", "firefox"',
          '_NET_WM_STATE(ATOM) = ',
          '_NET_WM_WINDOW_TYPE(ATOM) = _NET_WM_WINDOW_TYPE_NORMAL',
        ].join('\n'),
        stderr: '',
      })
      .mockResolvedValueOnce({
        stdout: [
          '_NET_WM_NAME(UTF8_STRING) = "Mozilla Firefox (Private Browsing)"',
          'WM_CLASS(STRING) = "Navigator", "firefox"',
        ].join('\n'),
        stderr: '',
      })
    await expectContextError(readApplicationContext(firefoxToken), 'private')

    // PID mismatch -> stale
    state.run.mockResolvedValueOnce({
      stdout: [
        '_NET_WM_PID(CARDINAL) = 9999',
        'WM_CLASS(STRING) = "code", "Code"',
        '_NET_WM_STATE(ATOM) = ',
      ].join('\n'),
      stderr: '',
    })
    await expectContextError(readApplicationContext(codeToken), 'stale')

    // Missing xprop -> unsupported
    state.run.mockRejectedValueOnce(enoent('xprop'))
    await expectContextError(readApplicationContext(codeToken), 'unsupported')
  })
})

describe('Disposable Xvfb + Openbox live integration', () => {
  const isDisposableXvfb =
    process.platform === 'linux' && Boolean(process.env.XAUTHORITY?.includes('xvfb-run'))

  it.runIf(isDisposableXvfb)(
    'captures a disposable X11 window, reads safe app/title, and rejects after closure',
    async () => {
      state.useRealExec = true
      vi.stubEnv('WAYLAND_DISPLAY', '')

      const children: ChildProcess[] = []
      const killAll = () => {
        for (const child of children) {
          if (!child.killed) child.kill('SIGTERM')
        }
      }
      const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

      async function waitForActiveWindow(): Promise<string> {
        for (let attempt = 0; attempt < 30; attempt++) {
          const id = await captureWindow()
          if (id) return id
          await sleep(100)
        }
        throw new Error('Timed out waiting for disposable X11 window')
      }

      try {
        const openbox = spawn('openbox', [], { stdio: 'ignore' })
        children.push(openbox)
        await sleep(400)

        const xmessage = spawn(
          'xmessage',
          ['-title', 'Dovo Context Probe', '-geometry', '320x200+80+80', 'ok'],
          { stdio: 'ignore' },
        )
        children.push(xmessage)

        const token = await waitForActiveWindow()
        const ctx = await readApplicationContext(token)
        expect(ctx).toEqual({
          app: 'Xmessage',
          title: 'Dovo Context Probe',
        })

        xmessage.kill('SIGKILL')
        await new Promise((resolve) => xmessage.once('exit', resolve))
        await sleep(100)

        await expectContextError(readApplicationContext(token), 'stale')
      } finally {
        killAll()
      }
    },
    15000,
  )
})
