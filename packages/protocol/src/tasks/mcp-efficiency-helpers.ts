export interface CodeOutlineSymbol {
  name: string
  kind:
    | 'function'
    | 'class'
    | 'interface'
    | 'type'
    | 'const'
    | 'enum'
    | 'method'
    | 'struct'
    | 'trait'
    | 'module'
    | 'heading'
  exported: boolean
  startLine: number
  endLine: number
  signature: string
}

export interface VerifyFailureItem {
  file?: string
  line?: number
  column?: number
  code?: string
  testName?: string
  message: string
  truncatedMessage?: boolean
}

export interface VerifyRunParsedSummary {
  ok: boolean
  exitCode: number
  passed: number
  failed: number
  skipped: number
  failures: VerifyFailureItem[]
  truncatedFailures: boolean
}

export interface CompactSnapshotResult {
  mode: 'full' | 'interactive' | 'delta'
  changed: boolean
  totalNodes: number
  keptNodes: number
  text: string
}

export interface UpstreamMcpToolSummary {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
  [key: string]: unknown
}

export interface PrunedMcpToolsResult {
  tools: UpstreamMcpToolSummary[]
  hiddenCount: number
  virtualDispatchRecommended: boolean
  estimatedCharsSaved: number
}

export interface SemanticCandidate {
  id: string
  kind: 'code' | 'thread' | 'memory' | 'diff'
  title: string
  path?: string
  startLine?: number
  endLine?: number
  text: string
  symbols?: string[]
}

export interface SemanticSearchHit {
  id: string
  kind: SemanticCandidate['kind']
  title: string
  path?: string
  startLine?: number
  endLine?: number
  score: number
  snippet: string
}

const ANSI_ESCAPE = new RegExp(
  `${String.fromCharCode(27)}(?:\\[[0-9;?]*[ -/]*[@-~]|\\][^${String.fromCharCode(7)}]*${String.fromCharCode(7)})`,
  'g',
)

export function stripAnsiCodes(input: string): string {
  return input.replace(ANSI_ESCAPE, '')
}

function findBraceEndLine(lines: string[], startIndex: number): number {
  let depth = 0
  let sawOpen = false
  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i]!
    for (let j = 0; j < line.length; j++) {
      const ch = line[j]
      if (ch === '{') {
        depth++
        sawOpen = true
      } else if (ch === '}') {
        depth--
        if (sawOpen && depth <= 0) return i + 1
      }
    }
    if (!sawOpen && line.trimEnd().endsWith(';')) return i + 1
  }
  return Math.min(lines.length, startIndex + 1)
}

function findIndentEndLine(lines: string[], startIndex: number): number {
  const baseIndent = (lines[startIndex]!.match(/^\s*/)?.[0] ?? '').length
  let lastNonEmpty = startIndex + 1
  for (let i = startIndex + 1; i < lines.length; i++) {
    const line = lines[i]!
    if (!line.trim()) continue
    const indent = (line.match(/^\s*/)?.[0] ?? '').length
    if (indent <= baseIndent) return lastNonEmpty
    lastNonEmpty = i + 1
  }
  return lastNonEmpty
}

function findEndKeywordLine(lines: string[], startIndex: number): number {
  const baseIndent = (lines[startIndex]!.match(/^\s*/)?.[0] ?? '').length
  for (let i = startIndex + 1; i < lines.length; i++) {
    const line = lines[i]!
    const trimmed = line.trim()
    if (!trimmed) continue
    const indent = (line.match(/^\s*/)?.[0] ?? '').length
    if (indent === baseIndent && trimmed === 'end') return i + 1
  }
  return Math.min(lines.length, startIndex + 1)
}

/**
 * Lightweight, zero-dependency structural symbol outline extractor covering 20+ languages:
 * TS/JS/TSX/JSX, Python, Go, Rust, Swift, Kotlin, Java, C/C++/ObjC, C#, Ruby, PHP,
 * Elixir, Dart, Zig, Shell/Bash, SQL, GraphQL, Protobuf, Terraform/HCL, and Markdown.
 */
