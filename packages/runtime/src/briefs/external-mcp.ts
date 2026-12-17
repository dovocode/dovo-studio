import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

export interface ExternalBriefMcpOptions {
  runtimeUrl: string
  token: string
  briefId?: string
  fetchImpl?: typeof fetch
}

/**
 * Standalone local stdio MCP bridge for external agents (Cursor, Claude Desktop, terminal CLIs).
 * Authenticates ONLY with an explicit revocable per-Brief `dovo_brief_` token — never reuses
 * paired device tokens and grants zero shell/command execution authority.
 */
export function createExternalBriefMcpServer(options: ExternalBriefMcpOptions): McpServer {
  const baseUrl = options.runtimeUrl.replace(/\/+$/, '')
  const doFetch = options.fetchImpl ?? fetch
  const server = new McpServer({ name: 'dovo-brief', version: '0.1.0' })

  server.registerTool(
    'brief',
    {
      description:
        'Read decisions, pages, and work items from a scoped Dovo Studio Brief, propose draft decisions, or post progress on work items.',
      inputSchema: {
        action: z.enum([
          'get_context',
          'changes_since',
          'list_work',
          'get_decision',
          'get_page',
          'propose_decision',
          'claim_work',
          'post_progress',
          'submit_result',
        ]),
        briefId: z.string().optional(),
        since: z.string().optional(),
        decisionKey: z.string().optional(),
        pageSlug: z.string().optional(),
        workItemId: z.string().optional(),
        expectedRevision: z.number().int().min(0).optional(),
        title: z.string().optional(),
        ruling: z.string().optional(),
        body: z.string().optional(),
        supersedes: z.array(z.string()).optional(),
        summary: z.string().optional(),
        status: z.enum(['in_progress', 'in_review', 'blocked']).optional(),
      },
    },
    async (args) => {
      const command = {
        ...args,
        ...(options.briefId && !args.briefId ? { briefId: options.briefId } : {}),
      }
      const response = await doFetch(`${baseUrl}/api/briefs/external/command`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${options.token}`,
        },
        body: JSON.stringify({ command }),
      })
      const text = await response.text()
      if (!response.ok) {
        return {
          isError: true,
          content: [{ type: 'text', text: text || `Runtime returned HTTP ${response.status}` }],
        }
      }
      return {
        content: [{ type: 'text', text }],
      }
    },
  )

  return server
}

export async function runExternalBriefMcpStdio(options: ExternalBriefMcpOptions) {
  const server = createExternalBriefMcpServer(options)
  const transport = new StdioServerTransport()
  await server.connect(transport)
}
