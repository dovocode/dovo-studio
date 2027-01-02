import { expect, it } from 'vite-plus/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { taskToolsServer } from './config.js'
import { modelToolInstructions } from '../agents/execution/model-tool-instructions.js'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv-provider.js'

const domainToolNames = [
  'knowledge_brain',
  'capability_lease',
  'egress_proxy',
  'decision_deck',
  'bug_capsule',
  'proof_ledger',
  'sovereign_app',
  'mission_program',
  'client_vault',
  'frontier_ops',
  'tactic_commons',
  'counterfactual_sovereignty',
  'protocol_compiler',
  'meshware',
] as const

// Measure the real advertised schemas, including generated unions and Studio tools.
// Character counts are deterministic budgets, not tokenizer-specific token counts.
it.each([false, true])(
  'keeps the advertised tool context within budget (all features: %s)',
  async (full) => {
    const config = taskToolsServer(
      'measurement',
      1,
      'not-a-live-credential',
      '127.0.0.1',
      false,
      full,
      'run',
      full,
      full,
      full ? ['system'] : [],
      full,
      undefined,
      undefined,
      { threads: full, automations: full, browsers: full, ui: full, diagnostics: full },
      true,
      full,
    )
    const client = new Client({ name: 'tool-context-budget', version: '1' })
    const transport = new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: config.envValues,
      stderr: 'ignore',
    })
    try {
      await client.connect(transport)
      const { tools } = await client.listTools()
      // Shared guidance omits repeated details. Keep their authoritative tool
      // descriptions visible in both the base and full catalogs.
      for (const [name, phrases] of [
        ['workflow', ['No scripts/schedules or delegation permission', 'Read child results']],
        ['subagent_cancel', ['Offline cancellation remains pending until confirmed']],
        ['subagent_list', ['Use subagent_read/wait for answers']],
        ...(full
          ? [
              ['pull_request_watch', ['use notifications, never poll']],
              ['pipeline_watch', ['Discover IDs once; register replacements']],
            ]
          : []),
      ] as const) {
        const description = tools.find((tool) => tool.name === name)?.description
        for (const phrase of phrases) expect(description).toContain(phrase)
      }
      // Exercise the schemas from the real stdio catalog. Strict Effect commands
      // must expose fields, not Unknown, so agents can construct valid calls.
      const vision = tools.find((tool) => tool.name === 'vision')
      expect(vision).toBeDefined()
      const visionCharacters = JSON.stringify(vision).length + 1
      expect(visionCharacters).toBeLessThanOrEqual(6000)
      const code = tools.find((tool) => tool.name === 'code')
      expect(code).toBeDefined()
      const codeCharacters = JSON.stringify(code).length + 1
      expect(codeCharacters).toBeLessThanOrEqual(1200)
      const schemas = new AjvJsonSchemaValidator()
      const strictCalls: Record<string, object> = {
        knowledge_brain: { action: 'search' },
        capability_lease: { action: 'list' },
        egress_proxy: { action: 'get_policy' },
        decision_deck: { action: 'list' },
        bug_capsule: { action: 'list' },
        proof_ledger: { action: 'list' },
        sovereign_app: { action: 'list' },
        mission_program: { action: 'list' },
        client_vault: { action: 'list' },
        frontier_ops: { action: 'file_locks' },
        tactic_commons: { action: 'list' },
        counterfactual_sovereignty: { action: 'list_beliefs' },
        protocol_compiler: { action: 'list_servers' },
        meshware: { action: 'list_channels' },
        thread_prepare: { key: 'review', title: 'Review', prompt: 'Review the API' },
        response_prepare: {
          key: 'reply',
          title: 'Continue',
          action: { kind: 'prompt', prompt: 'Continue' },
        },
        automation_list: { limit: 50 },
        dashboards: { action: 'list' },
        brief: { action: 'get_context' },
        automation_prepare: {
          key: 'routine',
          title: 'Review run',
          automationId: 'routine-42',
          prompt: 'Check status',
        },
        workflow: {
          action: 'create',
          id: 'plan',
          name: 'Plan',
          phases: [{ id: 'one', title: 'Read' }],
        },
        model_race: { action: 'status', taskIds: ['task-1'] },
        second_model_review: { action: 'read' },
        checkpoint_rewind: { action: 'list' },
        task_checkpoint: { action: 'set', status: 'in-progress', summary: 'Working on ACP parity' },
        code_intel: { action: 'outline', path: 'src/index.ts' },
        verify_run: { kind: 'typecheck' },
        git_context: { action: 'summary' },
        terminal_query: { action: 'blocks', terminalId: 'term-1' },
        context_control: { action: 'inspect' },
        forge_work: { action: 'pr_summary' },
        code_review: { action: 'list_findings' },
        doc_extract: { action: 'spreadsheet_sheets', path: 'data.xlsx' },
        dev_servers: { action: 'list' },
        worktree_ops: { action: 'list_worktrees' },
        usage_telemetry: { action: 'thread_spend' },
        semantic_search: { query: 'auth middleware' },
        workspace_intel: { action: 'env_doctor' },
        bot_intelligence: { action: 'signal_gate' },
        operation: { action: 'list' },
        workspace_bundle: { action: 'status' },
        watch: { action: 'list' },
        ui_flow: { action: 'list' },
        room: { action: 'list' },
        desktop_cua: { action: 'status' },
        prepare_proposal: { action: 'mcp_server', title: 'Add MCP server' },
        mdx_signals: { action: 'list' },
      }
      for (const [name, input] of Object.entries(strictCalls)) {
        const tool = tools.find((tool) => tool.name === name)
        expect(tool).toBeDefined()
        if (!tool) throw new Error(`Missing tool: ${name}`)
        expect(Object.keys(tool.inputSchema.properties ?? {}).length).toBeGreaterThan(0)
        const validator = schemas.getValidator(tool.inputSchema)
        expect({ name, valid: validator(input).valid }).toEqual({ name, valid: true })
        expect({ name, valid: validator({ ...input, unknownField: true }).valid }).toEqual({
          name,
          valid: false,
        })
        expect({ name, valid: validator({}).valid }).toEqual({
          name,
          valid: name === 'automation_list',
        })
      }
      // Consolidated legacy aliases must stay hidden from primary tool advertisement.
      for (const hiddenLegacy of [
        'check_file_collisions',
        'analyze_blast_radius',
        'daily_digest',
        'export_session_brief',
        'linked_pr_plan',
        'propose_project_rule',
        'env_doctor',
        'visual_diff',
        'live_preview',
        'diff_hunks',
        'recall_context',
        'studio_leapfrog',
        'guardrails_bench',
        'simulator_tap',
        'simulator_swipe',
      ] as const) {
        expect(tools.find((item) => item.name === hiddenLegacy)).toBeUndefined()
      }
      expect(
        tools
          .filter((tool) => tool.inputSchema.anyOf)
          .every((tool) => Object.keys(tool.inputSchema.properties ?? {}).length > 0),
      ).toBe(true)
      const checklist = tools.find((tool) => tool.name === 'todos')
      if (!checklist) throw new Error('Missing todos')
      expect(checklist.inputSchema.properties?.action).toEqual({
        type: 'string',
        enum: ['list', 'set'],
      })
      expect(checklist.inputSchema.properties?.items).toBeDefined()
      const checklistInput = schemas.getValidator(checklist.inputSchema)
      for (const input of [{ action: 'list' }, { action: 'set', items: [] }])
        expect(checklistInput(input).valid).toBe(true)
      for (const input of [
        {},
        { action: 'set' },
        { action: 'list', items: [] },
        { action: 'set', items: [{ text: 'Bad', status: 'done' }] },
      ])
        expect(checklistInput(input).valid).toBe(false)
      const child = tools.find((tool) => tool.name === 'subagent_spawn')
      if (!child) throw new Error('Missing subagent_spawn')
      const childInput = schemas.getValidator(child.inputSchema)
      const base = { key: 'review', name: 'Review', prompt: 'Review input validation' }
      expect(child.inputSchema.properties?.provider).toMatchObject({
        description: expect.stringContaining('For OpenCode use'),
      })
      // The root enum defines providers. The local branch excludes generic ACP,
      // which needs a configured agent or an explicit project/computer target.
      for (const provider of [
        'codex',
        'claude',
        'vibe',
        'opencode',
        'hermes',
        'copilot',
        'grok',
        'muse',
        'cursor',
      ])
        expect(childInput({ ...base, provider }).valid).toBe(true)
      for (const target of [
        {},
        { checkoutId: 'linked' },
        { agentId: 'agent' },
        { repositoryId: 'repo' },
        { runtimeId: 'runtime' },
      ]) {
        expect(childInput({ ...base, ...target }).valid).toBe(true)
        if ('agentId' in target || 'repositoryId' in target || 'runtimeId' in target)
          expect(childInput({ ...base, ...target, provider: 'acp' }).valid).toBe(true)
        expect(childInput({ ...base, ...target, provider: 'unknown' }).valid).toBe(false)
      }
      for (const input of [{ provider: 'acp' }, { provider: 'unknown' }, { agentId: '' }])
        expect(childInput({ ...base, ...input }).valid).toBe(false)
      const responseSchema = tools.find((tool) => tool.name === 'response_prepare')
      if (!responseSchema) throw new Error('Missing response_prepare')
      expect(
        schemas.getValidator(responseSchema.inputSchema)({
          key: 'reply',
          title: 'Continue',
          action: { kind: 'prompt' },
        }).valid,
      ).toBe(false)
      const a2ui = tools.find((tool) => tool.name === 'a2ui')
      expect(a2ui).toBeDefined()
      const a2uiCharacters = JSON.stringify(a2ui).length + 1
      expect(a2uiCharacters).toBeLessThanOrEqual(2000)
      expect(a2ui?.description?.length ?? 0).toBeLessThanOrEqual(500)
      const events = tools.find((tool) => tool.name === 'mcp_events')
      if (!events) throw new Error('Missing mcp_events')
      const eventCharacters = JSON.stringify(events).length + 1
      const eventDescriptionCharacters = events.description?.length ?? 0
      expect(eventCharacters).toBeLessThanOrEqual(1300)
      expect(eventDescriptionCharacters).toBeLessThanOrEqual(450)
      // Dashboard authoring has its own budget, so it cannot hide growth in other tools.
      const dashboards = tools.find((tool) => tool.name === 'dashboards')
      if (!dashboards) throw new Error('Missing dashboards')
      const dashboardCharacters = JSON.stringify(dashboards).length + 1
      const dashboardDescriptionCharacters = dashboards.description?.length ?? 0
      expect(dashboardCharacters).toBeLessThanOrEqual(1900)
      expect(dashboardDescriptionCharacters).toBeLessThanOrEqual(300)
      expect(dashboards.inputSchema.properties?.action).toEqual({
        type: 'string',
        enum: ['list', 'read', 'create', 'update', 'delete'],
      })
      const dashboardInput = schemas.getValidator(dashboards.inputSchema)
      const tile = { title: 'Tests', kind: 'command', span: 2, height: 1, command: 'pnpm test' }
      for (const input of [
        { action: 'read', id: 'dashboard' },
        { action: 'create', dashboard: { title: 'Ops', tiles: [tile] } },
        { action: 'update', id: 'd', expectedRevision: 1, dashboard: { title: 'Ops', tiles: [] } },
        { action: 'delete', id: 'd', expectedRevision: 1 },
      ])
        expect(dashboardInput(input).valid).toBe(true)
      for (const input of [
        { action: 'run', id: 'd' },
        { action: 'create', dashboard: { title: 'Ops', tiles: [{ ...tile, kind: 'shell' }] } },
        { action: 'create', dashboard: { title: 'Ops', tiles: [{ ...tile, headers: {} }] } },
        { action: 'update', id: 'd', expectedRevision: 0, dashboard: { title: 'Ops', tiles: [] } },
      ])
        expect(dashboardInput(input).valid).toBe(false)
      const characters = JSON.stringify(tools).length
      const descriptionCharacters = tools.reduce(
        (total, tool) => total + (tool.description?.length ?? 0),
        0,
      )
      const extensions = tools.find((tool) => tool.name === 'studio_extensions')
      expect(extensions).toBeDefined()
      const extensionCharacters = JSON.stringify(extensions).length + 1
      const extensionDescription = extensions?.description?.length ?? 0
      expect(extensionCharacters).toBeLessThanOrEqual(950)
      expect(extensionDescription).toBeLessThanOrEqual(300)
      expect(tools).toHaveLength(full ? 103 : 79)
      const artifactComments = tools.find((tool) => tool.name === 'artifact_comments')
      expect(!!artifactComments).toBe(full)
      const artifactCommentsCharacters = artifactComments
        ? JSON.stringify(artifactComments).length + 1
        : 0
      const artifactCommentsDescription = artifactComments?.description?.length ?? 0
      expect(artifactCommentsCharacters).toBeLessThanOrEqual(950)
      expect(artifactCommentsDescription).toBeLessThanOrEqual(200)
      const deployment = tools.find((tool) => tool.name === 'device_deploy')
      expect(!!deployment).toBe(full)
      const deploymentCharacters = deployment ? JSON.stringify(deployment).length + 1 : 0
      const deploymentDescription = deployment?.description?.length ?? 0
      expect(deploymentCharacters).toBeLessThanOrEqual(900)
      expect(deploymentDescription).toBeLessThanOrEqual(300)
      const browserDeviceTools = [
        ['browser', 2300, 200],
        ...(full
          ? ([
              ['studio_browsers', 2800, 400],
              ['studio_diagnostics', 1500, 320],
              ['device', 1750, 260],
            ] as const)
          : []),
      ] as const
      for (const [name, characters, description] of browserDeviceTools) {
        const tool = tools.find((tool) => tool.name === name)
        if (!tool) throw new Error(`Missing ${name}`)
        expect(JSON.stringify(tool).length + 1).toBeLessThanOrEqual(characters)
        expect(tool.description?.length ?? 0).toBeLessThanOrEqual(description)
      }
      const pipelineCi = tools.find((tool) => tool.name === 'pipeline_ci')
      expect(!!pipelineCi).toBe(full)
      const pipelineCiCharacters = pipelineCi ? JSON.stringify(pipelineCi).length + 1 : 0
      const pipelineCiDescriptionCharacters = pipelineCi?.description?.length ?? 0
      expect(pipelineCiCharacters).toBeLessThanOrEqual(850)
      expect(pipelineCiDescriptionCharacters).toBeLessThanOrEqual(250)
      // The studio_automations dry run text has its own budget below.
      const dryRunText = ' dryRun tests automation with sample input; changes nothing.'
      const studioAutomations = tools.find((tool) => tool.name === 'studio_automations')
      expect(studioAutomations?.description?.includes(dryRunText) ?? false).toBe(full)
      const domainToolEntries = domainToolNames.map((name) => {
        const tool = tools.find((entry) => entry.name === name)
        if (!tool) throw new Error('Missing tool ' + name)
        expect(tool.description?.length).toBeLessThanOrEqual(220)
        return tool
      })
      const domainToolCharacters = domainToolEntries.reduce(
        (total, tool) => total + JSON.stringify(tool).length + 1,
        0,
      )
      const domainToolDescriptions = domainToolEntries.reduce(
        (total, tool) => total + (tool.description?.length ?? 0),
        0,
      )
      expect(domainToolCharacters).toBeLessThanOrEqual(21000)
      expect(domainToolDescriptions).toBeLessThanOrEqual(2200)
      // Account for the MCP efficiency, orchestration & composable primitive suite separately.
      const efficiencyToolNames = [
        'thread_wait_barrier',
        'thread_grouping',
        'settle_thread',
        'overview_sections',
        'agent_widgets',
        'pr_stack_merge',
        'code_intel',
        'verify_run',
        'git_context',
        'terminal_query',
        'context_control',
        'forge_work',
        'code_review',
        'doc_extract',
        'dev_servers',
        'worktree_ops',
        'usage_telemetry',
        'semantic_search',
        'workspace_intel',
        'bot_intelligence',
        'operation',
        'workspace_bundle',
        'watch',
        'ui_flow',
        'room',
        'desktop_cua',
        'prepare_proposal',
        'mdx_signals',
      ] as const
      const efficiencyTools = efficiencyToolNames.map((name) => {
        const tool = tools.find((item) => item.name === name)
        if (!tool) throw new Error(`Missing efficiency tool: ${name}`)
        return tool
      })
      const efficiencyCharacters = efficiencyTools.reduce(
        (total, tool) => total + JSON.stringify(tool).length + 1,
        0,
      )
      const efficiencyDescriptionCharacters = efficiencyTools.reduce(
        (total, tool) => total + (tool.description?.length ?? 0),
        0,
      )
      expect(efficiencyCharacters).toBeLessThanOrEqual(38000)
      expect(efficiencyDescriptionCharacters).toBeLessThanOrEqual(4200)
      expect(
        descriptionCharacters -
          (a2ui?.description?.length ?? 0) -
          (code?.description?.length ?? 0) -
          (vision?.description?.length ?? 0) -
          (full ? dryRunText.length : 0) -
          pipelineCiDescriptionCharacters -
          deploymentDescription -
          artifactCommentsDescription -
          dashboardDescriptionCharacters -
          eventDescriptionCharacters -
          extensionDescription -
          efficiencyDescriptionCharacters -
          domainToolDescriptions,
      ).toBeLessThanOrEqual(full ? 13500 : 7500)
      const terminalRename = tools.find((tool) => tool.name === 'terminal_rename')
      expect(terminalRename).toBeDefined()
      const renameCharacters = JSON.stringify(terminalRename).length + 1
      expect(renameCharacters).toBeLessThanOrEqual(650)
      expect(terminalRename?.description?.length ?? 0).toBeLessThanOrEqual(160)
      const conversation = tools.find((tool) => tool.name === 'conversation_read')
      expect(conversation).toBeDefined()
      const conversationCharacters = JSON.stringify(conversation).length + 1
      expect(conversationCharacters).toBeLessThanOrEqual(1200)
      expect(conversation?.description?.length ?? 0).toBeLessThanOrEqual(300)
      // Theme commands extend the existing UI union. Bound that addition separately.
      const ui = tools.find((tool) => tool.name === 'studio_ui')
      const withoutThemes =
        ui &&
        JSON.stringify(ui, (_key, value: unknown) => {
          if (!Array.isArray(value)) return value
          return value.filter((entry: unknown) => {
            if (!entry || typeof entry !== 'object' || !('properties' in entry)) return true
            const properties = entry.properties
            if (!properties || typeof properties !== 'object' || !('action' in properties))
              return true
            const action = properties.action
            return (
              !action ||
              typeof action !== 'object' ||
              !('enum' in action) ||
              !Array.isArray(action.enum) ||
              !action.enum.some(
                (value) =>
                  value === 'theme-read' ||
                  value === 'theme-set' ||
                  value === 'skin-read' ||
                  value === 'skin-set' ||
                  value === 'skin-save' ||
                  value === 'skin-delete',
              )
            )
          })
        })
      const themeCharacters = ui ? JSON.stringify(ui).length - (withoutThemes?.length ?? 0) : 0
      expect(themeCharacters > 0).toBe(full)
      expect(themeCharacters).toBeLessThanOrEqual(2400)
      // Preserve the existing budget for all prior tools. Account for the new private-input
      // schema separately so adding this tool cannot hide growth in unrelated tools.
      const secureInput = tools.find((tool) => tool.name === 'secure_input')
      expect(secureInput).toBeDefined()
      if (!secureInput) throw new Error('Missing secure_input')
      expect(secureInput.inputSchema.properties?.action).toEqual({
        type: 'string',
        enum: ['request', 'status', 'cancel'],
      })
      expect(secureInput.inputSchema.properties?.id).toEqual({ type: 'string' })
      const privateArguments = schemas.getValidator(secureInput.inputSchema)
      const request = {
        action: 'request',
        key: 'sign-in',
        title: 'Sign in',
        prompt: 'Enter privately',
        destination: { kind: 'auth_callback', installationId: 'install-42' },
      }
      for (const input of [
        request,
        { ...request, destination: JSON.stringify(request.destination) },
        { action: 'status', id: 'request-42' },
        { action: 'cancel', id: 'request-42' },
      ]) {
        expect(privateArguments(input).valid).toBe(true)
      }
      for (const input of [
        {},
        { action: 'status' },
        { action: 'cancel' },
        { action: 'request', key: 'sign-in' },
        { action: 'unknown', id: 'request-42' },
        { ...request, destination: { kind: 'unknown' } },
      ]) {
        expect(privateArguments(input).valid).toBe(false)
      }
      const secureCharacters = JSON.stringify(secureInput).length + 1
      expect(secureCharacters).toBeLessThanOrEqual(3000)
      // The new-thread action card is accounted for separately, like secure_input.
      const threadPrepare = tools.find((tool) => tool.name === 'thread_prepare')
      expect(threadPrepare).toBeDefined()
      const prepareCharacters = JSON.stringify(threadPrepare).length + 1
      expect(prepareCharacters).toBeLessThanOrEqual(1600)
      // Workflow discovery and review have their own budgets; prior tools keep theirs.
      const automationTools = ['automation_list', 'automation_prepare', 'response_prepare'].map(
        (name) => {
          const tool = tools.find((item) => item.name === name)
          expect(tool).toBeDefined()
          expect(JSON.stringify(tool).length + 1).toBeLessThanOrEqual(
            name === 'response_prepare' ? 3000 : 1600,
          )
          expect(tool?.description?.length ?? 0).toBeLessThanOrEqual(500)
          return tool
        },
      )
      const help = tools.find((tool) => tool.name === 'dovo_help')
      expect(help).toBeDefined()
      const helpCharacters = JSON.stringify(help).length + 1
      expect(helpCharacters).toBeLessThanOrEqual(1600)
      const workflow = tools.find((tool) => tool.name === 'workflow')
      expect(workflow).toBeDefined()
      expect(workflow?.inputSchema.properties?.action).toEqual({
        type: 'string',
        enum: ['list', 'read', 'create', 'attach'],
      })
      if (!workflow) throw new Error('Missing workflow')
      const planInput = schemas.getValidator(workflow.inputSchema)
      expect(
        planInput({
          ...strictCalls.workflow,
          phases: JSON.stringify([{ id: 'one', title: 'Read' }]),
        }).valid,
      ).toBe(true)
      expect(planInput({ action: 'list', phases: [] }).valid).toBe(false)
      const workflowCharacters = JSON.stringify(workflow).length + 1
      expect(workflowCharacters).toBeLessThanOrEqual(3000)
      // The routine source input has its own budget, so it cannot hide growth in other tools.
      const withoutRoutineSource = (value: unknown): unknown =>
        Array.isArray(value)
          ? value.map(withoutRoutineSource)
          : value && typeof value === 'object'
            ? Object.fromEntries(
                Object.entries(value)
                  .filter(
                    ([key, child]) =>
                      key !== 'RoutineSource' &&
                      !(key === 'source' && JSON.stringify(child).includes('RoutineSource')),
                  )
                  .map(([key, child]) => [key, withoutRoutineSource(child)]),
              )
            : value
      const routineSourceCharacters = studioAutomations
        ? JSON.stringify(studioAutomations).length -
          JSON.stringify(withoutRoutineSource(studioAutomations)).length
        : 0
      expect(routineSourceCharacters > 0).toBe(full)
      expect(routineSourceCharacters).toBeLessThanOrEqual(400)
      // Dry runs have their own budget too: the action, its sample input and its description.
      const withoutDryRun = (value: unknown): unknown => {
        if (Array.isArray(value))
          return value.filter((entry) => entry !== 'dryRun').map(withoutDryRun)
        if (!value || typeof value !== 'object') return value
        const entries = Object.entries(value)
        const dryRunBranch = entries.some(
          ([key, child]) => key === 'action' && JSON.stringify(child).includes('"dryRun"'),
        )
        return Object.fromEntries(
          entries
            .filter(([key]) => !(dryRunBranch && (key === 'input' || key === 'stopAt')))
            .map(([key, child]) => [
              key,
              key === 'description' && typeof child === 'string'
                ? child.replace(dryRunText, '')
                : withoutDryRun(child),
            ]),
        )
      }
      const dryRunCharacters = studioAutomations
        ? JSON.stringify(studioAutomations).length -
          JSON.stringify(withoutDryRun(studioAutomations)).length
        : 0
      expect(dryRunCharacters > 0).toBe(full)
      // Includes sample input, simulated usage, and pipelineOutcome dry-run simulation schema.
      expect(dryRunCharacters).toBeLessThanOrEqual(750)
      const automationCharacters = automationTools.reduce(
        (total, tool) => total + JSON.stringify(tool).length + 1,
        0,
      )
      // Agent workflow tools have their own schema budget now that their strictStruct
      // parameter definitions are advertised properly instead of opaque empty objects.
      const workflowToolNames = [
        'model_race',
        'second_model_review',
        'checkpoint_rewind',
        'task_checkpoint',
      ] as const
      const workflowToolSchemas = workflowToolNames.map((name) => {
        const tool = tools.find((item) => item.name === name)
        if (!tool) throw new Error(`Missing workflow tool: ${name}`)
        if (name === 'model_race') expect(JSON.stringify(tool).length + 1).toBeLessThanOrEqual(2200)
        return tool
      })
      const workflowToolSchemaCharacters = workflowToolSchemas.reduce(
        (total, tool) => total + JSON.stringify(tool).length + 1,
        0,
      )
      expect(workflowToolSchemaCharacters).toBeLessThanOrEqual(9000)
      expect(
        characters -
          visionCharacters -
          codeCharacters -
          a2uiCharacters -
          renameCharacters -
          secureCharacters -
          prepareCharacters -
          automationCharacters -
          routineSourceCharacters -
          dryRunCharacters -
          workflowCharacters -
          helpCharacters -
          conversationCharacters -
          themeCharacters -
          pipelineCiCharacters -
          deploymentCharacters -
          artifactCommentsCharacters -
          dashboardCharacters -
          eventCharacters -
          extensionCharacters -
          workflowToolSchemaCharacters -
          efficiencyCharacters -
          domainToolCharacters,
      ).toBeLessThanOrEqual(full ? 62000 : 15500)
      expect(
        descriptionCharacters -
          (vision?.description?.length ?? 0) -
          (code?.description?.length ?? 0) -
          (a2ui?.description?.length ?? 0) -
          (terminalRename?.description?.length ?? 0) -
          (secureInput?.description?.length ?? 0) -
          (threadPrepare?.description?.length ?? 0) -
          (workflow?.description?.length ?? 0) -
          (help?.description?.length ?? 0) -
          (conversation?.description?.length ?? 0) -
          pipelineCiDescriptionCharacters -
          deploymentDescription -
          artifactCommentsDescription -
          dashboardDescriptionCharacters -
          eventDescriptionCharacters -
          extensionDescription -
          efficiencyDescriptionCharacters -
          domainToolDescriptions -
          automationTools.reduce((total, tool) => total + (tool?.description?.length ?? 0), 0),
      ).toBeLessThanOrEqual(full ? 12900 : 4800)
      expect(tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining([
          'ask_question',
          'secure_input',
          'todos',
          'browser',
          'subagent_spawn',
          'subagent_answer',
          'terminal_run',
          'terminal_rename',
          'dashboards',
          'studio_extensions',
        ]),
      )
      expect(tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining(
          full
            ? [
                'skill_read',
                'memory_read',
                'artifact_create',
                'artifact_comments',
                'studio_threads',
                'studio_automations',
                'devices',
              ]
            : [],
        ),
      )
      console.log(
        JSON.stringify({
          profile: full ? 'all features and skill reads' : 'core',
          tools: tools.length,
          characters,
          descriptionCharacters,
        }),
      )
    } finally {
      await client.close()
      await transport.close()
    }
  },
  15_000,
)

