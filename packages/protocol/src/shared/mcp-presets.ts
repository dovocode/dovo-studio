import { decode } from './schema.js'
import { mcpServerSchema, type McpServer } from './resources.js'

export type McpPresetCategory = 'email-calendar' | 'productivity' | 'engineering'
export type McpPresetAuthMode = 'oauth' | 'local-oauth' | 'token' | 'cli'

export type McpServerPreset = {
  id: string
  name: string
  category: McpPresetCategory
  description: string
  authMode: 'oauth' | 'local-oauth' | 'token'
  server: McpServer
  setupNotes: string[]
}

export type CliIntegrationPreset = {
  id: string
  name: string
  category: McpPresetCategory
  description: string
  authMode: 'cli'
  commands: ReadonlyArray<{ label: string; command: string }>
  docsUrl: string
  setupNotes: string[]
}

export type McpPreset = McpServerPreset | CliIntegrationPreset

export const mcpPresetCategories: ReadonlyArray<{ id: McpPresetCategory; label: string }> = [
  { id: 'email-calendar', label: 'Email & Calendar' },
  { id: 'productivity', label: 'Productivity & Docs' },
  { id: 'engineering', label: 'Engineering' },
]

export const mcpPresets: ReadonlyArray<McpPreset> = [
  {
    id: 'gmail',
    name: 'Gmail',
    category: 'email-calendar',
    description: 'Read, search, draft, and send Gmail messages from your agents and Bots.',
    authMode: 'local-oauth',
    server: {
      name: 'gmail',
      enabled: true,
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@gongrzhe/server-gmail-autoauth-mcp'],
      url: '',
      env: {},
      headerEnv: {},
      bearerTokenEnv: '',
    },
    setupNotes: [
      'Uses @gongrzhe/server-gmail-autoauth-mcp over local stdio.',
      'Place your Google Cloud OAuth Desktop JSON at ~/.gmail-mcp/gcp-oauth.keys.json and run `npx @gongrzhe/server-gmail-autoauth-mcp auth` once on this computer to sign in.',
    ],
  },
  {
    id: 'google-calendar',
    name: 'Google Calendar',
    category: 'email-calendar',
    description: 'View schedules, check availability, and create or update Google Calendar events.',
    authMode: 'local-oauth',
    server: {
      name: 'google-calendar',
      enabled: true,
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@cocal/google-calendar-mcp'],
      url: '',
      env: { GOOGLE_OAUTH_CREDENTIALS: 'GOOGLE_OAUTH_CREDENTIALS' },
      headerEnv: {},
      bearerTokenEnv: '',
    },
    setupNotes: [
      'Uses @cocal/google-calendar-mcp over local stdio.',
      'Set GOOGLE_OAUTH_CREDENTIALS on this computer (or as a stored secret below) to the path of your Google OAuth Desktop credentials JSON file.',
    ],
  },
  {
    id: 'outlook',
    name: 'Outlook & Microsoft 365',
    category: 'email-calendar',
    description: 'Access Outlook mail, calendar events, contacts, OneDrive, and Microsoft 365.',
    authMode: 'local-oauth',
    server: {
      name: 'outlook',
      enabled: true,
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@softeria/ms-365-mcp-server'],
      url: '',
      env: {},
      headerEnv: {},
      bearerTokenEnv: '',
    },
    setupNotes: [
      'Uses @softeria/ms-365-mcp-server over local stdio.',
      'Run `npx @softeria/ms-365-mcp-server --login` once on this computer to complete Microsoft 365 device-code sign-in, or pass --org-mode for work/school tenants.',
    ],
  },
  {
    id: 'google-workspace',
    name: 'Google Workspace (gwscli)',
    category: 'email-calendar',
    description:
      'Google’s official Workspace CLI (gwscli) for Gmail, Calendar, Drive, Docs, Sheets, Slides, Chat, and Tasks — CLI + agent skills, no MCP server needed.',
    authMode: 'cli',
    docsUrl: 'https://developers.google.com/workspace/guides/workspace-cli',
    commands: [
      {
        label: 'Install gwscli (macOS / Linux)',
        command: 'curl -fsSLO https://dl.google.com/workspace-cli/install.sh && bash install.sh',
      },
      {
        label: 'Install Google agent skills',
        command: 'gwscli skills install --dir ~/.agents/skills',
      },
      {
        label: 'Configure OAuth client',
        command: 'gwscli auth setup',
      },
      {
        label: 'Sign in interactively',
        command: 'gwscli auth login',
      },
    ],
    setupNotes: [
      'Uses Google’s official Workspace CLI (gwscli) directly from the shell with bundled agent skills — no MCP server entry is required (the community @googleworkspace/cli mcp command is unsupported).',
      'Create a personal-mode Google Cloud OAuth client at https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true, download client_secret.json, then run `gwscli auth setup` and `gwscli auth login` interactively.',
    ],
  },
  {
    id: 'notion',
    name: 'Notion',
    category: 'productivity',
    description: 'Search, read, and update Notion pages and databases with OAuth sign-in.',
    authMode: 'oauth',
    server: {
      name: 'notion',
      enabled: true,
      transport: 'http',
      command: '',
      args: [],
      url: 'https://mcp.notion.com/mcp',
      env: {},
      headerEnv: {},
      bearerTokenEnv: '',
      oauth: {},
    },
    setupNotes: [
      'Uses Notion’s hosted MCP server with built-in OAuth sign-in.',
      'Select Sign in with OAuth below to authorize this computer.',
    ],
  },
  {
    id: 'slack',
    name: 'Slack',
    category: 'productivity',
    description: 'Read channels, search messages, and post updates to your Slack workspace.',
    authMode: 'token',
    server: {
      name: 'slack',
      enabled: true,
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-slack'],
      url: '',
      env: { SLACK_BOT_TOKEN: 'SLACK_BOT_TOKEN', SLACK_TEAM_ID: 'SLACK_TEAM_ID' },
      headerEnv: {},
      bearerTokenEnv: '',
    },
    setupNotes: [
      'Uses @modelcontextprotocol/server-slack over local stdio (archived reference server; still available on npm).',
      'Provide SLACK_BOT_TOKEN (xoxb-...) and SLACK_TEAM_ID (T...) via environment variables or stored secrets below.',
    ],
  },
  {
    id: 'linear',
    name: 'Linear',
    category: 'engineering',
    description: 'Search, create, and update Linear issues, projects, and cycles with OAuth.',
    authMode: 'oauth',
    server: {
      name: 'linear',
      enabled: true,
      transport: 'http',
      command: '',
      args: [],
      url: 'https://mcp.linear.app/mcp',
      env: {},
      headerEnv: {},
      bearerTokenEnv: '',
      oauth: {},
    },
    setupNotes: [
      'Uses Linear’s hosted MCP server with built-in OAuth sign-in.',
      'Select Sign in with OAuth below to authorize this computer.',
    ],
  },
  {
    id: 'github',
    name: 'GitHub',
    category: 'engineering',
    description: 'Inspect GitHub repositories, issues, pull requests, and workflows with OAuth.',
    authMode: 'oauth',
    server: {
      name: 'github',
      enabled: true,
      transport: 'http',
      command: '',
      args: [],
      url: 'https://api.githubcopilot.com/mcp/',
      env: {},
      headerEnv: {},
      bearerTokenEnv: '',
      oauth: {},
    },
    setupNotes: [
      'Uses GitHub’s hosted MCP server with built-in OAuth sign-in.',
      'Select Sign in with OAuth below to authorize this computer.',
    ],
  },
  {
    id: 'atlassian',
    name: 'Jira & Confluence',
    category: 'engineering',
    description: 'Search and manage Jira issues and Confluence pages with Atlassian OAuth.',
    authMode: 'oauth',
    server: {
      name: 'atlassian',
      enabled: true,
      transport: 'http',
      command: '',
      args: [],
      url: 'https://mcp.atlassian.com/v1/mcp',
      env: {},
      headerEnv: {},
      bearerTokenEnv: '',
      oauth: {},
    },
    setupNotes: [
      'Uses Atlassian’s hosted Streamable HTTP MCP server with built-in OAuth sign-in.',
      'Select Sign in with OAuth below to authorize this computer.',
    ],
  },
]

export function mcpPresetServer(
  preset: McpServerPreset,
  existingNames: Iterable<string> = [],
): McpServer {
  const taken = new Set(Array.from(existingNames, (name) => name.trim().toLowerCase()))
  let name = preset.server.name
  let suffix = 2
  while (taken.has(name.toLowerCase())) {
    name = `${preset.server.name}-${suffix}`
    suffix += 1
  }
  return decode(mcpServerSchema, {
    ...preset.server,
    name,
    args: [...preset.server.args],
    env: { ...preset.server.env },
    headerEnv: { ...preset.server.headerEnv },
    ...(preset.server.oauth ? { oauth: { ...preset.server.oauth } } : {}),
  })
}
