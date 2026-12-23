import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { processEnvironment } from '../process.js'
import { accessSync, constants } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { CodeOutlineSymbol, VerifyFailureItem } from '@dovo/protocol'

export interface LspServerSpec {
  id: string
  languageId: string
  extensions: readonly string[]
  candidates: readonly { command: string; args: readonly string[] }[]
}

export const BUILTIN_LSP_SERVERS: readonly LspServerSpec[] = [
  {
    id: 'typescript',
    languageId: 'typescript',
    extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'],
    candidates: [
      { command: 'vtsls', args: ['--stdio'] },
      { command: 'typescript-language-server', args: ['--stdio'] },
    ],
  },
  {
    id: 'python',
    languageId: 'python',
    extensions: ['.py', '.pyi'],
    candidates: [
      { command: 'basedpyright-langserver', args: ['--stdio'] },
      { command: 'pyright-langserver', args: ['--stdio'] },
      { command: 'pylsp', args: [] },
    ],
  },
  {
    id: 'rust',
    languageId: 'rust',
    extensions: ['.rs'],
    candidates: [{ command: 'rust-analyzer', args: [] }],
  },
  {
    id: 'go',
    languageId: 'go',
    extensions: ['.go'],
    candidates: [{ command: 'gopls', args: [] }],
  },
  {
    id: 'swift',
    languageId: 'swift',
    extensions: ['.swift'],
    candidates: [{ command: 'sourcekit-lsp', args: [] }],
  },
  {
    id: 'kotlin',
    languageId: 'kotlin',
    extensions: ['.kt', '.kts'],
    candidates: [{ command: 'kotlin-language-server', args: [] }],
  },
  {
    id: 'java',
    languageId: 'java',
    extensions: ['.java'],
    candidates: [{ command: 'jdtls', args: [] }],
  },
  {
    id: 'c_cpp',
    languageId: 'cpp',
    extensions: ['.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp', '.hxx', '.m', '.mm'],
    candidates: [{ command: 'clangd', args: [] }],
  },
  {
    id: 'csharp',
    languageId: 'csharp',
    extensions: ['.cs'],
    candidates: [
      { command: 'csharp-ls', args: [] },
      { command: 'OmniSharp', args: ['-lsp'] },
    ],
  },
  {
    id: 'ruby',
    languageId: 'ruby',
    extensions: ['.rb'],
    candidates: [
      { command: 'ruby-lsp', args: [] },
      { command: 'solargraph', args: ['stdio'] },
    ],
  },
  {
    id: 'php',
    languageId: 'php',
    extensions: ['.php'],
    candidates: [
      { command: 'intelephense', args: ['--stdio'] },
      { command: 'phpactor', args: ['language-server'] },
    ],
  },
  {
    id: 'elixir',
    languageId: 'elixir',
    extensions: ['.ex', '.exs'],
    candidates: [
      { command: 'nextls', args: ['--stdio'] },
      { command: 'elixir-ls', args: [] },
    ],
  },
  {
    id: 'dart',
    languageId: 'dart',
    extensions: ['.dart'],
    candidates: [{ command: 'dart', args: ['language-server', '--protocol=lsp'] }],
  },
  {
    id: 'zig',
    languageId: 'zig',
    extensions: ['.zig'],
    candidates: [{ command: 'zls', args: [] }],
  },
  {
    id: 'bash',
    languageId: 'shellscript',
    extensions: ['.sh', '.bash', '.zsh'],
    candidates: [{ command: 'bash-language-server', args: ['start'] }],
  },
  {
    id: 'terraform',
    languageId: 'terraform',
    extensions: ['.tf', '.hcl'],
    candidates: [{ command: 'terraform-ls', args: ['serve'] }],
  },
  {
    id: 'yaml',
    languageId: 'yaml',
    extensions: ['.yml', '.yaml'],
    candidates: [{ command: 'yaml-language-server', args: ['--stdio'] }],
  },
  {
    id: 'json',
    languageId: 'json',
    extensions: ['.json', '.jsonc'],
    candidates: [{ command: 'vscode-json-language-server', args: ['--stdio'] }],
  },
]

const executableCache = new Map<string, string | null>()

