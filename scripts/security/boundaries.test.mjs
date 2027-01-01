import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_BOUNDARY_DIRS, detectTrustBoundaries, listTsFiles } from './boundary-detectors.mjs'

const repoRoot = process.cwd()

void test('AST boundary detector catches aliased and destructured ipcMain / contextBridge / app calls', () => {
  const detected = detectTrustBoundaries({
    rootDir: repoRoot,
    virtualFiles: {
      'apps/desktop/electron/aliased.ts': `
        import { ipcMain as ipc, contextBridge as cb, app as electronApp } from 'electron'
        const register = ipc.handle
        register('hidden:alias-channel', async () => 'ok')
        const { on: listen } = ipc
        listen('hidden:destructured-on', () => {})
        const expose = cb.exposeInMainWorld
        expose('sneakyBridge', {})
        electronApp.on('open-url', () => {})
      `,
    },
  })
  assert.deepEqual(detected, [
    { file: 'apps/desktop/electron/aliased.ts', kind: 'app.on', name: 'open-url' },
    {
      file: 'apps/desktop/electron/aliased.ts',
      kind: 'contextBridge.exposeInMainWorld',
      name: 'sneakyBridge',
    },
    {
      file: 'apps/desktop/electron/aliased.ts',
      kind: 'ipcMain.handle',
      name: 'hidden:alias-channel',
    },
    {
      file: 'apps/desktop/electron/aliased.ts',
      kind: 'ipcMain.on',
      name: 'hidden:destructured-on',
    },
  ])
})

void test('AST boundary detector tracks external-secret-resolver, mcp-apps/bridge, bot_signed_webhooks, and a2ui sinks', () => {
  const detected = detectTrustBoundaries({
    rootDir: repoRoot,
    virtualFiles: {
      'packages/runtime/src/storage/external-secret-resolver.ts': `
        import { execFile as runBinary } from 'node:child_process'
        import { promisify as toAsync } from 'node:util'
        const run = toAsync(runBinary)
        export { run }
      `,
      'packages/runtime/src/mcp-apps/bridge.ts': `
        import { StreamableHTTPClientTransport as HttpMcp } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
        export const make = (url) => new HttpMcp(url)
      `,
      'packages/runtime/src/connectors/external-connectors.ts': `
        import { createHmac as hmac, timingSafeEqual as eq } from 'node:crypto'
        export const verify = (s, a, b) => eq(Buffer.from(hmac('sha256', s).digest('hex')), b)
      `,
      'packages/runtime/src/mcp-apps/a2ui.ts': `
        import { a2uiBounded as bound, a2uiCommandSchema as cmd } from '@dovo/protocol/a2ui'
        export const check = (x) => { bound(x); return cmd.parse(x) }
      `,
    },
  })
  assert.deepEqual(detected, [
    {
      file: 'packages/runtime/src/connectors/external-connectors.ts',
      kind: 'webhook.createHmac',
      name: 'bot_signed_webhooks',
    },
    {
      file: 'packages/runtime/src/connectors/external-connectors.ts',
      kind: 'webhook.timingSafeEqual',
      name: 'bot_signed_webhooks',
    },
    {
      file: 'packages/runtime/src/mcp-apps/a2ui.ts',
      kind: 'a2ui.boundary',
      name: 'a2uiBounded',
    },
    {
      file: 'packages/runtime/src/mcp-apps/a2ui.ts',
      kind: 'a2ui.boundary',
      name: 'command',
    },
    {
      file: 'packages/runtime/src/mcp-apps/bridge.ts',
      kind: 'mcp.transport',
      name: 'streamable-http',
    },
    {
      file: 'packages/runtime/src/storage/external-secret-resolver.ts',
      kind: 'child_process.execFile',
      name: 'external-secret-cli',
    },
  ])
})

void test('Electron, runtime HTTP, runtime secret/MCP/webhook/A2UI, and mobile deep-link trust boundaries match reviewed scripts/security/boundaries.json inventory', () => {
  const files = DEFAULT_BOUNDARY_DIRS.flatMap((dir) => listTsFiles(join(repoRoot, dir)))
  const discovered = detectTrustBoundaries({
    rootDir: repoRoot,
    files,
  })
  const expected = JSON.parse(
    readFileSync(join(repoRoot, 'scripts/security/boundaries.json'), 'utf8'),
  )
  const keyOf = (entry) => `${entry.file}|${entry.kind}|${entry.name}`
  const expectedSet = new Set(expected.map(keyOf))
  const discoveredSet = new Set(discovered.map(keyOf))

  const undocumented = discovered.filter((entry) => !expectedSet.has(keyOf(entry)))
  const stale = expected.filter((entry) => !discoveredSet.has(keyOf(entry)))

  assert.deepEqual(
    undocumented,
    [],
    `Found undocumented trust boundaries! Review their security guards and update scripts/security/boundaries.json:\n${JSON.stringify(undocumented, null, 2)}`,
  )
  assert.deepEqual(
    stale,
    [],
    `Found stale entries in scripts/security/boundaries.json:\n${JSON.stringify(stale, null, 2)}`,
  )
})
