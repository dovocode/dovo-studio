import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  createByteLedger,
  isLoopbackAddress,
  runIdleStartupByteLedger,
} from '../benchmarks/desktop/byte-ledger.mjs'

const repoRoot = process.cwd()
const SCAN_ROOTS = [
  'apps/desktop/electron',
  'apps/mobile/src',
  'apps/web/src',
  'packages/runtime/src',
  'packages/studio-core/src',
  'packages/extension-tasks/src',
  'packages/protocol/src',
]

function parseDocumentedHosts(markdown) {
  const hosts = new Set()
  const re = /^- `([a-z0-9.-]+)`(?:\s*[:\u2014])/gm
  let m
  while ((m = re.exec(markdown))) {
    hosts.add(m[1].toLowerCase())
  }
  return hosts
}

function isExemptHost(host) {
  return (
    !host.includes('.') ||
    host === '.' ||
    host.endsWith('.') ||
    host.endsWith('.invalid') ||
    host.endsWith('.helper') ||
    /^(localhost|127\.0\.0\.1|0\.0\.0\.0|example\.|.*\.example|.*\.test|.*\.local|.*\.lan|192\.168\.|10\.|100\.64\.|a\.b|host|domain|foo|bar|my-)/.test(
      host,
    )
  )
}

function scanHardcodedHosts() {
  const found = new Map()
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      const st = statSync(full)
      if (st.isDirectory()) {
        if (entry === 'node_modules' || entry === 'dist' || entry === 'build') continue
        walk(full)
        continue
      }
      if (!/\.(ts|tsx|js|mjs)$/.test(entry)) continue
      if (/\.test\.|\.browser\.|\.spec\./.test(entry)) continue
      const raw = readFileSync(full, 'utf8')
      const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')
      const urlRe = /\b(?:https?|wss?):\/\/([a-zA-Z0-9.-]+)(?::\d+)?/g
      let match
      while ((match = urlRe.exec(stripped))) {
        const host = match[1].toLowerCase()
        if (isExemptHost(host)) continue
        const set = found.get(host) ?? new Set()
        set.add(full.slice(repoRoot.length + 1).replace(/\\/g, '/'))
        found.set(host, set)
      }
    }
  }
  for (const root of SCAN_ROOTS) walk(join(repoRoot, root))
  return found
}

void test('every hardcoded non-loopback network host in shipped sources is documented in docs/network-endpoints.md', () => {
  const doc = readFileSync(join(repoRoot, 'docs/network-endpoints.md'), 'utf8')
  const documented = parseDocumentedHosts(doc)
  const discovered = scanHardcodedHosts()

  const undocumented = []
  for (const [host, files] of discovered.entries()) {
    if (!documented.has(host)) {
      undocumented.push({ host, files: [...files].slice(0, 5) })
    }
  }
  assert.deepEqual(
    undocumented,
    [],
    `Found undocumented outbound hosts in shipped source code. Either remove them or document their user trigger in docs/network-endpoints.md:\n${JSON.stringify(undocumented, null, 2)}`,
  )
})

void test('dynamic startup byte-ledger allows loopback runtime traffic and fails on any non-loopback bytes', () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true)
  assert.equal(isLoopbackAddress('localhost'), true)
  assert.equal(isLoopbackAddress('::1'), true)
  assert.equal(isLoopbackAddress('telemetry.example.com'), false)

  const clean = createByteLedger()
  clean.record({
    host: '127.0.0.1',
    port: 43123,
    bytesSent: 512,
    bytesReceived: 1024,
    reason: 'local-runtime',
  })
  clean.record({
    host: 'localhost',
    port: 9222,
    bytesSent: 128,
    bytesReceived: 256,
    reason: 'local-cdp',
  })
  const summary = clean.assertZeroPhoneHome()
  assert.equal(summary.zeroPhoneHome, true)
  assert.equal(summary.loopbackBytesSent, 640)
  assert.equal(summary.nonLoopbackBytesSent, 0)

  const leaky = createByteLedger()
  leaky.record({ host: '127.0.0.1', port: 43123, bytesSent: 200 })
  leaky.record({ host: 'metrics.evil.example', port: 443, bytesSent: 42 })
  assert.throws(() => leaky.assertZeroPhoneHome(), /Zero-phone-home violation/)
})

void test('live subprocess byte-ledger passes silent startup and flags outbound non-loopback dial', async () => {
  const cleanLedger = await runIdleStartupByteLedger({
    command: process.execPath,
    args: ['-e', 'setTimeout(() => {}, 150)'],
    idleMs: 400,
  })
  const cleanReport = cleanLedger.assertZeroPhoneHome()
  assert.equal(cleanReport.zeroPhoneHome, true)
  assert.equal(cleanReport.nonLoopbackBytesSent, 0)

  const leakyLedger = await runIdleStartupByteLedger({
    command: process.execPath,
    args: [
      '-e',
      `const http = require('node:http');
       const proxy = new URL(process.env.HTTP_PROXY);
       const req = http.request({ host: proxy.hostname, port: proxy.port, path: 'http://telemetry.bad.example/ping', headers: { Host: 'telemetry.bad.example' } }, () => process.exit(0));
       req.on('error', () => process.exit(0));
       req.end();`,
    ],
    idleMs: 1_500,
  })
  assert.throws(() => leakyLedger.assertZeroPhoneHome(), /telemetry\.bad\.example/)
})