export function extractCodeOutline(
  filePath: string,
  source: string,
  options?: { maxSymbols?: number },
): CodeOutlineSymbol[] {
  const lines = source.split('\n')
  const lower = filePath.toLowerCase()
  const maxSymbols = options?.maxSymbols ?? 200
  const symbols: CodeOutlineSymbol[] = []

  const isMarkdown = lower.endsWith('.md') || lower.endsWith('.mdx')
  const isPython = lower.endsWith('.py') || lower.endsWith('.pyi')
  const isGo = lower.endsWith('.go')
  const isRust = lower.endsWith('.rs')
  const isSwift = lower.endsWith('.swift')
  const isKotlin = lower.endsWith('.kt') || lower.endsWith('.kts')
  const isJavaOrCSharp = lower.endsWith('.java') || lower.endsWith('.cs')
  const isCCpp = /\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|m|mm)$/.test(lower)
  const isRuby = lower.endsWith('.rb')
  const isPhp = lower.endsWith('.php')
  const isElixir = lower.endsWith('.ex') || lower.endsWith('.exs')
  const isDart = lower.endsWith('.dart')
  const isZig = lower.endsWith('.zig')
  const isShell = /\.(?:sh|bash|zsh)$/.test(lower)
  const isSql = lower.endsWith('.sql')
  const isGraphql = lower.endsWith('.graphql') || lower.endsWith('.gql')
  const isProto = lower.endsWith('.proto')
  const isTerraform = lower.endsWith('.tf') || lower.endsWith('.hcl')

  for (let i = 0; i < lines.length && symbols.length < maxSymbols; i++) {
    const raw = lines[i]!
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('#!'))
      continue

    if (isMarkdown) {
      const heading = /^(#{1,4})\s+(.+)$/.exec(trimmed)
      if (heading) {
        symbols.push({
          name: heading[2]!.trim(),
          kind: 'heading',
          exported: true,
          startLine: i + 1,
          endLine: i + 1,
          signature: trimmed.slice(0, 140),
        })
      }
      continue
    }

    if (isPython) {
      const pyMatch = /^(async\s+)?(def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(trimmed)
      if (pyMatch) {
        const kind = pyMatch[2] === 'class' ? 'class' : 'function'
        symbols.push({
          name: pyMatch[3]!,
          kind,
          exported: !pyMatch[3]!.startsWith('_'),
          startLine: i + 1,
          endLine: findIndentEndLine(lines, i),
          signature: trimmed.slice(0, 140),
        })
      }
      continue
    }

    if (isGo) {
      const goFunc = /^func\s+(?:\([^)]+\)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(trimmed)
      if (goFunc) {
        const name = goFunc[1]!
        symbols.push({
          name,
          kind: trimmed.startsWith('func (') ? 'method' : 'function',
          exported: /^[A-Z]/.test(name),
          startLine: i + 1,
          endLine: findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
        continue
      }
      const goType = /^type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(struct|interface)\b/.exec(trimmed)
      if (goType) {
        const name = goType[1]!
        symbols.push({
          name,
          kind: goType[2] === 'struct' ? 'struct' : 'interface',
          exported: /^[A-Z]/.test(name),
          startLine: i + 1,
          endLine: findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
      }
      continue
    }

    if (isRust) {
      const rsMatch =
        /^(pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(fn|struct|enum|trait|type|mod)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(
          trimmed,
        )
      if (rsMatch) {
        const kindMap: Record<string, CodeOutlineSymbol['kind']> = {
          fn: 'function',
          struct: 'struct',
          enum: 'enum',
          trait: 'trait',
          type: 'type',
          mod: 'module',
        }
        symbols.push({
          name: rsMatch[3]!,
          kind: kindMap[rsMatch[2]!] ?? 'function',
          exported: Boolean(rsMatch[1]),
          startLine: i + 1,
          endLine: findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
      }
      continue
    }

    if (isSwift) {
      const sw =
        /^(?:(?:public|open|internal|private|fileprivate|final|static|override|mutating|nonmutating)\s+)*(func|class|struct|enum|protocol|actor|extension|typealias)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(
          trimmed,
        )
      if (sw) {
        const kindMap: Record<string, CodeOutlineSymbol['kind']> = {
          func: 'function',
          class: 'class',
          struct: 'struct',
          enum: 'enum',
          protocol: 'interface',
          actor: 'class',
          extension: 'module',
          typealias: 'type',
        }
        symbols.push({
          name: sw[2]!,
          kind: kindMap[sw[1]!] ?? 'function',
          exported: !/\b(?:private|fileprivate)\b/.test(trimmed),
          startLine: i + 1,
          endLine: sw[1] === 'typealias' ? i + 1 : findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
      }
      continue
    }

    if (isKotlin) {
      const kt =
        /^(?:(?:public|private|protected|internal|open|abstract|sealed|data|inline|suspend|override|companion)\s+)*(fun|class|interface|object|enum\s+class|typealias)\s+(?:<[^>]+>\s+)?([A-Za-z_][A-Za-z0-9_]*)/.exec(
          trimmed,
        )
      if (kt) {
        const rawKind = kt[1]!.replace(/\s+/g, ' ')
        const kind: CodeOutlineSymbol['kind'] =
          rawKind === 'fun'
            ? 'function'
            : rawKind === 'interface'
              ? 'interface'
              : rawKind === 'enum class'
                ? 'enum'
                : rawKind === 'typealias'
                  ? 'type'
                  : 'class'
        symbols.push({
          name: kt[2]!,
          kind,
          exported: !/\b(?:private|internal)\b/.test(trimmed),
          startLine: i + 1,
          endLine: rawKind === 'typealias' ? i + 1 : findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
      }
      continue
    }

    if (isJavaOrCSharp) {
      const jcType =
        /^(?:(?:public|private|protected|internal|static|final|abstract|sealed|partial|readonly)\s+)*(class|interface|enum|record|struct|namespace)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(
          trimmed,
        )
      if (jcType) {
        const kindMap: Record<string, CodeOutlineSymbol['kind']> = {
          class: 'class',
          interface: 'interface',
          enum: 'enum',
          record: 'struct',
          struct: 'struct',
          namespace: 'module',
        }
        symbols.push({
          name: jcType[2]!,
          kind: kindMap[jcType[1]!] ?? 'class',
          exported: /\bpublic\b/.test(trimmed),
          startLine: i + 1,
          endLine: findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
        continue
      }
      const jcMethod =
        /^(?:(?:public|private|protected|internal|static|final|abstract|virtual|override|async|synchronized)\s+)+(?:[A-Za-z0-9_<>,?[\].]+\s+)([A-Za-z_][A-Za-z0-9_]*)\s*\([^;]*\)\s*(?:\{|=>)/.exec(
          trimmed,
        )
      if (jcMethod && !['if', 'for', 'while', 'switch', 'catch'].includes(jcMethod[1]!)) {
        symbols.push({
          name: jcMethod[1]!,
          kind: 'method',
          exported: /\bpublic\b/.test(trimmed),
          startLine: i + 1,
          endLine: findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
      }
      continue
    }

    if (isCCpp) {
      const cppType =
        /^(?:typedef\s+)?(class|struct|enum(?:\s+class)?|namespace)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(
          trimmed,
        )
      if (cppType) {
        const kind: CodeOutlineSymbol['kind'] = cppType[1]!.startsWith('enum')
          ? 'enum'
          : cppType[1] === 'namespace'
            ? 'module'
            : cppType[1] === 'class'
              ? 'class'
              : 'struct'
        symbols.push({
          name: cppType[2]!,
          kind,
          exported: true,
          startLine: i + 1,
          endLine: findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
        continue
      }
      if (!/^\s/.test(raw)) {
        const cFunc =
          /^(?:(?:static|inline|extern|virtual|constexpr|const|unsigned|signed|struct)\s+)*(?:[A-Za-z_][A-Za-z0-9_:*&<> ]+\s+)([A-Za-z_][A-Za-z0-9_:~]*)\s*\([^;]*\)\s*(?:const\s*)?\{/.exec(
            trimmed,
          )
        if (cFunc && !['if', 'for', 'while', 'switch'].includes(cFunc[1]!)) {
          symbols.push({
            name: cFunc[1]!,
            kind: 'function',
            exported: !trimmed.startsWith('static '),
            startLine: i + 1,
            endLine: findBraceEndLine(lines, i),
            signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
          })
        }
      }
      continue
    }

    if (isRuby || isElixir) {
      const rbEx = isElixir
        ? /^(defmodule|defprotocol|defimpl|def|defp|defmacro|defmacrop)\s+([A-Za-z_][A-Za-z0-9_.?!]*)/.exec(
            trimmed,
          )
        : /^(class|module|def)\s+(?:self\.)?([A-Za-z_][A-Za-z0-9_:?!]*)/.exec(trimmed)
      if (rbEx) {
        const kw = rbEx[1]!
        const kind: CodeOutlineSymbol['kind'] =
          kw === 'class'
            ? 'class'
            : kw === 'module' || kw === 'defmodule' || kw === 'defimpl'
              ? 'module'
              : kw === 'defprotocol'
                ? 'interface'
                : 'function'
        symbols.push({
          name: rbEx[2]!,
          kind,
          exported: kw !== 'defp' && kw !== 'defmacrop' && !rbEx[2]!.startsWith('_'),
          startLine: i + 1,
          endLine: trimmed.includes(', do:') ? i + 1 : findEndKeywordLine(lines, i),
          signature: trimmed.slice(0, 140),
        })
      }
      continue
    }

    if (isPhp) {
      const phpMatch =
        /^(?:(?:public|private|protected|static|final|abstract|readonly)\s+)*(function|class|interface|trait|enum)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(
          trimmed,
        )
      if (phpMatch) {
        const kindMap: Record<string, CodeOutlineSymbol['kind']> = {
          function: 'function',
          class: 'class',
          interface: 'interface',
          trait: 'trait',
          enum: 'enum',
        }
        symbols.push({
          name: phpMatch[2]!,
          kind: kindMap[phpMatch[1]!] ?? 'function',
          exported: !/\b(?:private|protected)\b/.test(trimmed),
          startLine: i + 1,
          endLine: findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
      }
      continue
    }

    if (isDart) {
      const dartType =
        /^(?:(?:abstract|base|final|interface|sealed|mixin)\s+)*(class|mixin|enum|extension|typedef)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(
          trimmed,
        )
      if (dartType) {
        const kind: CodeOutlineSymbol['kind'] =
          dartType[1] === 'enum'
            ? 'enum'
            : dartType[1] === 'typedef'
              ? 'type'
              : dartType[1] === 'extension'
                ? 'module'
                : 'class'
        symbols.push({
          name: dartType[2]!,
          kind,
          exported: !dartType[2]!.startsWith('_'),
          startLine: i + 1,
          endLine: dartType[1] === 'typedef' ? i + 1 : findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
        continue
      }
      if (!/^\s/.test(raw)) {
        const dartFn =
          /^(?:Future<[^>]+>|[A-Za-z_][A-Za-z0-9_<>?]*)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\([^;]*\)\s*(?:async\s*)?(?:\{|=>)/.exec(
            trimmed,
          )
        if (dartFn && !['if', 'for', 'while', 'switch'].includes(dartFn[1]!)) {
          symbols.push({
            name: dartFn[1]!,
            kind: 'function',
            exported: !dartFn[1]!.startsWith('_'),
            startLine: i + 1,
            endLine: findBraceEndLine(lines, i),
            signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
          })
        }
      }
      continue
    }

    if (isZig) {
      const zigFn = /^(pub\s+)?(?:export\s+|inline\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(
        trimmed,
      )
      if (zigFn) {
        symbols.push({
          name: zigFn[2]!,
          kind: 'function',
          exported: Boolean(zigFn[1]),
          startLine: i + 1,
          endLine: findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
        continue
      }
      const zigConst =
        /^(pub\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:packed\s+|extern\s+)?(struct|enum|union)\b/.exec(
          trimmed,
        )
      if (zigConst) {
        symbols.push({
          name: zigConst[2]!,
          kind: zigConst[3] === 'enum' ? 'enum' : 'struct',
          exported: Boolean(zigConst[1]),
          startLine: i + 1,
          endLine: findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
      }
      continue
    }

    if (isShell) {
      const shFn = /^(?:function\s+)?([A-Za-z_][A-Za-z0-9_-]*)\s*\(\)\s*\{?/.exec(trimmed)
      if (shFn) {
        symbols.push({
          name: shFn[1]!,
          kind: 'function',
          exported: true,
          startLine: i + 1,
          endLine: findBraceEndLine(lines, i),
          signature: trimmed.slice(0, 140),
        })
      }
      continue
    }

    if (isSql) {
      const sqlMatch =
        /^create\s+(?:or\s+replace\s+)?(?:unique\s+)?(table|view|index|function|procedure|trigger|type)\s+(?:if\s+not\s+exists\s+)?([`"\w.]+)/i.exec(
          trimmed,
        )
      if (sqlMatch) {
        symbols.push({
          name: sqlMatch[2]!.replace(/[`"]/g, ''),
          kind: sqlMatch[1]!.toLowerCase() === 'function' ? 'function' : 'type',
          exported: true,
          startLine: i + 1,
          endLine: i + 1,
          signature: trimmed.slice(0, 140),
        })
      }
      continue
    }

    if (isGraphql || isProto) {
      const schemaMatch =
        /^(type|interface|input|enum|union|scalar|message|service|rpc)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(
          trimmed,
        )
      if (schemaMatch) {
        const kw = schemaMatch[1]!
        symbols.push({
          name: schemaMatch[2]!,
          kind:
            kw === 'enum'
              ? 'enum'
              : kw === 'interface'
                ? 'interface'
                : kw === 'rpc'
                  ? 'method'
                  : kw === 'service'
                    ? 'module'
                    : 'type',
          exported: true,
          startLine: i + 1,
          endLine: trimmed.includes('{') ? findBraceEndLine(lines, i) : i + 1,
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
      }
      continue
    }

    if (isTerraform) {
      const tfMatch =
        /^(resource|data|module|variable|output|locals)\s*(?:"([^"]+)"(?:\s+"([^"]+)")?)?/.exec(
          trimmed,
        )
      if (tfMatch) {
        const label = [tfMatch[1], tfMatch[2], tfMatch[3]].filter(Boolean).join('.')
        symbols.push({
          name: label,
          kind: tfMatch[1] === 'module' ? 'module' : 'type',
          exported: tfMatch[1] === 'output' || tfMatch[1] === 'variable',
          startLine: i + 1,
          endLine: findBraceEndLine(lines, i),
          signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
        })
      }
      continue
    }

    // Default: TypeScript / JavaScript / TSX / JSX (top-level or lightly indented declarations)
    if (/^\s{4,}/.test(raw)) continue
    const tsDecl =
      /^(export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function|class|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(
        trimmed,
      )
    if (tsDecl) {
      const kind = tsDecl[2] as 'function' | 'class' | 'interface' | 'type' | 'enum'
      symbols.push({
        name: tsDecl[3]!,
        kind,
        exported: Boolean(tsDecl[1]),
        startLine: i + 1,
        endLine: kind === 'type' && !trimmed.includes('{') ? i + 1 : findBraceEndLine(lines, i),
        signature: trimmed.replace(/\s*\{.*$/, '').slice(0, 140),
      })
      continue
    }

    const tsConst = /^(export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(.+)$/.exec(
      trimmed,
    )
    if (
      tsConst &&
      (tsConst[1] || /=>|function\s*\(|Schema\.|z\.|createContext|memo\(/.test(tsConst[3]!))
    ) {
      symbols.push({
        name: tsConst[2]!,
        kind: 'const',
        exported: Boolean(tsConst[1]),
        startLine: i + 1,
        endLine: trimmed.includes('{') ? findBraceEndLine(lines, i) : i + 1,
        signature: trimmed.slice(0, 140),
      })
    }
  }

  return symbols
}

/** Read a single symbol's exact source slice (plus immediate preceding JSDoc/comment block). */
export function readSymbolFromSource(
  filePath: string,
  source: string,
  symbolName: string,
): { symbol: CodeOutlineSymbol; contents: string } | null {
  const outline = extractCodeOutline(filePath, source, { maxSymbols: 500 })
  const exact =
    outline.find((entry) => entry.name === symbolName) ??
    outline.find((entry) => entry.name.toLowerCase() === symbolName.toLowerCase())
  if (!exact) return null
  const lines = source.split('\n')
  let start = exact.startLine
  // Include leading doc comment if immediately above the symbol.
  if (start > 1 && lines[start - 2]!.trim().endsWith('*/')) {
    let cursor = start - 2
    while (
      cursor >= 0 &&
      !lines[cursor]!.trim().startsWith('/**') &&
      !lines[cursor]!.trim().startsWith('/*')
    ) {
      cursor--
    }
    if (cursor >= 0) start = cursor + 1
  }
  const slice = lines.slice(start - 1, exact.endLine).join('\n')
  return {
    symbol: { ...exact, startLine: start },
    contents: slice,
  }
}

/**
 * Parse raw test/typecheck/lint/build stdout+stderr into a compact structured failure summary
 * (Vitest/Vite+/Jest, tsc, oxlint/ESLint, pytest, Cargo, Go) so agents receive exact failures
 * instead of 30 KB of ANSI noise.
 */
export function parseVerifyOutput(
  kind: 'test' | 'typecheck' | 'lint' | 'build' | 'custom',
  rawOutput: string,
  exitCode: number,
  maxFailures = 25,
): VerifyRunParsedSummary {
  const clean = stripAnsiCodes(rawOutput)
  const lines = clean.split(/\r?\n/)
  const failures: VerifyFailureItem[] = []
  let passed = 0
  let failed = 0
  let skipped = 0

  // Test counts (Vitest / Jest / pytest / Go / Cargo)
  const vitestTests =
    /Tests\s+(?:(\d+)\s+failed\s*\|\s*)?(\d+)\s+passed(?:\s*\|\s*(\d+)\s+skipped)?/i.exec(clean)
  if (vitestTests) {
    failed = Number(vitestTests[1] ?? 0)
    passed = Number(vitestTests[2] ?? 0)
    skipped = Number(vitestTests[3] ?? 0)
  } else {
    const pytest = /(?:(\d+)\s+failed,?\s*)?(\d+)\s+passed(?:,?\s*(\d+)\s+skipped)?/i.exec(clean)
    if (pytest) {
      failed = Number(pytest[1] ?? 0)
      passed = Number(pytest[2] ?? 0)
      skipped = Number(pytest[3] ?? 0)
    }
  }

  const seen = new Set<string>()
  const pushFailure = (item: VerifyFailureItem) => {
    const key = `${item.file ?? ''}:${item.line ?? ''}:${item.testName ?? ''}:${item.message.slice(0, 100)}`
    if (seen.has(key)) return
    seen.add(key)
    failures.push(item)
  }

  const MAX_DIAGNOSTIC_MESSAGE_CHARS = 300
  const boundDiagnosticMessage = (raw: string): { message: string; truncatedMessage?: true } => {
    const trimmed = raw.trim()
    if (trimmed.length <= MAX_DIAGNOSTIC_MESSAGE_CHARS) return { message: trimmed }
    return {
      message: `${trimmed.slice(0, MAX_DIAGNOSTIC_MESSAGE_CHARS - 3)}...`,
      truncatedMessage: true,
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    // TypeScript compiler diagnostics: path(line,col): error TS1234: msg OR path:line:col - error TS1234: msg
    const tsMatch =
      /^([^\s:(][^:(]*?)(?:\((\d+),(\d+)\)|:(\d+):(\d+))\s*[-:]\s*(error|warning)\s+(TS\d+):\s*(.+)$/.exec(
        line.trim(),
      )
    if (tsMatch) {
      pushFailure({
        file: tsMatch[1]!,
        line: Number(tsMatch[2] ?? tsMatch[4]),
        column: Number(tsMatch[3] ?? tsMatch[5]),
        code: tsMatch[7]!,
        ...boundDiagnosticMessage(tsMatch[8]!),
      })
      continue
    }

    // Vitest / Jest FAIL header
    const failHeader = /^\s*(?:FAIL|×|✕|FAILED)\s+(.+)$/.exec(line)
    if (failHeader && (kind === 'test' || kind === 'custom')) {
      const nextDetail = lines
        .slice(i + 1, i + 5)
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith('❯') && !l.startsWith('⎯'))
      pushFailure({
        testName: failHeader[1]!.trim().slice(0, 200),
        ...boundDiagnosticMessage(nextDetail ?? failHeader[1]!),
      })
      continue
    }

    // Generic lint / compiler file:line:col error message
    const genericDiag =
      /^([^\s:]+\.[a-zA-Z0-9]+):(\d+):(\d+):?\s+(?:error|err)\b[:\s-]*(.+)$/i.exec(line.trim())
    if (genericDiag) {
      pushFailure({
        file: genericDiag[1]!,
        line: Number(genericDiag[2]),
        column: Number(genericDiag[3]),
        ...boundDiagnosticMessage(genericDiag[4]!),
      })
    }
  }

  if (exitCode !== 0 && failures.length === 0) {
    const tailError = lines
      .filter((l) => l.trim().length > 0)
      .slice(-8)
      .join(' | ')
      .slice(0, 500)
    if (tailError) {
      failures.push({ message: tailError })
    }
  }

  if (failed === 0 && exitCode !== 0) {
    failed = Math.max(1, failures.length)
  }

  return {
    ok: exitCode === 0,
    exitCode,
    passed,
    failed,
    skipped,
    failures: failures.slice(0, maxFailures),
    truncatedFailures: failures.length > maxFailures,
  }
}

const INTERACTIVE_ROLES =
  /^\s*(?:-\s*)?(button|link|textbox|searchbox|combobox|listbox|option|checkbox|radio|switch|tab|menuitem|slider|spinbutton|dialog|alert|alertdialog|status|heading|progressbar|treeitem|gridcell|rowheader|columnheader)\b/i

/**
 * Compress a browser accessibility snapshot by keeping only interactive/landmark lines
 * and/or returning only the line-level diff since the previous snapshot.
 */
export function compactBrowserSnapshot(
  snapshotText: string,
  options?: {
    interactiveOnly?: boolean
    previousSnapshot?: string
    maxLines?: number
  },
): CompactSnapshotResult {
  const rawLines = snapshotText.split('\n').filter((line) => line.trim().length > 0)
  const interactiveLines = options?.interactiveOnly
    ? rawLines.filter((line) => INTERACTIVE_ROLES.test(line))
    : rawLines
  const fellBackToRaw =
    Boolean(options?.interactiveOnly) && interactiveLines.length === 0 && rawLines.length > 0
  const filtered = fellBackToRaw ? rawLines.slice(0, 80) : interactiveLines

  const maxLines = options?.maxLines ?? 250
  if (options?.previousSnapshot !== undefined) {
    const prevSet = new Set(
      options.previousSnapshot
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    )
    const added = filtered.filter((line) => !prevSet.has(line.trim()))
    const currSet = new Set(filtered.map((line) => line.trim()))
    const removedCount = [...prevSet].filter((line) => !currSet.has(line)).length
    if (added.length === 0 && removedCount === 0) {
      return {
        mode: 'delta',
        changed: false,
        totalNodes: rawLines.length,
        keptNodes: 0,
        text: '(no snapshot changes)',
      }
    }
    const kept = added.slice(0, maxLines)
    const header = `Delta: +${added.length} added, -${removedCount} removed`
    return {
      mode: 'delta',
      changed: true,
      totalNodes: rawLines.length,
      keptNodes: kept.length,
      text: [header, ...kept].join('\n'),
    }
  }

  const kept = filtered.slice(0, maxLines)
  return {
    mode: options?.interactiveOnly && !fellBackToRaw ? 'interactive' : 'full',
    changed: true,
    totalNodes: rawLines.length,
    keptNodes: kept.length,
    text: kept.join('\n'),
  }
}

/**
 * Slim and filter upstream third-party MCP `tools/list` catalogs at the Dovo MCP Gateway:
 * - Applies optional per-server allowlist/denylist
 * - Truncates verbose descriptions to <=220 chars
 * - Strips redundant `title` / verbose nested descriptions in `inputSchema`
 * - Flags when an upstream server should be deferred behind `tools.search({source:"mcp"})`
 */
export function pruneUpstreamMcpTools(
  tools: readonly UpstreamMcpToolSummary[],
  options?: {
    allowedTools?: readonly string[]
    deniedTools?: readonly string[]
    maxDescriptionChars?: number
    virtualDispatchThreshold?: number
  },
): PrunedMcpToolsResult {
  const beforeChars = JSON.stringify(tools).length
  const allow = options?.allowedTools?.length ? new Set(options.allowedTools) : undefined
  const deny = options?.deniedTools?.length ? new Set(options.deniedTools) : undefined
  const maxDesc = options?.maxDescriptionChars ?? 220
  const threshold = options?.virtualDispatchThreshold ?? 15

  const stripSchemaNoise = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(stripSchemaNoise)
    if (!node || typeof node !== 'object') return node
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === 'title' || key === '$comment' || key === 'examples') continue
      if (key === 'description' && typeof value === 'string' && value.length > 140) {
        out[key] = `${value.slice(0, 137)}...`
        continue
      }
      out[key] = stripSchemaNoise(value)
    }
    return out
  }

  const kept: UpstreamMcpToolSummary[] = []
  let hiddenCount = 0
  for (const tool of tools) {
    if (allow && !allow.has(tool.name)) {
      hiddenCount++
      continue
    }
    if (deny && deny.has(tool.name)) {
      hiddenCount++
      continue
    }
    kept.push({
      ...tool,
      ...(typeof tool.description === 'string'
        ? {
            description:
              tool.description.length > maxDesc
                ? `${tool.description.slice(0, maxDesc - 3)}...`
                : tool.description,
          }
        : {}),
      ...(tool.inputSchema
        ? { inputSchema: stripSchemaNoise(tool.inputSchema) as Record<string, unknown> }
        : {}),
    })
  }

  const afterChars = JSON.stringify(kept).length
  return {
    tools: kept,
    hiddenCount,
    virtualDispatchRecommended: kept.length > threshold,
    estimatedCharsSaved: Math.max(0, beforeChars - afterChars),
  }
}

function tokenizeQuery(input: string): string[] {
  return input
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((token) => token.length >= 2)
}

/**
 * Local-first BM25 + symbol/path boost ranker for `semantic_search` across code spans,
 * threads, memory notes, and diffs (zero cloud APIs, works over LAN/Tailscale/NetBird).
 */
export function rankSemanticSpans(
  query: string,
  candidates: readonly SemanticCandidate[],
  limit = 12,
): SemanticSearchHit[] {
  const queryTokens = tokenizeQuery(query)
  if (!queryTokens.length || !candidates.length) return []

  const docFreq = new Map<string, number>()
  const tokenizedDocs = candidates.map((candidate) => {
    const tokens = tokenizeQuery(
      `${candidate.title} ${candidate.path ?? ''} ${(candidate.symbols ?? []).join(' ')} ${candidate.text}`,
    )
    const unique = new Set(tokens)
    for (const token of unique) {
      docFreq.set(token, (docFreq.get(token) ?? 0) + 1)
    }
    return { candidate, tokens, length: Math.max(1, tokens.length) }
  })

  const totalDocs = candidates.length
  const avgLen = tokenizedDocs.reduce((sum, doc) => sum + doc.length, 0) / Math.max(1, totalDocs)
  const k1 = 1.2
  const b = 0.75
  const normalizedQuery = query.trim().toLowerCase()

  const scored: SemanticSearchHit[] = []
  for (const doc of tokenizedDocs) {
    const counts = new Map<string, number>()
    for (const token of doc.tokens) {
      counts.set(token, (counts.get(token) ?? 0) + 1)
    }
    let score = 0
    for (const term of queryTokens) {
      const tf = counts.get(term) ?? 0
      if (tf === 0) continue
      const df = docFreq.get(term) ?? 0
      const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5))
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (doc.length / avgLen))))
    }
    if (score <= 0) continue

    // Exact phrase & symbol/title boost
    if (doc.candidate.text.toLowerCase().includes(normalizedQuery)) score += 2.5
    if (doc.candidate.title.toLowerCase().includes(normalizedQuery)) score += 3.0
    if (doc.candidate.symbols?.some((sym) => sym.toLowerCase().includes(normalizedQuery))) {
      score += 3.5
    }

    const lines = doc.candidate.text.split('\n')
    const matchIdx = lines.findIndex((line) =>
      queryTokens.some((term) => line.toLowerCase().includes(term)),
    )
    const start = Math.max(0, (matchIdx >= 0 ? matchIdx : 0) - 1)
    const snippet = lines
      .slice(start, start + 6)
      .join('\n')
      .slice(0, 600)

    scored.push({
      id: doc.candidate.id,
      kind: doc.candidate.kind,
      title: doc.candidate.title,
      ...(doc.candidate.path ? { path: doc.candidate.path } : {}),
      ...(doc.candidate.startLine !== undefined ? { startLine: doc.candidate.startLine } : {}),
      ...(doc.candidate.endLine !== undefined ? { endLine: doc.candidate.endLine } : {}),
      score: Math.round(score * 100) / 100,
      snippet,
    })
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, limit)
}
