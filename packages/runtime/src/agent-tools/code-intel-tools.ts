import { execFile, execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { sha256 } from '../storage/runtime-records.js'
import { resolveTrustedDovoSetup } from '../scm/repositories/repo-config-store.js'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, matchesGlob, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import {
  matchVerificationMatrix,
  codeIntelToolInputSchema,
  containerSandboxEnabled,
  decode,
  extractCodeOutline,
  parseVerifyOutput,
  rankSemanticSpans,
  readSymbolFromSource,
  semanticSearchToolInputSchema,
  verifyRunToolInputSchema,
  type SemanticCandidate,
  type SignedProofLedgerCheckDigest,
  type VerifyFailureItem,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { stopOwnedChild } from '../agents/execution/stop-owned-child.js'
import { HttpError } from '../errors.js'
import { processEnvironment } from '../process.js'
import { threadContainerSandbox } from '../sandbox/thread-terminal.js'
import {
  inferAstGrepNapiLangsFromPaths,
  loadAstGrepNapi,
  resolveAstGrepNapiLang,
  type AstGrepNapiLang,
  type AstGrepNapiModule,
} from './ast-grep-langs.js'
import { findExecutableOnPath, listInstalledLspServers, sharedLspPool } from './lsp-client.js'
import { agentPrimitiveStore } from './operation-store.js'
import { findRipgrepBinary } from './ripgrep.js'

export { loadAstGrepNapi }

const runExec = promisify(execFile)

function isContainerSandboxedTask(s: Services, taskId: string): boolean {
  if (!s.store.get().tasks.some((task) => task.id === taskId)) return false
  return containerSandboxEnabled(threadContainerSandbox(s.store, taskId))
}

function requireHostCommandAllowed(s: Services, taskId: string, operation: string): void {
  if (isContainerSandboxedTask(s, taskId)) {
    throw new HttpError(
      403,
      `[CONTAINER_SANDBOX] ${operation} cannot execute host commands for a container-sandboxed thread.`,
    )
  }
}

async function runCancellableCommand(
  command: string,
  args: readonly string[],
  options: {
    cwd: string
    timeoutMs: number
    maxBuffer: number
    env: NodeJS.ProcessEnv
    signal?: AbortSignal
  },
): Promise<{
  stdout: string
  stderr: string
  exitCode: number
  timedOut: boolean
  aborted: boolean
}> {
  if (options.signal?.aborted) {
    return { stdout: '', stderr: '[cancelled]', exitCode: 130, timedOut: false, aborted: true }
  }
  const child = spawn(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  })
  let stdout = ''
  let stderr = ''
  let bytes = 0
  let timedOut = false
  let aborted = false
  let stopping: Promise<void> | undefined
  const stopGroup = () => (stopping ??= stopOwnedChild(child).catch(() => undefined))

  const append = (chunk: Buffer, target: 'stdout' | 'stderr') => {
    if (bytes >= options.maxBuffer) return
    const slice = chunk.subarray(0, Math.max(0, options.maxBuffer - bytes))
    bytes += slice.byteLength
    const text = slice.toString('utf8')
    if (target === 'stdout') stdout += text
    else stderr += text
  }
  child.stdout?.on('data', (chunk: Buffer) => append(chunk, 'stdout'))
  child.stderr?.on('data', (chunk: Buffer) => append(chunk, 'stderr'))

  return await new Promise((resolvePromise) => {
    let settled = false
    const finish = (exitCode: number) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      resolvePromise({ stdout, stderr, exitCode, timedOut, aborted })
    }
    const onAbort = () => {
      aborted = true
      void stopGroup().finally(() => finish(130))
    }
    const timer = setTimeout(() => {
      timedOut = true
      void stopGroup().finally(() => finish(1))
    }, options.timeoutMs)
    timer.unref()
    options.signal?.addEventListener('abort', onAbort, { once: true })
    child.once('error', (error) => {
      stderr = stderr ? `${stderr}\n${error.message}` : error.message
      finish(1)
    })
    child.once('close', (code) => {
      finish(typeof code === 'number' ? code : timedOut || aborted ? 1 : 0)
    })
  })
}

function unwrapCommand(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && 'command' in raw) {
    const inner = (raw as { command: unknown }).command
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) return inner
  }
  return raw
}

export async function resolveToolCheckoutDir(
  s: Services,
  taskId: string,
  checkoutId?: string,
): Promise<string> {
  if (checkoutId) {
    const task = s.store.taskSummary(taskId)
    const link = task.linkedCheckouts?.find((entry) => entry.id === checkoutId)
    if (!link)
      throw new HttpError(403, `Linked checkout "${checkoutId}" is not attached to this thread.`)
    const cwd = await s.checkouts.reviewDirectory(taskId, checkoutId, { includeFolders: true })
    if (!cwd) throw new HttpError(404, 'Linked checkout directory is not available.')
    return resolve(cwd)
  }
  const cwd = await s.checkouts.reviewDirectory(taskId)
  if (!cwd) throw new HttpError(409, 'Checkout directory is not available for this thread.')
  return resolve(cwd)
}

export function resolveContainedPath(root: string, relPath: string): string {
  const normalizedRoot = resolve(root)
  const full = resolve(normalizedRoot, relPath)
  if (full !== normalizedRoot && !full.startsWith(`${normalizedRoot}${sep}`)) {
    throw new HttpError(400, `Path "${relPath}" escapes the checkout directory.`)
  }
  return full
}

async function readContainedUtf8(
  root: string,
  relPath: string,
  maxBytes = 1024 * 1024,
): Promise<string> {
  const full = resolveContainedPath(root, relPath)
  const buf = await readFile(full)
  if (buf.byteLength > maxBytes) {
    throw new HttpError(413, `File "${relPath}" exceeds ${Math.round(maxBytes / 1024)} KB limit.`)
  }
  return buf.toString('utf8')
}

let cachedAstGrepBin: string | null | undefined