it('advertises strict schemas for bot_wakeup, bot_mcp, bot_item, and bot_suggest when bot memory scope is active', async () => {
  const config = taskToolsServer(
    'bot-schema-check',
    1,
    'not-a-live-credential',
    '127.0.0.1',
    false,
    false,
    'run',
    false,
    false,
    ['bot'],
    false,
  )
  const client = new Client({ name: 'bot-tool-schema', version: '1' })
  const transport = new StdioClientTransport({
    command: config.command,
    args: config.args,
    env: config.envValues,
    stderr: 'ignore',
  })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    const schemas = new AjvJsonSchemaValidator()
    const wakeup = tools.find((tool) => tool.name === 'bot_wakeup')
    const botMcp = tools.find((tool) => tool.name === 'bot_mcp')
    const botItem = tools.find((tool) => tool.name === 'bot_item')
    const botSuggest = tools.find((tool) => tool.name === 'bot_suggest')
    expect(wakeup).toBeDefined()
    expect(botMcp).toBeDefined()
    expect(botItem).toBeDefined()
    expect(botSuggest).toBeDefined()
    expect(Object.keys(wakeup?.inputSchema.properties ?? {})).toEqual(
      expect.arrayContaining(['action', 'label', 'prompt', 'kind', 'delayMinutes', 'schedule']),
    )
    expect(Object.keys(botMcp?.inputSchema.properties ?? {})).toEqual(
      expect.arrayContaining(['action', 'name', 'enabled', 'server']),
    )
    expect(Object.keys(botItem?.inputSchema.properties ?? {})).toEqual(
      expect.arrayContaining(['action', 'title', 'status', 'doneMeans', 'expectedRevision']),
    )
    expect(Object.keys(botSuggest?.inputSchema.properties ?? {})).toEqual(
      expect.arrayContaining(['title', 'why', 'link', 'proposedAction']),
    )
    const validateWakeup = schemas.getValidator(wakeup!.inputSchema)
    expect(validateWakeup({ action: 'list' }).valid).toBe(true)
    expect(validateWakeup({}).valid).toBe(false)
    expect(validateWakeup({ action: 'list', extra: true }).valid).toBe(false)
    const validateMcp = schemas.getValidator(botMcp!.inputSchema)
    expect(validateMcp({ action: 'list' }).valid).toBe(true)
    expect(validateMcp({}).valid).toBe(false)
    expect(validateMcp({ action: 'list', extra: true }).valid).toBe(false)
    const validateItem = schemas.getValidator(botItem!.inputSchema)
    expect(validateItem({ action: 'list' }).valid).toBe(true)
    expect(validateItem({}).valid).toBe(false)
    expect(validateItem({ action: 'list', extra: true }).valid).toBe(false)
    const validateSuggest = schemas.getValidator(botSuggest!.inputSchema)
    expect(validateSuggest({ title: 'Fix CI', why: 'Main branch failed' }).valid).toBe(true)
    expect(validateSuggest({}).valid).toBe(false)
    expect(validateSuggest({ title: 'Fix CI', why: 'Main failed', extra: true }).valid).toBe(false)
  } finally {
    await client.close()
    await transport.close()
  }

  // Isolated Look Around workers enable bot_suggest without exposing Bot coordinator write tools.
  const lookAroundConfig = taskToolsServer(
    'look-around-schema-check',
    1,
    'not-a-live-credential',
    '127.0.0.1',
    true,
    false,
    'run',
    false,
    false,
    [],
    false,
    undefined,
    undefined,
    undefined,
    true,
    false,
    true,
    true,
  )
  const lookAroundClient = new Client({ name: 'look-around-schema', version: '1' })
  const lookAroundTransport = new StdioClientTransport({
    command: lookAroundConfig.command,
    args: lookAroundConfig.args,
    env: lookAroundConfig.envValues,
    stderr: 'ignore',
  })
  try {
    await lookAroundClient.connect(lookAroundTransport)
    const { tools } = await lookAroundClient.listTools()
    const names = tools.map((tool) => tool.name)
    expect(names).toContain('bot_suggest')
    expect(names).not.toContain('bot_item')
    expect(names).not.toContain('bot_wakeup')
    expect(names).not.toContain('bot_mcp')
  } finally {
    await lookAroundClient.close()
    await lookAroundTransport.close()
  }
}, 15_000)

