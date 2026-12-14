import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { promisify } from 'node:util'
import {
  captureWindow,
  manageWindow,
  WindowManagementError,
  type WindowAction,
} from './launcher-windows.js'

type ExecMock = (
  file: string,
  args: string[],
  options: Record<string, unknown>,
) => Promise<{ stdout: string; stderr: string }>

const state = vi.hoisted(() => ({
  useRealExec: false,
  run: vi.fn<ExecMock>(),
}))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const { promisify: promisifyUtil } = await import('node:util')
  const realExecFile = promisifyUtil(actual.execFile)
  const execute = vi.fn<typeof actual.execFile>()
  Object.defineProperty(execute, promisifyUtil.custom, {
    value: (file: string, args: string[], options: Record<string, unknown>) =>
      state.useRealExec ? realExecFile(file, args, options) : state.run(file, args, options),
  })
  return { ...actual, execFile: execute }
})

afterEach(() => {
  state.useRealExec = false
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  state.run.mockReset()
})

function enoent(command: string): NodeJS.ErrnoException {
  const err = new Error(`spawn ${command} ENOENT`) as NodeJS.ErrnoException
  err.code = 'ENOENT'
  return err
}

function makeXwininfo(
  x: number,
  y: number,
  width: number,
  height: number,
  mapState = 'IsViewable',
) {
  return [
    `  Absolute upper-left X:  ${x}`,
    `  Absolute upper-left Y:  ${y}`,
    `  Width: ${width}`,
    `  Height: ${height}`,
    `  Map State: ${mapState}`,
  ].join('\n')
}

function makeXpropWindow(opts: {
  pid?: number | null
  wmClass?: [string, string] | null
  states?: string[]
  extents?: [number, number, number, number]
  types?: string[]
}) {
  const lines: string[] = []
  lines.push(
    opts.pid === null || opts.pid === undefined
      ? '_NET_WM_PID:  not found.'
      : `_NET_WM_PID(CARDINAL) = ${opts.pid}`,
  )
  lines.push(
    opts.wmClass
      ? `WM_CLASS(STRING) = "${opts.wmClass[0]}", "${opts.wmClass[1]}"`
      : 'WM_CLASS:  not found.',
  )
  lines.push(`_NET_WM_STATE(ATOM) = ${(opts.states ?? []).join(', ')}`)
  if (opts.extents) {
    lines.push(`_NET_FRAME_EXTENTS(CARDINAL) = ${opts.extents.join(', ')}`)
  }
  if (opts.types && opts.types.length > 0) {
    lines.push(`_NET_WM_WINDOW_TYPE(ATOM) = ${opts.types.join(', ')}`)
  }
  return lines.join('\n')
}

async function expectWindowError(promise: Promise<unknown>, code: WindowManagementError['code']) {
  const error = await promise.then(
    () => null,
    (err: unknown) => err,
  )
  expect(error).toBeInstanceOf(WindowManagementError)
  expect((error as WindowManagementError).code).toBe(code)
  return error as WindowManagementError
}

