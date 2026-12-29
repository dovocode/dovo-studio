import { expect, it, vi } from 'vite-plus/test'
import {
  forwardWindowActivation,
  runtimeEnvironment,
  useLinuxXWayland,
} from './linux-window-backend'

it('uses XWayland on a Wayland desktop with an available X display', () => {
  expect(useLinuxXWayland('linux', { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }, false)).toBe(
    true,
  )
  expect(useLinuxXWayland('linux', { XDG_SESSION_TYPE: 'wayland', DISPLAY: ':0' }, false)).toBe(
    true,
  )
})

it('keeps explicit backends, pure Wayland, X11 and other platforms unchanged', () => {
  const environment = { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }
  expect(useLinuxXWayland('linux', environment, true)).toBe(false)
  expect(
    useLinuxXWayland('linux', { ...environment, ELECTRON_OZONE_PLATFORM_HINT: 'wayland' }, false),
  ).toBe(false)
  expect(useLinuxXWayland('linux', { WAYLAND_DISPLAY: 'wayland-0' }, false)).toBe(false)
  expect(useLinuxXWayland('linux', { DISPLAY: ':0', XDG_SESSION_TYPE: 'x11' }, false)).toBe(false)
  expect(useLinuxXWayland('darwin', environment, false)).toBe(false)
  expect(useLinuxXWayland('win32', environment, false)).toBe(false)
})

it('forwards a Linux launch token to Chromium once and respects native activation', () => {
  const env = { XDG_ACTIVATION_TOKEN: 'wayland-123' }
  const appendSwitch = vi.fn<(name: string, value?: string) => void>()
  const commandLine = { hasSwitch: () => false, appendSwitch }
  forwardWindowActivation('linux', env, commandLine)
  expect(appendSwitch).toHaveBeenCalledWith('xdg-activation-token', 'wayland-123')
  forwardWindowActivation('linux', env, { ...commandLine, hasSwitch: () => true })
  forwardWindowActivation('linux', {}, commandLine)
  forwardWindowActivation('linux', { XDG_ACTIVATION_TOKEN: 'bad\nvalue' }, commandLine)
  forwardWindowActivation('darwin', env, commandLine)
  expect(appendSwitch).toHaveBeenCalledOnce()
})

it('preserves explicit accessibility settings without passing activation tokens to shells', () => {
  const env = { NO_AT_BRIDGE: '1', XDG_ACTIVATION_TOKEN: 'launch', DISPLAY: ':0' }
  expect(runtimeEnvironment(env, 'linux', '0')).toEqual({ NO_AT_BRIDGE: '0', DISPLAY: ':0' })
  expect(runtimeEnvironment(env, 'linux', '')).toEqual({ NO_AT_BRIDGE: '', DISPLAY: ':0' })
  expect(runtimeEnvironment(env, 'darwin', '0')).toEqual(env)
})
