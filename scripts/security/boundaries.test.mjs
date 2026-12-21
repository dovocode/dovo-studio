import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_BOUNDARY_DIRS,
  detectTrustBoundaries,
  listTsFiles,
} from './boundary-detectors.mjs'

const repoRoot = process.cwd()

test('AST boundary detector catches aliased and destructured ipcMain / contextBridge / app calls', () => {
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

test('Electron, runtime HTTP, and mobile deep-link trust boundaries exactly match reviewed scripts/security/boundaries.json inventory', () => {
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