export function findExecutableOnPath(command: string, cwd?: string): string | null {
  const cacheKey = `${cwd ?? ''}:${command}`
  const cached = executableCache.get(cacheKey)
  if (cached !== undefined) return cached

  const checkFile = (candidate: string): string | null => {
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      return null
    }
  }

  if (command.includes('/') || command.includes('\\')) {
    const found = checkFile(command)
    executableCache.set(cacheKey, found)
    return found
  }

  // Prefer workspace-local node_modules/.bin for Node-based language servers
  if (cwd) {
    const localBin = checkFile(join(cwd, 'node_modules', '.bin', command))
    if (localBin) {
      executableCache.set(cacheKey, localBin)
      return localBin
    }
  }

  const dirs = (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':')
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  for (const dir of dirs) {
    if (!dir) continue
    for (const ext of exts) {
      const found = checkFile(join(dir, `${command}${ext}`))
      if (found) {
        executableCache.set(cacheKey, found)
        return found
      }
    }
  }
  executableCache.set(cacheKey, null)
  return null
}

const customLspServers = new Map<string, LspServerSpec>()

/** Register or override a custom stdio LSP server (e.g., Scala, OCaml, Lua, Vue, Svelte, Haskell). */
export function registerCustomLspServer(spec: LspServerSpec): void {
  customLspServers.set(spec.id, spec)
}

/** Remove a previously registered custom LSP server override (reverts to built-in registry). */
export function removeCustomLspServer(id: string): boolean {
  return customLspServers.delete(id)
}

export function listCustomLspServers(): LspServerSpec[] {
  return [...customLspServers.values()]
}

function allLspServers(): LspServerSpec[] {
  const byId = new Map<string, LspServerSpec>()
  for (const spec of BUILTIN_LSP_SERVERS) byId.set(spec.id, spec)
  for (const spec of customLspServers.values()) byId.set(spec.id, spec)
  return [...byId.values()]
}

export function findLspSpecForFile(filePath: string): LspServerSpec | undefined {
  const ext = extname(filePath).toLowerCase()
  for (const spec of customLspServers.values()) {
    if (spec.extensions.includes(ext)) return spec
  }
  return BUILTIN_LSP_SERVERS.find((spec) => spec.extensions.includes(ext))
}

export function resolveInstalledLspForFile(
  filePath: string,
  cwd?: string,
): { spec: LspServerSpec; command: string; args: readonly string[] } | null {
  const spec = findLspSpecForFile(filePath)
  if (!spec) return null
  for (const candidate of spec.candidates) {
    const bin = findExecutableOnPath(candidate.command, cwd)
    if (bin) return { spec, command: bin, args: candidate.args }
  }
  return null
}

export function listInstalledLspServers(cwd?: string): Array<{
  id: string
  languageId: string
  extensions: readonly string[]
  installed: boolean
  command?: string
}> {
  return allLspServers().map((spec) => {
    for (const candidate of spec.candidates) {
      const bin = findExecutableOnPath(candidate.command, cwd)
      if (bin) {
        return {
          id: spec.id,
          languageId: spec.languageId,
          extensions: spec.extensions,
          installed: true,
          command: bin,
        }
      }
    }
    return {
      id: spec.id,
      languageId: spec.languageId,
      extensions: spec.extensions,
      installed: false,
    }
  })
}

interface LspRange {
  start: { line: number; character: number }
  end: { line: number; character: number }
}

interface LspLocation {
  uri: string
  range: LspRange
}

interface LspDocumentSymbol {
  name: string
  detail?: string
  kind: number
  range?: LspRange
  selectionRange?: LspRange
  location?: LspLocation
  children?: LspDocumentSymbol[]
}

interface LspDiagnostic {
  range: LspRange
  severity?: number
  code?: string | number
  source?: string
  message: string
}

const LSP_SYMBOL_KIND: Record<number, CodeOutlineSymbol['kind']> = {
  2: 'module',
  3: 'module',
  4: 'module',
  5: 'class',
  6: 'method',
  9: 'method',
  10: 'enum',
  11: 'interface',
  12: 'function',
  14: 'const',
  23: 'struct',
  26: 'type',
}

/**
 * Lightweight, zero-dependency JSON-RPC 2.0 stdio client for any Language Server Protocol
 * (LSP) server. Handles Content-Length byte framing, initialize/initialized, didOpen/didChange
 * synced with disk mtimes, and publishDiagnostics buffering.
 */
