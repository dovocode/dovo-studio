#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import type { runExternalBriefMcpStdio } from '@dovo/runtime'

export const briefMcpCliOptions = {
  url: { type: 'string' },
  token: { type: 'string' },
  brief: { type: 'string' },
} as const

export type BriefMcpCliValues = {
  url?: string
  token?: string
  brief?: string
  help?: boolean
}

export function briefMcpHelp(command = 'dovo-brief-mcp') {
  return `Usage: ${command} --url <runtime-url> --token <dovo_brief_token> [--brief <brief-id>]

Connects an external local agent (Cursor, Claude Desktop, terminal CLI) over stdio MCP
to a single Dovo Studio Brief using a revocable per-Brief grant token.
Environment fallbacks: DOVO_RUNTIME_URL, DOVO_BRIEF_TOKEN, DOVO_BRIEF_ID.`
}

export async function runBriefMcpCli(
  values: BriefMcpCliValues,
  options: {
    command?: string
    env?: NodeJS.ProcessEnv
    run?: typeof runExternalBriefMcpStdio
    stderr?: Pick<NodeJS.WritableStream, 'write'>
  } = {},
): Promise<number> {
  const command = options.command ?? 'dovo-brief-mcp'
  const env = options.env ?? process.env
  const stderr = options.stderr ?? process.stderr
  if (values.help) {
    stderr.write(briefMcpHelp(command) + '\n')
    return 0
  }
  const runtimeUrl = values.url ?? env.DOVO_RUNTIME_URL
  const token = values.token ?? env.DOVO_BRIEF_TOKEN
  const briefId = values.brief ?? env.DOVO_BRIEF_ID
  if (!runtimeUrl || !token) {
    stderr.write('Missing --url (or DOVO_RUNTIME_URL) and --token (or DOVO_BRIEF_TOKEN).\n')
    return 1
  }
  const run = options.run ?? (await import('@dovo/runtime')).runExternalBriefMcpStdio
  await run({ runtimeUrl, token, briefId })
  return 0
}

async function main() {
  const { values } = parseArgs({
    options: {
      ...briefMcpCliOptions,
      help: { type: 'boolean', short: 'h' },
    },
  })
  process.exitCode = await runBriefMcpCli(values)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