describe('Linux X11 window management (mocked)', () => {
  function setupLinuxEnv() {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    vi.stubEnv('WAYLAND_DISPLAY', '')
    vi.stubEnv('XDG_SESSION_TYPE', 'x11')
    vi.stubEnv('DISPLAY', ':99')
  }

  it('captures an active X11 window and ignores desktop, dock, hidden, and zero windows', async () => {
    setupLinuxEnv()

    state.run
      .mockResolvedValueOnce({
        stdout: '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x400101\n',
        stderr: '',
      })
      .mockResolvedValueOnce({
        stdout: makeXpropWindow({
          pid: 4242,
          wmClass: ['code', 'Code'],
          types: ['_NET_WM_WINDOW_TYPE_NORMAL'],
        }),
        stderr: '',
      })
      .mockResolvedValueOnce({ stdout: makeXwininfo(100, 120, 800, 600), stderr: '' })

    const id = await captureWindow()
    expect(id).toBeTypeOf('string')
    expect(id?.startsWith('dovo-win:v1:')).toBe(true)

    // 0x0 active window -> undefined
    state.run.mockResolvedValueOnce({
      stdout: '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x0\n',
      stderr: '',
    })
    expect(await captureWindow()).toBeUndefined()

    // Desktop window -> undefined
    state.run
      .mockResolvedValueOnce({
        stdout: '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x400102\n',
        stderr: '',
      })
      .mockResolvedValueOnce({
        stdout: makeXpropWindow({
          pid: 100,
          wmClass: ['desktop', 'Desktop'],
          types: ['_NET_WM_WINDOW_TYPE_DESKTOP'],
        }),
        stderr: '',
      })
    expect(await captureWindow()).toBeUndefined()

    // Hidden window -> undefined
    state.run
      .mockResolvedValueOnce({
        stdout: '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x400103\n',
        stderr: '',
      })
      .mockResolvedValueOnce({
        stdout: makeXpropWindow({
          pid: 101,
          wmClass: ['app', 'App'],
          states: ['_NET_WM_STATE_HIDDEN'],
        }),
        stderr: '',
      })
    expect(await captureWindow()).toBeUndefined()
  })

  it('snaps left, right, maximizes, moves to next display, and restores original geometry with frame extents', async () => {
    setupLinuxEnv()

    const win = {
      wid: '0x400201',
      pid: 5100,
      wmClass: ['firefox', 'Navigator'] as [string, string],
      extents: [2, 2, 24, 4] as [number, number, number, number],
      // Outer rect: (100, 120, 800, 600) => client (102, 144, 796, 572)
      clientX: 102,
      clientY: 144,
      clientW: 796,
      clientH: 572,
      maximized: false,
    }

    const xrandrOutput = [
      'Screen 0: minimum 1 x 1, current 3840 x 1080, maximum 8192 x 8192',
      'DP-2 connected 1920x1080+1920+0 (normal left inverted right)',
      'DP-1 connected primary 1921x1080+0+0 (normal left inverted right)',
    ].join('\n')

    const xdotoolCalls: string[][] = []
    const wmctrlCalls: string[][] = []

    state.run.mockImplementation(async (file, args) => {
      if (file === 'xprop' && args[0] === '-root' && args[1] === '_NET_ACTIVE_WINDOW') {
        return { stdout: `_NET_ACTIVE_WINDOW(WINDOW): window id # ${win.wid}\n`, stderr: '' }
      }
      if (file === 'xprop' && args[0] === '-root' && args[1] === '_NET_WORKAREA') {
        return {
          stdout:
            '_NET_CURRENT_DESKTOP(CARDINAL) = 0\n_NET_WORKAREA(CARDINAL) = 0, 28, 3841, 1052\n',
          stderr: '',
        }
      }
      if (file === 'xprop' && args[0] === '-id' && args[1] === win.wid) {
        return {
          stdout: makeXpropWindow({
            pid: win.pid,
            wmClass: win.wmClass,
            extents: win.extents,
            states: win.maximized
              ? ['_NET_WM_STATE_MAXIMIZED_VERT', '_NET_WM_STATE_MAXIMIZED_HORZ']
              : [],
          }),
          stderr: '',
        }
      }
      if (file === 'xwininfo' && args[1] === win.wid) {
        return {
          stdout: makeXwininfo(win.clientX, win.clientY, win.clientW, win.clientH),
          stderr: '',
        }
      }
      if (file === 'xrandr') {
        return { stdout: xrandrOutput, stderr: '' }
      }
      if (file === 'xdotool') {
        xdotoolCalls.push(args)
        if (args[0] === 'windowmove') {
          win.clientX = Number(args[4]) + win.extents[0]
          win.clientY = Number(args[5]) + win.extents[2]
        } else if (args[0] === 'windowsize') {
          win.clientW = Number(args[4])
          win.clientH = Number(args[5])
        }
        return { stdout: '', stderr: '' }
      }
      if (file === 'wmctrl') {
        wmctrlCalls.push(args)
        if (args[4]?.startsWith('add,maximized')) {
          win.maximized = true
        } else if (args[4]?.startsWith('remove,maximized')) {
          win.maximized = false
        }
        return { stdout: '', stderr: '' }
      }
      throw new Error(`Unexpected command: ${file} ${args.join(' ')}`)
    })

    const id = await captureWindow()
    expect(id).toBeDefined()

    // Snap left on odd-width primary (1921x1052 at 0,28) => outer (0, 28, 960, 1052)
    await manageWindow(id!, 'left')
    expect(win.clientX - win.extents[0]).toBe(0)
    expect(win.clientY - win.extents[2]).toBe(28)
    expect(win.clientW + win.extents[0] + win.extents[1]).toBe(960)
    expect(win.clientH + win.extents[2] + win.extents[3]).toBe(1052)

    // Snap right => outer (960, 28, 961, 1052) without gap or overlap
    await manageWindow(id!, 'right')
    expect(win.clientX - win.extents[0]).toBe(960)
    expect(win.clientY - win.extents[2]).toBe(28)
    expect(win.clientW + win.extents[0] + win.extents[1]).toBe(961)
    expect(win.clientH + win.extents[2] + win.extents[3]).toBe(1052)

    // Move to next display (DP-2 at 1920,28 size 1920x1052), preserving right-edge relative alignment
    await manageWindow(id!, 'next-display')
    expect(win.clientX - win.extents[0]).toBe(1920 + (1920 - 961))
    expect(win.clientY - win.extents[2]).toBe(28)
    expect(win.clientW + win.extents[0] + win.extents[1]).toBe(961)
    expect(win.clientH + win.extents[2] + win.extents[3]).toBe(1052)

    // Maximize via wmctrl
    await manageWindow(id!, 'maximize')
    expect(win.maximized).toBe(true)
    expect(wmctrlCalls.at(-1)).toEqual([
      '-i',
      '-r',
      win.wid,
      '-b',
      'add,maximized_vert,maximized_horz',
    ])

    // Restore after chained snaps + maximize => unmaximizes and restores ORIGINAL (100, 120, 800, 600)
    await manageWindow(id!, 'restore')
    expect(win.maximized).toBe(false)
    expect(win.clientX - win.extents[0]).toBe(100)
    expect(win.clientY - win.extents[2]).toBe(120)
    expect(win.clientW + win.extents[0] + win.extents[1]).toBe(800)
    expect(win.clientH + win.extents[2] + win.extents[3]).toBe(600)

    // Every xdotool move/size call uses `--` before window id and coordinates
    for (const call of xdotoolCalls) {
      expect(call[2]).toBe('--')
      expect(call[3]).toBe(win.wid)
    }

    // Restoring again with nothing saved throws no-saved-geometry
    await expectWindowError(manageWindow(id!, 'restore'), 'no-saved-geometry')
  })

  it('refreshes saved original geometry if user manually moved the window after snapping', async () => {
    setupLinuxEnv()

    const win = { wid: '0x400202', pid: 5200, wmClass: ['term', 'Term'] as [string, string] }
    let rect = { x: 100, y: 100, w: 600, h: 400 }

    state.run.mockImplementation(async (file, args) => {
      if (file === 'xprop' && args[1] === '_NET_ACTIVE_WINDOW') {
        return { stdout: `_NET_ACTIVE_WINDOW(WINDOW): window id # ${win.wid}\n`, stderr: '' }
      }
      if (file === 'xprop' && args[1] === '_NET_WORKAREA') {
        return { stdout: '_NET_WORKAREA(CARDINAL) = 0, 0, 1600, 900\n', stderr: '' }
      }
      if (file === 'xprop' && args[0] === '-id') {
        return { stdout: makeXpropWindow({ pid: win.pid, wmClass: win.wmClass }), stderr: '' }
      }
      if (file === 'xwininfo') {
        return { stdout: makeXwininfo(rect.x, rect.y, rect.w, rect.h), stderr: '' }
      }
      if (file === 'xrandr') {
        return { stdout: 'DP-1 connected primary 1600x900+0+0\n', stderr: '' }
      }
      if (file === 'xdotool') {
        if (args[0] === 'windowmove') {
          rect = { ...rect, x: Number(args[4]), y: Number(args[5]) }
        } else if (args[0] === 'windowsize') {
          rect = { ...rect, w: Number(args[4]), h: Number(args[5]) }
        }
        return { stdout: '', stderr: '' }
      }
      throw enoent(file)
    })

    const id = await captureWindow()
    await manageWindow(id!, 'left')
    expect(rect).toEqual({ x: 0, y: 0, w: 800, h: 900 })

    // User drags the window manually to a new floating position
    rect = { x: 350, y: 200, w: 700, h: 500 }

    // Next snap records the user's new manual position; maximize falls back to xdotool when wmctrl ENOENT
    await manageWindow(id!, 'maximize')
    expect(rect).toEqual({ x: 0, y: 0, w: 1600, h: 900 })

    // Restore returns to the user's manual position (350, 200, 700, 500)
    await manageWindow(id!, 'restore')
    expect(rect).toEqual({ x: 350, y: 200, w: 700, h: 500 })
  })

  it('refuses to act when X11 window identity is stale (closed, PID recycled, or WM_CLASS changed)', async () => {
    setupLinuxEnv()

    const wid = '0x400301'
    state.run
      .mockResolvedValueOnce({
        stdout: `_NET_ACTIVE_WINDOW(WINDOW): window id # ${wid}\n`,
        stderr: '',
      })
      .mockResolvedValueOnce({
        stdout: makeXpropWindow({ pid: 7000, wmClass: ['editor', 'Editor'] }),
        stderr: '',
      })
      .mockResolvedValueOnce({ stdout: makeXwininfo(50, 50, 500, 400), stderr: '' })

    const id = await captureWindow()
    expect(id).toBeDefined()
    state.run.mockReset()

    // Case 1: PID changed (recycled XID)
    state.run.mockResolvedValueOnce({
      stdout: makeXpropWindow({ pid: 9999, wmClass: ['editor', 'Editor'] }),
      stderr: '',
    })
    await expectWindowError(manageWindow(id!, 'left'), 'stale')
    expect(state.run).toHaveBeenCalledTimes(1)

    // Case 2: WM_CLASS changed
    state.run.mockReset()
    state.run.mockResolvedValueOnce({
      stdout: makeXpropWindow({ pid: 7000, wmClass: ['other', 'Other'] }),
      stderr: '',
    })
    await expectWindowError(manageWindow(id!, 'left'), 'stale')
    expect(state.run).toHaveBeenCalledTimes(1)

    // Case 3: Window destroyed (xprop exits non-zero)
    state.run.mockReset()
    state.run.mockRejectedValueOnce(new Error('BadWindow'))
    await expectWindowError(manageWindow(id!, 'left'), 'stale')
    expect(state.run).toHaveBeenCalledTimes(1)
  })

  it('handles negative monitor coordinates, wmctrl fallback, single-display next-display, and missing tools gracefully', async () => {
    setupLinuxEnv()

    const wid = '0x400401'
    state.run
      .mockResolvedValueOnce({
        stdout: `_NET_ACTIVE_WINDOW(WINDOW): window id # ${wid}\n`,
        stderr: '',
      })
      .mockResolvedValueOnce({
        stdout: makeXpropWindow({ pid: 8100, wmClass: ['app', 'App'] }),
        stderr: '',
      })
      .mockResolvedValueOnce({ stdout: makeXwininfo(-1800, 100, 800, 600), stderr: '' })

    const id = await captureWindow()
    expect(id).toBeDefined()

    // Single display on negative coordinates -> next-display throws unsupported without mutating
    const calls: string[] = []
    state.run.mockImplementation(async (file, args) => {
      calls.push(`${file} ${args.join(' ')}`)
      if (file === 'xprop' && args[0] === '-id') {
        return { stdout: makeXpropWindow({ pid: 8100, wmClass: ['app', 'App'] }), stderr: '' }
      }
      if (file === 'xwininfo') {
        return { stdout: makeXwininfo(-1800, 100, 800, 600), stderr: '' }
      }
      if (file === 'xrandr') {
        return { stdout: 'DP-1 connected primary 1920x1080-1920+0\n', stderr: '' }
      }
      if (file === 'xprop' && args[1] === '_NET_WORKAREA') {
        return { stdout: '_NET_WORKAREA: not found.\n', stderr: '' }
      }
      if (file === 'xdotool') throw enoent('xdotool')
      if (file === 'wmctrl') return { stdout: '', stderr: '' }
      throw enoent(file)
    })

    await expectWindowError(manageWindow(id!, 'next-display'), 'unsupported')
    expect(calls.some((c) => c.startsWith('xdotool') || c.startsWith('wmctrl'))).toBe(false)

    // Left snap falls back to wmctrl -e with negative X when xdotool is ENOENT
    calls.length = 0
    await manageWindow(id!, 'left')
    expect(calls).toContain(`wmctrl -i -r ${wid} -e 0,-1920,0,960,1080`)

    // Missing both xdotool and wmctrl -> clear unsupported error
    state.run.mockImplementation(async (file, args) => {
      if (file === 'xprop' && args[0] === '-id') {
        return { stdout: makeXpropWindow({ pid: 8100, wmClass: ['app', 'App'] }), stderr: '' }
      }
      if (file === 'xwininfo') {
        return { stdout: makeXwininfo(-1800, 100, 800, 600), stderr: '' }
      }
      if (file === 'xrandr') {
        return { stdout: 'DP-1 connected primary 1920x1080-1920+0\n', stderr: '' }
      }
      if (file === 'xprop' && args[1] === '_NET_WORKAREA') {
        return { stdout: '_NET_WORKAREA: not found.\n', stderr: '' }
      }
      throw enoent(file)
    })
    await expectWindowError(manageWindow(id!, 'right'), 'unsupported')
  })

  it('rejects fullscreen X11 windows without modifying them', async () => {
    setupLinuxEnv()

    const wid = '0x400501'
    state.run
      .mockResolvedValueOnce({
        stdout: `_NET_ACTIVE_WINDOW(WINDOW): window id # ${wid}\n`,
        stderr: '',
      })
      .mockResolvedValueOnce({
        stdout: makeXpropWindow({ pid: 8200, wmClass: ['player', 'Player'] }),
        stderr: '',
      })
      .mockResolvedValueOnce({ stdout: makeXwininfo(0, 0, 1920, 1080), stderr: '' })

    const id = await captureWindow()
    state.run.mockReset()
    state.run
      .mockResolvedValueOnce({
        stdout: makeXpropWindow({
          pid: 8200,
          wmClass: ['player', 'Player'],
          states: ['_NET_WM_STATE_FULLSCREEN'],
        }),
        stderr: '',
      })
      .mockResolvedValueOnce({ stdout: makeXwininfo(0, 0, 1920, 1080), stderr: '' })
      .mockResolvedValueOnce({ stdout: 'DP-1 connected primary 1920x1080+0+0\n', stderr: '' })
      .mockResolvedValueOnce({ stdout: '_NET_WORKAREA: not found.\n', stderr: '' })

    await expectWindowError(manageWindow(id!, 'left'), 'unsupported')
    expect(state.run).not.toHaveBeenCalledWith('xdotool', expect.anything(), expect.anything())
  })
})

