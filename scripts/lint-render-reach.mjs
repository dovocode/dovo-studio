import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, relative } from 'node:path'
import { listTsFiles, parseTsAst } from './security/boundary-detectors.mjs'

/**
 * Transitive blocking-I/O reachability guard (up to 4 call hops deep).
 * Walks function call graphs within UI/render/hot-path browser modules and flags any
 * exported/render/handler function that can transitively reach synchronous FS or child-process
 * I/O within MAX_HOPS (default 4), enforced against a strictly-shrinking `reach-allow.txt`.
 */

export const MAX_REACH_HOPS = 4

export const BLOCKING_IO_CALLEES = new Set([
  'readFileSync',
  'writeFileSync',
  'appendFileSync',
  'readdirSync',
  'statSync',
  'lstatSync',
  'existsSync',
  'mkdirSync',
  'renameSync',
  'rmSync',
  'unlinkSync',
  'copyFileSync',
  'execSync',
  'execFileSync',
  'spawnSync',
])

function calleeNameOf(node) {
  if (!node) return null
  if (node.type === 'Identifier') return node.name
  if (node.type === 'MemberExpression' && !node.computed && node.property?.type === 'Identifier') {
    return node.property.name
  }
  return null
}

/**
 * Extract intra-file function definitions and their direct call targets, then BFS up to `maxHops`
 * from every render/UI/entry function to any blocking-I/O callee.
 */
export function analyzeBlockingReachInSource(relFile, source, maxHops = MAX_REACH_HOPS) {
  const ast = parseTsAst(source, relFile)
  /** @type {Map<string, Set<string>>} */
  const edges = new Map()
  /** @type {Set<string>} */
  const entryRoots = new Set()

  const ensureFn = (name) => {
    if (!edges.has(name)) edges.set(name, new Set())
    return edges.get(name)
  }

  const collectCalls = (bodyNode, targetSet) => {
    const visit = (node) => {
      if (!node || typeof node !== 'object') return
      // Don't cross into nested named function declarations when attributing direct calls.
      if (node.type === 'CallExpression') {
        const name = calleeNameOf(node.callee)
        if (name) targetSet.add(name)
      }
      for (const [k, v] of Object.entries(node)) {
        if (k === 'loc' || k === 'tokens' || k === 'comments') continue
        if (Array.isArray(v)) {
          for (const item of v) if (item && typeof item.type === 'string') visit(item)
        } else if (v && typeof v.type === 'string') {
          visit(v)
        }
      }
    }
    visit(bodyNode)
  }

  const isRenderOrUiEntry = (name, isExported) =>
    isExported ||
    /^(render|use[A-Z]|on[A-Z]|handle[A-Z])/.test(name) ||
    /^[A-Z][A-Za-z0-9]*$/.test(name)

  const recordFunction = (name, body, isExported) => {
    if (!name || !body) return
    const calls = ensureFn(name)
    collectCalls(body, calls)
    if (isRenderOrUiEntry(name, isExported)) entryRoots.add(name)
  }

  const scanStatements = (stmts, isExported = false) => {
    for (const stmt of stmts ?? []) {
      if (!stmt) continue
      if (stmt.type === 'ExportNamedDeclaration') {
        if (stmt.declaration) scanStatements([stmt.declaration], true)
      } else if (stmt.type === 'ExportDefaultDeclaration') {
        if (stmt.declaration?.type === 'FunctionDeclaration') {
          recordFunction(stmt.declaration.id?.name ?? 'default', stmt.declaration.body, true)
        }
      } else if (stmt.type === 'FunctionDeclaration' && stmt.id?.name) {
        recordFunction(stmt.id.name, stmt.body, isExported)
      } else if (stmt.type === 'VariableDeclaration') {
        for (const decl of stmt.declarations) {
          if (
            decl.id?.type === 'Identifier' &&
            decl.init &&
            (decl.init.type === 'ArrowFunctionExpression' ||
              decl.init.type === 'FunctionExpression')
          ) {
            recordFunction(decl.id.name, decl.init.body, isExported)
          }
        }
      }
    }
  }

  scanStatements(ast.program.body, false)

  const findings = []
  for (const root of [...entryRoots].sort()) {
    // BFS up to maxHops edges: depth 1 = root calls readFileSync directly,
    // depth 4 = root -> a -> b -> c -> readFileSync.
    const queue = [{ fn: root, path: [root], depth: 0 }]
    const visited = new Set([root])
    let hit = null
    while (queue.length > 0 && !hit) {
      const current = queue.shift()
      if (current.depth >= maxHops) continue
      const callees = edges.get(current.fn)
      if (!callees) continue
      for (const next of [...callees].sort()) {
        if (BLOCKING_IO_CALLEES.has(next)) {
          hit = {
            file: relFile,
            entry: root,
            sink: next,
            chain: [...current.path, next],
            hops: current.depth + 1,
          }
          break
        }
        if (edges.has(next) && !visited.has(next)) {
          visited.add(next)
          queue.push({ fn: next, path: [...current.path, next], depth: current.depth + 1 })
        }
      }
    }
    if (hit) findings.push(hit)
  }
  return findings
}

