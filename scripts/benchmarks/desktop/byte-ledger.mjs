import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/**
 * Dynamic startup byte-ledger helper for verifying Dovo Studio's zero-phone-home guarantee.
 * Records every outbound network connection/request observed during an idle startup window
 * and classifies traffic into loopback (permitted for local runtime/CDP) vs non-loopback
 * (must be 0 bytes unless an opt-in user-triggered action ran).
 */

export function isLoopbackAddress(host) {
  if (!host || typeof host !== 'string') return false
  const cleaned = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
  return (
    cleaned === 'localhost' ||
    cleaned === '127.0.0.1' ||
    cleaned === '::1' ||
    cleaned === '::ffff:127.0.0.1' ||
    cleaned.startsWith('127.')
  )
}

export function createByteLedger() {
  const entries = []
  return {
    record({
      host,
      port,
      bytesSent = 0,
      bytesReceived = 0,
      reason = 'observed',
      timestamp = Date.now(),
    }) {
      const loopback = isLoopbackAddress(host)
      entries.push({
        host,
        port,
        bytesSent: Math.max(0, Number(bytesSent) || 0),
        bytesReceived: Math.max(0, Number(bytesReceived) || 0),
        loopback,
        reason,
        timestamp,
      })
    },
    summary() {
      let loopbackBytesSent = 0
      let loopbackBytesReceived = 0
      let nonLoopbackBytesSent = 0
      let nonLoopbackBytesReceived = 0
      const nonLoopbackHosts = new Set()
      for (const entry of entries) {
        if (entry.loopback) {
          loopbackBytesSent += entry.bytesSent
          loopbackBytesReceived += entry.bytesReceived
        } else {
          nonLoopbackBytesSent += entry.bytesSent
          nonLoopbackBytesReceived += entry.bytesReceived
          nonLoopbackHosts.add(`${entry.host}${entry.port ? `:${entry.port}` : ''}`)
        }
      }
      return {
        totalConnections: entries.length,
        loopbackBytesSent,
        loopbackBytesReceived,
        nonLoopbackBytesSent,
        nonLoopbackBytesReceived,
        nonLoopbackHosts: [...nonLoopbackHosts].sort(),
        zeroPhoneHome:
          nonLoopbackBytesSent === 0 &&
          nonLoopbackBytesReceived === 0 &&
          nonLoopbackHosts.size === 0,
      }
    },
    assertZeroPhoneHome() {
      const report = this.summary()
      if (!report.zeroPhoneHome) {
        throw new Error(
          `Zero-phone-home violation: observed ${report.nonLoopbackBytesSent}B sent / ${report.nonLoopbackBytesReceived}B received to non-loopback hosts [${report.nonLoopbackHosts.join(', ')}]`,
        )
      }
      return report
    },
  }
}

function parseConnectTarget(authority) {
  const value = String(authority || '')
  if (value.startsWith('[')) {
    const end = value.indexOf(']')
    if (end !== -1) {
      const host = value.slice(1, end)
      const port = Number(value.slice(end + 2)) || 443
      return { host, port }
    }
  }
  const idx = value.lastIndexOf(':')
  if (idx > 0) {
    return { host: value.slice(0, idx), port: Number(value.slice(idx + 1)) || 443 }
  }
  return { host: value, port: 443 }
}

/**
 * Launch a target process (e.g., desktop Electron binary or runtime server) behind an isolated
 * loopback spy proxy for `idleMs` milliseconds, recording every outbound request/CONNECT attempt
 * without forwarding non-loopback traffic onto the internet.
 */
export async function runIdleStartupByteLedger({
  command,
  args = [],
  idleMs = 3_000,
  cwd = process.cwd(),
  env = {},
  passProxyArg = false,
}) {
  const ledger = createByteLedger()
  const proxy = http.createServer((req, res) => {
    let host = ''
    let port = 80
    try {
      const parsed = new URL(req.url ?? '', `http://${req.headers.host || 'unknown'}`)
      host = parsed.hostname
      port = Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80)
    } catch {
      host = String(req.headers.host || 'unknown').split(':')[0]
    }
    let bodyBytes = Buffer.byteLength(`${req.method} ${req.url} HTTP/1.1\r\n`)
    req.on('data', (chunk) => {
      bodyBytes += chunk.length
    })
    req.on('end', () => {
      ledger.record({
        host,
        port,
        bytesSent: bodyBytes,
        bytesReceived: 0,
        reason: `http:${req.method}`,
      })
      res.writeHead(403, { 'content-type': 'text/plain' })
      res.end('Blocked by Dovo zero-phone-home startup byte-ledger')
    })
  })
  proxy.on('connect', (req, socket, head) => {
    const { host, port } = parseConnectTarget(req.url)
    ledger.record({
      host,
      port,
      bytesSent: Math.max(1, head?.length ?? 0),
      bytesReceived: 0,
      reason: 'https:CONNECT',
    })
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    socket.destroy()
  })

  await new Promise((resolve, reject) => {
    proxy.once('error', reject)
    proxy.listen(0, '127.0.0.1', resolve)
  })
  const address = proxy.address()
  const proxyPort = typeof address === 'object' && address ? address.port : 0
  const proxyUrl = `http://127.0.0.1:${proxyPort}`

  const spawnArgs = passProxyArg
    ? [...args, `--proxy-server=http://127.0.0.1:${proxyPort}`, '--proxy-bypass-list=<-loopback>']
    : args

  const child = spawn(command, spawnArgs, {
    cwd,
    stdio: 'ignore',
    env: {
      ...process.env,
      HTTP_PROXY: proxyUrl,
      HTTPS_PROXY: proxyUrl,
      http_proxy: proxyUrl,
      https_proxy: proxyUrl,
      NO_PROXY: '127.0.0.1,localhost,::1',
      no_proxy: '127.0.0.1,localhost,::1',
      ...env,
    },
  })

  try {
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, idleMs)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  } finally {
    if (child.exitCode === null && !child.killed) {
      child.kill('SIGTERM')
      await new Promise((resolve) => {
        const killTimer = setTimeout(() => {
          try {
            child.kill('SIGKILL')
          } catch {}
          resolve()
        }, 1_500)
        child.once('exit', () => {
          clearTimeout(killTimer)
          resolve()
        })
      })
    }
    await new Promise((resolve) => proxy.close(() => resolve()))
  }

  return ledger
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const args = process.argv.slice(2)
  const sep = args.indexOf('--')
  const flagArgs = sep >= 0 ? args.slice(0, sep) : args
  const cmdArgs = sep >= 0 ? args.slice(sep + 1) : []
  const idleIdx = flagArgs.indexOf('--idle-ms')
  const idleMs = idleIdx >= 0 ? Number(flagArgs[idleIdx + 1]) || 3_000 : 3_000
  const passProxyArg = flagArgs.includes('--electron')
  if (!cmdArgs.length) {
    console.error(
      'Usage: node scripts/benchmarks/desktop/byte-ledger.mjs [--idle-ms 5000] [--electron] -- <command> [args...]',
    )
    process.exit(2)
  }
  const ledger = await runIdleStartupByteLedger({
    command: cmdArgs[0],
    args: cmdArgs.slice(1),
    idleMs,
    passProxyArg,
  })
  const report = ledger.assertZeroPhoneHome()
  console.log(JSON.stringify(report, null, 2))
}