describe('macOS JXA window management (mocked)', () => {
  it('captures, snaps, moves across displays, and restores via static osascript with argv JSON', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')

    const displays = [
      { id: '1', primary: true, workArea: { x: 0, y: 25, width: 1440, height: 825 } },
      { id: '2', primary: false, workArea: { x: 1440, y: 25, width: 1920, height: 1055 } },
    ]
    let bounds = { x: 120, y: 90, width: 900, height: 640 }
    const inspectedPayloads: Record<string, unknown>[] = []
    const appliedPayloads: Record<string, unknown>[] = []

    state.run.mockImplementation(async (file, args) => {
      expect(file).toBe('/usr/bin/osascript')
      expect(args[0]).toBe('-l')
      expect(args[1]).toBe('JavaScript')
      expect(args[2]).toBe('-e')
      expect(args[4]).toBe('--')
      const req = JSON.parse(args[5]) as Record<string, unknown>

      if (req.op === 'capture') {
        return {
          stdout: JSON.stringify({
            ok: true,
            window: {
              pid: 3100,
              bundleId: 'com.apple.Safari',
              launchTimeMs: 1734130000000,
              windowNumber: 7788,
            },
          }),
          stderr: '',
        }
      }
      if (req.op === 'inspect') {
        inspectedPayloads.push(req)
        return {
          stdout: JSON.stringify({
            ok: true,
            bounds,
            isMaximized: false,
            isFullscreen: false,
            displays,
          }),
          stderr: '',
        }
      }
      if (req.op === 'apply') {
        appliedPayloads.push(req)
        bounds = req.bounds as typeof bounds
        return { stdout: JSON.stringify({ ok: true }), stderr: '' }
      }
      throw new Error(`Unexpected op: ${String(req.op)}`)
    })

    const id = await captureWindow()
    expect(id).toBeDefined()

    await manageWindow(id!, 'left')
    expect(bounds).toEqual({ x: 0, y: 25, width: 720, height: 825 })

    await manageWindow(id!, 'maximize')
    expect(bounds).toEqual({ x: 0, y: 25, width: 1440, height: 825 })

    // Next display on a maximized macOS window expands to fill display 2's visibleFrame
    await manageWindow(id!, 'next-display')
    expect(bounds).toEqual({ x: 1440, y: 25, width: 1920, height: 1055 })

    // Restore returns to original pre-snap bounds on display 1
    await manageWindow(id!, 'restore')
    expect(bounds).toEqual({ x: 120, y: 90, width: 900, height: 640 })
    expect(inspectedPayloads).toHaveLength(4)
    expect(inspectedPayloads[0]).toMatchObject({ windowNumber: 7788, bundleId: 'com.apple.Safari' })
    expect(appliedPayloads).toHaveLength(4)
  })

  it('surfaces macOS Accessibility permission denial and stale windows cleanly', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')

    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: true,
        window: {
          pid: 3200,
          bundleId: 'com.apple.Notes',
          launchTimeMs: 1734130000000,
          windowNumber: 8899,
        },
      }),
      stderr: '',
    })
    const id = await captureWindow()

    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: false,
        code: 'permission-denied',
        message: 'Accessibility permission is required.',
      }),
      stderr: '',
    })
    const err = await expectWindowError(manageWindow(id!, 'right'), 'permission-denied')
    expect(err.message).toMatch(/Accessibility/)

    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: false,
        code: 'stale',
        message: 'The target window is no longer available.',
      }),
      stderr: '',
    })
    await expectWindowError(manageWindow(id!, 'right'), 'stale')
  })
})

