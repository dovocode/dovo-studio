import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  BUILTIN_LSP_SERVERS,
  LspStdioClient,
  findLspSpecForFile,
  listInstalledLspServers,
  registerCustomLspServer,
  removeCustomLspServer,
} from './lsp-client.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Multi-language LSP stdio client', () => {
  it('maps 18+ languages across file extensions and probes installed local servers', () => {
    expect(BUILTIN_LSP_SERVERS.length).toBeGreaterThanOrEqual(18)
    expect(findLspSpecForFile('main.rs')?.id).toBe('rust')
    expect(findLspSpecForFile('server.go')?.id).toBe('go')
    expect(findLspSpecForFile('App.swift')?.id).toBe('swift')
    expect(findLspSpecForFile('Main.kt')?.id).toBe('kotlin')
    expect(findLspSpecForFile('handler.py')?.id).toBe('python')
    expect(findLspSpecForFile('widget.dart')?.id).toBe('dart')
    expect(findLspSpecForFile('engine.cpp')?.id).toBe('c_cpp')
    expect(findLspSpecForFile('main.zig')?.id).toBe('zig')
    expect(findLspSpecForFile('schema.tf')?.id).toBe('terraform')

    const listed = listInstalledLspServers()
    expect(listed.length).toBe(BUILTIN_LSP_SERVERS.length)

    // Custom LSP server registration & reversible removal (e.g., Lua / Scala / Vue)
    registerCustomLspServer({
      id: 'lua',
      languageId: 'lua',
      extensions: ['.lua'],
      candidates: [{ command: 'lua-language-server', args: [] }],
    })
    expect(findLspSpecForFile('init.lua')?.id).toBe('lua')
    expect(removeCustomLspServer('lua')).toBe(true)
    expect(findLspSpecForFile('init.lua')).toBeUndefined()
  })

  it('speaks JSON-RPC Content-Length framing with a real stdio LSP server for outline, definition, references, hover, and diagnostics', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-lsp-test-'))
    tempDirs.push(dir)
    const sampleFile = join(dir, 'service.py')
    writeFileSync(sampleFile, 'def process_order(order_id: str) -> bool:\n    return True\n')

    const mockServerPath = join(dir, 'mock-lsp.mjs')
    writeFileSync(
      mockServerPath,
      `
let buf = Buffer.alloc(0);
function send(msg) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...msg }), 'utf8');
  process.stdout.write(Buffer.concat([Buffer.from('Content-Length: ' + body.byteLength + '\\r\\n\\r\\n', 'ascii'), body]));
}
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (true) {
    const idx = buf.indexOf('\\r\\n\\r\\n');
    if (idx < 0) return;
    const m = /content-length:\\s*(\\d+)/i.exec(buf.subarray(0, idx).toString('ascii'));
    if (!m) { buf = buf.subarray(idx + 4); continue; }
    const len = Number(m[1]);
    if (buf.byteLength < idx + 4 + len) return;
    const msg = JSON.parse(buf.subarray(idx + 4, idx + 4 + len).toString('utf8'));
    buf = buf.subarray(idx + 4 + len);
    if (msg.method === 'initialize') {
      send({ id: msg.id, result: { capabilities: { documentSymbolProvider: true, definitionProvider: true, referencesProvider: true, hoverProvider: true } } });
    } else if (msg.method === 'textDocument/didOpen') {
      send({ method: 'textDocument/publishDiagnostics', params: { uri: msg.params.textDocument.uri, diagnostics: [{ range: { start: { line: 1, character: 4 }, end: { line: 1, character: 15 } }, code: 'PY001', message: 'Return value always True' }] } });
    } else if (msg.method === 'textDocument/documentSymbol') {
      send({ id: msg.id, result: [{ name: 'process_order', detail: '(order_id: str) -> bool', kind: 12, range: { start: { line: 0, character: 0 }, end: { line: 1, character: 15 } } }] });
    } else if (msg.method === 'textDocument/definition') {
      send({ id: msg.id, result: [{ uri: msg.params.textDocument.uri, range: { start: { line: 0, character: 4 }, end: { line: 0, character: 17 } } }] });
    } else if (msg.method === 'textDocument/references') {
      send({ id: msg.id, result: [{ uri: msg.params.textDocument.uri, range: { start: { line: 0, character: 4 }, end: { line: 0, character: 17 } } }] });
    } else if (msg.method === 'textDocument/hover') {
      send({ id: msg.id, result: { contents: { kind: 'markdown', value: 'def process_order(order_id: str) -> bool' } } });
    } else if (msg.method === 'shutdown') {
      send({ id: msg.id, result: null });
    }
  }
});
`,
    )

    const client = new LspStdioClient('python', dir, 'python', process.execPath, [mockServerPath])
    try {
      const symbols = await client.documentSymbols(sampleFile)
      expect(symbols).toHaveLength(1)
      expect(symbols[0]).toMatchObject({
        name: 'process_order',
        kind: 'function',
        startLine: 1,
        endLine: 2,
      })

      const def = await client.definition(sampleFile, 1, 5)
      expect(def[0]).toEqual({ file: 'service.py', line: 1, column: 5 })

      const refs = await client.references(sampleFile, 1, 5)
      expect(refs).toHaveLength(1)

      const hover = await client.hover(sampleFile, 1, 5)
      expect(hover).toContain('def process_order(order_id: str) -> bool')

      const diags = await client.diagnostics(sampleFile, 250)
      expect(diags).toHaveLength(1)
      expect(diags[0]).toMatchObject({
        file: 'service.py',
        line: 2,
        code: 'PY001',
        message: 'Return value always True',
      })
    } finally {
      client.dispose()
    }
  })
})
