import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { app } from 'electron'
import { browserContactOrigin } from '@dovo/protocol'
import type { CDPSession } from 'playwright'
import {
  ensureChromeUserDataDir,
  findInstalledChromeExecutable,
  sanitizedChromeEnvironment,
  validateChromeProfileId,
  type ChromeLaunchDeps,
} from './browser-chrome.js'
import { getSharedBrowserPolicyController } from './browser-policy.js'

type SystemAppRequest = { profileId: string; manifestId: string; url: string } & (
  | { operation: 'install-system'; page: string }
  | { operation: 'uninstall-system' }
)

async function installed(session: CDPSession, manifestId: string) {
  try {
    await session.send('PWA.getOsAppState', { manifestId })
    return true
  } catch (error) {
    if (error instanceof Error && error.message.includes('Unknown web-app manifest id'))
      return false
    throw new Error('Google Chrome could not check this installation. Update Chrome and try again.')
  }
}

function playwright() {
  const require = createRequire(
    app.isPackaged
      ? realpathSync(join(process.resourcesPath, 'runtime/node_modules/@dovo/runtime/package.json'))
      : join(app.getAppPath(), 'package.json'),
  )
  const module: typeof import('playwright') = require('playwright')
  return module.chromium
}

export async function manageSystemApp(request: SystemAppRequest, deps: ChromeLaunchDeps = {}) {
  const { manifestId, profileId, url } = request
  validateChromeProfileId(profileId)
  const origin = browserContactOrigin(url)
  if (
    !origin ||
    browserContactOrigin(manifestId) !== origin ||
    (request.operation === 'install-system' && browserContactOrigin(request.page) !== origin)
  )
    throw new Error('The installation must stay on the reviewed secure site.')
  const check = () => {
    deps.assertStillValid?.()
    if (request.operation === 'install-system') {
      const policy = getSharedBrowserPolicyController()
      for (const address of [request.page, url, manifestId])
        policy.assertChromeLaunchAllowed({ profileId, url: address, mode: 'app' })
    }
  }
  check()
  const executablePath = await findInstalledChromeExecutable(deps)
  const directory = await ensureChromeUserDataDir(profileId, deps, 'web-apps')
  // Chrome names OS shortcuts by app ID and profile directory, even across user-data roots.
  const profile = 'Dovo-' + createHash('sha256').update(directory).digest('hex').slice(0, 20)
  check()
  const ctx = await playwright()
    .launchPersistentContext(directory, {
      executablePath,
      headless: false,
      chromiumSandbox: true,
      ignoreDefaultArgs: true,
      args: [
        '--user-data-dir=' + directory,
        '--profile-directory=' + profile,
        '--remote-debugging-pipe',
        '--no-default-browser-check',
        '--no-first-run',
        'about:blank',
      ],
      env: sanitizedChromeEnvironment(deps.env),
      timeout: 15000,
    })
    .catch(() => {
      throw new Error(
        'Close this profile’s installed Chrome apps and try again. A current Google Chrome is required.',
      )
    })
  const timeout = setTimeout(() => void ctx.close().catch(() => {}), 45000)
  try {
    const browser = ctx.browser()
    if (!browser) throw new Error('Chrome is unavailable.')
    const session = await browser.newBrowserCDPSession()
    const wanted = request.operation === 'install-system'
    if ((await installed(session, manifestId)) === wanted) return
    check()
    try {
      if (request.operation === 'install-system')
        await session.send('PWA.install', { manifestId, installUrlOrBundleUrl: request.page })
      else await session.send('PWA.uninstall', { manifestId })
    } catch {
      // A lost response can follow a successful OS change. Always read Chrome's state.
    }
    if ((await installed(session, manifestId)) !== wanted)
      throw new Error(
        wanted
          ? 'Chrome could not install this site. Check its manifest and app icons.'
          : 'Chrome could not remove this web app.',
      )
    if (wanted) {
      // Chrome may support installation without supporting this optional display preference.
      // Keep the confirmed installation in the list so it can still be removed.
      await session
        .send('PWA.changeAppUserSettings', { manifestId, displayMode: 'standalone' })
        .catch(() => console.warn('Chrome kept its default web app display mode.'))
    }
  } finally {
    clearTimeout(timeout)
    await ctx.close()
  }
}