export class LspStdioClient {
  private readonly proc: ChildProcessWithoutNullStreams
  private buffer: Buffer = Buffer.alloc(0)
  private nextId = 1
  private initialized = false
  private closed = false
  private lastUsedAt = Date.now()
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }
  >()
  private readonly openedDocs = new Map<string, { version: number; mtimeMs: number }>()
  private readonly diagnosticsByUri = new Map<string, LspDiagnostic[]>()

  constructor(
    readonly serverId: string,
    readonly rootDir: string,
    readonly languageId: string,
    command: string,
    args: readonly string[],
  ) {
    this.proc = spawn(command, [...args], {
      cwd: rootDir,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: processEnvironment(),
    })

    this.proc.stdout.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk])
      this.drainBuffer()
    })
    this.proc.stderr.resume()
    this.proc.once('exit', () => {
      this.closed = true
      for (const [, req] of this.pending) {
        clearTimeout(req.timer)
        req.reject(new Error(`LSP server "${serverId}" exited unexpectedly.`))
      }
      this.pending.clear()
    })
    this.proc.once('error', (err) => {
      this.failAll(err)
    })
    this.proc.stdin.on('error', (err) => {
      this.failAll(err)
      try {
        this.proc.kill()
      } catch {
        /* already exited */
      }
    })
  }

  private failAll(err: Error): void {
    this.closed = true
    for (const [, req] of this.pending) {
      clearTimeout(req.timer)
      req.reject(err)
    }
    this.pending.clear()
  }

  get idleMs(): number {
    return Date.now() - this.lastUsedAt
  }

  get isAlive(): boolean {
    return !this.closed && this.proc.exitCode === null
  }

  private writeMessage(payload: Record<string, unknown>): void {
    if (this.closed || !this.proc.stdin.writable) {
      throw new Error(`LSP server "${this.serverId}" is closed.`)
    }
    const json = JSON.stringify({ jsonrpc: '2.0', ...payload })
    const bytes = Buffer.from(json, 'utf8')
    const header = Buffer.from(`Content-Length: ${bytes.byteLength}\r\n\r\n`, 'ascii')
    this.proc.stdin.write(Buffer.concat([header, bytes]))
  }

  private drainBuffer(): void {
    while (true) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n')
      if (headerEnd < 0) return
      const headerText = this.buffer.subarray(0, headerEnd).toString('ascii')
      const lenMatch = /content-length:\s*(\d+)/i.exec(headerText)
      if (!lenMatch) {
        this.buffer = this.buffer.subarray(headerEnd + 4)
        continue
      }
      const contentLength = Number(lenMatch[1])
      const messageEnd = headerEnd + 4 + contentLength
      if (this.buffer.byteLength < messageEnd) return
      const bodyBytes = this.buffer.subarray(headerEnd + 4, messageEnd)
      this.buffer = this.buffer.subarray(messageEnd)
      try {
        const msg = JSON.parse(bodyBytes.toString('utf8')) as {
          id?: number
          method?: string
          params?: Record<string, unknown>
          result?: unknown
          error?: { message?: string; code?: number }
        }
        this.handleIncoming(msg)
      } catch {
        /* skip malformed frame */
      }
    }
  }

  private handleIncoming(msg: {
    id?: number
    method?: string
    params?: Record<string, unknown>
    result?: unknown
    error?: { message?: string; code?: number }
  }): void {
    if (typeof msg.id === 'number' && !msg.method) {
      const pending = this.pending.get(msg.id)
      if (!pending) return
      this.pending.delete(msg.id)
      clearTimeout(pending.timer)
      if (msg.error) {
        pending.reject(new Error(msg.error.message ?? `LSP error ${msg.error.code ?? ''}`))
      } else {
        pending.resolve(msg.result)
      }
      return
    }
    // Respond cleanly to server-initiated configuration/registration requests so servers don't stall
    if (typeof msg.id === 'number' && msg.method) {
      try {
        this.writeMessage({
          id: msg.id,
          result: msg.method === 'workspace/configuration' ? [{}] : null,
        })
      } catch {
        /* ignore if shutting down */
      }
      return
    }
    if (msg.method === 'textDocument/publishDiagnostics' && msg.params) {
      const uri = msg.params.uri
      const diagnostics = msg.params.diagnostics
      if (typeof uri === 'string' && Array.isArray(diagnostics)) {
        this.diagnosticsByUri.set(uri, diagnostics as LspDiagnostic[])
      }
    }
  }

  request<T = unknown>(method: string, params: unknown, timeoutMs = 10_000): Promise<T> {
    this.lastUsedAt = Date.now()
    const id = this.nextId++
    return new Promise<T>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rejectPromise(new Error(`LSP request "${method}" timed out after ${timeoutMs}ms.`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: resolvePromise as (v: unknown) => void,
        reject: rejectPromise,
        timer,
      })
      try {
        this.writeMessage({ id, method, params })
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(id)
        rejectPromise(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  notify(method: string, params: unknown): void {
    this.lastUsedAt = Date.now()
    this.writeMessage({ method, params })
  }

  async ensureInitialized(): Promise<void> {
    if (this.initialized) return
    const rootUri = pathToFileURL(resolve(this.rootDir)).href
    await this.request(
      'initialize',
      {
        processId: process.pid,
        rootUri,
        rootPath: resolve(this.rootDir),
        capabilities: {
          textDocument: {
            documentSymbol: { hierarchicalDocumentSymbolSupport: true },
            definition: { linkSupport: false },
            references: {},
            hover: { contentFormat: ['markdown', 'plaintext'] },
            publishDiagnostics: {},
          },
          workspace: { workspaceFolders: true },
        },
        workspaceFolders: [{ uri: rootUri, name: 'workspace' }],
      },
      12_000,
    )
    this.notify('initialized', {})
    this.initialized = true
  }

  async syncFile(fullPath: string): Promise<string> {
    await this.ensureInitialized()
    const uri = pathToFileURL(fullPath).href
    const [st, text] = await Promise.all([stat(fullPath), readFile(fullPath, 'utf8')])
    const existing = this.openedDocs.get(uri)
    if (!existing) {
      this.openedDocs.set(uri, { version: 1, mtimeMs: st.mtimeMs })
      this.notify('textDocument/didOpen', {
        textDocument: {
          uri,
          languageId: this.languageId,
          version: 1,
          text,
        },
      })
    } else if (existing.mtimeMs !== st.mtimeMs) {
      const nextVersion = existing.version + 1
      this.openedDocs.set(uri, { version: nextVersion, mtimeMs: st.mtimeMs })
      this.notify('textDocument/didChange', {
        textDocument: { uri, version: nextVersion },
        contentChanges: [{ text }],
      })
    }
    return uri
  }

  async documentSymbols(fullPath: string, maxSymbols = 120): Promise<CodeOutlineSymbol[]> {
    const uri = await this.syncFile(fullPath)
    const raw = await this.request<LspDocumentSymbol[] | null>(
      'textDocument/documentSymbol',
      { textDocument: { uri } },
      8_000,
    )
    if (!Array.isArray(raw)) return []
    const out: CodeOutlineSymbol[] = []
    const walk = (items: LspDocumentSymbol[], prefix = '') => {
      for (const item of items) {
        if (out.length >= maxSymbols) return
        const range = item.range ?? item.location?.range ?? item.selectionRange
        if (range) {
          out.push({
            name: prefix ? `${prefix}.${item.name}` : item.name,
            kind: LSP_SYMBOL_KIND[item.kind] ?? 'function',
            exported: true,
            startLine: range.start.line + 1,
            endLine: range.end.line + 1,
            signature: item.detail ? `${item.name}: ${item.detail}`.slice(0, 140) : item.name,
          })
        }
        if (item.children?.length)
          walk(item.children, prefix ? `${prefix}.${item.name}` : item.name)
      }
    }
    walk(raw)
    return out
  }

  private normalizeLocations(
    raw: unknown,
    limit: number,
  ): Array<{ file: string; line: number; column: number }> {
    const list = Array.isArray(raw) ? raw : raw ? [raw] : []
    const normalized: Array<{ file: string; line: number; column: number }> = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const loc = item as {
        uri?: string
        range?: LspRange
        targetUri?: string
        targetSelectionRange?: LspRange
        targetRange?: LspRange
      }
      const uri = loc.uri ?? loc.targetUri
      const range = loc.range ?? loc.targetSelectionRange ?? loc.targetRange
      if (!uri || !range) continue
      try {
        const fsPath = uri.startsWith('file://') ? fileURLToPath(uri) : uri
        const rel = relative(this.rootDir, fsPath).split(sep).join('/')
        normalized.push({
          file: rel.startsWith('..') ? fsPath : rel,
          line: range.start.line + 1,
          column: range.start.character + 1,
        })
      } catch {
        /* skip malformed URI */
      }
      if (normalized.length >= limit) break
    }
    return normalized
  }

  async definition(fullPath: string, line: number, column: number, limit = 20) {
    const uri = await this.syncFile(fullPath)
    const raw = await this.request(
      'textDocument/definition',
      {
        textDocument: { uri },
        position: { line: Math.max(0, line - 1), character: Math.max(0, column - 1) },
      },
      8_000,
    )
    return this.normalizeLocations(raw, limit)
  }

  async references(fullPath: string, line: number, column: number, limit = 50) {
    const uri = await this.syncFile(fullPath)
    const raw = await this.request(
      'textDocument/references',
      {
        textDocument: { uri },
        position: { line: Math.max(0, line - 1), character: Math.max(0, column - 1) },
        context: { includeDeclaration: true },
      },
      8_000,
    )
    return this.normalizeLocations(raw, limit)
  }

  async hover(fullPath: string, line: number, column: number): Promise<string | null> {
    const uri = await this.syncFile(fullPath)
    const raw = (await this.request(
      'textDocument/hover',
      {
        textDocument: { uri },
        position: { line: Math.max(0, line - 1), character: Math.max(0, column - 1) },
      },
      8_000,
    )) as { contents?: unknown } | null
    if (!raw?.contents) return null
    const contents = raw.contents
    if (typeof contents === 'string') return contents.slice(0, 2000)
    if (Array.isArray(contents)) {
      return contents
        .map((item) =>
          typeof item === 'string'
            ? item
            : item && typeof item === 'object' && 'value' in item
              ? String((item as { value: unknown }).value)
              : '',
        )
        .filter(Boolean)
        .join('\n')
        .slice(0, 2000)
    }
    if (typeof contents === 'object' && 'value' in contents) {
      return String((contents as { value: unknown }).value).slice(0, 2000)
    }
    return null
  }

  async diagnostics(fullPath: string, waitMs = 350): Promise<VerifyFailureItem[]> {
    const uri = await this.syncFile(fullPath)
    if (!this.diagnosticsByUri.has(uri) && waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs))
    }
    const items = this.diagnosticsByUri.get(uri) ?? []
    const rel = relative(this.rootDir, fullPath).split(sep).join('/')
    return items.map((d) => ({
      file: rel,
      line: d.range.start.line + 1,
      column: d.range.start.character + 1,
      ...(d.code !== undefined ? { code: String(d.code) } : {}),
      message: d.message.slice(0, 300),
    }))
  }

  dispose(): void {
    if (this.closed) return
    this.closed = true
    try {
      this.writeMessage({ id: this.nextId++, method: 'shutdown', params: null })
      this.writeMessage({ method: 'exit', params: null })
    } catch {
      /* ignore shutdown errors */
    }
    try {
      this.proc.kill('SIGTERM')
    } catch {
      /* already dead */
    }
  }
}

