import { describe, expect, it } from 'vite-plus/test'
import {
  compactBrowserSnapshot,
  extractCodeOutline,
  parseVerifyOutput,
  pruneUpstreamMcpTools,
  rankSemanticSpans,
  readSymbolFromSource,
} from './mcp-efficiency-helpers.js'

describe('MCP efficiency protocol helpers', () => {
  it('extracts TypeScript outlines and slices exact symbol bodies with JSDoc', () => {
    const source = [
      '/** Verify device token headers. */',
      'export function verifyToken(token: string): boolean {',
      '  return token.length > 10',
      '}',
      '',
      'export class SessionManager {',
      '  active = true',
      '}',
      '',
      'const helper = (x: number) => x * 2',
    ].join('\n')

    const outline = extractCodeOutline('src/auth.ts', source)
    expect(outline.map((s) => `${s.kind}:${s.name}:${s.startLine}-${s.endLine}`)).toEqual([
      'function:verifyToken:2-4',
      'class:SessionManager:6-8',
      'const:helper:10-10',
    ])

    const slice = readSymbolFromSource('src/auth.ts', source, 'verifyToken')
    expect(slice?.symbol.startLine).toBe(1)
    expect(slice?.contents).toContain('/** Verify device token headers. */')
    expect(slice?.contents).toContain('return token.length > 10')

    // Multi-language structural outline coverage (Swift, Kotlin, Python, Go, Rust, Elixir, Zig, SQL, Terraform)
    expect(
      extractCodeOutline('App.swift', 'public struct AccountView {\n  func render() {}\n}').map(
        (s) => s.name,
      ),
    ).toContain('AccountView')
    expect(
      extractCodeOutline(
        'Repo.kt',
        'data class User(val id: String)\nsuspend fun loadUser() {}',
      ).map((s) => s.name),
    ).toEqual(['User', 'loadUser'])
    expect(
      extractCodeOutline(
        'worker.ex',
        'defmodule Billing do\n  def charge(x) do\n    x\n  end\nend',
      ).map((s) => s.name),
    ).toEqual(['Billing', 'charge'])
    expect(
      extractCodeOutline(
        'main.zig',
        'pub const Config = struct {\n  port: u16,\n};\npub fn start() void {}',
      ).map((s) => s.name),
    ).toEqual(['Config', 'start'])
    expect(
      extractCodeOutline('schema.sql', 'CREATE TABLE IF NOT EXISTS invoices (id TEXT);').map(
        (s) => s.name,
      ),
    ).toEqual(['invoices'])
    expect(
      extractCodeOutline('infra.tf', 'resource "aws_s3_bucket" "assets" {\n  bucket = "x"\n}').map(
        (s) => s.name,
      ),
    ).toEqual(['resource.aws_s3_bucket.assets'])
  })

  it('parses TypeScript and Vitest output into compact structured failures', () => {
    const tscOut = [
      'src/app.ts(12,5): error TS2322: Type "number" is not assignable to type "string".',
      'src/api.ts:44:9 - error TS2339: Property "foo" does not exist on type "Bar".',
    ].join('\n')
    const parsedTsc = parseVerifyOutput('typecheck', tscOut, 2)
    expect(parsedTsc.ok).toBe(false)
    expect(parsedTsc.failures).toHaveLength(2)
    expect(parsedTsc.failures[0]).toMatchObject({
      file: 'src/app.ts',
      line: 12,
      column: 5,
      code: 'TS2322',
    })

    // Bound oversized TypeScript diagnostic messages while preserving file, line, column, code.
    const hugeTsc = Array.from(
      { length: 25 },
      (_, idx) =>
        `src/module-${idx}.ts(${idx + 1},4): error TS2322: ${'Type mismatch detail '.repeat(100)}`,
    ).join('\n')
    const parsedHuge = parseVerifyOutput('typecheck', hugeTsc, 2)
    expect(parsedHuge.failures).toHaveLength(25)
    expect(JSON.stringify(parsedHuge).length).toBeLessThan(10_500)
    expect(parsedHuge.failures[0]).toMatchObject({
      file: 'src/module-0.ts',
      line: 1,
      column: 4,
      code: 'TS2322',
      truncatedMessage: true,
    })
    expect(parsedHuge.failures[0]!.message.length).toBeLessThanOrEqual(300)

    const vitestOut = [
      ' × auth > rejects expired tokens',
      '   AssertionError: expected 200 to be 401',
      ' Tests  1 failed | 14 passed | 2 skipped',
    ].join('\n')
    const parsedTest = parseVerifyOutput('test', vitestOut, 1)
    expect(parsedTest.passed).toBe(14)
    expect(parsedTest.failed).toBe(1)
    expect(parsedTest.skipped).toBe(2)
    expect(parsedTest.failures[0]?.testName).toContain('rejects expired tokens')
  })

  it('compacts browser snapshots with interactive-only and delta modes', () => {
    const snap1 = [
      'generic "wrapper"',
      'heading "Settings" [ref=e1]',
      'button "Save" [ref=e2]',
      'text "Some static paragraph"',
    ].join('\n')
    const interactive = compactBrowserSnapshot(snap1, { interactiveOnly: true })
    expect(interactive.keptNodes).toBe(2)
    expect(interactive.text).toContain('button "Save"')
    expect(interactive.text).not.toContain('Some static paragraph')

    const snap2 = `${snap1}\nalert "Saved!" [ref=e3]`
    const delta = compactBrowserSnapshot(snap2, { previousSnapshot: snap1 })
    expect(delta.changed).toBe(true)
    expect(delta.keptNodes).toBe(1)
    expect(delta.text).toContain('alert "Saved!"')

    const unchanged = compactBrowserSnapshot(snap2, { previousSnapshot: snap2 })
    expect(unchanged.changed).toBe(false)
    expect(unchanged.keptNodes).toBe(0)

    // Real Chrome CDP AX trees assign [ref=...] to StaticText/paragraph nodes too;
    // interactiveOnly must still filter non-interactive text nodes out.
    const cdpSnap = [
      '- RootWebArea "App" [ref=1-1]',
      '  - heading "Dashboard" [ref=1-2] [level=1]',
      '  - StaticText "Long decorative paragraph" [ref=1-3]',
      '  - StaticText "System status is healthy, press the button to save" [ref=1-7]',
      '  - paragraph "More prose" [ref=1-4]',
      '  - button "Deploy" [ref=1-5]',
      '  - status "Ready" [ref=1-6]',
    ].join('\n')
    const cdpInteractive = compactBrowserSnapshot(cdpSnap, { interactiveOnly: true })
    expect(cdpInteractive.mode).toBe('interactive')
    expect(cdpInteractive.keptNodes).toBe(3)
    expect(cdpInteractive.text).toContain('heading "Dashboard" [ref=1-2]')
    expect(cdpInteractive.text).toContain('button "Deploy" [ref=1-5]')
    expect(cdpInteractive.text).toContain('status "Ready" [ref=1-6]')
    expect(cdpInteractive.text).not.toContain('Long decorative paragraph')
    expect(cdpInteractive.text).not.toContain('System status is healthy')
    expect(cdpInteractive.text).not.toContain('More prose')

    // Plain-text pages with zero interactive roles fall back to a bounded slice instead of empty output.
    const plainTextSnap = ['- StaticText "Plain text log line 1" [ref=2-1]'].join('\n')
    const fallback = compactBrowserSnapshot(plainTextSnap, { interactiveOnly: true })
    expect(fallback.mode).toBe('full')
    expect(fallback.keptNodes).toBe(1)
    expect(fallback.text).toContain('Plain text log line 1')
  })

  it('prunes upstream MCP tool catalogs and ranks semantic spans locally', () => {
    const pruned = pruneUpstreamMcpTools(
      [
        {
          name: 'list_issues',
          description: 'A'.repeat(400),
          inputSchema: {
            type: 'object',
            title: 'ListIssuesArgs',
            properties: { q: { type: 'string', description: 'B'.repeat(250) } },
          },
        },
        { name: 'delete_org', description: 'Dangerous' },
      ],
      { deniedTools: ['delete_org'], maxDescriptionChars: 120 },
    )
    expect(pruned.tools).toHaveLength(1)
    expect(pruned.hiddenCount).toBe(1)
    expect(pruned.tools[0]!.description!.length).toBeLessThanOrEqual(120)
    expect(pruned.estimatedCharsSaved).toBeGreaterThan(200)

    const hits = rankSemanticSpans('pairing device token auth', [
      {
        id: 'code:auth.ts',
        kind: 'code',
        title: 'src/auth.ts',
        path: 'src/auth.ts',
        symbols: ['verifyDeviceToken'],
        text: 'export function verifyDeviceToken() { /* pairing token auth */ }',
      },
      {
        id: 'code:theme.ts',
        kind: 'code',
        title: 'src/theme.ts',
        path: 'src/theme.ts',
        text: 'export const darkPalette = { bg: "#000" }',
      },
    ])
    expect(hits).toHaveLength(1)
    expect(hits[0]!.id).toBe('code:auth.ts')
  })
})