describe('Windows Win32 PowerShell window management (mocked)', () => {
  it('captures and manages windows via static PowerShell script with JSON in env', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    vi.stubEnv('SystemRoot', 'C:\\Windows')

    const displays = [
      { id: '\\\\.\\DISPLAY1', primary: true, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
      {
        id: '\\\\.\\DISPLAY2',
        primary: false,
        workArea: { x: 1920, y: 0, width: 2560, height: 1400 },
      },
    ]
    let bounds = { x: 200, y: 150, width: 1000, height: 700 }
    let isMaximized = false
    const inspected: Record<string, unknown>[] = []
    const applied: Record<string, unknown>[] = []

    state.run.mockImplementation(async (file, args, options) => {
      expect(file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
      expect(args.slice(0, 4)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'])
      expect(options.windowsHide).toBe(true)
      const env = options.env as Record<string, string>
      const req = JSON.parse(env.DOVO_WINDOW_INPUT) as Record<string, unknown>

      if (req.op === 'capture') {
        // Prefix with UTF-8 BOM to verify BOM stripping
        return {
          stdout:
            '\uFEFF' +
            JSON.stringify({
              ok: true,
              window: {
                hwnd: '0x001204A8',
                pid: 6400,
                startTicks: '133780000000000000',
                className: 'Chrome_WidgetWin_1',
              },
            }),
          stderr: '',
        }
      }
      if (req.op === 'inspect') {
        inspected.push(req)
        return {
          stdout: JSON.stringify({
            ok: true,
            bounds,
            isMaximized,
            isFullscreen: false,
            displays,
          }),
          stderr: '',
        }
      }
      if (req.op === 'apply') {
        applied.push(req)
        if (req.kind === 'maximize') {
          isMaximized = true
          bounds = req.bounds as typeof bounds
        } else if (req.kind === 'bounds') {
          isMaximized = false
          bounds = req.bounds as typeof bounds
        } else if (req.kind === 'unmaximize') {
          isMaximized = false
        }
        return { stdout: JSON.stringify({ ok: true }), stderr: '' }
      }
      throw new Error(`Unexpected op: ${String(req.op)}`)
    })

    const id = await captureWindow()
    expect(id).toBeDefined()

    // Maximize on display 1
    await manageWindow(id!, 'maximize')
    expect(isMaximized).toBe(true)
    expect(inspected[0]).toMatchObject({ hwnd: '0x1204a8', className: 'Chrome_WidgetWin_1' })
    expect(applied.at(-1)).toMatchObject({ kind: 'maximize', moveFirst: false })

    // Move maximized window to display 2 => moveFirst: true + re-maximize
    await manageWindow(id!, 'next-display')
    expect(isMaximized).toBe(true)
    expect(applied.at(-1)).toMatchObject({
      kind: 'maximize',
      moveFirst: true,
      bounds: displays[1].workArea,
    })

    // Snap right on display 2 => unmaximizeFirst: true
    await manageWindow(id!, 'right')
    expect(isMaximized).toBe(false)
    expect(applied.at(-1)).toMatchObject({
      kind: 'bounds',
      unmaximizeFirst: true,
      bounds: { x: 1920 + 1280, y: 0, width: 1280, height: 1400 },
    })

    // Restore returns to original (200, 150, 1000, 700) on display 1
    await manageWindow(id!, 'restore')
    expect(applied.at(-1)).toMatchObject({
      kind: 'bounds',
      unmaximizeFirst: false,
      bounds: { x: 200, y: 150, width: 1000, height: 700 },
    })
  })

  it('unmaximizes an OS-maximized window on restore even without prior saved geometry and surfaces UIPI elevation errors', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')

    state.run.mockResolvedValueOnce({
      stdout: JSON.stringify({
        ok: true,
        window: {
          hwnd: '0x220010',
          pid: 6500,
          startTicks: '133780000000000001',
          className: 'Notepad',
        },
      }),
      stderr: '',
    })
    const id = await captureWindow()

    // Already maximized externally -> restore sends unmaximize
    state.run
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          ok: true,
          bounds: { x: 0, y: 0, width: 1920, height: 1040 },
          isMaximized: true,
          isFullscreen: false,
          displays: [
            { id: '1', primary: true, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
          ],
        }),
        stderr: '',
      })
      .mockResolvedValueOnce({ stdout: JSON.stringify({ ok: true }), stderr: '' })

    await manageWindow(id!, 'restore')
    const lastEnv = state.run.mock.calls.at(-1)?.[2].env as Record<string, string>
    expect(JSON.parse(lastEnv.DOVO_WINDOW_INPUT)).toMatchObject({ op: 'apply', kind: 'unmaximize' })

    // Elevated window permission denied
    state.run
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          ok: true,
          bounds: { x: 100, y: 100, width: 800, height: 600 },
          isMaximized: false,
          isFullscreen: false,
          displays: [
            { id: '1', primary: true, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
          ],
        }),
        stderr: '',
      })
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          ok: false,
          code: 'permission-denied',
          message: 'Cannot move or resize an elevated window.',
        }),
        stderr: '',
      })

    await expectWindowError(manageWindow(id!, 'left'), 'permission-denied')
  })
})