async function runAstGrepNapiPattern(
  napi: AstGrepNapiModule,
  root: string,
  absPaths: string[],
  pattern: string,
  langs: AstGrepNapiLang[],
  limit: number,
  strictLang: boolean,
) {
  const matches: Array<{ file: string; line: number; column: number; match: string }> = []
  const seen = new Set<string>()
  let truncated = false
  let lastError: unknown
  let succeededLangs = 0

  for (const lang of langs) {
    try {
      // @ast-grep/napi resolves findInFiles with the dispatched callback count before all
      // N-API ThreadsafeFunction callbacks have drained on the JS event loop.
      let receivedCallbacks = 0
      let expectedCallbacks: number | null = null
      let resolveDrain: (() => void) | undefined
      const drain = new Promise<void>((resolve) => {
        resolveDrain = resolve
      })

      const dispatched = await napi.findInFiles(
        lang,
        { paths: absPaths, matcher: { rule: { pattern } } },
        (err, nodes) => {
          try {
            if (err) {
              lastError = err
              return
            }
            for (const node of nodes) {
              const filePath = node.getRoot().filename()
              const relFile = isAbsolute(filePath)
                ? relative(root, filePath).replaceAll('\\', '/')
                : filePath.replace(/^\.\//, '').replaceAll('\\', '/')
              const start = node.range().start
              const line = start.line + 1
              const column = start.column + 1
              const key = `${relFile}:${line}:${column}`
              if (seen.has(key)) continue
              seen.add(key)
              if (matches.length >= limit) {
                truncated = true
                continue
              }
              matches.push({
                file: relFile,
                line,
                column,
                match: node.text().replace(/\s+/g, ' ').trim().slice(0, 220),
              })
            }
          } finally {
            receivedCallbacks++
            if (expectedCallbacks !== null && receivedCallbacks >= expectedCallbacks) {
              resolveDrain?.()
            }
          }
        },
      )
      expectedCallbacks = dispatched
      if (receivedCallbacks < expectedCallbacks) {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([
            drain,
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 2000)
              timer.unref?.()
            }),
          ])
        } finally {
          if (timer) clearTimeout(timer)
        }
      }
      succeededLangs++
    } catch (error) {
      lastError = error
      if (strictLang) {
        const msg = error instanceof Error ? error.message : String(error)
        throw new HttpError(400, `ast-grep failed: ${msg.slice(0, 300)}`)
      }
    }
  }

  if (succeededLangs === 0 && lastError) {
    const msg = lastError instanceof Error ? lastError.message : String(lastError)
    throw new HttpError(400, `ast-grep failed: ${msg.slice(0, 300)}`)
  }

  matches.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column)
  return { matches, truncated }
}

/**
 * Locate the real `ast-grep` binary. On Linux/Ubuntu, `/usr/bin/sg` is shadow-utils
 * `sg` (set-group-id), not `ast-grep`, so we verify `sg --version` mentions `ast-grep`.
 */
export function findAstGrepBinary(cwd?: string): string | null {
  if (!cwd && cachedAstGrepBin !== undefined) return cachedAstGrepBin
  const direct = findExecutableOnPath('ast-grep', cwd)
  if (direct) {
    if (!cwd) cachedAstGrepBin = direct
    return direct
  }
  const sg = findExecutableOnPath('sg', cwd)
  if (sg) {
    try {
      const out = execFileSync(sg, ['--version'], {
        timeout: 2000,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      if (/ast-grep/i.test(out)) {
        if (!cwd) cachedAstGrepBin = sg
        return sg
      }
    } catch {
      /* /usr/bin/sg (shadow-utils) exits non-zero on --version */
    }
  }
  if (!cwd) cachedAstGrepBin = null
  return null
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.turbo',
  'target',
  'work',
  'coverage',
])

async function fallbackRegexSearch(
  cwd: string,
  args: string[],
  timeout: number,
): Promise<{ stdout: string; exitCode: number }> {
  let patternStr = ''
  let maxPerFile = 10
  let glob = ''
  const filesOnly = args.includes('--files-with-matches')
  const targets: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg === '-e' && i + 1 < args.length) {
      patternStr = args[++i]!
    } else if (arg === '--glob' && i + 1 < args.length) {
      glob = args[++i]!
    } else if (arg.startsWith('--max-count=')) {
      maxPerFile = Math.max(1, Number(arg.slice('--max-count='.length)) || 10)
    } else if (!arg.startsWith('-')) {
      targets.push(arg)
    }
  }
  if (!patternStr) return { stdout: '', exitCode: 1 }
  const included = (path: string) => {
    if (!glob) return true
    const exclude = glob.startsWith('!')
    const pattern = exclude ? glob.slice(1) : glob
    return matchesGlob(pattern.includes('/') ? path : basename(path), pattern) !== exclude
  }
  if (filesOnly && existsSync(join(cwd, '.git'))) {
    // Let Git apply ignore rules before searching tracked and new project files.
    const { stdout } = await runExec(
      'git',
      [
        'grep',
        '-I',
        '-i',
        '-l',
        '-z',
        '-E',
        '--untracked',
        '--exclude-standard',
        '-e',
        patternStr,
        '--',
        '.',
      ],
      { cwd, timeout, maxBuffer: 2 * 1024 * 1024 },
    )
    const files = stdout
      .split('\0')
      .filter((path) => path && !path.startsWith('.') && !path.includes('/.') && included(path))
    return { stdout: files.join('\0'), exitCode: files.length ? 0 : 1 }
  }
  let regex: RegExp
  try {
    regex = new RegExp(patternStr, args.includes('--ignore-case') ? 'i' : '')
  } catch {
    return { stdout: '', exitCode: 2 }
  }
  const lines: string[] = []
  const maxTotal = 200
  const walk = (absPath: string) => {
    if (lines.length >= maxTotal) return
    let st
    try {
      st = lstatSync(absPath)
    } catch {
      return
    }
    if (st.isDirectory()) {
      let entries
      try {
        entries = readdirSync(absPath, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (lines.length >= maxTotal) return
        if (filesOnly && entry.name.startsWith('.')) continue
        if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue
        walk(join(absPath, entry.name))
      }
      return
    }
    if (!st.isFile() || st.size > 512 * 1024) return
    const rel = relative(cwd, absPath).replaceAll('\\', '/')
    if (!included(rel)) return
    let content: string
    try {
      const buf = readFileSync(absPath)
      if (buf.subarray(0, 512).includes(0)) return
      content = buf.toString('utf8')
    } catch {
      return
    }
    if (filesOnly) {
      if (regex.test(content)) lines.push(rel)
      return
    }
    let fileMatches = 0
    const split = content.split('\n')
    for (let idx = 0; idx < split.length; idx++) {
      const lineText = split[idx]!
      const match = regex.exec(lineText)
      if (!match) continue
      lines.push(`${rel}:${idx + 1}:${match.index + 1}:${lineText}`)
      fileMatches++
      if (fileMatches >= maxPerFile || lines.length >= maxTotal) break
    }
  }
  for (const target of targets.length ? targets : ['.']) {
    walk(resolve(cwd, target))
  }
  return { stdout: lines.join(filesOnly ? '\0' : '\n'), exitCode: lines.length > 0 ? 0 : 1 }
}

