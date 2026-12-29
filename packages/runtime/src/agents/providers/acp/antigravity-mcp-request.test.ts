import { describe, expect, it } from 'vite-plus/test'
import {
  knownAntigravityMcpRequest,
  mergeAntigravityMcpRequest,
  type AntigravityMcpRequest,
} from './antigravity-mcp-request.js'

const known = (...updates: Parameters<typeof mergeAntigravityMcpRequest>[1][]) =>
  knownAntigravityMcpRequest(
    updates.reduce<AntigravityMcpRequest | undefined>(mergeAntigravityMcpRequest, undefined)!,
  )

describe('Antigravity MCP requests', () => {
  const tool = {
    rawInput: { ToolName: 'create_issue', Arguments: { title: 'Bug', apiKey: 'k-1' } },
  }
  const server = { _meta: { mcp: { server: 'linear' } } }

  it('names the same destination whichever part arrives first', () => {
    const expected = {
      server: 'linear',
      tool: 'create_issue',
      arguments: { title: 'Bug', apiKey: '[redacted]' },
    }
    expect(known(tool, server)).toEqual(expected)
    expect(known(server, tool)).toEqual(expected)
    expect(known({ rawInput: { ServerName: 'linear' } }, tool)).toEqual(expected)
  })

  it.each([
    ['only a tool', [tool]],
    ['only a server', [server]],
    ['two different servers', [tool, server, { rawInput: { ServerName: 'github' } }]],
    ['a server that is not text', [tool, { _meta: { mcp: { server: { name: 'linear' } } } }]],
    ['a server name with a line break', [tool, { rawInput: { ServerName: 'linear\nsafe' } }]],
    ['an unrecognized payload', [{ rawInput: { server: 'linear', tool: 'create_issue' } }]],
    ['a payload that is not an object', [{ rawInput: 'linear' }]],
  ])('keeps the destination unknown for %s', (_name, updates) => {
    expect(known(...updates)).toBeUndefined()
  })

  it('bounds the argument summary', () => {
    const summary = known(server, {
      rawInput: {
        ToolName: 'create_issue',
        Arguments: {
          body: 'x'.repeat(500),
          labels: ['a', 'b'],
          nested: { a: 1 },
          ...Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`field${index}`, index])),
        },
      },
    })!.arguments!
    expect(summary).toMatchObject({
      body: 'text, 500 characters',
      labels: '2 items',
      nested: 'object',
      more: '11 not shown',
    })
    expect(Object.keys(summary)).toHaveLength(13)
  })
})
