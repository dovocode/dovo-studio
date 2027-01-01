import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { listTsFiles, parseTsAst } from './boundary-detectors.mjs'

const repoRoot = process.cwd()

/**
 * Audited sinks permitted to call `reveal(...)` on branded `Secret<T>` values.
 * Adding a new reveal sink requires an explicit security review and entry here.
 */
const ALLOWED_REVEAL_SINKS = new Set([
  'packages/protocol/src/security/secret.ts',
  'packages/protocol/src/browser/encrypted-sync-v2.ts',
  'apps/mobile/src/browser/signed-deep-link.ts',
  'apps/desktop/electron/browser-folder-sync.ts',
  'apps/desktop/electron/browser-folder-sync-ipc.ts',
])

function findRevealCallsInFile(fullPath) {
  const source = readFileSync(fullPath, 'utf8')
  if (!source.includes('reveal')) return []
  const ast = parseTsAst(source, fullPath)
  let importsSecretReveal = false
  const localRevealNames = new Set()

  for (const stmt of ast.program.body) {
    if (stmt.type === 'ImportDeclaration') {
      const mod = stmt.source.value
      if (mod === '@dovo/protocol' || mod.endsWith('/secret.js') || mod.endsWith('/secret')) {
        for (const spec of stmt.specifiers) {
          if (spec.type === 'ImportSpecifier') {
            const imported =
              spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value
            if (imported === 'reveal') {
              importsSecretReveal = true
              localRevealNames.add(spec.local.name)
            }
          }
        }
      }
    }
  }
  if (!importsSecretReveal) return []

  const calls = []
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (
      node.type === 'CallExpression' &&
      node.callee?.type === 'Identifier' &&
      localRevealNames.has(node.callee.name)
    ) {
      calls.push({ line: node.loc?.start.line ?? 0, callee: node.callee.name })
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'loc' || k === 'tokens' || k === 'comments') continue
      if (Array.isArray(v)) {
        for (const item of v) if (item && typeof item.type === 'string') walk(item)
      } else if (v && typeof v.type === 'string') {
        walk(v)
      }
    }
  }
  walk(ast.program)
  return calls
}

void test('AST reveal() sink audit: only explicitly allowlisted cryptographic/IPC sinks unwrap Secret<T>', () => {
  const roots = [
    join(repoRoot, 'apps/desktop/electron'),
    join(repoRoot, 'apps/mobile/src'),
    join(repoRoot, 'packages/protocol/src'),
    join(repoRoot, 'packages/runtime/src'),
    join(repoRoot, 'packages/studio-core/src'),
    join(repoRoot, 'packages/extension-tasks/src'),
  ]
  const unauthorized = []
  for (const root of roots) {
    for (const fullPath of listTsFiles(root)) {
      const rel = relative(repoRoot, fullPath).replace(/\\/g, '/')
      const calls = findRevealCallsInFile(fullPath)
      if (calls.length > 0 && !ALLOWED_REVEAL_SINKS.has(rel)) {
        unauthorized.push({ file: rel, calls })
      }
    }
  }
  assert.deepEqual(
    unauthorized,
    [],
    `Unauthorized reveal() call sites found outside ALLOWED_REVEAL_SINKS:\n${JSON.stringify(unauthorized, null, 2)}`,
  )
})
