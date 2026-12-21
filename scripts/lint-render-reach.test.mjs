import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  analyzeBlockingReachAcrossFiles,
  analyzeBlockingReachInSource,
  parseAllowlist,
  scanRenderReach,
} from './lint-render-reach.mjs'
import { checkAstRatchet } from './lint-ast-ratchet.mjs'

test('catches transitive blocking I/O 4 hops deep and ignores async I/O or 5-hop chains', () => {
  const source4Hops = `
    export function RenderToolbar() { return step1() }
    function step1() { return step2() }
    function step2() { return step3() }
    function step3() { return readFileSync('/tmp/x') }
  `
  const hits4 = analyzeBlockingReachInSource('ui.tsx', source4Hops, 4)
  assert.equal(hits4.length, 1)
  assert.deepEqual(hits4[0].chain, ['RenderToolbar', 'step1', 'step2', 'step3', 'readFileSync'])
  assert.equal(hits4[0].hops, 4)

  const source5Hops = `
    export function RenderToolbar() { return step1() }
    function step1() { return step2() }
    function step2() { return step3() }
    function step3() { return step4() }
    function step4() { return readFileSync('/tmp/x') }
  `
  const hits5 = analyzeBlockingReachInSource('ui.tsx', source5Hops, 4)
  assert.equal(hits5.length, 0)

  const sourceAsync = `
    export async function RenderToolbar() { return await readFile('/tmp/x') }
  `
  assert.equal(analyzeBlockingReachInSource('ui.tsx', sourceAsync, 4).length, 0)
})

test('catches transitive blocking I/O across relative module imports within 4 hops', () => {
  const hits = analyzeBlockingReachAcrossFiles(
    {
      'pkg/pane.tsx': `
        import { loadState } from './state-helper'
        export function BrowserPane() { return loadState() }
      `,
      'pkg/state-helper.ts': `
        import { readDisk as readFromDisk } from './disk-io.js'
        export function loadState() { return readFromDisk() }
      `,
      'pkg/disk-io.ts': `
        export function readDisk() { return readFileSync('/tmp/tabs.json', 'utf8') }
      `,
    },
    4,
  )
  const paneHit = hits.find((h) => h.file === 'pkg/pane.tsx' && h.entry === 'BrowserPane')
  assert.ok(paneHit, 'Expected cross-file blocking I/O violation from BrowserPane')
  assert.equal(paneHit.sink, 'readFileSync')
  assert.equal(paneHit.hops, 3)
  assert.deepEqual(paneHit.chain, ['BrowserPane', 'loadState', 'readDisk', 'readFileSync'])
})

test('browser UI render modules have zero unallowlisted transitive blocking I/O', () => {
  const repoRoot = process.cwd()
  const allow = parseAllowlist(
    readFileSync(join(repoRoot, 'tools/lint-rules/reach-allow.txt'), 'utf8'),
  )
  const findings = scanRenderReach(repoRoot)
  const violations = findings.filter((f) => !allow.has(`${f.file}:${f.entry}->${f.sink}`))
  assert.deepEqual(violations, [])
})

test('ast-grep structural lint ratchet has zero violations above tools/lint-rules/ratchet.txt', () => {
  const { violations } = checkAstRatchet(process.cwd())
  assert.deepEqual(violations, [])
})
