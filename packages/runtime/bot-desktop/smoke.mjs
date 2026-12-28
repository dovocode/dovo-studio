// Drives a built Bot desktop image the way the runtime does: `docker run`, `desktop-ready`, then
// `cua-driver mcp` over `docker exec`. Usage: node packages/runtime/bot-desktop/smoke.mjs [image]
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const image = process.argv[2] ?? 'dovo-bot-desktop:1'
const file = (path) => fileURLToPath(new URL(path, import.meta.url))
const hardening = [
  `--security-opt=seccomp=${file('seccomp.json')}`,
  '--security-opt=no-new-privileges:true',
  '--cap-drop=ALL',
]

const run = promisify(execFile)
const docker = async (...args) => (await run('docker', args, { timeout: 60_000 })).stdout.trim()

async function until(what, check) {
  const deadline = Date.now() + 40_000
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await sleep(200)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

const homeArgs = (name) => [
  '--init',
  '--shm-size=1g',
  '--pids-limit=4096',
  '--memory=3g',
  `--mount=type=volume,source=${name},target=/home/bot`,
]

/** Starts a desktop that lives as long as its stdin, and returns a function that closes it. */
async function startTethered(name) {
  const options = ['--rm', '-i', '--env=DOVO_TETHER=1', `--name=${name}`, ...hardening]
  const child = spawn('docker', ['run', '--pull=never', ...homeArgs(name), ...options, image], {
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const exited = new Promise((resolve) => child.once('close', resolve))
  let output = ''
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    output += chunk
  })
  await until('the ready line', () => output === 'DOVO_DESKTOP_READY\n')
  return async () => {
    child.stdin.end()
    assert.equal(await exited, 0)
  }
}

async function start(name) {
  const options = ['-d', '--pull=never', `--name=${name}`, ...hardening]
  await docker('run', ...homeArgs(name), ...options, image)
  await until(`${name} to be ready`, () =>
    docker('exec', name, 'desktop-ready').then(
      () => true,
      () => false,
    ),
  )
}

async function withDriver(name, use) {
  const client = new Client({ name: 'bot-desktop-smoke', version: '1' })
  const args = ['exec', '-i', name, 'cua-driver', 'mcp', '--foreground']
  await client.connect(new StdioClientTransport({ command: 'docker', args }))
  try {
    return await use(async (tool, input) => {
      const { content, isError } = await client.callTool({ name: tool, arguments: input })
      const text = content.map((part) => part.text ?? '').join('\n')
      assert.ok(!isError, `${tool} failed: ${text}`)
      return { text, image: content.find((part) => part.type === 'image') }
    })
  } finally {
    await client.close()
  }
}

/** Waits for the Chrome that starts with the desktop and selects it for `computer`. */
async function selectChrome(call) {
  const pid = await until('the Chrome window', async () => {
    const { text } = await call('apps', {})
    return text.match(/"app":"Google-chrome".*?"pid":(\d+)/)?.[1]
  })
  await call('apps', { select: Number(pid) })
}

/** Types an address into Chrome like a person would and returns the matching page text. */
async function visit(call, address, expected) {
  const before = await call('computer', { query: 'Address and search bar' })
  assert.ok(before.image?.data.length > 1000, 'The driver returned no screenshot')
  const { text } = await call('computer', {
    view: Number(before.text.match(/view (\d+)/)[1]),
    actions: [
      { type: { name: 'Address and search bar', value: address } },
      { key: 'enter' },
      { expect: expected },
    ],
    query: expected,
  })
  return text
}

async function checkControl(name) {
  await withDriver(name, async (call) => {
    await selectChrome(call)
    const sandbox = await visit(call, 'chrome://sandbox', 'adequately sandboxed')
    assert.match(sandbox, /You are adequately sandboxed/)
    assert.match(
      await visit(call, 'chrome://policy', 'PasswordManagerEnabled'),
      /PasswordManagerEnabled/,
    )
    await call('browser', { profile: 'isolated', steps: [{ navigate: 'about:blank' }] })
  })
  const processes = await docker('exec', name, 'ps', '-eo', 'args')
  assert.doesNotMatch(processes, /--no-sandbox|--password-store/)
  await assert.rejects(
    docker('exec', name, 'unshare', '--user', '--mount', 'true'),
    /Operation not permitted/,
  )
}

/** Docker's default seccomp profile blocks Chrome's sandbox, so the desktop must refuse to start. */
async function checkRefusal() {
  await assert.rejects(
    docker('run', '--rm', '--pull=never', '--init', image),
    /Start the container with seccomp\.json/,
  )
}

async function checkLifecycle(name) {
  await assert.rejects(
    docker('run', '--rm', '--pull=never', ...homeArgs(name), ...hardening, image),
    /already using this Bot home/,
  )
  await docker('kill', name)
  await docker('rm', name)
  const close = await startTethered(name)
  await withDriver(name, selectChrome)

  // Chrome records SessionEnded only when it had time to save its cookies and tabs.
  await close()
  const preferences = await docker(
    ...['run', '--rm', '--pull=never', '--entrypoint=cat', ...homeArgs(name), image],
    '/home/bot/.config/google-chrome/Default/Preferences',
  )
  assert.equal(JSON.parse(preferences).profile.exit_type, 'SessionEnded')
}

async function checkDesktop() {
  const name = `dovo-bot-desktop-smoke-${process.pid}`
  try {
    await start(name)
    await checkControl(name)
    await checkLifecycle(name)
  } catch (error) {
    const logs = await run('docker', ['logs', '--tail=40', name]).catch(() => null)
    console.error(`${logs?.stdout ?? ''}${logs?.stderr ?? ''}`)
    throw error
  } finally {
    await docker('rm', '-f', name).catch(() => {})
    await docker('volume', 'rm', '-f', name).catch(() => {})
  }
}

const dockerfile = await readFile(file('Dockerfile'), 'utf8')
const manifest = JSON.parse(
  await readFile(file('../../../scripts/packaging/cua-driver-manifest.json'), 'utf8'),
)
for (const pin of [
  `CUA_DRIVER_VERSION=${manifest.version}`,
  `CUA_DRIVER_SHA256_AMD64=${manifest.assets['linux-x64'].sha256}`,
  `CUA_DRIVER_SHA256_ARM64=${manifest.assets['linux-arm64'].sha256}`,
])
  assert.ok(dockerfile.includes(`ARG ${pin}\n`), `Dockerfile does not match the manifest: ${pin}`)

await Promise.all([checkRefusal(), checkDesktop()])
console.log('Bot desktop image: ok')
