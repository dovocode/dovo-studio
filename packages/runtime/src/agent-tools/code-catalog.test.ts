import { describe, expect, it } from 'vite-plus/test'
import {
  compactCoreToolsForProfile,
  findActionOwnerTools,
  formatDeferredToolsDirectory,
  formatToolSchemaHint,
  lazyCompactDeferredToolsNotice,
  searchCodeCatalog,
  summarizeCodeTool,
  type CodeCatalogTool,
} from './code-catalog.js'

const sampleCatalog: CodeCatalogTool[] = [
  {
    name: 'code_review',
    description:
      'List/resolve native Dovo review findings or generate a grouped file review guide.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list_findings', 'resolve_finding', 'organize_guide'] },
      },
      required: ['action'],
    },
  },
  {
    name: 'usage_telemetry',
    description: 'Read live thread token/spend summary, ACP quota pools, and model scorecard.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['thread_spend', 'quota_pools', 'model_scorecard'] },
      },
      required: ['action'],
    },
  },
  {
    name: 'recall_context',
    description: 'Search past project conversation sessions and thread decisions.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, limit: { type: 'integer' } },
      required: ['query'],
    },
  },
  {
    name: 'forge_work',
    description:
      'Read compact PR summaries, unresolved PR review comments, and GitHub/GitLab issues.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['pr_summary', 'pr_comments', 'pr_diff_since', 'issue_read', 'issue_search'],
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'doc_extract',
    description: 'Read contained spreadsheets (.xlsx/.csv), PDFs, and RTF files with pagination.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['spreadsheet_sheets', 'spreadsheet_slice', 'pdf_info', 'pdf_pages', 'rtf_text'],
        },
        path: { type: 'string' },
      },
      required: ['action', 'path'],
    },
  },
  {
    name: 'studio_leapfrog',
    description: 'Mid-thread harness switch, visual point-and-fix, triage deck, and merge train.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['triage_deck', 'triage_act', 'park_thought', 'run_eval'] },
      },
      required: ['action'],
    },
  },
  {
    name: 'worktree_ops',
    description: 'List repo worktrees, compare parallel thread worktrees, or cherry-pick files.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list_worktrees', 'compare', 'cherry_pick_files'] },
      },
      required: ['action'],
    },
  },
  {
    name: 'visual_diff',
    description: 'Compare two screenshot files inside this checkout and return pixel differences.',
    inputSchema: {
      type: 'object',
      properties: {
        beforePath: { type: 'string' },
        afterPath: { type: 'string' },
      },
      required: ['beforePath', 'afterPath'],
    },
  },
  {
    name: 'studio_threads',
    description: 'Read/manage threads and Bots on paired computers.',
    inputSchema: {
      type: 'object',
      properties: {
        command: {
          anyOf: [
            { type: 'object', properties: { action: { const: 'list' } }, required: ['action'] },
            { type: 'object', properties: { action: { const: 'search' } }, required: ['action'] },
          ],
        },
      },
      required: ['command'],
    },
  },
]

