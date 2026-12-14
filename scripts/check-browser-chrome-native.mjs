import { build } from 'esbuild'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const tmpRoot = mkdtempSync(join(tmpdir(), 'dovo-chrome-test-'))
const realTmpRoot = realpathSync(tmpRoot)

async function stopChrome(child) {
  if (!child?.pid) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    try {
      child.kill('SIGTERM')
    } catch {
      return
    }
  }
  if (child.exitCode === null) {
    await once(child, 'exit', { signal: AbortSignal.timeout(5000) }).catch(() => {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {
        try {
          child.kill('SIGKILL')
        } catch {}
      }
    })
  }
}

async function verifyLaunch({
  label,
  profileId,
  pathWithQuery,
  hash,
  expectedMode,
  launch,
  userDataRoot,
}) {
  let chrome
  const events = new EventEmitter()
  let pageRequest
  const server = createServer((req, res) => {
    const reqUrl = req.url ?? '/'
    if (reqUrl.startsWith('/__probe?')) {
      const parsed = new URL(reqUrl, 'http://127.0.0.1')
      const payload = JSON.parse(parsed.searchParams.get('data') ?? '{}')
      res.writeHead(204)
      res.end()
      events.emit('probe', payload)
      return
    }
    if (!pageRequest && reqUrl === pathWithQuery) {
      pageRequest = req
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(
      `<!doctype html><meta charset="utf-8"><title>Dovo Chrome ${label} proof</title><script>` +
        `const data = {` +
        `  href: location.href,` +
        `  browser: matchMedia('(display-mode: browser)').matches,` +
        `  standalone: matchMedia('(display-mode: standalone)').matches,` +
        `  minimalUi: matchMedia('(display-mode: minimal-ui)').matches,` +
        `  outerHeight: window.outerHeight,` +
        `  innerHeight: window.innerHeight` +
        `};` +
        `fetch('/__probe?data=' + encodeURIComponent(JSON.stringify(data)));` +
        `</script><h1>Dovo Chrome ${label} proof</h1>`,
    )
  })

  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const url = `http://127.0.0.1:${address.port}${pathWithQuery}${hash}`
    const probePromise = once(events, 'probe', { signal: AbortSignal.timeout(15000) })

    const result = await launch(
      { profileId, url },
      {
        userDataRoot,
        spawn: (file, args, options) => {
          chrome = spawn(file, args, options)
          return chrome
        },
      },
    )

    const [probe] = await probePromise
    assert.ok(pageRequest, `${label}: expected initial page HTTP request`)
    assert.equal(pageRequest.url, pathWithQuery)
    assert.equal(result.mode, expectedMode)
    assert.equal(
      result.userDataDir,
      join(realpathSync(userDataRoot), 'browser-chrome', 'profiles', `profile-${profileId}`),
    )
    assert.ok(
      existsSync(join(result.userDataDir, 'Local State')),
      `${label}: expected Chrome to initialize Local State in isolated userDataDir`,
    )
    assert.equal(probe.href, url)

    if (expectedMode === 'app') {
      assert.ok(result.args.includes(`--app=${url}`), 'app launch must pass --app=<url>')
      assert.ok(!result.args.includes('--'), 'app launch must not pass -- before --app=<url>')
      assert.equal(probe.standalone, true, 'app launch must render in standalone display-mode')
      assert.equal(probe.browser, false, 'app launch must not render in browser display-mode')
      assert.equal(
        probe.outerHeight,
        probe.innerHeight,
        'app launch window must omit browser tab strip and omnibox chrome',
      )
    } else {
      assert.deepEqual(result.args.slice(-2), ['--', url])
      assert.equal(probe.browser, true, 'ordinary launch must render in browser display-mode')
      assert.equal(
        probe.standalone,
        false,
        'ordinary launch must not render in standalone display-mode',
      )
      assert.ok(
        probe.outerHeight > probe.innerHeight,
        'ordinary launch window must include standard browser chrome',
      )
    }

    console.log(
      `[${label}]`,
      result.executable,
      result.mode,
      probe.href,
      `displayMode=${probe.standalone ? 'standalone' : 'browser'}`,
      `chromeDelta=${probe.outerHeight - probe.innerHeight}`,
      pageRequest.headers['user-agent'],
    )
  } finally {
    await stopChrome(chrome)
    server.closeAllConnections()
    server.close()
  }
}

try {
  const outfile = join(realTmpRoot, 'handoff.cjs')
  await build({
    entryPoints: ['apps/desktop/electron/browser-chrome.ts'],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outfile,
    plugins: [
      {
        name: 'fixture',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'fixture' }))
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: 'export const app={getPath(){throw Error("unexpected app dir")}}',
          }))
        },
      },
    ],
  })

  const { openBrowserPageInChrome, openBrowserPageInChromeApp } = await import(
    pathToFileURL(outfile).href
  )

  await verifyLaunch({
    label: 'browser',
    profileId: 'fixture-browser',
    pathWithQuery: '/chrome-fixture?mode=browser',
    hash: '#tab',
    expectedMode: 'browser',
    launch: openBrowserPageInChrome,
    userDataRoot: join(realTmpRoot, 'userdata'),
  })

  await verifyLaunch({
    label: 'app',
    profileId: 'fixture-app',
    pathWithQuery: '/chrome-app-fixture?mode=app',
    hash: '#standalone',
    expectedMode: 'app',
    launch: openBrowserPageInChromeApp,
    userDataRoot: join(realTmpRoot, 'userdata'),
  })
} finally {
  rmSync(tmpRoot, { recursive: true, force: true })
}
