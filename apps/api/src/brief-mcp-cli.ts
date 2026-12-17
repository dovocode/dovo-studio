import { parseArgs } from 'node:util'
import { runExternalBriefMcpStdio } from '@dovo/runtime'

async function main() {
  const { values } = parseArgs({
    options: {
      url: { type: 'string' },
      token: { type: 'string' },
      brief: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    console.error(`Usage: dovo-brief-mcp --url <runtime-url> --token <dovo_brief_token> [--brief <brief-id>]

Connects an external local agent (Cursor, Claude Desktop, terminal CLI) over stdio MCP
to a single Dovo Studio Brief using a revocable per-Brief grant token.
Environment fallbacks: DOVO_RUNTIME_URL, DOVO_BRIEF_TOKEN, DOVO_BRIEF_ID.`)
    return
  }
  const runtimeUrl = values.url ?? process.env.DOVO_RUNTIME_URL
  const token = values.token ?? process.env.DOVO_BRIEF_TOKEN
  const briefId = values.brief ?? process.env.DOVO_BRIEF_ID
  if (!runtimeUrl || !token) {
    console.error('Missing --url (or DOVO_RUNTIME_URL) and --token (or DOVO_BRIEF_TOKEN).')
    process.exitCode = 1
    return
  }
  await runExternalBriefMcpStdio({ runtimeUrl, token, briefId })
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
