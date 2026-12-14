import { build } from 'esbuild'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
if (process.platform !== 'linux')
  throw new Error('Use an isolated Linux test desktop for this check.')
const home = mkdtempSync(join(tmpdir(), 'dovo-app-test-'))
const icon = readFileSync('apps/web/public/icon.png')
const env = {
  ...process.env,
  HOME: home,
  XDG_CONFIG_HOME: home + '/.config',
  XDG_CACHE_HOME: home + '/.cache',
  XDG_DATA_HOME: home + '/.local/share',
  XDG_DESKTOP_DIR: home + '/Desktop',
  XDG_DATA_DIRS: '/usr/share',
  DBUS_SESSION_BUS_ADDRESS: 'disabled:',
  TMPDIR: home + '/tmp',
}
for (const d of ['Desktop', '.config', '.local/share', 'tmp'])
  mkdirSync(join(home, d), { recursive: true })
const server = createServer((req, res) => {
  if (req.url === '/m.json')
    res.writeHead(200, { 'content-type': 'application/manifest+json' }).end(
      JSON.stringify({
        id: '/pwa',
        name: 'Dovo fixture',
        short_name: 'Dovo',
        start_url: '/start',
        display: 'standalone',
        icons: [{ src: '/icon.png', sizes: '1024x1024', type: 'image/png' }],
      }),
    )
  else if (req.url === '/icon.png') res.writeHead(200, { 'content-type': 'image/png' }).end(icon)
  else if (req.url === '/standalone') {
    server.emit('opened')
    res.end()
  } else
    res
      .writeHead(200, { 'content-type': 'text/html' })
      .end(
        `<link rel="manifest" href="/m.json"><h1>Install me</h1><script>if(location.pathname==='/start' && matchMedia('(display-mode: standalone)').matches)fetch('/standalone')</script>`,
      )
})
try {
  const outfile = join(home, 'install.cjs')
  await build({
    entryPoints: ['apps/desktop/electron/browser-system-app.ts'],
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
            contents: 'export const app={getAppPath:()=>process.cwd()}',
          }))
        },
      },
    ],
  })
  const { manageSystemApp } = await import(pathToFileURL(outfile).href)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const req = {
    operation: 'install-system',
    profileId: 'fixture',
    manifestId: origin + '/pwa',
    url: origin + '/start',
    page: origin + '/',
  }
  const deps = { userDataRoot: join(home, 'userdata'), env }
  await assert.rejects(
    manageSystemApp({ ...req, manifestId: 'https://example.org/' }, deps),
    /reviewed secure site/,
  )
  await manageSystemApp(req, deps)
  await manageSystemApp(req, deps)
  const apps = join(home, '.local/share/applications')
  const shortcuts = () => readdirSync(apps).filter((name) => name.endsWith('.desktop'))
  assert.equal(shortcuts().length, 1)
  const file = readFileSync(join(apps, shortcuts()[0]), 'utf8')
  const args = file.match(/^Exec=(.+)$/m)[1].split(' ')
  assert.equal(
    args[1],
    '--user-data-dir=' + join(deps.userDataRoot, 'browser-chrome/web-apps/profile-fixture'),
  )
  assert.match(args[2], /^--profile-directory=Dovo-[a-f0-9]+$/)
  assert.match(args[3], /^--app-id=[a-p]{32}$/)
  assert.equal(args.length, 4)
  const opened = once(server, 'opened', { signal: AbortSignal.timeout(15000) })
  const child = spawn(args[0], ['--no-first-run', ...args.slice(1)], { env, stdio: 'ignore' })
  try {
    await opened
  } finally {
    if (child.exitCode === null) {
      child.kill()
      await once(child, 'exit', { signal: AbortSignal.timeout(5000) })
    }
  }
  await manageSystemApp({ ...req, operation: 'uninstall-system' }, deps)
  await manageSystemApp({ ...req, operation: 'uninstall-system' }, deps)
  assert.equal(shortcuts().length, 0)
  console.log(
    'Chrome system app passed. Installing twice created one OS entry, the shortcut launched standalone and removing twice left zero entries.',
  )
} finally {
  server.closeAllConnections()
  server.close()
  rmSync(home, { recursive: true, force: true })
}