const MAX_POOLED_SERVERS = 4
const IDLE_TTL_MS = 5 * 60 * 1000

/** Bounded, idle-evicting multi-language LSP session pool shared by `code_intel`. */
export class LspClientPool {
  private readonly sessions = new Map<string, LspStdioClient>()

  private evictIdle(): void {
    for (const [key, client] of this.sessions) {
      if (!client.isAlive || client.idleMs > IDLE_TTL_MS) {
        client.dispose()
        this.sessions.delete(key)
      }
    }
  }

  getForFile(rootDir: string, filePath: string): LspStdioClient | null {
    this.evictIdle()
    const resolved = resolveInstalledLspForFile(filePath, rootDir)
    if (!resolved) return null
    const key = `${resolve(rootDir)}::${resolved.spec.id}`
    const existing = this.sessions.get(key)
    if (existing?.isAlive) return existing
    if (existing) {
      existing.dispose()
      this.sessions.delete(key)
    }
    if (this.sessions.size >= MAX_POOLED_SERVERS) {
      // Evict least-recently-used server
      let oldestKey: string | undefined
      let maxIdle = -1
      for (const [k, c] of this.sessions) {
        if (c.idleMs > maxIdle) {
          maxIdle = c.idleMs
          oldestKey = k
        }
      }
      if (oldestKey) {
        this.sessions.get(oldestKey)?.dispose()
        this.sessions.delete(oldestKey)
      }
    }
    const client = new LspStdioClient(
      resolved.spec.id,
      resolve(rootDir),
      resolved.spec.languageId,
      resolved.command,
      resolved.args,
    )
    this.sessions.set(key, client)
    return client
  }

  disposeAll(): void {
    for (const client of this.sessions.values()) client.dispose()
    this.sessions.clear()
  }
}

export const sharedLspPool = new LspClientPool()