async function runRipgrep(
  cwd: string,
  args: string[],
  timeoutMs = 15_000,
): Promise<{ stdout: string; exitCode: number }> {
  const rg = findRipgrepBinary(cwd)
  if (!rg) return fallbackRegexSearch(cwd, args, timeoutMs)
  try {
    const { stdout } = await runExec(rg.binary, args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
    })
    return { stdout, exitCode: 0 }
  } catch (error: unknown) {
    const err = error as { code?: number | string; stdout?: string; message?: string }
    if (err.code === 1) return { stdout: err.stdout ?? '', exitCode: 1 }
    if (err.code === 'ENOENT') {
      return fallbackRegexSearch(cwd, args, timeoutMs)
    }
    return { stdout: err.stdout ?? '', exitCode: typeof err.code === 'number' ? err.code : 2 }
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Multi-language CLI diagnostics auto-detection when no LSP server is installed for the target.
 * Covers TS/JS, Rust, Go, Python, Swift, Dart, Zig, C#, Ruby, PHP.
 */
function detectCliDiagnosticsCommand(
  root: string,
): { tool: string; cmd: string; args: string[] } | null {
  if (existsSync(join(root, 'tsconfig.json'))) {
    const tscBin = existsSync(join(root, 'node_modules/.bin/tsc'))
      ? join(root, 'node_modules/.bin/tsc')
      : findExecutableOnPath('tsc', root)
    if (tscBin) return { tool: 'tsc', cmd: tscBin, args: ['--noEmit', '--pretty', 'false'] }
  }
  if (existsSync(join(root, 'Cargo.toml'))) {
    const cargo = findExecutableOnPath('cargo')
    if (cargo) return { tool: 'cargo', cmd: cargo, args: ['check', '--message-format=short'] }
  }
  if (existsSync(join(root, 'go.mod'))) {
    const go = findExecutableOnPath('go')
    if (go) return { tool: 'go', cmd: go, args: ['vet', './...'] }
  }
  if (
    existsSync(join(root, 'pyproject.toml')) ||
    existsSync(join(root, 'requirements.txt')) ||
    existsSync(join(root, 'setup.py'))
  ) {
    const pyright = findExecutableOnPath('pyright', root)
    if (pyright) return { tool: 'pyright', cmd: pyright, args: [] }
    const ruff = findExecutableOnPath('ruff', root)
    if (ruff) return { tool: 'ruff', cmd: ruff, args: ['check', '--output-format=concise', '.'] }
    const mypy = findExecutableOnPath('mypy', root)
    if (mypy) return { tool: 'mypy', cmd: mypy, args: ['--no-color-output', '.'] }
  }
  if (existsSync(join(root, 'Package.swift'))) {
    const swift = findExecutableOnPath('swift')
    if (swift) return { tool: 'swift', cmd: swift, args: ['build'] }
  }
  if (existsSync(join(root, 'pubspec.yaml'))) {
    const dart = findExecutableOnPath('dart')
    if (dart) return { tool: 'dart', cmd: dart, args: ['analyze'] }
  }
  if (existsSync(join(root, 'build.zig'))) {
    const zig = findExecutableOnPath('zig')
    if (zig) return { tool: 'zig', cmd: zig, args: ['build'] }
  }
  if (existsSync(join(root, 'composer.json'))) {
    const phpstan = findExecutableOnPath('phpstan', root)
    if (phpstan) return { tool: 'phpstan', cmd: phpstan, args: ['analyse', '--no-progress'] }
  }
  if (existsSync(join(root, 'Gemfile'))) {
    const rubocop = findExecutableOnPath('rubocop', root)
    if (rubocop) return { tool: 'rubocop', cmd: rubocop, args: ['--format', 'simple'] }
  }
  return null
}

/**
 * `code_intel` — Language-agnostic, token-efficient code intelligence backed by a warm
 * multi-language LSP pool (18 languages) with automatic fallback to multi-language structural
 * outlines (20+ languages), ripgrep symbol search, and auto-detected compiler diagnostics.
 */
export async function runCodeIntelTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(codeIntelToolInputSchema, unwrapCommand(raw))
  const root = await resolveToolCheckoutDir(s, taskId, command.checkoutId)

  if (command.action === 'servers') {
    const servers = listInstalledLspServers(root)
    const astGrepBinaryAvailable = Boolean(findAstGrepBinary(root))
    const loadedAstGrep = await loadAstGrepNapi()
    const astGrepNapiAvailable = Boolean(loadedAstGrep)
    const rg = findRipgrepBinary(root)
    return {
      installedCount: servers.filter((srv) => srv.installed).length,
      astGrepAvailable: astGrepBinaryAvailable || astGrepNapiAvailable,
      astGrepNapiAvailable,
      astGrepBinaryAvailable,
      astGrepLanguages: loadedAstGrep ? [...loadedAstGrep.supportedLanguages] : [],
      ripgrepAvailable: Boolean(rg),
      ripgrepBundled: Boolean(rg?.bundled),
      servers,
    }
  }

  if (command.action === 'pattern') {
    if (!command.pattern) {
      throw new HttpError(400, 'Provide pattern for action="pattern" (structural AST search).')
    }
    const targetRelPaths = command.paths?.length
      ? command.paths
      : command.path
        ? [command.path]
        : ['.']
    const absPaths = targetRelPaths.map((rel) => resolveContainedPath(root, rel))
    const limit = command.limit ?? 50
    const loadedAstGrep = await loadAstGrepNapi()
    const explicitNapiLang = loadedAstGrep
      ? resolveAstGrepNapiLang(loadedAstGrep, command.lang)
      : null
    const inferredNapiLangs =
      loadedAstGrep && !command.lang
        ? inferAstGrepNapiLangsFromPaths(loadedAstGrep, absPaths, SKIP_DIRS)
        : null
    const bin = findAstGrepBinary(root)

    if (loadedAstGrep && (explicitNapiLang || inferredNapiLangs || (!command.lang && !bin))) {
      const langs = explicitNapiLang
        ? [explicitNapiLang]
        : (inferredNapiLangs ?? [
            loadedAstGrep.napi.Lang.TypeScript,
            loadedAstGrep.napi.Lang.Tsx,
            loadedAstGrep.napi.Lang.JavaScript,
            loadedAstGrep.napi.Lang.Html,
            loadedAstGrep.napi.Lang.Css,
          ])
      const { matches, truncated } = await runAstGrepNapiPattern(
        loadedAstGrep.napi,
        root,
        absPaths,
        command.pattern,
        langs,
        limit,
        Boolean(explicitNapiLang),
      )
      return {
        action: 'pattern' as const,
        provider: 'ast-grep' as const,
        engine: 'napi' as const,
        pattern: command.pattern,
        ...(command.lang ? { lang: command.lang } : {}),
        matchCount: matches.length,
        truncated,
        matches,
      }
    }

    if (!bin) {
      throw new HttpError(
        409,
        command.lang && loadedAstGrep
          ? `Bundled @ast-grep/napi supports ${loadedAstGrep.supportedLanguages.join(', ')}. Install the ast-grep CLI on PATH to search lang="${command.lang}", or use action="references".`
          : 'ast-grep (sg) is not installed on PATH. Install ast-grep for structural AST pattern search, or use action="references".',
      )
    }
    const args = [
      'run',
      '--pattern',
      command.pattern,
      '--json=compact',
      ...(command.lang ? ['--lang', command.lang] : []),
      ...targetRelPaths,
    ]
    let stdout = ''
    try {
      const res = await runExec(bin, args, {
        cwd: root,
        timeout: 20_000,
        maxBuffer: 2 * 1024 * 1024,
      })
      stdout = res.stdout
    } catch (error: unknown) {
      const err = error as { code?: number; stdout?: string; stderr?: string; message?: string }
      if (err.code === 1 && !err.stderr) {
        stdout = err.stdout ?? '[]'
      } else if (err.stdout?.trim().startsWith('[')) {
        stdout = err.stdout
      } else {
        throw new HttpError(
          400,
          `ast-grep failed: ${(err.stderr || err.message || 'unknown error').slice(0, 300)}`,
        )
      }
    }
    let parsed: Array<{
      file?: string
      text?: string
      range?: { start?: { line?: number; column?: number } }
    }> = []
    try {
      const json = JSON.parse(stdout || '[]')
      if (Array.isArray(json)) parsed = json
    } catch {
      parsed = []
    }
    const matches = parsed.slice(0, limit).map((item) => ({
      file: (item.file ?? '').replace(/^\.\//, ''),
      line: (item.range?.start?.line ?? 0) + 1,
      column: (item.range?.start?.column ?? 0) + 1,
      match: (item.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 220),
    }))
    return {
      action: 'pattern' as const,
      provider: 'ast-grep' as const,
      engine: 'cli' as const,
      pattern: command.pattern,
      ...(command.lang ? { lang: command.lang } : {}),
      matchCount: matches.length,
      truncated: parsed.length > matches.length,
      matches,
    }
  }

  if (command.action === 'outline') {
    const targets = command.paths?.length ? command.paths : command.path ? [command.path] : []
    if (!targets.length) throw new HttpError(400, 'Provide path or paths for action="outline".')
    const files = await Promise.all(
      targets.slice(0, 20).map(async (relPath) => {
        const fullPath = resolveContainedPath(root, relPath)
        const source = await readContainedUtf8(root, relPath)
        const totalLines = source.split('\n').length
        const lsp = sharedLspPool.getForFile(root, fullPath)
        if (lsp) {
          try {
            const lspSymbols = await lsp.documentSymbols(fullPath, command.limit ?? 120)
            if (lspSymbols.length > 0) {
              return {
                path: relPath,
                totalLines,
                provider: `lsp:${lsp.serverId}`,
                symbols: lspSymbols,
              }
            }
          } catch {
            /* fall back to structural outline if LSP is still indexing or unavailable */
          }
        }
        const symbols = extractCodeOutline(relPath, source, { maxSymbols: command.limit ?? 120 })
        return { path: relPath, totalLines, provider: 'structural', symbols }
      }),
    )
    return targets.length === 1 ? files[0]! : { files }
  }

  if (command.action === 'hover') {
    if (!command.path || !command.line) {
      throw new HttpError(400, 'Provide path and line (and optional column) for action="hover".')
    }
    const fullPath = resolveContainedPath(root, command.path)
    const lsp = sharedLspPool.getForFile(root, fullPath)
    if (lsp) {
      try {
        const hoverText = await lsp.hover(fullPath, command.line, command.column ?? 1)
        if (hoverText) {
          return {
            path: command.path,
            line: command.line,
            column: command.column ?? 1,
            provider: `lsp:${lsp.serverId}`,
            hover: hoverText,
          }
        }
      } catch {
        /* fall back to structural outline lookup */
      }
    }
    const source = await readContainedUtf8(root, command.path)
    const outline = extractCodeOutline(command.path, source, { maxSymbols: 200 })
    const containing = outline.find(
      (sym) => command.line! >= sym.startLine && command.line! <= sym.endLine,
    )
    return {
      path: command.path,
      line: command.line,
      column: command.column ?? 1,
      provider: 'structural',
      hover: containing ? containing.signature : null,
      ...(containing ? { symbol: containing } : {}),
    }
  }

  if (command.action === 'read_symbol') {
    if (!command.path || !command.symbol) {
      throw new HttpError(400, 'Provide path and symbol for action="read_symbol".')
    }
    const source = await readContainedUtf8(root, command.path)
    const found = readSymbolFromSource(command.path, source, command.symbol)
    if (!found) {
      const available = extractCodeOutline(command.path, source, { maxSymbols: 40 }).map(
        (item) => item.name,
      )
      throw new HttpError(
        404,
        `Symbol "${command.symbol}" not found in ${command.path}. Available: ${available.slice(0, 15).join(', ') || '(none)'}`,
      )
    }
    const MAX_SYMBOL_BYTES = 12 * 1024
    if (Buffer.byteLength(found.contents, 'utf8') <= MAX_SYMBOL_BYTES) {
      return {
        path: command.path,
        symbol: found.symbol,
        contents: found.contents,
      }
    }
    const lines = found.contents.split('\n')
    const kept: string[] = []
    let bytes = 0
    for (const line of lines) {
      const nextBytes = Buffer.byteLength(line, 'utf8') + (kept.length > 0 ? 1 : 0)
      if (kept.length > 0 && bytes + nextBytes > MAX_SYMBOL_BYTES) break
      if (kept.length === 0 && nextBytes > MAX_SYMBOL_BYTES) {
        kept.push(Buffer.from(line, 'utf8').subarray(0, MAX_SYMBOL_BYTES).toString('utf8'))
        break
      }
      kept.push(line)
      bytes += nextBytes
    }
    const startLine = found.symbol.startLine ?? 1
    const endLine = startLine + kept.length - 1
    const nextStartLine = endLine + 1
    return {
      path: command.path,
      symbol: found.symbol,
      contents: kept.join('\n'),
      truncated: true,
      endLine,
      totalLines: lines.length,
      nextStartLine,
      hint: `Symbol truncated at ${MAX_SYMBOL_BYTES} bytes. Use read({path:${JSON.stringify(command.path)},startLine:${nextStartLine}}) to inspect remaining lines.`,
    }
  }

  if (command.action === 'references' || command.action === 'definition') {
    const limit = command.limit ?? 50
    // Tier 1: True semantic LSP lookup when path + line are provided and a local LSP is installed
    if (command.path && command.line) {
      const fullPath = resolveContainedPath(root, command.path)
      const lsp = sharedLspPool.getForFile(root, fullPath)
      if (lsp) {
        try {
          const locations =
            command.action === 'definition'
              ? await lsp.definition(fullPath, command.line, command.column ?? 1, limit)
              : await lsp.references(fullPath, command.line, command.column ?? 1, limit)
          if (locations.length > 0) {
            return {
              action: command.action,
              provider: `lsp:${lsp.serverId}`,
              matchCount: locations.length,
              truncated: locations.length >= limit,
              matches: locations,
            }
          }
        } catch {
          /* fall back cleanly to ripgrep symbol search */
        }
      }
    }

    let symbol = command.symbol?.trim()
    if (!symbol && command.path && command.line) {
      const source = await readContainedUtf8(root, command.path)
      const targetLine = source.split('\n')[command.line - 1] ?? ''
      const col = Math.max(0, (command.column ?? 1) - 1)
      const before = targetLine.slice(0, col).match(/[A-Za-z0-9_$]+$/)?.[0] ?? ''
      const after = targetLine.slice(col).match(/^[A-Za-z0-9_$]+/)?.[0] ?? ''
      symbol = `${before}${after}`.trim()
    }
    if (!symbol) {
      throw new HttpError(400, 'Provide symbol (or path + line + column) for symbol lookup.')
    }
    const pattern =
      command.action === 'definition'
        ? `(?:export\\s+|pub(?:\\([^)]*\\))?\\s+|public\\s+|private\\s+|internal\\s+)?(?:async\\s+)?(?:function|class|interface|type|enum|const|let|def|defmodule|struct|trait|protocol|actor|record|fn|fun|func|mod)\\s+${escapeRegex(symbol)}\\b`
        : `\\b${escapeRegex(symbol)}\\b`
    const rg = await runRipgrep(root, [
      '--line-number',
      '--column',
      '--no-heading',
      '--color=never',
      '--max-count=10',
      '-e',
      pattern,
      ...(command.paths?.length ? command.paths : ['.']),
    ])
    const matches: Array<{ file: string; line: number; column: number; preview: string }> = []
    for (const rawLine of rg.stdout.split('\n')) {
      if (!rawLine.trim()) continue
      const parsed = /^([^:]+):(\d+):(\d+):(.*)$/.exec(rawLine)
      if (!parsed) continue
      matches.push({
        file: parsed[1]!.replace(/^\.\//, ''),
        line: Number(parsed[2]),
        column: Number(parsed[3]),
        preview: parsed[4]!.trim().slice(0, 200),
      })
      if (matches.length >= limit) break
    }
    return {
      action: command.action,
      provider: 'ripgrep',
      symbol,
      matchCount: matches.length,
      truncated: rg.stdout.split('\n').filter(Boolean).length > matches.length,
      matches,
    }
  }

  // action === 'diagnostics'
  // Tier 1: Live LSP diagnostics for explicitly targeted file(s)
  const targetPaths = command.paths?.length ? command.paths : command.path ? [command.path] : []
  if (targetPaths.length > 0) {
    const lspDiags: VerifyFailureItem[] = []
    const usedServers = new Set<string>()
    for (const rel of targetPaths.slice(0, 10)) {
      const fullPath = resolveContainedPath(root, rel)
      const lsp = sharedLspPool.getForFile(root, fullPath)
      if (!lsp) continue
      try {
        const items = await lsp.diagnostics(fullPath)
        usedServers.add(lsp.serverId)
        lspDiags.push(...items)
      } catch {
        /* fall back to CLI compiler check below */
      }
    }
    if (usedServers.size > 0) {
      const limit = command.limit ?? 40
      return {
        ok: lspDiags.length === 0,
        tool: `lsp:${[...usedServers].join(',')}`,
        diagnosticCount: lspDiags.length,
        truncated: lspDiags.length > limit,
        diagnostics: lspDiags.slice(0, limit),
      }
    }
  }

  // Tier 2: Auto-detected multi-language CLI compiler/linter diagnostics
  if (isContainerSandboxedTask(s, taskId)) {
    return {
      ok: true,
      tool: 'none',
      diagnostics: [],
      note: 'Host CLI diagnostics are disabled for container-sandboxed threads.',
    }
  }
  const detected = detectCliDiagnosticsCommand(root)
  if (!detected) {
    return {
      ok: true,
      tool: 'none',
      diagnostics: [],
      note: 'No supported compiler/linter or installed LSP server detected for this checkout.',
    }
  }
  let combined = ''
  let exitCode = 0
  try {
    const { stdout, stderr } = await runExec(detected.cmd, detected.args, {
      cwd: root,
      timeout: 45_000,
      maxBuffer: 2 * 1024 * 1024,
      env: processEnvironment(),
    })
    combined = `${stdout}\n${stderr}`
  } catch (error: unknown) {
    const err = error as { code?: number; stdout?: string; stderr?: string; message?: string }
    exitCode = typeof err.code === 'number' ? err.code : 1
    combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`
  }
  const parsed = parseVerifyOutput('typecheck', combined, exitCode, command.limit ?? 40)
  const filterSet = targetPaths.length ? new Set(targetPaths) : undefined
  const diagnostics = filterSet
    ? parsed.failures.filter((item) => item.file && filterSet.has(item.file))
    : parsed.failures
  return {
    ok: diagnostics.length === 0 && parsed.ok,
    tool: detected.tool,
    diagnosticCount: diagnostics.length,
    truncated: parsed.truncatedFailures,
    diagnostics,
  }
}

async function detectDefaultVerifyCommand(
  root: string,
  kind: 'test' | 'typecheck' | 'lint' | 'build',
  paths?: readonly string[],
  filter?: string,
): Promise<string> {
  const pkgPath = join(root, 'package.json')
  let scripts: Record<string, string> = {}
  if (existsSync(pkgPath)) {
    try {
      const parsed = JSON.parse(await readFile(pkgPath, 'utf8')) as {
        scripts?: Record<string, string>
      }
      scripts = parsed.scripts ?? {}
    } catch {
      /* ignore malformed package.json */
    }
  }
  const runner = existsSync(join(root, 'pnpm-lock.yaml'))
    ? 'pnpm'
    : existsSync(join(root, 'bun.lock')) || existsSync(join(root, 'bun.lockb'))
      ? 'bun'
      : existsSync(join(root, 'yarn.lock'))
        ? 'yarn'
        : 'npm'
  const runPrefix = runner === 'npm' ? 'npm run' : runner
  const pathSuffix = paths?.length ? ` ${paths.map((p) => JSON.stringify(p)).join(' ')}` : ''
  const filterSuffix = filter ? ` -t ${JSON.stringify(filter)}` : ''

  if (kind === 'typecheck') {
    if (scripts.typecheck) return `${runPrefix} typecheck`
    if (scripts['type-check']) return `${runPrefix} type-check`
    if (existsSync(join(root, 'tsconfig.json'))) return 'npx --no-install tsc --noEmit'
    if (existsSync(join(root, 'Cargo.toml'))) return 'cargo check'
    if (existsSync(join(root, 'go.mod'))) return 'go vet ./...'
    throw new HttpError(400, 'Could not auto-detect typecheck command; pass command explicitly.')
  }
  if (kind === 'lint') {
    if (scripts.lint) return `${runPrefix} lint${pathSuffix}`
    if (existsSync(join(root, 'Cargo.toml'))) return 'cargo clippy'
    throw new HttpError(400, 'Could not auto-detect lint command; pass command explicitly.')
  }
  if (kind === 'build') {
    if (scripts.build) return `${runPrefix} build`
    if (existsSync(join(root, 'Cargo.toml'))) return 'cargo build'
    if (existsSync(join(root, 'go.mod'))) return 'go build ./...'
    throw new HttpError(400, 'Could not auto-detect build command; pass command explicitly.')
  }
  // test
  if (scripts.test) return `${runPrefix} test${pathSuffix}${filterSuffix}`
  if (existsSync(join(root, 'Cargo.toml')))
    return `cargo test${filter ? ` ${JSON.stringify(filter)}` : ''}`
  if (existsSync(join(root, 'go.mod')))
    return `go test ./...${filter ? ` -run ${JSON.stringify(filter)}` : ''}`
  if (existsSync(join(root, 'pyproject.toml')) || existsSync(join(root, 'pytest.ini'))) {
    return `pytest${pathSuffix}${filter ? ` -k ${JSON.stringify(filter)}` : ''}`
  }
  throw new HttpError(400, 'Could not auto-detect test command; pass command explicitly.')
}

/**
 * `verify_run` — Runs test/typecheck/lint/build commands and returns a compact structured
 * pass/fail summary (only failures + line/code/message) instead of 30 KB of raw terminal logs.
 */
export type VerifyRunToolResult = {
  kind: string
  ok: boolean
  command?: string
  experimentId?: string
  evidenceId?: string
  revision?: string
  durationMs: number
  exitCode: number
  passed: number
  failed: number
  failures: VerifyFailureItem[]
  verifiedTactics?: ReturnType<Services['tacticCommons']['suggestForFailure']>
  tail?: string
  [key: string]: unknown
}

export async function runVerifyRunTool(
  s: Services,
  taskId: string,
  raw: unknown,
  options?: { readOnly?: boolean; terminalsDisabled?: boolean; signal?: AbortSignal },
): Promise<VerifyRunToolResult> {
  const command = decode(verifyRunToolInputSchema, unwrapCommand(raw))
  const store = agentPrimitiveStore(s)

  // Read-only verification inspection & eval listing actions work without command access.
  if (command.kind === 'list_evals') {
    const data = await s.leapfrog.runMcpTool(
      s,
      taskId,
      { action: 'list_evals' },
      Boolean(options?.readOnly),
    )
    return {
      kind: 'list_evals',
      ok: true,
      durationMs: 0,
      exitCode: 0,
      passed: 0,
      failed: 0,
      failures: [],
      ...(data && typeof data === 'object' ? (data as Record<string, unknown>) : { data }),
    }
  }

  if (command.kind === 'compare') {
    const taskExperiments = [...store.experiments.values()].filter((e) => e.taskId === taskId)
    const baseline = command.baselineId
      ? store.experiments.get(command.baselineId)
      : taskExperiments[taskExperiments.length - 2]
    const current = command.experimentId
      ? store.experiments.get(command.experimentId)
      : taskExperiments[taskExperiments.length - 1]
    if (!baseline || !current || baseline.taskId !== taskId || current.taskId !== taskId) {
      throw new HttpError(404, 'Need two recorded verification experiments to compare.')
    }
    const baseSet = new Set(baseline.failureSignatures)
    const curSet = new Set(current.failureSignatures)
    return {
      kind: 'compare',
      ok: current.passed,
      durationMs: current.durationMs,
      exitCode: current.exitCode,
      passed: current.passed ? 1 : 0,
      failed: current.failureCount,
      failures: [],
      baselineId: baseline.id,
      experimentId: current.id,
      durationDeltaMs: current.durationMs - baseline.durationMs,
      resolvedFailures: [...baseSet].filter((sig) => !curSet.has(sig)),
      newFailures: [...curSet].filter((sig) => !baseSet.has(sig)),
      baselinePassed: baseline.passed,
      currentPassed: current.passed,
      sameRevision: Boolean(baseline.revision && baseline.revision === current.revision),
    }
  }

  if (command.kind === 'claims_verify') {
    const task = s.store.get().tasks.find((item) => item.id === taskId)
    const experiments = [...store.experiments.values()].filter((e) => e.taskId === taskId)
    const claims = command.claims ?? []
    const checks = claims.map((claim) => {
      const lower = claim.toLowerCase()
      const matchingExp = experiments.find(
        (exp) =>
          exp.passed &&
          (lower.includes(exp.kind) || lower.includes(exp.command.toLowerCase().slice(0, 20))),
      )
      return {
        claim,
        supported: Boolean(
          matchingExp || (task?.proofSummary && task.proofSummary.checksFailed === 0),
        ),
        evidenceId: matchingExp?.evidenceId ?? null,
        revision: matchingExp?.revision ?? task?.proofSummary?.revision ?? null,
      }
    })
    return {
      kind: 'claims_verify',
      ok: checks.every((c) => c.supported),
      durationMs: 0,
      exitCode: 0,
      passed: checks.filter((c) => c.supported).length,
      failed: checks.filter((c) => !c.supported).length,
      failures: [],
      proofSummary: task?.proofSummary ?? null,
      experimentCount: experiments.length,
      checks,
    }
  }

  if (options?.readOnly || options?.terminalsDisabled) {
    throw new HttpError(
      403,
      `[${options?.readOnly ? 'READ_ONLY' : 'COMMAND_ACCESS_REQUIRED'}] verify_run.${command.kind} requires unrestricted command access in this thread.`,
    )
  }
  if (s.decisionDeck?.paused(taskId))
    throw new HttpError(409, 'Verification paused. Review the budget pause in the Decision Deck.')
  requireHostCommandAllowed(s, taskId, `verify_run.${command.kind}`)

  if (command.kind === 'run_eval') {
    const data = await s.leapfrog.runMcpTool(
      s,
      taskId,
      { action: 'run_eval', ...(command.evalId ? { evalId: command.evalId } : {}) },
      false,
      { terminalsDisabled: Boolean(options?.terminalsDisabled), signal: options?.signal },
    )
    return {
      kind: 'run_eval',
      ok: true,
      durationMs: 0,
      exitCode: 0,
      passed: 0,
      failed: 0,
      failures: [],
      ...(data && typeof data === 'object' ? (data as Record<string, unknown>) : { data }),
    }
  }

  const root = await resolveToolCheckoutDir(s, taskId, command.checkoutId)

  const repositoryId = s.checkouts.findExecutionRepository?.(taskId, command.checkoutId)?.id
  const shellEnv = s.clientVaults?.shellEnvForRepository(repositoryId)
  if (command.kind === 'bisect') {
    if (!command.goodRef || !command.command?.trim()) {
      throw new HttpError(400, 'Provide goodRef and command for kind="bisect".')
    }
    const badRef = command.badRef?.trim() || 'HEAD'
    const tempDir = await mkdtemp(join(shellEnv?.TMPDIR ?? tmpdir(), 'dovo-bisect-'))
    const started = Date.now()
    try {
      await runExec('git', ['worktree', 'add', '--detach', tempDir, badRef], { cwd: root })
      await runExec('git', ['bisect', 'start', badRef, command.goodRef], { cwd: tempDir })
      const bisectResult = await runCancellableCommand(
        'git',
        ['bisect', 'run', 'bash', '-lc', command.command.trim()],
        {
          cwd: tempDir,
          timeoutMs: command.timeoutMs ?? 120_000,
          maxBuffer: 4 * 1024 * 1024,
          env: processEnvironment(shellEnv),
          signal: options?.signal,
        },
      )
      const combined = `${bisectResult.stdout}\n${bisectResult.stderr}${bisectResult.timedOut ? '\n[timed out]' : ''}${bisectResult.aborted ? '\n[cancelled]' : ''}`
      const match = /([0-9a-f]{7,40}) is the first bad commit/i.exec(combined)
      const evidence = store.recordEvidence({
        taskId,
        kind: 'test_result',
        producer: 'verify_run.bisect',
        revision: match?.[1],
        runtimeId: s.runtimeId,
        summary: match ? `Bisect found first bad commit ${match[1]}` : 'Bisect completed',
        data: { goodRef: command.goodRef, badRef, command: command.command.trim() },
      })
      return {
        kind: 'bisect',
        ok: Boolean(match),
        firstBadCommit: match?.[1] ?? null,
        durationMs: Date.now() - started,
        exitCode: match ? 0 : 1,
        passed: match ? 1 : 0,
        failed: match ? 0 : 1,
        failures: [],
        evidenceId: evidence.id,
        tail: combined.trim().slice(-1500),
      }
    } finally {
      await runExec('git', ['worktree', 'remove', '--force', tempDir], { cwd: root }).catch(
        () => undefined,
      )
      await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  let effectiveKind: 'test' | 'typecheck' | 'lint' | 'build' | 'custom' =
    command.kind === 'rerun_failed' ? 'custom' : command.kind
  let effectiveCommand = command.command?.trim()
  if (command.kind === 'rerun_failed') {
    const lastFailed = [...store.experiments.values()]
      .filter((e) => e.taskId === taskId && !e.passed)
      .pop()
    if (!lastFailed && !effectiveCommand) {
      throw new HttpError(404, 'No failed verification experiment found to rerun.')
    }
    effectiveCommand = effectiveCommand ?? lastFailed?.command
  }

  if (
    !effectiveCommand &&
    !command.checkoutId &&
    !command.filter &&
    effectiveKind !== 'custom' &&
    existsSync(join(root, '.dovo', 'config.json'))
  ) {
    const task = s.store.task(taskId)
    const { config, requiresTrustReview } = resolveTrustedDovoSetup(
      s.repoConfigs,
      task.repositoryId,
      root,
    )
    if (config?.version === 2 && config.verificationMatrix?.length) {
      const paths = command.paths?.length ? command.paths : task.files.map((file) => file.path)
      const rules = matchVerificationMatrix(config, paths).filter(
        (rule) => (rule.kind ?? 'test') === effectiveKind,
      )
      if (rules.length) {
        if (requiresTrustReview)
          throw new HttpError(
            403,
            'Review the changed verification matrix before running project checks.',
          )
        effectiveCommand = rules.map((rule) => '(\n' + rule.command + '\n)').join(' && ')
      }
    }
  }
  const cmdString =
    effectiveCommand ||
    (effectiveKind === 'custom'
      ? (() => {
          throw new HttpError(400, 'Provide command when kind="custom".')
        })()
      : await detectDefaultVerifyCommand(root, effectiveKind, command.paths, command.filter))

  // A custom shell command can print arbitrary test output.
  const link = command.checkoutId
    ? s.store.taskSummary(taskId).linkedCheckouts?.find((item) => item.id === command.checkoutId)
    : undefined
  const bindRevision =
    !command.command &&
    command.kind !== 'rerun_failed' &&
    (!command.checkoutId || link?.access === 'edit') &&
    !command.filter &&
    !command.paths?.length
  const tree = () => s.git.workingTreeId(root).catch(() => undefined)
  const before = bindRevision ? await tree() : undefined
  const started = Date.now()
  const runResult = await runCancellableCommand('bash', ['-lc', cmdString], {
    cwd: root,
    timeoutMs: command.timeoutMs ?? 90_000,
    maxBuffer: 4 * 1024 * 1024,
    env: processEnvironment({ ...shellEnv, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' }),
    signal: options?.signal,
  })
  const exitCode = runResult.exitCode
  const combined = `${runResult.stdout}\n${runResult.stderr}${runResult.timedOut ? '\n[timed out]' : ''}${runResult.aborted ? '\n[cancelled]' : ''}`

  const durationMs = Date.now() - started
  const parsed = parseVerifyOutput(effectiveKind, combined, exitCode, command.maxFailures ?? 25)
  const after = before ? await tree() : undefined
  const revision = before && before === after ? before : undefined
  if (
    !link &&
    before &&
    !revision &&
    s.store.get().tasks.some((task) => task.id === taskId && task.proofSummary)
  ) {
    const proofSummary = s.revisionChecks.proofSummaryFor(taskId, after)
    s.store.updateTask(taskId, (task) => ({
      ...task,
      proofSummary: after ? proofSummary : undefined,
    }))
  }
  if (revision && s.store.get().tasks.some((task) => task.id === taskId)) {
    s.store.transaction(() => {
      const digest: SignedProofLedgerCheckDigest = {
        command: cmdString,
        status: parsed.ok && !parsed.failed ? 'passed' : 'failed',
        exitCode,
        outputSha256: sha256(combined),
        verifiedAt: new Date().toISOString(),
      }
      if (link) return s.revisionChecks.recordLinkedProofCheck(taskId, link, revision, digest)
      const { outputSha256, ...result } = digest
      const check = s.revisionChecks.record(taskId, { ...result, revision })
      s.revisionChecks.recordOutput(check.id, outputSha256)
      if (check.id && check.status === 'failed') {
        const paths = parsed.failures.flatMap((failure) => {
          if (!failure.file) return []
          const path = relative(root, resolve(root, failure.file))
          return !path || isAbsolute(path) || path === '..' || path.startsWith('..' + sep)
            ? []
            : [path.split(sep).join('/')]
        })
        s.revisionChecks.rememberFailures(s.store.taskSummary(taskId).repositoryId, check.id, paths)
      }
      const proofSummary = s.revisionChecks.proofSummaryFor(taskId, revision)
      s.store.updateTask(taskId, (task) => ({ ...task, proofSummary }))
    })
  }
  const rawTail = combined.trim().slice(-1200)
  const failure =
    parsed.ok && !parsed.failed ? undefined : parsed.failures[0]?.message || rawTail || cmdString
  const summary = s.store.get().tasks.find((t) => t.id === taskId)
  const paused = s.decisionDeck?.record(
    taskId,
    failure,
    summary?.history?.latestTurn?.estimatedCostUsd,
    'verification',
  )
  const recalledFixes =
    failure && s.knowledgeBrain && s.clientVaults && repositoryId
      ? s.knowledgeBrain.search(s.clientVaults.scope(repositoryId), failure, root, 3, true, false)
      : []
  const verifiedTactics = failure
    ? s.tacticCommons?.suggestForFailure(
        [failure, rawTail, cmdString, summary?.title, ...parsed.failures.map((f) => f.code)].join(
          ' ',
        ),
      )
    : undefined
  const experimentId = `exp_${randomUUID().slice(0, 12)}`
  const evidence = store.recordEvidence({
    taskId,
    kind: 'test_result',
    producer: `verify_run.${command.kind}`,
    revision,
    runtimeId: s.runtimeId,
    summary: `${command.kind} ${parsed.ok && !parsed.failed ? 'passed' : 'failed'} (${durationMs}ms)`,
    data: { command: cmdString, exitCode, failed: parsed.failed, passed: parsed.passed },
  })
  store.experiments.set(experimentId, {
    id: experimentId,
    taskId,
    checkoutId: command.checkoutId,
    kind: command.kind,
    command: cmdString,
    revision,
    dirty: !revision,
    passed: parsed.ok && !parsed.failed,
    exitCode,
    durationMs,
    failureCount: parsed.failures.length,
    failureSignatures: parsed.failures.map(
      (f) => `${f.file ?? ''}:${f.line ?? ''}:${f.message.slice(0, 80)}`,
    ),
    createdAt: new Date().toISOString(),
    evidenceId: evidence.id,
  })
  return {
    kind: command.kind,
    command: cmdString,
    experimentId,
    evidenceId: evidence.id,
    ...(revision ? { revision } : {}),
    durationMs,
    ...parsed,
    ...(paused ? { paused } : {}),
    ...(failure ? { rawTail, recalledFixes } : {}),
    ...(verifiedTactics?.length ? { verifiedTactics } : {}),
  }
}

/**
 * `semantic_search` — Local-first hybrid BM25 + symbol-boosted search over repository code
 * spans, past project threads, Memory notes, and current task diffs (zero cloud APIs).
 */
export async function runSemanticSearchTool(s: Services, taskId: string, raw: unknown) {
  const command = decode(semanticSearchToolInputSchema, unwrapCommand(raw))
  const scope = command.scope ?? 'all'
  const limit = command.limit ?? 12
  const task = s.store.task(taskId)
  const candidates: SemanticCandidate[] = []

  // 1. Current thread diffs
  if (scope === 'all' || scope === 'diffs') {
    for (const file of task.files.slice(0, 60)) {
      candidates.push({
        id: `diff:${file.path}`,
        kind: 'diff',
        title: `Diff: ${file.path}`,
        path: file.path,
        text: `${file.path}\n${(file.after || file.before || '').slice(0, 6000)}`,
      })
    }
  }

  // 2. Project threads (past decisions, summaries, user prompts)
  if (scope === 'all' || scope === 'threads') {
    const projectTasks = s.store
      .get()
      .tasks.filter((entry) => entry.repositoryId === task.repositoryId && !entry.archived)
      .slice(0, 60)
    for (const entry of projectTasks) {
      let msgText = ''
      try {
        const full = s.store.task(entry.id)
        msgText = full.messages
          .slice(-6)
          .map((m) => m.text)
          .join('\n')
          .slice(0, 4000)
      } catch {
        /* ignore if full conversation unavailable */
      }
      candidates.push({
        id: `thread:${entry.id}`,
        kind: 'thread',
        title: entry.title || entry.id,
        text: `${entry.title}\n${entry.statusCheckpoint?.summary ?? ''}\n${msgText}`,
      })
    }
  }

  // 3. Memory notes
  if (scope === 'all' || scope === 'memory') {
    try {
      const memScope = s.memory.agentScope(taskId, 'project')
      const memPages = s.memory.list({ ...memScope, query: command.query }, true)
      for (const note of memPages.entries.slice(0, 25)) {
        candidates.push({
          id: `memory:${note.scope}:${note.key}`,
          kind: 'memory',
          title: `Memory: ${note.key}`,
          text: `${note.key}\n${note.content.slice(0, 3000)}`,
        })
      }
    } catch {
      /* memory scope may not be available in minimal test harness */
    }
  }

  // 4. Repository code spans via fast ripgrep candidate harvesting + symbol outline extraction
  if (scope === 'all' || scope === 'code') {
    try {
      const root = await resolveToolCheckoutDir(s, taskId, command.checkoutId)
      const terms = command.query
        .split(/[^A-Za-z0-9_]+/)
        .filter((t) => t.length >= 3)
        .slice(0, 5)
      if (terms.length) {
        const rg = await runRipgrep(root, [
          '--files-with-matches',
          '--null',
          '--ignore-case',
          '--max-count=1',
          ...(command.glob ? ['--glob', command.glob] : []),
          '-e',
          terms.map(escapeRegex).join('|'),
          '.',
        ])
        const matchedFiles = rg.stdout
          .split('\0')
          .map((path) => path.replace(/^\.\//, ''))
          .filter(Boolean)
          .slice(0, 25)
        for (const relPath of matchedFiles) {
          try {
            const source = await readContainedUtf8(root, relPath, 256 * 1024)
            const outline = extractCodeOutline(relPath, source, { maxSymbols: 60 })
            const fullRel = relative(root, resolveContainedPath(root, relPath)).split(sep).join('/')
            candidates.push({
              id: `code:${fullRel}`,
              kind: 'code',
              title: fullRel,
              path: fullRel,
              startLine: 1,
              endLine: source.split('\n').length,
              symbols: outline.map((sym) => sym.name),
              text: `${outline.map((sym) => `${sym.startLine}: ${sym.signature}`).join('\n')}\n${source.slice(0, 6000)}`,
            })
          } catch {
            /* skip binary or oversized file */
          }
        }
      }
    } catch {
      /* checkout may not exist on general threads */
    }
  }

  const hits = rankSemanticSpans(command.query, candidates, limit)
  return {
    query: command.query,
    scope,
    searchedCandidates: candidates.length,
    hits,
  }
}
