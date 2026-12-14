import { getSharedBrowserPolicyController } from './browser-policy.js'
import { BrowserWindow, session } from 'electron'
import { browserWebLink } from '@dovo/protocol'
import { pageHealth } from './browser-health.js'

export function replayPages(url: string, paths: string[]) {
  const page = browserWebLink({ url, title: '' })
  if (!page || !paths.length || paths.length > 12)
    throw new Error('Choose 1 to 12 pages on this site.')
  const { origin } = new URL(page.url)
  return paths.map((path) => {
    if (
      !/^\/(?!\/)/.test(path) ||
      /[?#\\\s]/.test(path) ||
      path.length > 2048 ||
      new URL(path, origin).origin !== origin
    )
      throw new Error('Use paths on this site without queries or fragments.')
    return new URL(path, origin).href
  })
}

let running = false
export async function replayBrowser(
  url: string,
  paths: string[],
  expected: string,
  valid: () => boolean,
) {
  const pages = replayPages(url, paths)
  if (running) throw new Error('Another browser check is still running.')
  const origin = new URL(url).origin
  const isolated = session.fromPartition('dovo-isolated-replay', { cache: false })
  running = true
  try {
    return await checkPages(isolated, origin, pages, expected, valid)
  } finally {
    running = false
  }
}

async function checkPages(
  isolated: Electron.Session,
  origin: string,
  pages: string[],
  expected: string,
  valid: () => boolean,
) {
  try {
    await isolated.closeAllConnections()
    await isolated.clearAuthCache()
    await isolated.clearData()
  } catch {
    throw new Error('Could not clear the previous browser check.')
  }
  isolated.setPermissionCheckHandler(() => false)
  isolated.setPermissionRequestHandler((_contents, _permission, done) => done(false))
  const preventDownload = (event: Electron.Event) => event.preventDefault()
  isolated.on('will-download', preventDownload)
  isolated.webRequest.onBeforeRequest((request, done) => {
    const allowed =
      valid() &&
      getSharedBrowserPolicyController().evaluateMainFrameUrl(request.url).allowed &&
      ['GET', 'HEAD'].includes(request.method) &&
      browserWebLink({ url: request.url, title: '' }) &&
      new URL(request.url).origin === origin
    done({ cancel: !allowed })
  })
  isolated.webRequest.onHeadersReceived((request, done) => {
    const headers = request.responseHeaders ?? {}
    const key =
      Object.keys(headers).find((k) => k.toLowerCase() === 'content-security-policy') ??
      'Content-Security-Policy'
    done({
      responseHeaders: {
        ...headers,
        [key]: [
          ...(headers[key] ?? []),
          "form-action 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'self'; connect-src 'self'",
        ],
      },
    })
  })
  let view: BrowserWindow | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const window = new BrowserWindow({
      width: 960,
      height: 720,
      useContentSize: true,
      show: false,
      webPreferences: {
        session: isolated,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        disableDialogs: true,
      },
    })
    view = window
    const contents = window.webContents
    contents.setAudioMuted(true)
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const health = pageHealth(contents)
    let status = 0
    contents.on('did-navigate', (_event, _url, code) => {
      status = code
    })
    const check = async () => {
      for (const [index, page] of pages.entries()) {
        if (!valid()) throw new Error('The original page changed. Replay stopped.')
        status = 0
        try {
          await contents.loadURL(page)
        } catch {
          throw new Error(
            'Could not load step ' + (index + 1) + '. Check the page and its redirects.',
          )
        }
        if (status < 200 || status >= 400)
          throw new Error('Step ' + (index + 1) + ' returned HTTP ' + status + '.')
        if (new URL(contents.getURL()).origin !== origin) throw new Error('Replay left this site.')
      }
      const match: unknown = await contents.executeJavaScriptInIsolatedWorld(1005, [
        {
          code:
            '(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));return document.body?.innerText.includes(' +
            JSON.stringify(expected) +
            ')===true})()',
        },
      ])
      if (expected && !match) throw new Error('The expected text was missing from the final page.')
      const capture = await contents.capturePage(undefined, { stayHidden: true })
      if (!valid() || capture.isEmpty() || new URL(contents.getURL()).origin !== origin)
        throw new Error('The page changed or was unavailable during replay.')
      const image = capture.toDataURL()
      if (image.length > 12000000) throw new Error('The captured page is too large.')
      return {
        image,
        health: { ...health.report(), width: 960, height: 720, chromium: process.versions.chrome },
        url: origin,
        back: false,
        forward: false,
      }
    }
    return await Promise.race([
      check(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Browser check timed out.')), 30000)
      }),
    ])
  } finally {
    clearTimeout(timeout)
    if (view && !view.isDestroyed()) view.destroy()
    isolated.off('will-download', preventDownload)
    isolated.webRequest.onBeforeRequest(null)
    isolated.webRequest.onHeadersReceived(null)
    await isolated.clearData().catch(() => undefined)
  }
}
