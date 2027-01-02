import {
  decode,
  memoryScopeSchema,
  mutableArray,
  noStudioTools,
  studioToolsSchema,
} from '@dovo/protocol/agent-tools'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createTaskToolsMcpServer } from './mcp-server.js'

const taskId = process.env.DOVO_TASK_ID
const address = process.env.DOVO_TASK_URL
const token = process.env.DOVO_TASK_TOKEN
const credentialFile = process.env.DOVO_TASK_CREDENTIAL_FILE
if (!taskId || !address || (!token && !credentialFile))
  throw new Error('Dovo task tools are missing their runtime scope')

const server = createTaskToolsMcpServer({
  taskId,
  address,
  token,
  credentialFile,
  parentRunId: process.env.DOVO_TASK_RUN_ID,
  director: process.env.DOVO_TASK_DIRECTOR === '1',
  coordinatorOnly: process.env.DOVO_TASK_COORDINATOR_ONLY === '1',
  readOnly: process.env.DOVO_TASK_READ_ONLY === '1',
  terminalsDisabled: process.env.DOVO_TASK_TERMINALS_DISABLED === '1',
  memoryScopes: decode(
    mutableArray(memoryScopeSchema),
    JSON.parse(process.env.DOVO_TASK_MEMORY_SCOPES ?? '[]'),
  ),
  deviceHubEnabled: process.env.DOVO_TASK_DEVICE_HUB_ENABLED === '1',
  studioTools: decode(
    studioToolsSchema,
    JSON.parse(process.env.DOVO_STUDIO_TOOLS ?? JSON.stringify(noStudioTools())),
  ),
  linkedProjectsEnabled: process.env.DOVO_TASK_LINKED_PROJECTS_ENABLED !== '0',
  artifactsEnabled: process.env.DOVO_TASK_ARTIFACTS_ENABLED === '1',
  pipelineWatchingEnabled: process.env.DOVO_TASK_PIPELINE_WATCHING_ENABLED === '1',
  pullRequestWatchingEnabled: process.env.DOVO_TASK_PR_WATCHING_ENABLED === '1',
  skillsEnabled: process.env.DOVO_TASK_SKILLS_ENABLED === '1',
  compactToolsEnabled: process.env.DOVO_TASK_COMPACT_TOOLS === '1',
  compactToolsProfile: process.env.DOVO_TASK_COMPACT_PROFILE === 'lazy' ? 'lazy' : 'standard',
  isSubagent: process.env.DOVO_TASK_IS_SUBAGENT === '1',
  botSuggestEnabled:
    process.env.DOVO_TASK_BOT_SUGGEST_ENABLED === '1'
      ? true
      : process.env.DOVO_TASK_BOT_SUGGEST_ENABLED === '0'
        ? false
        : undefined,
  schemaProfile: process.env.DOVO_TASK_SCHEMA_PROFILE,
})

await server.connect(new StdioServerTransport())
