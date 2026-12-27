import { describe, expect, it } from 'vite-plus/test'
import { buildBriefMcpCommands } from './brief-pane'

describe('buildBriefMcpCommands (000-b1)', () => {
  it('generates both dovo-server brief-mcp and dovo-brief-mcp commands while keeping HTTP URLs', () => {
    const commands = buildBriefMcpCommands({
      runtimeAddress: 'http://10.0.0.8:41464',
      token: 'brief_grant_token_123',
      briefId: 'brief-abc',
    })
    expect(commands.serverCommand).toBe(
      'dovo-server brief-mcp --url http://10.0.0.8:41464 --token brief_grant_token_123 --brief brief-abc',
    )
    expect(commands.standaloneCommand).toBe(
      'dovo-brief-mcp --url http://10.0.0.8:41464 --token brief_grant_token_123 --brief brief-abc',
    )
  })
})