describe('code-catalog ranked tool discovery', () => {
  it.each([
    ['code review findings', 'code_review'],
    ['usage tokens spend thread cost telemetry', 'usage_telemetry'],
    ['search past conversation sessions thread history', 'recall_context'],
    ['pull request summary', 'forge_work'],
    ['inspect excel xlsx sheet names', 'doc_extract'],
    ['morning triage deck', 'studio_leapfrog'],
    ['list git worktrees', 'worktree_ops'],
    ['compare two png screenshots', 'visual_diff'],
    ['studio threads', 'studio_threads'],
  ])('ranks %s -> %s #1', (query, expectedTop) => {
    const matches = searchCodeCatalog(sampleCatalog, query)
    expect(matches.length).toBeGreaterThan(0)
    expect(matches[0]?.tool.name).toBe(expectedTop)
  })

  it('finds action owners across flat action enums and nested command.anyOf unions', () => {
    const worktreeOwners = findActionOwnerTools(sampleCatalog, 'list_worktrees')
    expect(worktreeOwners.map((o) => [o.tool.name, o.actionField])).toEqual([
      ['worktree_ops', 'action'],
    ])
    const threadOwners = findActionOwnerTools(sampleCatalog, 'list')
    expect(threadOwners.map((o) => [o.tool.name, o.actionField])).toEqual([
      ['studio_threads', 'command.action'],
    ])
  })

  it('produces compact summaries and actionable schema hints', () => {
    const summary = summarizeCodeTool(sampleCatalog[0]!)
    expect(summary).toMatchObject({
      name: 'code_review',
      actions: ['list_findings', 'resolve_finding', 'organize_guide'],
      required: ['action'],
    })
    expect(summary).not.toHaveProperty('inputSchema')
    const hint = formatToolSchemaHint(sampleCatalog[0]!)
    expect(hint).toContain('Required: action')
    expect(hint).toContain('Valid action: list_findings | resolve_finding | organize_guide')
    const nestedHint = formatToolSchemaHint(sampleCatalog[8]!)
    expect(nestedHint).toContain('Required: command')
    expect(nestedHint).toContain('Valid command.action: list | search')
  })

  it('groups deferred tools by domain without losing any tool name', () => {
    const names = [
      'forge_work',
      'doc_extract',
      'semantic_search',
      'dashboards',
      'custom_future_tool',
    ]
    const dir = formatDeferredToolsDirectory(names)
    for (const name of names) expect(dir).toContain(name)
    expect(dir).toContain('[Git/PR/Review]')
    expect(dir).toContain('[Docs/Media/Env]')
    expect(dir).toContain('[Other] custom_future_tool')
  })

  it('builds a compact lazy deferred notice filtered by active features and excludes core tools', () => {
    const notice = lazyCompactDeferredToolsNotice({
      isSubagent: false,
      readOnly: false,
      terminalsDisabled: false,
      deviceHubEnabled: true,
      artifactsEnabled: true,
      linkedProjectsEnabled: true,
      pipelineWatchingEnabled: true,
      memoryScopes: ['project', 'system'],
      studioTools: {
        threads: true,
        automations: true,
        browsers: true,
        ui: true,
        diagnostics: true,
      },
    })
    expect(notice.length).toBeLessThan(1050)
    expect(notice).toContain('workspace_intel')
    expect(notice).toContain('dashboards')
    expect(notice).toContain('memory_delete')
    expect(notice).toContain('tactic_commons')
    expect(notice).toContain('meshware')
    expect(notice).not.toContain('bot_mcp')
    expect(notice).not.toContain('bot_ask')
    const listBody = notice.slice(notice.indexOf(': ') + 2)
    for (const coreTool of compactCoreToolsForProfile('lazy', false)) {
      expect(listBody).not.toMatch(new RegExp(`\\b${coreTool}\\b`))
    }

    const readOnlySubagentNotice = lazyCompactDeferredToolsNotice({
      isSubagent: true,
      readOnly: true,
      terminalsDisabled: true,
      deviceHubEnabled: false,
      artifactsEnabled: false,
      linkedProjectsEnabled: false,
      pipelineWatchingEnabled: false,
      memoryScopes: ['bot'],
      studioTools: {
        threads: false,
        automations: false,
        browsers: false,
        ui: false,
        diagnostics: false,
      },
    })
    expect(readOnlySubagentNotice).toContain('bot_mcp')
    expect(readOnlySubagentNotice).toContain('bot_ask')
    expect(readOnlySubagentNotice).not.toContain('memory_delete')
    expect(readOnlySubagentNotice).not.toContain('terminal_query')
    expect(readOnlySubagentNotice).not.toContain('device_forward')
    expect(readOnlySubagentNotice).not.toContain('pipeline_ci')
    expect(readOnlySubagentNotice).not.toContain('artifact_list')
  })
})