function resolveRelativeImport(fromRelFile, specifier, knownFiles) {
  if (!specifier.startsWith('.')) return null
  const baseDir = dirname(fromRelFile).replace(/\\/g, '/')
  const rawJoined = posix.normalize(posix.join(baseDir, specifier))
  const stripped = rawJoined.replace(/\.(?:[mc]?js|tsx?)$/, '')
  const candidates = [
    rawJoined,
    `${stripped}.ts`,
    `${stripped}.tsx`,
    `${stripped}/index.ts`,
    `${stripped}/index.tsx`,
  ]
  for (const candidate of candidates) {
    if (knownFiles.has(candidate)) return candidate
  }
  return null
}

/**
 * Analyze transitive blocking I/O reachability across relative module imports up to `maxHops`.
 * Catches `RenderComponent (a.tsx) -> helper (b.ts) -> loadSync (c.ts) -> readFileSync`.
 */
export function analyzeBlockingReachAcrossFiles(fileSources, maxHops = MAX_REACH_HOPS) {
  const knownFiles = new Set(Object.keys(fileSources))
  /** @type {Map<string, Set<string>>} */
  const graph = new Map()
  /** @type {Array<{ file: string; entry: string; nodeId: string }>} */
  const entryRoots = []

  const ensureNode = (nodeId) => {
    if (!graph.has(nodeId)) graph.set(nodeId, new Set())
    return graph.get(nodeId)
  }

  for (const [relFile, source] of Object.entries(fileSources)) {
    const ast = parseTsAst(source, relFile)
    /** @type {Map<string, { targetFile: string; importedName: string }>} */
    const imports = new Map()

    for (const stmt of ast.program.body ?? []) {
      if (stmt?.type !== 'ImportDeclaration' || typeof stmt.source?.value !== 'string') continue
      const targetFile = resolveRelativeImport(relFile, stmt.source.value, knownFiles)
      if (!targetFile) continue
      for (const spec of stmt.specifiers ?? []) {
        if (spec.type === 'ImportSpecifier' && spec.local?.name && spec.imported?.name) {
          imports.set(spec.local.name, { targetFile, importedName: spec.imported.name })
        } else if (spec.type === 'ImportDefaultSpecifier' && spec.local?.name) {
          imports.set(spec.local.name, { targetFile, importedName: 'default' })
        }
      }
    }

    const collectCalls = (bodyNode, targetSet) => {
      const visit = (node) => {
        if (!node || typeof node !== 'object') return
        if (node.type === 'CallExpression') {
          const name = calleeNameOf(node.callee)
          if (name) targetSet.add(name)
        }
        for (const [k, v] of Object.entries(node)) {
          if (k === 'loc' || k === 'tokens' || k === 'comments') continue
          if (Array.isArray(v)) {
            for (const item of v) if (item && typeof item.type === 'string') visit(item)
          } else if (v && typeof v.type === 'string') {
            visit(v)
          }
        }
      }
      visit(bodyNode)
    }

    const isRenderOrUiEntry = (name, isExported) =>
      isExported ||
      /^(render|use[A-Z]|on[A-Z]|handle[A-Z])/.test(name) ||
      /^[A-Z][A-Za-z0-9]*$/.test(name)

    const recordFunction = (name, body, isExported) => {
      if (!name || !body) return
      const nodeId = `${relFile}::${name}`
      const rawCalls = new Set()
      collectCalls(body, rawCalls)
      const edges = ensureNode(nodeId)
      for (const callee of rawCalls) {
        if (BLOCKING_IO_CALLEES.has(callee)) {
          edges.add(`sink::${callee}`)
        } else if (imports.has(callee)) {
          const target = imports.get(callee)
          edges.add(`${target.targetFile}::${target.importedName}`)
        } else {
          edges.add(`${relFile}::${callee}`)
        }
      }
      if (isRenderOrUiEntry(name, isExported)) {
        entryRoots.push({ file: relFile, entry: name, nodeId })
      }
    }

    const scanStatements = (stmts, isExported = false) => {
      for (const stmt of stmts ?? []) {
        if (!stmt) continue
        if (stmt.type === 'ExportNamedDeclaration') {
          if (stmt.declaration) scanStatements([stmt.declaration], true)
        } else if (stmt.type === 'ExportDefaultDeclaration') {
          if (stmt.declaration?.type === 'FunctionDeclaration') {
            const fnName = stmt.declaration.id?.name ?? 'default'
            recordFunction(fnName, stmt.declaration.body, true)
            if (fnName !== 'default') {
              ensureNode(`${relFile}::default`).add(`${relFile}::${fnName}`)
            }
          }
        } else if (stmt.type === 'FunctionDeclaration' && stmt.id?.name) {
          recordFunction(stmt.id.name, stmt.body, isExported)
        } else if (stmt.type === 'VariableDeclaration') {
          for (const decl of stmt.declarations) {
            if (
              decl.id?.type === 'Identifier' &&
              decl.init &&
              (decl.init.type === 'ArrowFunctionExpression' ||
                decl.init.type === 'FunctionExpression')
            ) {
              recordFunction(decl.id.name, decl.init.body, isExported)
            }
          }
        }
      }
    }

    scanStatements(ast.program.body, false)
  }

  const findings = []
  const sortedEntries = [...entryRoots].sort((a, b) => a.nodeId.localeCompare(b.nodeId))
  for (const { file, entry, nodeId } of sortedEntries) {
    const queue = [{ id: nodeId, path: [entry], depth: 0 }]
    const visited = new Set([nodeId])
    let hit = null
    while (queue.length > 0 && !hit) {
      const current = queue.shift()
      if (current.depth >= maxHops) continue
      const callees = graph.get(current.id)
      if (!callees) continue
      for (const next of [...callees].sort()) {
        if (next.startsWith('sink::')) {
          const sink = next.slice('sink::'.length)
          hit = {
            file,
            entry,
            sink,
            chain: [...current.path, sink],
            hops: current.depth + 1,
          }
          break
        }
        if (graph.has(next) && !visited.has(next)) {
          visited.add(next)
          const label = next.includes('::') ? next.split('::')[1] : next
          queue.push({ id: next, path: [...current.path, label], depth: current.depth + 1 })
        }
      }
    }
    if (hit) findings.push(hit)
  }
  return findings
}