it('shrinks advertised tool context by over 65% in compact discovery mode while keeping deferred tools searchable via code mode', async () => {
  const fullConfig = taskToolsServer(
    'compact-compare',
    1,
    'not-a-live-credential',
    '127.0.0.1',
    false,
    true,
    'run',
    true,
    true,
    ['system'],
    true,
    undefined,
    undefined,
    { threads: true, automations: true, browsers: true, ui: true, diagnostics: true },
    true,
    true,
    false,
  )
  const compactConfig = taskToolsServer(
    'compact-compare',
    1,
    'not-a-live-credential',
    '127.0.0.1',
    false,
    true,
    'run',
    true,
    true,
    ['system'],
    true,
    undefined,
    undefined,
    { threads: true, automations: true, browsers: true, ui: true, diagnostics: true },
    true,
    true,
    true,
  )
  const listFor = async (config: ReturnType<typeof taskToolsServer>) => {
    const client = new Client({ name: 'compact-check', version: '1' })
    const transport = new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: config.envValues,
      stderr: 'ignore',
    })
    try {
      await client.connect(transport)
      const listed = await client.listTools()
      return { client, transport, tools: listed.tools }
    } catch (error) {
      await client.close()
      await transport.close()
      throw error
    }
  }
  const subagentCompactConfig = taskToolsServer(
    'compact-subagent-test',
    1,
    'not-a-live-credential',
    '127.0.0.1',
    false,
    true,
    'run',
    true,
    true,
    ['system'],
    true,
    undefined,
    undefined,
    { threads: true, automations: true, browsers: true, ui: true, diagnostics: true },
    true,
    true,
    true,
    false,
    true,
  )
  const lazyCompactConfig = taskToolsServer(
    'compact-lazy-test',
    1,
    'not-a-live-credential',
    '127.0.0.1',
    false,
    true,
    'run',
    true,
    true,
    ['system'],
    true,
    undefined,
    undefined,
    { threads: true, automations: true, browsers: true, ui: true, diagnostics: true },
    true,
    true,
    true,
    false,
    false,
    'lazy',
  )
  const settled = await Promise.allSettled([
    listFor(fullConfig),
    listFor(compactConfig),
    listFor(lazyCompactConfig),
    listFor(subagentCompactConfig),
  ])
  const sessions = settled
    .filter(
      (result): result is PromiseFulfilledResult<Awaited<ReturnType<typeof listFor>>> =>
        result.status === 'fulfilled',
    )
    .map((result) => result.value)
  try {
    const failed = settled.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    )
    if (failed) throw failed.reason
    const [full, compact, lazyCompact, subagentCompact] = sessions
    const fullChars = JSON.stringify(full.tools).length
    const compactChars = JSON.stringify(compact.tools).length
    const compactMcpTotal = compactChars + (compact.client.getInstructions() ?? '').length
    const subagentMcpTotal =
      JSON.stringify(subagentCompact.tools).length +
      (subagentCompact.client.getInstructions() ?? '').length
    expect(compact.tools.length).toBeLessThanOrEqual(20)
    expect(compactChars).toBeLessThan(fullChars * 0.25)
    expect(compactMcpTotal).toBeLessThanOrEqual(15_000)
    expect(subagentMcpTotal).toBeLessThanOrEqual(10_000)
    expect(lazyCompact.tools.length).toBeGreaterThan(compact.tools.length)
    expect(lazyCompact.tools.length).toBeLessThan(full.tools.length)
    expect(full.client.getInstructions()).toBeUndefined()
    expect(compact.client.getInstructions()).toContain('Deferred dovo_task tools')
    expect((compact.client.getInstructions() ?? '').length).toBeLessThan(350)
    expect(lazyCompact.client.getInstructions()).toContain('workspace_intel')
    expect(lazyCompact.client.getInstructions()).not.toContain('device_deploy')
    const lazyNames = lazyCompact.tools.map((tool) => tool.name)
    expect(lazyNames).toEqual(
      expect.arrayContaining(['device_deploy', 'studio_threads', 'semantic_search', 'git_context']),
    )
    expect(lazyNames).not.toContain('workspace_intel')
    expect(lazyNames).not.toContain('dashboards')
    const compactNames = compact.tools.map((tool) => tool.name)
    for (const name of domainToolNames) {
      expect(compactNames).not.toContain(name)
      expect(lazyNames).not.toContain(name)
    }
    const domainToolDiscovery = await compact.client.callTool({
      name: 'code',
      arguments: {
        code:
          'const names = ' +
          JSON.stringify(domainToolNames) +
          '; const found = []; for (const name of names) {const result = await tools.search({source:"dovo", query:name, detail:"summary"}); if(result.tools.some(t=>t.name===name) && typeof tools.dovo[name]==="function") found.push(name)} return found',
      },
    })
    expect(domainToolDiscovery.isError).not.toBe(true)
    const discoveryText = domainToolDiscovery.content as { text: string }[]
    expect(JSON.parse(discoveryText[0].text).result).toEqual(domainToolNames)
    expect(compactNames).toContain('devices')
    expect(compactNames).toContain('secure_input')
    expect(compactNames).toContain('code_intel')
    expect(compactNames).toContain('verify_run')
    expect(compactNames).not.toContain('vision')
    expect(compactNames).not.toContain('browser')
    expect(compactNames).not.toContain('pipeline_watch')
    expect(compactNames).not.toContain('pull_request_watch')
    expect(compactNames).not.toContain('studio_discover')
    expect(subagentCompact.tools.length).toBeLessThan(compact.tools.length)
    const subagentNames = subagentCompact.tools.map((tool) => tool.name)
    expect(subagentNames).toContain('code')
    expect(subagentNames).toContain('subagent_wait')
    expect(subagentNames).not.toContain('subagent_spawn')
    expect(subagentNames).not.toContain('memory_write')
    expect(subagentNames).not.toContain('a2ui')
    expect(subagentNames).not.toContain('vision')
    expect(subagentNames).not.toContain('browser')
    const codeTool = compact.tools.find((tool) => tool.name === 'code')
    expect(codeTool?.description).toContain('tools.search')
    expect((codeTool?.description ?? '').length).toBeLessThan(850)
    const lazyCodeTool = lazyCompact.tools.find((tool) => tool.name === 'code')
    expect((lazyCodeTool?.description ?? '').length).toBeLessThan(850)
    const discovered = await compact.client.callTool({
      name: 'code',
      arguments: {
        code: 'return await tools.search({ source: "dovo", query: "semantic_search" })',
      },
    })
    expect(discovered.isError).not.toBe(true)
    const blocks = Array.isArray(discovered.content) ? discovered.content : []
    const textBlock = blocks.find(
      (block): block is { type: 'text'; text: string } =>
        typeof block === 'object' &&
        block !== null &&
        'type' in block &&
        block.type === 'text' &&
        'text' in block &&
        typeof block.text === 'string',
    )
    const parsed = JSON.parse(textBlock ? textBlock.text : '{}')
    const foundNames = (parsed.result?.tools ?? []).map((t: { name: string }) => t.name)
    expect(foundNames).toContain('semantic_search')
    const searchTool = parsed.result.tools.find(
      (t: { name: string }) => t.name === 'semantic_search',
    )
    expect(searchTool.inputSchema.properties).toHaveProperty('query')
    // Deferred specialist tools remain discoverable via `tools.search`.
    const specialistSearch = await compact.client.callTool({
      name: 'code',
      arguments: {
        code: 'return { watch: await tools.search({ source: "dovo", query: "pipeline_watch" }), studio: await tools.search({ source: "dovo", query: "studio_discover" }), threadRead: await tools.search({ source: "dovo", query: "studio_threads", action: "read" }) }',
      },
    })
    expect(specialistSearch.isError).not.toBe(true)
    const specBlock = (
      Array.isArray(specialistSearch.content) ? specialistSearch.content : []
    ).find(
      (block): block is { type: 'text'; text: string } =>
        typeof block === 'object' &&
        block !== null &&
        'text' in block &&
        typeof block.text === 'string',
    )
    const specParsed = JSON.parse(specBlock ? specBlock.text : '{}')
    expect(specParsed.result?.watch?.tools?.[0]?.name).toBe('pipeline_watch')
    expect(specParsed.result?.studio?.tools?.[0]?.name).toBe('studio_discover')
    expect(specParsed.result?.threadRead?.tools?.[0]?.projectedAction).toBe('read')
    expect(
      JSON.stringify(specParsed.result?.threadRead?.tools?.[0]?.inputSchema ?? {}).length,
    ).toBeLessThan(700)
    // Broad queried search enforces the 8 KiB serialized auto budget.
    const prSearch = await compact.client.callTool({
      name: 'code',
      arguments: {
        code: 'return await tools.search({ source: "dovo", query: "pull request" })',
      },
    })
    expect(prSearch.isError).not.toBe(true)
    const prTextBlock = (Array.isArray(prSearch.content) ? prSearch.content : []).find(
      (block): block is { type: 'text'; text: string } =>
        typeof block === 'object' &&
        block !== null &&
        'text' in block &&
        typeof block.text === 'string',
    )
    const prParsed = JSON.parse(prTextBlock ? prTextBlock.text : '{}')
    expect(Buffer.byteLength(JSON.stringify(prParsed.result), 'utf8')).toBeLessThanOrEqual(8 * 1024)
    expect(prParsed.result?.tools?.[0]?.inputSchema).toBeDefined()
    // Broad "thread" search no longer leaks the 17 KiB studio_threads schema.
    const threadSearch = await compact.client.callTool({
      name: 'code',
      arguments: {
        code: 'return await tools.search({ source: "dovo", query: "thread" })',
      },
    })
    expect(threadSearch.isError).not.toBe(true)
    const threadTextBlock = (Array.isArray(threadSearch.content) ? threadSearch.content : []).find(
      (block): block is { type: 'text'; text: string } =>
        typeof block === 'object' &&
        block !== null &&
        'text' in block &&
        typeof block.text === 'string',
    )
    const threadParsed = JSON.parse(threadTextBlock ? threadTextBlock.text : '{}')
    expect(Buffer.byteLength(JSON.stringify(threadParsed.result), 'utf8')).toBeLessThanOrEqual(
      8 * 1024,
    )
    // Also verify action-level discovery (`detail: "actions"`).
    const actionSearch = await compact.client.callTool({
      name: 'code',
      arguments: {
        code: 'return await tools.search({ source: "dovo", query: "publish pull request", detail: "actions" })',
      },
    })
    expect(actionSearch.isError).not.toBe(true)
    const actionBlock = (Array.isArray(actionSearch.content) ? actionSearch.content : []).find(
      (block): block is { type: 'text'; text: string } =>
        typeof block === 'object' &&
        block !== null &&
        'text' in block &&
        typeof block.text === 'string',
    )
    const actionParsed = JSON.parse(actionBlock ? actionBlock.text : '{}')
    expect((actionParsed.result?.actions ?? []).length).toBeGreaterThan(0)
    // End-to-end assembled context budget: model instructions + MCP server instructions + tool schemas.
    const parentInstr = modelToolInstructions({
      readOnly: false,
      linkedProjectsEnabled: true,
      memoryScopes: ['project', 'system'],
      artifactsEnabled: true,
      pipelineWatchingEnabled: true,
      pullRequestWatchingEnabled: true,
      pullRequestBabysittingEnabled: true,
      studioTools: {
        threads: true,
        automations: true,
        browsers: true,
        ui: true,
        diagnostics: true,
      },
      deviceHubEnabled: true,
      preferDovoQuestionTool: false,
    }).join('\n\n')
    const subagentInstr = modelToolInstructions({
      readOnly: false,
      linkedProjectsEnabled: true,
      memoryScopes: ['project'],
      artifactsEnabled: false,
      pipelineWatchingEnabled: false,
      pullRequestWatchingEnabled: false,
      pullRequestBabysittingEnabled: false,
      studioTools: {
        threads: false,
        automations: false,
        browsers: false,
        ui: false,
        diagnostics: false,
      },
      deviceHubEnabled: false,
      preferDovoQuestionTool: false,
      isSubagent: true,
    }).join('\n\n')
    const parentAssembled = parentInstr.length + compactMcpTotal
    const subagentAssembled = subagentInstr.length + subagentMcpTotal
    expect(parentAssembled).toBeLessThanOrEqual(23_000)
    expect(subagentAssembled).toBeLessThanOrEqual(14_000)
    expect(subagentAssembled).toBeLessThan(parentAssembled * 0.65)
  } finally {
    await Promise.all(
      sessions.map(async ({ client, transport }) => {
        await client.close()
        await transport.close()
      }),
    )
  }
}, 15_000)
