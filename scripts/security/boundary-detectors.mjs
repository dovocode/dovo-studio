import { createRequire } from 'node:module'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const require = createRequire(import.meta.url)
const { parse } = require('@babel/parser')

/**
 * AST-resolved trust-boundary detector with lexical scope and alias tracking.
 * Resolves import aliases (`import { ipcMain as m }`), variable aliases (`const h = ipcMain.handle`),
 * and object destructuring (`const { handle: reg } = ipcMain`) so renamed or aliased trust
 * boundaries cannot evade inventory checks.
 */

const IPC_MAIN_METHODS = new Set(['handle', 'handleOnce', 'on', 'once'])
const CONTEXT_BRIDGE_METHODS = new Set(['exposeInMainWorld'])
const PROTOCOL_APP_EVENTS = new Set(['open-url', 'second-instance'])
const PROTOCOL_APP_METHODS = new Set(['setAsDefaultProtocolClient'])
const LINKING_RECEIVERS = new Set(['Linking', 'ExpoLinking'])
const CHILD_PROCESS_EXEC_METHODS = new Set([
  'execFile',
  'execFileSync',
  'exec',
  'execSync',
  'spawn',
  'spawnSync',
])
const MCP_TRANSPORT_CTORS = new Map([
  ['DiagnosticStdioTransport', 'stdio'],
  ['StdioClientTransport', 'stdio'],
  ['StreamableHTTPClientTransport', 'streamable-http'],
  ['SSEClientTransport', 'sse'],
])
const A2UI_SCHEMA_RECEIVERS = new Map([
  ['a2uiCommandSchema', 'command'],
  ['a2uiSubmitSchema', 'submit'],
  ['a2uiDraftSchema', 'draft'],
  ['a2uiStateSchema', 'state'],
])

export const DEFAULT_BOUNDARY_DIRS = [
  'apps/desktop/electron',
  'packages/runtime/src/http',
  'packages/runtime/src/storage/external-secret-resolver.ts',
  'packages/runtime/src/mcp-apps',
  'packages/runtime/src/connectors/external-connectors.ts',
  'apps/mobile/src/shell',
]

export function listTsFiles(dir, out = []) {
  const rootStat = statSync(dir)
  if (rootStat.isFile()) {
    if (
      (dir.endsWith('.ts') || dir.endsWith('.tsx')) &&
      !dir.endsWith('.d.ts') &&
      !dir.endsWith('.test.ts') &&
      !dir.endsWith('.test.tsx')
    ) {
      out.push(dir)
    }
    return out
  }
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'build') continue
      listTsFiles(full, out)
    } else if (
      (entry.endsWith('.ts') || entry.endsWith('.tsx')) &&
      !entry.endsWith('.d.ts') &&
      !entry.endsWith('.test.ts') &&
      !entry.endsWith('.test.tsx')
    ) {
      out.push(full)
    }
  }
  return out
}

export function parseTsAst(source, filename) {
  return parse(source, {
    sourceType: 'module',
    sourceFilename: filename,
    plugins: ['typescript', 'jsx', 'decorators-legacy'],
    errorRecovery: true,
  })
}

function stringLiteralText(node) {
  if (!node) return null
  if (node.type === 'StringLiteral') return node.value
  if (
    node.type === 'TemplateLiteral' &&
    node.expressions.length === 0 &&
    node.quasis.length === 1
  ) {
    return node.quasis[0].value.cooked ?? node.quasis[0].value.raw
  }
  return null
}

function unwrap(node) {
  let cur = node
  while (
    cur &&
    (cur.type === 'TSAsExpression' ||
      cur.type === 'TSNonNullExpression' ||
      cur.type === 'TSTypeAssertion' ||
      cur.type === 'ParenthesizedExpression')
  ) {
    cur = cur.expression
  }
  return cur
}

function createScope(parent = null) {
  return { parent, bindings: new Map() }
}

function lookupBinding(scope, name) {
  let cur = scope
  while (cur) {
    if (cur.bindings.has(name)) return cur.bindings.get(name)
    cur = cur.parent
  }
  return null
}

/**
 * Resolve an expression to either `{ kind: 'root', name }` or `{ kind: 'member', receiver, member }`.
 */
function resolveExpr(rawNode, scope, depth = 0) {
  if (!rawNode || depth > 12) return null
  const node = unwrap(rawNode)
  if (!node) return null
  if (node.type === 'Identifier') {
    const bound = lookupBinding(scope, node.name)
    if (bound) return bound
    return { kind: 'root', name: node.name }
  }
  if (node.type === 'MemberExpression') {
    const obj = resolveExpr(node.object, scope, depth + 1)
    const prop = node.computed
      ? stringLiteralText(node.property)
      : node.property?.type === 'Identifier'
        ? node.property.name
        : null
    if (obj?.kind === 'root' && prop) {
      return { kind: 'member', receiver: obj.name, member: prop }
    }
    return null
  }
  return null
}