export function scanRenderReach(repoRoot = process.cwd()) {
  const dirs = [
    join(repoRoot, 'packages/extension-tasks/src/browser'),
    join(repoRoot, 'packages/studio-core/src'),
  ]
  /** @type {Record<string, string>} */
  const fileSources = {}
  for (const dir of dirs) {
    for (const full of listTsFiles(dir)) {
      const rel = relative(repoRoot, full).replace(/\\/g, '/')
      fileSources[rel] = readFileSync(full, 'utf8')
    }
  }
  const findings = analyzeBlockingReachAcrossFiles(fileSources)
  return findings.sort((a, b) => `${a.file}:${a.entry}`.localeCompare(`${b.file}:${b.entry}`))
}

export function parseAllowlist(text) {
  const allowed = new Set()
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    allowed.add(line)
  }
  return allowed
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const repoRoot = process.cwd()
  const allowPath = join(repoRoot, 'tools/lint-rules/reach-allow.txt')
  const findings = scanRenderReach(repoRoot)
  if (process.argv.includes('--update')) {
    const lines = [
      '# Strictly-shrinking allowlist of render/UI entries reaching blocking I/O within 4 hops.',
      '# Format: <relative-file>:<entryName>-><sinkName>',
      ...findings.map((f) => `${f.file}:${f.entry}->${f.sink}`),
      '',
    ]
    writeFileSync(allowPath, lines.join('\n'))
    console.log(`Updated tools/lint-rules/reach-allow.txt (${findings.length} entries)`)
    process.exit(0)
  }
  const allowed = parseAllowlist(readFileSync(allowPath, 'utf8'))
  const violations = findings.filter((f) => !allowed.has(`${f.file}:${f.entry}->${f.sink}`))
  if (violations.length > 0) {
    console.error('New transitive blocking I/O reachable from UI/render entry points:')
    for (const v of violations) {
      console.error(`  ${v.file}: ${v.chain.join(' -> ')} (${v.hops} hops)`)
    }
    process.exit(1)
  }
  console.log(`lint-render-reach: PASS (${findings.length} allowlisted, 0 new violations)`)
}
