import { describe, expect, it, vi } from 'vite-plus/test'
import { briefMcpHelp, runBriefMcpCli } from './brief-mcp-cli'

describe('brief-mcp-cli', () => {
  it('prints help text for both standalone and dovo-server brief-mcp invocations', async () => {
    let err = ''
    const code = await runBriefMcpCli(
      { help: true },
      {
        command: 'dovo-server brief-mcp',
        stderr: { write: (chunk: string) => ((err += chunk), true) },
      },
    )
    expect(code).toBe(0)
    expect(err).toContain('Usage: dovo-server brief-mcp --url')
    expect(briefMcpHelp()).toContain('Usage: dovo-brief-mcp --url')
  })

  it('rejects missing url or token with exit code 1', async () => {
    let err = ''
    const run = vi.fn()
    const code = await runBriefMcpCli(
      { url: 'http://127.0.0.1:51464' },
      {
        env: {},
        run,
        stderr: { write: (chunk: string) => ((err += chunk), true) },
      },
    )
    expect(code).toBe(1)
    expect(err).toContain('Missing --url')
    expect(run).not.toHaveBeenCalled()
  })

  it('forwards explicit arguments and environment fallbacks to runExternalBriefMcpStdio', async () => {
    const run = vi.fn(async () => {})
    const code = await runBriefMcpCli(
      { url: 'http://10.0.0.2:51464', brief: 'brief-1' },
      {
        env: { DOVO_BRIEF_TOKEN: 'grant-secret' },
        run,
      },
    )
    expect(code).toBe(0)
    expect(run).toHaveBeenCalledWith({
      runtimeUrl: 'http://10.0.0.2:51464',
      token: 'grant-secret',
      briefId: 'brief-1',
    })
  })
})