describe('Cross-platform validation, Wayland, and unsupported environments', () => {
  it('returns undefined on capture and throws unsupported on manage under Wayland without spawning subprocesses', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    vi.stubEnv('WAYLAND_DISPLAY', 'wayland-0')
    vi.stubEnv('DISPLAY', ':0')

    expect(await captureWindow()).toBeUndefined()
    const err = await expectWindowError(manageWindow('anything', 'left'), 'unsupported')
    expect(err.message).toMatch(/Wayland/)
    expect(state.run).not.toHaveBeenCalled()
  })

  it('handles unsupported OS platforms gracefully without spawning subprocesses', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('freebsd')

    expect(await captureWindow()).toBeUndefined()
    const err = await expectWindowError(manageWindow('anything', 'maximize'), 'unsupported')
    expect(err.message).toMatch(/freebsd/)
    expect(state.run).not.toHaveBeenCalled()
  })

  it('rejects malformed, shell-injection, and cross-platform window IDs before running any OS command', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    vi.stubEnv('WAYLAND_DISPLAY', '')
    vi.stubEnv('DISPLAY', ':99')

    const darwinToken =
      'dovo-win:v1:' +
      Buffer.from(
        JSON.stringify({
          v: 1,
          platform: 'darwin',
          pid: 123,
          bundleId: 'com.apple.Finder',
          launchTimeMs: 1000,
          windowNumber: 1,
        }),
        'utf8',
      ).toString('base64url')

    for (const badId of ['', '0x1234', '; rm -rf /', 'dovo-win:v1:!!!', darwinToken]) {
      await expectWindowError(manageWindow(badId, 'left'), 'stale')
    }

    await expectWindowError(manageWindow('anything', 'invalid' as WindowAction), 'unsupported')
    expect(state.run).not.toHaveBeenCalled()
  })
})

