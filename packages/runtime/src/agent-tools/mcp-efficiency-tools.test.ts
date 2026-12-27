import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { openDatabase } from '../storage/database.js'
import { WorkspaceStore } from '../storage/workspace.js'
import { DailyErgonomicsStore } from '../runtime-daily-ergonomics.js'
import { McpGatewayStore } from '../mcp-oauth/gateway.js'
import { LineAttributionStore } from '../scm/reviews/line-attribution.js'
import { RevisionCheckStore } from '../storage/revision-checks.js'
import { runCodeIntelTool, runSemanticSearchTool, runVerifyRunTool } from './code-intel-tools.js'
import {
  runCodeReviewTool,
  runContextControlTool,
  runDocExtractTool,
  runGitContextTool,
  runGuardrailsBenchTool,
  runTerminalQueryTool,
  runUsageTelemetryTool,
  runWorkspaceIntelTool,
} from './mcp-efficiency-tools.js'
import type { Services } from '../services.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

function createHarness() {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-mcp-eff-'))
  tempDirs.push(dir)
  writeFileSync(
    join(dir, 'sample.ts'),
    [
      '/** Computes invoice total. */',
      'export function computeTotal(items: number[]): number {',
      '  return items.reduce((a, b) => a + b, 0)',
      '}',
      'export const TAX_RATE = 0.2',
    ].join('\n'),
  )
  writeFileSync(join(dir, 'note.rtf'), '{\\rtf1\\ansi Hello Dovo RTF world!}')
  writeFileSync(
    join(dir, 'mini.pdf'),
    '%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n(Quarterly revenue summary)\n%%EOF',
  )

  const db = openDatabase(':memory:')
  const store = new WorkspaceStore(db)
  const now = '2026-12-11T20:00:00Z'
  store.update((w) => ({
    ...w,
    repositories: [
      {
        id: 'repo-1',
        name: 'demo-repo',
        path: dir,
        branch: 'main',
      },
    ],
    tasks: [
      {
        id: 'task-1',
        title: 'Invoice calculation cleanup',
        repositoryId: 'repo-1',
        agentId: 'agent-1',
        execution: 'main',
        status: 'review',
        draft: '',
        example: false,
        messages: [
          {
            id: 'm1',
            role: 'user',
            text: 'Please inspect computeTotal in sample.ts',
            createdAt: now,
          },
          {
            id: 'm2',
            role: 'assistant',
            text: 'Found computeTotal and verified edge cases.',
            createdAt: now,
          },
          { id: 'm3', role: 'user', text: 'Great, now check TAX_RATE.', createdAt: now },
          { id: 'm4', role: 'assistant', text: 'TAX_RATE is 0.2.', createdAt: now },
        ],
        files: [
          {
            path: 'sample.ts',
            before: 'export const TAX_RATE = 0.1',
            after: 'export const TAX_RATE = 0.2',
            viewed: false,
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
    ],
  }))

  const dailyErgonomics = new DailyErgonomicsStore(db)
  const mcpGateway = new McpGatewayStore(db)
  const lineAttributions = new LineAttributionStore(db)
  const revisionChecks = new RevisionCheckStore(db)
  const checkouts = {
    reviewDirectory: async () => dir,
  }
  const s = {
    store,
    dailyErgonomics,
    mcpGateway,
    lineAttributions,
    revisionChecks,
    checkouts,
  } as unknown as Services
  return { s, dir }
}

describe('MCP efficiency tools end-to-end runtime handlers', () => {
  it('finds project files by content and respects the glob without ripgrep', async () => {
    const { s, dir } = createHarness()
    writeFileSync(join(dir, 'decision.md'), 'Payments retry policy\nPayments history')
    writeFileSync(join(dir, 'other.txt'), 'payments')
    vi.stubEnv('PATH', dir)
    vi.stubEnv('DOVO_RIPGREP_BINARY', join(dir, 'missing-rg'))
    try {
      const result = await runSemanticSearchTool(s, 'task-1', {
        scope: 'code',
        query: 'payments',
        glob: '*.md',
      })
      expect(result.hits.map((hit) => hit.path)).toEqual(['decision.md'])
      const refs = await runCodeIntelTool(s, 'task-1', { action: 'references', symbol: 'TAX_RATE' })
      expect(refs).toMatchObject({
        matches: [expect.objectContaining({ file: 'sample.ts', line: 5 })],
      })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('supports code_intel outline, read_symbol, and references without reading full files', async () => {
    const { s } = createHarness()
    const outline = (await runCodeIntelTool(s, 'task-1', {
      action: 'outline',
      path: 'sample.ts',
    })) as { symbols: Array<{ name: string }> }
    expect(outline.symbols.map((item) => item.name)).toContain('computeTotal')

    const symbol = (await runCodeIntelTool(s, 'task-1', {
      action: 'read_symbol',
      path: 'sample.ts',
      symbol: 'computeTotal',
    })) as { contents: string }
    expect(symbol.contents).toContain('Computes invoice total')
    expect(symbol.contents).toContain('items.reduce')

    const refs = (await runCodeIntelTool(s, 'task-1', {
      action: 'references',
      symbol: 'TAX_RATE',
    })) as { matchCount: number }
    expect(refs.matchCount).toBeGreaterThanOrEqual(1)

    const hover = (await runCodeIntelTool(s, 'task-1', {
      action: 'hover',
      path: 'sample.ts',
      line: 2,
      column: 17,
    })) as { hover: string | null }
    expect(hover.hover).toContain('computeTotal')

    const servers = (await runCodeIntelTool(s, 'task-1', {
      action: 'servers',
    })) as {
      servers: Array<{ id: string }>
      astGrepAvailable: boolean
      astGrepNapiAvailable: boolean
      astGrepLanguages: string[]
      ripgrepAvailable: boolean
      ripgrepBundled: boolean
    }
    expect(servers.servers.length).toBeGreaterThanOrEqual(18)
    expect(servers.astGrepAvailable).toBe(true)
    expect(servers.astGrepNapiAvailable).toBe(true)
    expect(servers.astGrepLanguages).toEqual(
      expect.arrayContaining(['typescript', 'tsx', 'javascript', 'html', 'css']),
    )
    expect(typeof servers.ripgrepAvailable).toBe('boolean')
    expect(typeof servers.ripgrepBundled).toBe('boolean')
  })

  it('runs structural ast-grep pattern search via bundled @ast-grep/napi in code_intel action="pattern"', async () => {
    const { s } = createHarness()

    const astMatches = (await runCodeIntelTool(s, 'task-1', {
      action: 'pattern',
      pattern: 'items.reduce($$$ARGS)',
      lang: 'ts',
    })) as {
      provider: string
      engine: string
      matchCount: number
      matches: Array<{ file: string; line: number }>
    }
    expect(astMatches.provider).toBe('ast-grep')
    expect(astMatches.engine).toBe('napi')
    expect(astMatches.matchCount).toBe(1)
    expect(astMatches.matches[0]).toMatchObject({ file: 'sample.ts', line: 3 })

    const inferredMatches = (await runCodeIntelTool(s, 'task-1', {
      action: 'pattern',
      pattern: 'items.reduce($$$ARGS)',
      path: 'sample.ts',
    })) as {
      provider: string
      engine: string
      matchCount: number
      matches: Array<{ file: string; line: number }>
    }
    expect(inferredMatches.provider).toBe('ast-grep')
    expect(inferredMatches.engine).toBe('napi')
    expect(inferredMatches.matchCount).toBe(1)
    expect(inferredMatches.matches[0]).toMatchObject({ file: 'sample.ts', line: 3 })
  })

  it.skipIf(process.platform === 'win32' && process.arch === 'arm64')(
    'supports all 26 bundled @ast-grep/lang-* dynamic grammars in code_intel',
    async () => {
      const { s, dir } = createHarness()
      writeFileSync(join(dir, 'worker.py'), 'def handle(req):\n    return req.body\n')
      writeFileSync(join(dir, 'lib.rs'), 'pub fn compute(x: i32) -> i32 { x + 1 }\n')

      const servers = (await runCodeIntelTool(s, 'task-1', {
        action: 'servers',
      })) as { astGrepLanguages: string[] }
      expect(servers.astGrepLanguages).toEqual(
        expect.arrayContaining(['python', 'rust', 'go', 'swift', 'yaml', 'bash']),
      )
      expect(servers.astGrepLanguages.length).toBe(31)

      const pyMatches = (await runCodeIntelTool(s, 'task-1', {
        action: 'pattern',
        pattern: 'def $NAME($ARG): return $EXPR',
        lang: 'py',
      })) as {
        provider: string
        engine: string
        matchCount: number
        matches: Array<{ file: string; line: number }>
      }
      expect(pyMatches.provider).toBe('ast-grep')
      expect(pyMatches.engine).toBe('napi')
      expect(pyMatches.matchCount).toBe(1)
      expect(pyMatches.matches[0]).toMatchObject({ file: 'worker.py', line: 1 })

      const rsInferred = (await runCodeIntelTool(s, 'task-1', {
        action: 'pattern',
        pattern: 'pub fn $NAME($$$ARGS) -> $RET { $$$BODY }',
      })) as {
        provider: string
        engine: string
        matchCount: number
        matches: Array<{ file: string; line: number }>
      }
      expect(rsInferred.provider).toBe('ast-grep')
      expect(rsInferred.engine).toBe('napi')
      expect(rsInferred.matchCount).toBe(1)
      expect(rsInferred.matches[0]).toMatchObject({ file: 'lib.rs', line: 1 })
    },
  )

  it('runs verify_run and returns structured pass/fail output', async () => {
    const { s } = createHarness()
    const pass = await runVerifyRunTool(s, 'task-1', {
      kind: 'custom',
      command: 'echo "Tests  3 passed"',
    })
    expect(pass.ok).toBe(true)
    expect(pass.passed).toBe(3)

    const fail = await runVerifyRunTool(s, 'task-1', {
      kind: 'typecheck',
      command: 'echo "sample.ts(2,10): error TS2322: Bad type" && exit 1',
    })
    expect(fail.ok).toBe(false)
    expect(fail.failures[0]).toMatchObject({ file: 'sample.ts', line: 2, code: 'TS2322' })
  })

  it('supports terminal_query blocks/search/delta and reversible context_control compaction', () => {
    const { s } = createHarness()
    const osc = String.fromCharCode(27)
    const bel = String.fromCharCode(7)
    s.dailyErgonomics.recordTerminalOutput(
      'term-1',
      `${osc}]133;B${bel}pnpm test${osc}]133;C${bel}FAIL src/a.test.ts\nerror: boom\n${osc}]133;D;1${bel}`,
    )

    const blocks = runTerminalQueryTool(s, 'task-1', {
      action: 'blocks',
      terminalId: 'term-1',
    }) as { totalBlocks: number }
    expect(blocks.totalBlocks).toBe(1)

    const search = runTerminalQueryTool(s, 'task-1', {
      action: 'search',
      terminalId: 'term-1',
      pattern: 'boom',
    }) as { matchCount: number }
    expect(search.matchCount).toBeGreaterThanOrEqual(1)

    const delta1 = runTerminalQueryTool(s, 'task-1', {
      action: 'delta',
      terminalId: 'term-1',
    }) as { delta: string; nextOffset: number }
    expect(delta1.delta).toContain('boom')

    const delta2 = runTerminalQueryTool(s, 'task-1', {
      action: 'delta',
      terminalId: 'term-1',
    }) as { delta: string }
    expect(delta2.delta).toBe('')

    // Reversible selective compaction
    const compacted = runContextControlTool(s, 'task-1', {
      action: 'selective_compact',
      direction: 'up_to_here',
      anchorMessageId: 'm2',
      summaryText: 'Checked computeTotal.',
    }) as { ok: boolean; compactionId: string; remainingCount: number }
    expect(compacted.ok).toBe(true)
    expect(compacted.remainingCount).toBe(3)

    const restored = runContextControlTool(s, 'task-1', {
      action: 'restore',
      compactionId: compacted.compactionId,
    }) as { ok: boolean; restoredMessages: number }
    expect(restored.ok).toBe(true)
    expect(restored.restoredMessages).toBe(4)
  })

  it('supports doc_extract (RTF & PDF), code_review, usage_telemetry, semantic_search, guardrails_bench, workspace_intel, and MCP gateway pruning', async () => {
    const { s } = createHarness()

    const rtf = (await runDocExtractTool(s, 'task-1', {
      action: 'rtf_text',
      path: 'note.rtf',
    })) as { text: string }
    expect(rtf.text).toContain('Hello Dovo RTF world!')

    const pdfInfo = (await runDocExtractTool(s, 'task-1', {
      action: 'pdf_info',
      path: 'mini.pdf',
    })) as { estimatedPages: number }
    expect(pdfInfo.estimatedPages).toBe(1)

    const guide = (await runCodeReviewTool(s, 'task-1', {
      action: 'organize_guide',
    })) as { totalFiles: number }
    expect(guide.totalFiles).toBe(1)

    const spend = runUsageTelemetryTool(s, 'task-1', {
      action: 'thread_spend',
    }) as { taskId: string; estimatedTokens: number }
    expect(spend.taskId).toBe('task-1')
    expect(spend.estimatedTokens).toBeGreaterThan(0)

    const semantic = await runSemanticSearchTool(s, 'task-1', {
      query: 'computeTotal invoice',
      scope: 'all',
    })
    expect(semantic.hits.length).toBeGreaterThan(0)
    expect(semantic.hits[0]!.path ?? semantic.hits[0]!.title).toBeTruthy()

    const guardrails = (await runGuardrailsBenchTool(s, 'task-1', {
      action: 'check_guardrails',
    })) as { blocked: boolean }
    expect(guardrails.blocked).toBe(false)

    const brief = (await runWorkspaceIntelTool(s, 'task-1', {
      action: 'session_brief',
    })) as { markdown: string }
    expect(brief.markdown).toContain('Invoice calculation cleanup')

    // MCP Gateway schema pruning + oversized response truncation (and reversible opt-out)
    s.mcpGateway.setToolPruningPolicy('srv-1', {
      deniedTools: ['danger_tool'],
      maxDescriptionChars: 60,
      maxInlineResponseBytes: 512,
    })
    const prunedList = JSON.parse(
      s.mcpGateway
        .applyGatewayTokenDiet(
          'srv-1',
          Buffer.from(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: {
                tools: [
                  { name: 'safe_tool', description: 'X'.repeat(200) },
                  { name: 'danger_tool', description: 'Nope' },
                ],
              },
            }),
          ),
        )
        .toString('utf8'),
    ) as { result: { tools: Array<{ name: string; description: string }> } }
    expect(prunedList.result.tools).toHaveLength(1)
    expect(prunedList.result.tools[0]!.description.length).toBeLessThanOrEqual(60)

    const cappedCall = JSON.parse(
      s.mcpGateway
        .applyGatewayTokenDiet(
          'srv-1',
          Buffer.from(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 2,
              result: { content: [{ type: 'text', text: 'Z'.repeat(2000) }] },
            }),
          ),
        )
        .toString('utf8'),
    ) as { result: { content: Array<{ text: string }> } }
    expect(cappedCall.result.content[0]!.text).toContain('truncated oversized upstream response')

    // Aggregate UTF-8 byte-safe cap across multiple large blocks, multibyte emoji, and structuredContent
    s.mcpGateway.setToolPruningPolicy('srv-1', null)
    const multiBlockRaw = Buffer.from(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 22,
        result: {
          content: [
            { type: 'text', text: '😀'.repeat(5_000) },
            { type: 'text', text: 'B'.repeat(40_000) },
            { type: 'text', text: 'C'.repeat(40_000) },
            { type: 'text', text: 'D'.repeat(40_000) },
          ],
          structuredContent: {
            items: Array.from({ length: 400 }, (_, i) => ({ id: i, v: 'x'.repeat(50) })),
          },
        },
      }),
    )
    const multiBlockCappedBuf = s.mcpGateway.applyGatewayTokenDiet('srv-1', multiBlockRaw)
    expect(multiBlockCappedBuf.byteLength).toBeLessThan(18 * 1024)
    const multiBlockCapped = JSON.parse(multiBlockCappedBuf.toString('utf8')) as {
      result: { content: Array<{ text: string }>; structuredContent: { truncated?: boolean } }
    }
    expect(multiBlockCapped.result.content[0]!.text).not.toMatch(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/,
    )
    expect(multiBlockCapped.result.structuredContent.truncated).toBe(true)

    // Reversible opt-out restores raw pass-through AND persists in SQLite across store restarts
    s.mcpGateway.setToolPruningPolicy('srv-1', { enabled: false })
    const raw = Buffer.from(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        result: { content: [{ type: 'text', text: 'Z'.repeat(2000) }] },
      }),
    )
    expect(s.mcpGateway.applyGatewayTokenDiet('srv-1', raw).equals(raw)).toBe(true)

    const reopenedGateway = new McpGatewayStore(
      (s.mcpGateway as unknown as { db: ConstructorParameters<typeof McpGatewayStore>[0] }).db,
    )
    expect(reopenedGateway.getToolPruningPolicy('srv-1')).toEqual({ enabled: false })
    reopenedGateway.setToolPruningPolicy('srv-1', null)
    expect(reopenedGateway.getToolPruningPolicy('srv-1')).toBeUndefined()
  })

  it('parses git_context renames and untracked subdirs, unstages on unborn repos, validates terminal_query regex, and isolates context_control restores', async () => {
    const { s, dir } = createHarness()
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@dovo.local'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Dovo Test'], { cwd: dir })
    execFileSync('git', ['add', 'sample.ts', 'note.rtf', 'mini.pdf'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    // Untracked subdirectory + staged file visible in diff_file and summary
    mkdirSync(join(dir, 'sub/dir'), { recursive: true })
    writeFileSync(join(dir, 'sub/dir/new.ts'), 'export const x = 1\n', 'utf8')
    writeFileSync(join(dir, 'staged-only.ts'), 'export const stagedValue = 42\n', 'utf8')
    execFileSync('git', ['add', 'staged-only.ts'], { cwd: dir })

    const summary = (await runGitContextTool(s, 'task-1', { action: 'summary' })) as {
      staged: string[]
      untracked: string[]
    }
    expect(summary.staged).toContain('staged-only.ts')
    expect(summary.untracked).toContain('sub/dir/new.ts')

    // diff_file finds staged changes even when task.files doesn't track the path
    const diffFile = (await runGitContextTool(s, 'task-1', {
      action: 'diff_file',
      path: 'staged-only.ts',
    })) as { patch?: string }
    expect(diffFile.patch).toContain('export const stagedValue = 42')

    // Unborn git repository unstage_paths falls back to git rm --cached without failing on missing HEAD
    const unbornDir = mkdtempSync(join(tmpdir(), 'dovo-unborn-'))
    tempDirs.push(unbornDir)
    execFileSync('git', ['init'], { cwd: unbornDir })
    writeFileSync(join(unbornDir, 'first.txt'), 'hello\n', 'utf8')
    execFileSync('git', ['add', 'first.txt'], { cwd: unbornDir })
    const unbornService = {
      ...s,
      checkouts: { reviewDirectory: async () => unbornDir },
    } as unknown as Services
    const unstaged = (await runGitContextTool(unbornService, 'task-1', {
      action: 'unstage_paths',
      paths: ['first.txt'],
    })) as { ok: boolean; stagedFiles: string[] }
    expect(unstaged.ok).toBe(true)
    expect(unstaged.stagedFiles).toEqual([])

    // terminal_query rejects invalid regex with 400 and reads live terminal buffer when OSC 133 blocks are absent
    expect(() =>
      runTerminalQueryTool(s, 'task-1', {
        action: 'search',
        terminalId: 'term-live',
        pattern: '[unclosed',
      }),
    ).toThrow(/Invalid search pattern/)
    const liveService = {
      ...s,
      terminals: {
        get: (id: string) =>
          id === 'term-live'
            ? { info: { taskId: 'task-1' }, buffer: 'server listening on :3000\n' }
            : undefined,
      },
    } as unknown as Services
    const liveDelta = runTerminalQueryTool(liveService, 'task-1', {
      action: 'delta',
      terminalId: 'term-live',
    }) as { delta: string }
    expect(liveDelta.delta).toContain('server listening on :3000')

    // Cross-thread context_control restore must fail 404 WITHOUT invalidating the owner's snapshot
    const compacted = runContextControlTool(s, 'task-1', {
      action: 'selective_compact',
      direction: 'up_to_here',
      anchorMessageId: 'm2',
      summaryText: 'Saved summary.',
    }) as { compactionId: string }
    expect(() =>
      runContextControlTool(s, 'other-task', {
        action: 'restore',
        compactionId: compacted.compactionId,
      }),
    ).toThrow(/Compaction snapshot not found/)
    const ownerRestore = runContextControlTool(s, 'task-1', {
      action: 'restore',
      compactionId: compacted.compactionId,
    }) as { ok: boolean; restoredMessages: number }
    expect(ownerRestore.ok).toBe(true)
    expect(ownerRestore.restoredMessages).toBe(4)
  })

  it('converts Unix-second Codex resetsAt values without reporting 1970', () => {
    const { s } = createHarness()
    const resetSeconds = Math.floor(Date.parse('2026-12-12T01:00:00.000Z') / 1000)
    const resetMillis = Date.parse('2026-12-13T02:00:00.000Z')
    s.store.update((w) => ({
      ...w,
      planLimits: [
        {
          provider: 'codex',
          window: '5h',
          windowId: 'codex:5h',
          usedPercent: 25,
          resetsAt: resetSeconds,
          updatedAt: '2026-12-11T20:00:00Z',
        },
        {
          provider: 'claude',
          window: '7d',
          windowId: 'claude:7d',
          usedPercent: 10,
          resetsAt: resetMillis,
          updatedAt: '2026-12-11T20:00:00Z',
        },
      ],
    }))
    const result = runUsageTelemetryTool(s, 'task-1', { action: 'quota_pools' }) as {
      pools: Record<string, Array<{ id: string; resetsAt?: string }>>
    }
    expect(result.pools.codex?.[0]?.resetsAt).toBe('2026-12-12T01:00:00.000Z')
    expect(result.pools.claude?.[0]?.resetsAt).toBe('2026-12-13T02:00:00.000Z')
  })

  it('bounds read_symbol to 12 KiB, paginates git_context diff_file hunks, and reports saved vs handover vs active session context', async () => {
    const { s, dir } = createHarness()

    // Large symbol (> 12 KiB) returns line-aligned truncated contents with continuation metadata
    const bodyLines = Array.from(
      { length: 260 },
      (_, index) => `  const line${index} = '${'x'.repeat(60)}'`,
    )
    writeFileSync(
      join(dir, 'huge.ts'),
      ['export function hugeFunction() {', ...bodyLines, '  return 1', '}'].join('\n'),
      'utf8',
    )
    const symbolResult = (await runCodeIntelTool(s, 'task-1', {
      action: 'read_symbol',
      path: 'huge.ts',
      symbol: 'hugeFunction',
    })) as {
      contents: string
      truncated?: boolean
      endLine: number
      totalLines?: number
      nextStartLine?: number
      hint?: string
    }
    expect(symbolResult.truncated).toBe(true)
    expect(Buffer.byteLength(symbolResult.contents, 'utf8')).toBeLessThanOrEqual(12 * 1024)
    expect(symbolResult.nextStartLine).toBe(symbolResult.endLine + 1)
    expect(symbolResult.totalLines).toBeGreaterThan(symbolResult.endLine)
    expect(symbolResult.hint).toContain(`startLine:${symbolResult.nextStartLine}`)

    // Multi-hunk file diff paginates cleanly via hunkOffset and limit
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@dovo.local'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Dovo Test'], { cwd: dir })
    const baseFileLines = Array.from({ length: 80 }, (_, idx) => `const row_${idx} = ${idx}`)
    writeFileSync(join(dir, 'multi.ts'), `${baseFileLines.join('\n')}\n`, 'utf8')
    execFileSync('git', ['add', 'multi.ts'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'base'], { cwd: dir })
    const editedLines = [...baseFileLines]
    editedLines[2] = 'const row_2 = 200'
    editedLines[25] = 'const row_25 = 2500'
    editedLines[55] = 'const row_55 = 5500'
    writeFileSync(join(dir, 'multi.ts'), `${editedLines.join('\n')}\n`, 'utf8')

    const page1 = (await runGitContextTool(s, 'task-1', {
      action: 'diff_file',
      path: 'multi.ts',
      hunkOffset: 0,
      limit: 2,
    })) as {
      hunkCount?: number
      returnedHunks?: number
      hasMore?: boolean
      nextHunkIndex?: number
      patch?: string
    }
    expect(page1.hunkCount).toBe(3)
    expect(page1.returnedHunks).toBe(2)
    expect(page1.hasMore).toBe(true)
    expect(page1.nextHunkIndex).toBe(2)
    expect(page1.patch).toContain('row_2 = 200')
    expect(page1.patch).not.toContain('row_55 = 5500')

    const page2 = (await runGitContextTool(s, 'task-1', {
      action: 'diff_file',
      path: 'multi.ts',
      hunkOffset: 2,
      limit: 2,
    })) as {
      hunkCount?: number
      returnedHunks?: number
      hasMore?: boolean
      patch?: string
    }
    expect(page2.hunkCount).toBe(3)
    expect(page2.returnedHunks).toBe(1)
    expect(page2.hasMore).toBeUndefined()
    expect(page2.patch).toContain('row_55 = 5500')

    // context_control inspect distinguishes saved transcript, next handover, and active resumed session
    s.store.updateTaskHistory('task-1', (current) => ({
      ...current,
      sessionId: 'sess-active-1',
      contextUsage: { used: 42_000, limit: 200_000, updatedAt: '2026-12-11T20:05:00Z' },
    }))
    const withCompetitive = {
      ...s,
      competitive: {
        listSelectiveCompactions: () => [
          {
            id: 'cmp-1',
            taskId: 'task-1',
            direction: 'up_to_here' as const,
            anchorMessageId: 'm2',
            replacedMessageIds: ['m1', 'm2'],
            summaryText: 'Short summary',
            restored: false,
            createdAt: '2026-12-11T20:05:00Z',
          },
        ],
      },
    } as unknown as Services
    const inspect = runContextControlTool(withCompetitive, 'task-1', {
      action: 'inspect',
    }) as {
      savedTranscriptBytes?: number
      nextHandoverBytes?: number
      activeSessionTokens?: number
      activeCompactionCount?: number
      compactionNote?: string
    }
    expect(inspect.savedTranscriptBytes).toBeGreaterThan(0)
    expect(inspect.nextHandoverBytes).toBeLessThan(inspect.savedTranscriptBytes!)
    expect(inspect.activeSessionTokens).toBe(42_000)
    expect(inspect.activeCompactionCount).toBe(1)
    expect(inspect.compactionNote).toContain('future handovers')
  })
})
