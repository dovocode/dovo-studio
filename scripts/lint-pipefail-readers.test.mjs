import test from 'node:test'
import assert from 'node:assert/strict'
import { lintPipefailReaders, scanPipefailContent } from './lint-pipefail-readers.mjs'

test('detects pipefail combined with early-exit readers and allows safe guards', () => {
  const bad = scanPipefailContent(
    'scripts/example.sh',
    `#!/usr/bin/env bash
set -euo pipefail
cat big.log | head -n 5
yes | grep -q y
`,
  )
  assert.equal(bad.length, 2)
  assert.equal(bad[0].line, 3)
  assert.equal(bad[1].line, 4)

  const guarded = scanPipefailContent(
    'scripts/safe.sh',
    `#!/usr/bin/env bash
set -euo pipefail
{ cat big.log || true; } | head -n 5 # pipefail-ok
`,
  )
  assert.equal(guarded.length, 0)
})

test('repository shell scripts and workflows have zero unguarded pipefail early-exit readers', () => {
  const findings = lintPipefailReaders(process.cwd())
  assert.deepEqual(findings, [])
})
