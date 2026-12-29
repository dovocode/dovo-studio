export function isLinuxWaylandSession(platform: NodeJS.Platform, environment: NodeJS.ProcessEnv) {
  return (
    platform === 'linux' &&
    (!!environment.WAYLAND_DISPLAY || environment.XDG_SESSION_TYPE === 'wayland')
  )
}

/** XWayland provides the window placement and topmost controls that native Wayland lacks. */
export function useLinuxXWayland(
  platform: NodeJS.Platform,
  environment: NodeJS.ProcessEnv,
  explicitBackend: boolean,
) {
  return (
    isLinuxWaylandSession(platform, environment) &&
    !!environment.DISPLAY &&
    !explicitBackend &&
    !environment.ELECTRON_OZONE_PLATFORM_HINT
  )
}

const hostAccessibility = process.env.NO_AT_BRIDGE

export function runtimeEnvironment(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  original = hostAccessibility,
) {
  const child = { ...env }
  if (platform === 'linux') {
    // Chromium can set this during startup. Agent shells inherit the user's original choice.
    if (original === undefined) delete child.NO_AT_BRIDGE
    else child.NO_AT_BRIDGE = original
    delete child.XDG_ACTIVATION_TOKEN
  }
  return child
}

// Electron 45 normally consumes the token before JS and forwards it via its instance lock.
// If the launcher left it in the environment, use Chromium's same handoff before locking.
export function forwardWindowActivation(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  commandLine: Pick<Electron.CommandLine, 'hasSwitch' | 'appendSwitch'>,
) {
  const token = env.XDG_ACTIVATION_TOKEN
  if (platform !== 'linux' || !token || token.length > 4096 || !/^[!-~]+$/.test(token)) return
  if (!commandLine.hasSwitch('xdg-activation-token'))
    commandLine.appendSwitch('xdg-activation-token', token)
}