function bindPattern(pattern, resolvedInit, scope) {
  if (!pattern || !resolvedInit) return
  if (pattern.type === 'Identifier') {
    scope.bindings.set(pattern.name, resolvedInit)
    return
  }
  if (pattern.type === 'ObjectPattern' && resolvedInit.kind === 'root') {
    for (const prop of pattern.properties) {
      if (prop.type !== 'ObjectProperty') continue
      const key = prop.computed
        ? stringLiteralText(prop.key)
        : prop.key?.type === 'Identifier'
          ? prop.key.name
          : prop.key?.type === 'StringLiteral'
            ? prop.key.value
            : null
      if (!key) continue
      const target = prop.value?.type === 'AssignmentPattern' ? prop.value.left : prop.value
      if (target?.type === 'Identifier') {
        scope.bindings.set(target.name, {
          kind: 'member',
          receiver: resolvedInit.name,
          member: key,
        })
      }
    }
  }
}

/** Analyze source files (or an in-memory map for synthetic tests) and return discovered boundaries. */
export function detectTrustBoundaries({ rootDir, files, virtualFiles }) {
  const entries = virtualFiles
    ? Object.entries(virtualFiles).map(([file, source]) => ({ relFile: file, source }))
    : (files ?? listTsFiles(rootDir)).map((full) => ({
        relFile: relative(rootDir, full).replace(/\\/g, '/'),
        source: readFileSync(full, 'utf8'),
      }))

  const boundaries = []

  for (const { relFile, source } of entries) {
    const ast = parseTsAst(source, relFile)
    const rootScope = createScope()

    const walk = (node, scope) => {
      if (!node || typeof node !== 'object') return

      if (node.type === 'ImportDeclaration') {
        for (const spec of node.specifiers ?? []) {
          if (spec.type === 'ImportSpecifier') {
            const imported =
              spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value
            scope.bindings.set(spec.local.name, { kind: 'root', name: imported })
          }
        }
        return
      }

      if (node.type === 'VariableDeclarator') {
        if (node.init) {
          const resolved = resolveExpr(node.init, scope)
          if (resolved) bindPattern(node.id, resolved, scope)
          walk(node.init, scope)
        }
        return
      }

      if (node.type === 'CallExpression') {
        const resolved = resolveExpr(node.callee, scope)
        const arg0 = stringLiteralText(node.arguments?.[0])
        if (resolved?.kind === 'member') {
          if (resolved.receiver === 'ipcMain' && IPC_MAIN_METHODS.has(resolved.member)) {
            boundaries.push({
              file: relFile,
              kind: `ipcMain.${resolved.member}`,
              name: arg0 ?? '<dynamic>',
            })
          } else if (
            resolved.receiver === 'contextBridge' &&
            CONTEXT_BRIDGE_METHODS.has(resolved.member)
          ) {
            boundaries.push({
              file: relFile,
              kind: 'contextBridge.exposeInMainWorld',
              name: arg0 ?? '<dynamic>',
            })
          } else if (
            resolved.receiver === 'app' &&
            (resolved.member === 'on' || resolved.member === 'once') &&
            arg0 &&
            PROTOCOL_APP_EVENTS.has(arg0)
          ) {
            boundaries.push({
              file: relFile,
              kind: `app.${resolved.member}`,
              name: arg0,
            })
          } else if (resolved.receiver === 'app' && PROTOCOL_APP_METHODS.has(resolved.member)) {
            boundaries.push({
              file: relFile,
              kind: `app.${resolved.member}`,
              name: arg0 ?? '<dynamic>',
            })
          } else if (
            LINKING_RECEIVERS.has(resolved.receiver) &&
            resolved.member === 'addEventListener' &&
            arg0 === 'url'
          ) {
            boundaries.push({
              file: relFile,
              kind: 'Linking.addEventListener',
              name: 'url',
            })
          } else if (
            resolved.member === 'createServer' &&
            (relFile.includes('browser-cdp') || relFile.startsWith('packages/runtime/src/http/'))
          ) {
            boundaries.push({
              file: relFile,
              kind: 'http.createServer',
              name: relFile.includes('browser-cdp') ? 'local-cdp' : 'runtime-http',
            })
          } else if (
            relFile.endsWith('external-secret-resolver.ts') &&
            CHILD_PROCESS_EXEC_METHODS.has(resolved.member)
          ) {
            boundaries.push({
              file: relFile,
              kind: `child_process.${resolved.member}`,
              name: 'external-secret-cli',
            })
          } else if (
            relFile.endsWith('mcp-apps/a2ui.ts') &&
            A2UI_SCHEMA_RECEIVERS.has(resolved.receiver) &&
            resolved.member === 'parse'
          ) {
            boundaries.push({
              file: relFile,
              kind: 'a2ui.boundary',
              name: A2UI_SCHEMA_RECEIVERS.get(resolved.receiver),
            })
          }
        } else if (
          resolved?.kind === 'root' &&
          resolved.name === 'createServer' &&
          (relFile.includes('browser-cdp') || relFile.startsWith('packages/runtime/src/http/'))
        ) {
          boundaries.push({
            file: relFile,
            kind: 'http.createServer',
            name: relFile.includes('browser-cdp') ? 'local-cdp' : 'runtime-http',
          })
        } else if (
          resolved?.kind === 'root' &&
          relFile.endsWith('external-secret-resolver.ts') &&
          CHILD_PROCESS_EXEC_METHODS.has(resolved.name)
        ) {
          boundaries.push({
            file: relFile,
            kind: `child_process.${resolved.name}`,
            name: 'external-secret-cli',
          })
        } else if (
          resolved?.kind === 'root' &&
          relFile.endsWith('external-secret-resolver.ts') &&
          resolved.name === 'promisify'
        ) {
          const argResolved = resolveExpr(node.arguments?.[0], scope)
          if (argResolved?.kind === 'root' && CHILD_PROCESS_EXEC_METHODS.has(argResolved.name)) {
            boundaries.push({
              file: relFile,
              kind: `child_process.${argResolved.name}`,
              name: 'external-secret-cli',
            })
          }
        } else if (
          resolved?.kind === 'root' &&
          relFile.endsWith('external-connectors.ts') &&
          (resolved.name === 'createHmac' || resolved.name === 'timingSafeEqual')
        ) {
          boundaries.push({
            file: relFile,
            kind: `webhook.${resolved.name}`,
            name: 'bot_signed_webhooks',
          })
        } else if (
          resolved?.kind === 'root' &&
          relFile.endsWith('mcp-apps/a2ui.ts') &&
          resolved.name === 'a2uiBounded'
        ) {
          boundaries.push({
            file: relFile,
            kind: 'a2ui.boundary',
            name: 'a2uiBounded',
          })
        }
      } else if (node.type === 'NewExpression') {
        const resolved = resolveExpr(node.callee, scope)
        if (
          resolved?.kind === 'root' &&
          resolved.name === 'WebSocketServer' &&
          (relFile.includes('browser-cdp') || relFile.startsWith('packages/runtime/src/http/'))
        ) {
          boundaries.push({
            file: relFile,
            kind: 'ws.WebSocketServer',
            name: relFile.includes('browser-cdp') ? 'local-cdp-ws' : 'runtime-ws',
          })
        } else if (
          resolved?.kind === 'root' &&
          relFile.startsWith('packages/runtime/src/mcp-apps/') &&
          MCP_TRANSPORT_CTORS.has(resolved.name)
        ) {
          boundaries.push({
            file: relFile,
            kind: 'mcp.transport',
            name: MCP_TRANSPORT_CTORS.get(resolved.name),
          })
        }
      }

      const childScope =
        node.type === 'BlockStatement' ||
        node.type === 'FunctionDeclaration' ||
        node.type === 'FunctionExpression' ||
        node.type === 'ArrowFunctionExpression'
          ? createScope(scope)
          : scope

      for (const [key, value] of Object.entries(node)) {
        if (
          key === 'loc' ||
          key === 'start' ||
          key === 'end' ||
          key === 'tokens' ||
          key === 'comments'
        )
          continue
        if (Array.isArray(value)) {
          for (const item of value) {
            if (item && typeof item.type === 'string') walk(item, childScope)
          }
        } else if (value && typeof value.type === 'string') {
          walk(value, childScope)
        }
      }
    }

    walk(ast.program, rootScope)
  }

  const unique = new Map()
  for (const item of boundaries) {
    const key = `${item.file}|${item.kind}|${item.name}`
    unique.set(key, item)
  }
  return [...unique.values()].sort((a, b) =>
    `${a.file}|${a.kind}|${a.name}`.localeCompare(`${b.file}|${b.kind}|${b.name}`),
  )
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const repoRoot = process.cwd()
  const files = DEFAULT_BOUNDARY_DIRS.flatMap((dir) => listTsFiles(join(repoRoot, dir)))
  const discovered = detectTrustBoundaries({ rootDir: repoRoot, files })
  console.log(JSON.stringify(discovered, null, 2))
}
