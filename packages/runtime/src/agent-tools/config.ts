import { noStudioTools, type StudioTools } from '@dovo/protocol'
import {
  decode,
  mcpServerSchema,
  type MemoryScope,
  type SandboxMode,
  type McpServer,
} from '@dovo/protocol'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import type { CompactToolsProfile } from './code-catalog.js'

export function taskToolsServer(
  taskId: string,
  port: number,
  token: string,
  host: string,
  readOnly = false,
  artifactsEnabled = false,
  parentRunId?: string,
  pullRequestWatchingEnabled = false,
  pipelineWatchingEnabled = false,
  memoryScopes: MemoryScope[] = [],
  deviceHubEnabled = false,
  sandboxMode?: SandboxMode,
  credentialFile?: string,
  studioTools: StudioTools = noStudioTools(),
  linkedProjectsEnabled = true,
  skillsEnabled = false,
  compactTools = false,
  botSuggestEnabled = memoryScopes.includes('bot'),
  isSubagent = false,
  compactToolsProfile: CompactToolsProfile = 'standard',
  director?: { director: boolean; coordinatorOnly: boolean },
): McpServer {
  const localHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host
  const urlHost = localHost.includes(':') ? `[${localHost}]` : localHost
  const adjacent = new URL('./server.js', import.meta.url)
  const script = existsSync(fileURLToPath(adjacent))
    ? adjacent
    : new URL('../../dist/agent-tools/server.js', import.meta.url)
  return decode(mcpServerSchema, {
    name: 'dovo_task',
    enabled: true,
    transport: 'stdio',
    command: process.execPath,
    args: [fileURLToPath(script)],
    envValues: {
      ELECTRON_RUN_AS_NODE: '1',
      DOVO_TASK_ID: taskId,
      ...(director?.director ? { DOVO_TASK_DIRECTOR: '1' } : {}),
      ...(director?.coordinatorOnly ? { DOVO_TASK_COORDINATOR_ONLY: '1' } : {}),
      DOVO_TASK_SKILLS_ENABLED: skillsEnabled ? '1' : '0',
      ...(compactTools ? { DOVO_TASK_COMPACT_TOOLS: '1' } : {}),
      ...(compactTools && compactToolsProfile === 'lazy'
        ? { DOVO_TASK_COMPACT_PROFILE: 'lazy' }
        : {}),
      ...(isSubagent ? { DOVO_TASK_IS_SUBAGENT: '1' } : {}),
      ...(botSuggestEnabled ? { DOVO_TASK_BOT_SUGGEST_ENABLED: '1' } : {}),
      DOVO_STUDIO_TOOLS: JSON.stringify(studioTools),
      ...(parentRunId ? { DOVO_TASK_RUN_ID: parentRunId } : {}),
      DOVO_TASK_URL: `http://${urlHost}:${port}`,
      ...(credentialFile
        ? { DOVO_TASK_CREDENTIAL_FILE: credentialFile }
        : { DOVO_TASK_TOKEN: token }),
      DOVO_TASK_READ_ONLY: readOnly ? '1' : '0',
      DOVO_TASK_TERMINALS_DISABLED: sandboxMode && sandboxMode !== 'danger-full-access' ? '1' : '0',
      DOVO_TASK_MEMORY_SCOPES: JSON.stringify(memoryScopes),
      DOVO_TASK_DEVICE_HUB_ENABLED: deviceHubEnabled ? '1' : '0',
      DOVO_TASK_LINKED_PROJECTS_ENABLED: linkedProjectsEnabled ? '1' : '0',
      DOVO_TASK_ARTIFACTS_ENABLED: artifactsEnabled ? '1' : '0',
      DOVO_TASK_PIPELINE_WATCHING_ENABLED: pipelineWatchingEnabled ? '1' : '0',
      DOVO_TASK_PR_WATCHING_ENABLED: pullRequestWatchingEnabled ? '1' : '0',
    },
  })
}

/**
 * In-process Streamable HTTP MCP configuration for harnesses that support local HTTP MCP servers
 * without spawning a separate `node server.js` subprocess per thread.
 */
export function taskToolsHttpServer(
  taskId: string,
  port: number,
  token: string,
  host: string,
  parentRunId?: string,
): McpServer {
  const localHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host
  const urlHost = localHost.includes(':') ? `[${localHost}]` : localHost
  return decode(mcpServerSchema, {
    name: 'dovo_task',
    enabled: true,
    transport: 'http',
    url: `http://${urlHost}:${port}/api/agent-tools/mcp`,
    headerValues: {
      Authorization: `Bearer ${token}`,
      'X-Dovo-Task-Id': taskId,
      ...(parentRunId ? { 'X-Dovo-Run-Id': parentRunId } : {}),
    },
  })
}