describe('Disposable Xvfb + Openbox live integration', () => {
  const isDisposableXvfb =
    process.platform === 'linux' && Boolean(process.env.XAUTHORITY?.includes('xvfb-run'))

  it.runIf(isDisposableXvfb)(
    'captures, snaps left/right, maximizes, restores, and detects stale closure on a real X11 window',
    async () => {
      state.useRealExec = true
      vi.stubEnv('WAYLAND_DISPLAY', '')
      const actualChildProcess =
        await vi.importActual<typeof import('node:child_process')>('node:child_process')
      const realExec = promisify(actualChildProcess.execFile)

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
        throw new Error('Timed out waiting for X11 window to become active')
      }

      async function readOuterBounds(wid: string) {
        const target = wid === 'root' ? ['-root'] : ['-id', wid]
        const [infoOut, propOut] = await Promise.all([
          realExec('xwininfo', target, { encoding: 'utf8' }),
          realExec('xprop', [...target, '_NET_FRAME_EXTENTS'], { encoding: 'utf8' }),
        ])
        const absX = Number(/Absolute upper-left X:\s*(-?\d+)/.exec(infoOut.stdout)?.[1])
        const absY = Number(/Absolute upper-left Y:\s*(-?\d+)/.exec(infoOut.stdout)?.[1])
        const w = Number(/Width:\s*(\d+)/.exec(infoOut.stdout)?.[1])
        const h = Number(/Height:\s*(\d+)/.exec(infoOut.stdout)?.[1])
        const ext = /=\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+)/.exec(propOut.stdout)
        const left = ext ? Number(ext[1]) : 0
        const right = ext ? Number(ext[2]) : 0
        const top = ext ? Number(ext[3]) : 0
        const bottom = ext ? Number(ext[4]) : 0
        return {
          x: absX - left,
          y: absY - top,
          width: w + left + right,
          height: h + top + bottom,
        }
      }

      try {
        const openbox = spawn('openbox', [], { stdio: 'ignore' })
        children.push(openbox)
        await sleep(400)

        const xmessage = spawn('xmessage', ['-geometry', '400x300+120+100', 'LauncherWindowTest'], {
          stdio: 'ignore',
        })
        children.push(xmessage)

        const id = await waitForActiveWindow()
        const decoded = JSON.parse(
          Buffer.from(id.slice('dovo-win:v1:'.length), 'base64url').toString('utf8'),
        ) as { wid: string }

        const initial = await readOuterBounds(decoded.wid)
        expect(initial.x).toBe(120)
        expect(initial.y).toBe(100)

        const screen = await readOuterBounds('root')
        const half = Math.floor(screen.width / 2)
        await manageWindow(id, 'left')
        expect(await readOuterBounds(decoded.wid)).toEqual({ ...screen, width: half })

        await manageWindow(id, 'right')
        expect(await readOuterBounds(decoded.wid)).toEqual({
          ...screen,
          x: half,
          width: screen.width - half,
        })

        await manageWindow(id, 'maximize')
        expect(await readOuterBounds(decoded.wid)).toEqual(screen)

        await manageWindow(id, 'restore')
        expect(await readOuterBounds(decoded.wid)).toEqual(initial)

        // Close xmessage and verify stale identity refuses to act
        xmessage.kill('SIGKILL')
        await new Promise((resolve) => xmessage.once('exit', resolve))
        await sleep(100)
        await expectWindowError(manageWindow(id, 'left'), 'stale')
      } finally {
        killAll()
      }
    },
    15000,
  )
})
