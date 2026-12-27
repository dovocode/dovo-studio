import { expect, it } from 'vite-plus/test'
import { noStudioTools, splitMdxUiMarkdown } from '@dovo/protocol'
import { productHelp } from '../../agent-tools/product-help.js'
import {
  DEFAULT_THREAD_MDX_INSTRUCTION,
  modelToolInstructions,
  type ModelToolInstructionOptions,
} from './model-tool-instructions.js'

const disabled: ModelToolInstructionOptions = {
  readOnly: false,
  linkedProjectsEnabled: false,
  memoryScopes: [],
  artifactsEnabled: false,
  pipelineWatchingEnabled: false,
  pullRequestWatchingEnabled: false,
  pullRequestBabysittingEnabled: false,
  studioTools: noStudioTools(),
  deviceHubEnabled: false,
}
const enabled: ModelToolInstructionOptions = {
  ...disabled,
  linkedProjectsEnabled: true,
  memoryScopes: ['system', 'project', 'projectless', 'bot'],
  artifactsEnabled: true,
  pipelineWatchingEnabled: true,
  pullRequestWatchingEnabled: true,
  pullRequestBabysittingEnabled: true,
  studioTools: { threads: true, automations: true, browsers: true, ui: true, diagnostics: true },
  deviceHubEnabled: true,
}

it('keeps optional instructions aligned with run capabilities', () => {
  const text = modelToolInstructions(disabled).join('\n')
  for (const heading of [
    'Project links:',
    'Memory scopes:',
    'Artifacts:',
    'CI/release monitoring:',
    'PR monitoring:',
    'PR follow-up',
    'Studio Tools:',
  ]) {
    expect(text).not.toContain(heading)
  }
  const readonly = modelToolInstructions({ ...enabled, readOnly: true }).join('\n')
  expect(readonly).toContain('Memory is read-only.')
  for (const phrase of [
    'Artifacts:',
    'CI/release monitoring:',
    'PR follow-up',
    'Use memory_write',
  ]) {
    expect(readonly).not.toContain(phrase)
  }
  const noMemory = modelToolInstructions({ ...enabled, memoryScopes: [] }).join('\n')
  expect(noMemory).not.toContain('Memory scopes:')
  const noWatching = modelToolInstructions({ ...enabled, pullRequestWatchingEnabled: false }).join(
    '\n',
  )
  expect(noWatching).not.toContain('PR follow-up')
})

it.each(['threads', 'automations', 'browsers', 'ui', 'diagnostics'] as const)(
  'names only enabled Studio tools when %s is offered',
  (feature) => {
    const studio = modelToolInstructions({
      ...disabled,
      studioTools: { ...noStudioTools(), [feature]: true },
    }).find((line) => line.startsWith('Studio Tools:'))
    expect(studio).toContain(`studio_${feature}`)
    for (const other of ['threads', 'automations', 'browsers', 'ui', 'diagnostics'].filter(
      (other) => other !== feature,
    )) {
      expect(studio).not.toContain(`studio_${other}`)
    }
  },
)

it('selects one PR policy and preserves opt-outs, manual merge and remaining work', () => {
  const manual = modelToolInstructions({ ...enabled, pullRequestBabysittingEnabled: false }).join(
    '\n',
  )
  expect(manual).toContain('Creating a PR alone does not request monitoring.')
  expect(manual).not.toContain('PR follow-up is enabled')
  const automatic = modelToolInstructions(enabled).join('\n\n')
  expect(automatic).not.toContain('Creating a PR alone does not request monitoring.')
  expect(automatic).toContain('Keep merge approval manual.')
  expect(automatic).toContain(
    'also pauses automatic PR follow-up until the user explicitly restarts it',
  )
  expect(automatic).toContain('Finish other requested work, then end the turn.')
  expect(automatic).toContain('If registration fails, say monitoring is inactive')
  expect(automatic).toContain('If registration is uncertain, check status once before any retry.')
  expect(automatic).toContain(
    'Pending, cancelled or failed input does not satisfy delivery or grant approval.',
  )
  expect(automatic).toContain('Keep recovery within the requested operation and sources.')
  expect(automatic).toContain('Status only when asked or outcome is unknown.')
  expect(automatic).toContain('On the second identical argument error, stop and report it.')
  expect(automatic).toContain('Before each call, check required fields and tool setup guidance.')
  expect(automatic).toContain('Skip blocked work.')
  expect(automatic).toContain(
    'Report that state without restart prompts or another monitoring route.',
  )
  expect(automatic).toContain(
    'block dependent discovery, preparation and actions, including catalog reads.',
  )
  expect(automatic).toContain('Do not launch them in parallel with the form.')
  expect(automatic).toContain(
    'Omit provider and agentId to inherit this thread harness/model, or choose a built-in provider (OpenCode: "opencode") or named agentId (ACP requires agentId).',
  )
  expect(automatic).toContain('Omit unused optional fields, not null.')
  expect(automatic).toContain('Stop reading when the evidence answers the request')
  expect(automatic).toContain('Complete each requested step or report what blocks it.')
  expect(automatic).toContain(
    'A successful write confirms that write, not completion of started work.',
  )
  expect(automatic).toContain('Reread only to resolve uncertainty or verify a requested outcome.')
  expect(automatic).toContain('including the final newline')
  expect(automatic).toContain(
    'Input/navigation return fresh accessibility refs; verify from that state.',
  )
  expect(automatic).toContain('elements reads DOM details without replacing refs.')
  expect(automatic).toContain(
    'Link PRs this thread created or updated, including in other checkouts.',
  )
  // Bound functional guidance below the original 9233-character full profile. Not a token estimate.
  const code = automatic.split('\n\n').find((line) => line.startsWith('Code mode:')) ?? ''
  expect(code).toContain('Every call keeps access and approval checks.')
  expect(code).toContain('prefer dovo_task code')
  expect(code).toContain('Direct tool calls and native file/shell tools are also allowed')
  expect(code).toContain('NEVER assume a tool is missing or disabled')
  expect(code.length).toBeLessThan(700)
  expect(automatic).toContain('NEVER claim a tool is missing/disabled—ALWAYS run tools.search')
  const vision = automatic.split('\n\n').find((line) => line.startsWith('Local vision:')) ?? ''
  expect(vision.length).toBeLessThan(600)
  const mdx =
    automatic.split('\n\n').find((line) => line.startsWith('Thread replies default to MDX:')) ?? ''
  expect(mdx.length).toBeGreaterThan(0)
  expect(mdx.length).toBeLessThan(1700)
  expect(automatic.startsWith('Thread replies default to MDX:')).toBe(true)
  const access = automatic.split('\n\n').find((line) => line.startsWith('Subagent access:')) ?? ''
  expect(access).toContain('saved read-only presets stay read-only')
  expect(access).toContain('capped by the parent, read-only linked checkouts and plan mode')
  expect(access).toContain('rejected when the selected provider cannot enforce it')
  expect(access).toContain('Child results include effective access and pending approval details.')
  expect(access).toContain('human approval prompt on the calling computer')
  expect(modelToolInstructions(disabled).join('\n')).not.toContain('allowPermissionIncrease')
  expect(access.length).toBeLessThan(600)
  expect(automatic.length - code.length - vision.length - mdx.length - access.length).toBeLessThan(
    8300,
  )
})

it.each([false, true])(
  'keeps PR-only anti-polling guidance before tool discovery (babysitting: %s)',
  (pullRequestBabysittingEnabled) => {
    const text = modelToolInstructions({
      ...enabled,
      pipelineWatchingEnabled: false,
      pullRequestBabysittingEnabled,
    }).join('\n')
    expect(text).not.toContain('CI/release monitoring:')
    expect(text).toContain('Do not poll with sleeps or CLI checks.')
    expect(text).toContain('Respect paused queues and stopped watches.')
  },
)

it('defaults thread replies and artifacts to MDX and indexes mdx-ui in dovo_help', () => {
  const text = modelToolInstructions(enabled).join('\n')
  expect(text).toContain(DEFAULT_THREAD_MDX_INSTRUCTION)
  expect(text).toContain(
    'Thread replies default to MDX: ALWAYS use Dovo declarative MDX components',
  )
  expect(text).toContain(
    'Markdown (bold, links, inline code, fenced code blocks, lists) works inside components',
  )
  expect(text).toContain('components nest freely')
  expect(text).toContain('format defaults to mdx')
  const help = productHelp({
    taskId: 'test-task',
    action: 'search',
    query: 'mdx JsonViewer BeforeAfter',
  })
  expect(
    'results' in help &&
      help.results.some((r: { source: string }) => r.source === 'docs/mdx-ui.md'),
  ).toBe(true)
  const ideationHelp = productHelp({
    taskId: 'test-task',
    action: 'search',
    query: 'IdeaCard ScopeFence Wireframe TradeoffMatrix',
  })
  expect(
    'results' in ideationHelp &&
      ideationHelp.results.some((r: { source: string }) => r.source === 'docs/mdx-ui.md'),
  ).toBe(true)
  const deliveryHelp = productHelp({
    taskId: 'test-task',
    action: 'search',
    query: 'ProblemFrame TracerBullet RiskRegister StateFlow',
  })
  expect(
    'results' in deliveryHelp &&
      deliveryHelp.results.some((r: { source: string }) => r.source === 'docs/mdx-ui.md'),
  ).toBe(true)
  const dynamicHelp = productHelp({
    taskId: 'test-task',
    action: 'search',
    query: 'Poll LatencyBudget StateSimulator ApprovalGate',
  })
  expect(
    'results' in dynamicHelp &&
      dynamicHelp.results.some((r: { source: string }) => r.source === 'docs/mdx-ui.md'),
  ).toBe(true)

  // Verify every recommended MDX tag pattern in DEFAULT_THREAD_MDX_INSTRUCTION parses cleanly
  const samples = [
    '<Callout variant="info" title="Summary">Ready to ship.</Callout>',
    '<Grid cols={2}><Metric label="Tests" value="69" /><Metric label="Errors" value="0" /></Grid>',
    '<Steps><Step title="Build" status="done">Compiled.</Step></Steps>',
    '<Checklist title="Gates"><CheckItem status="pass" label="Lint" /></Checklist>',
    '<TestResults title="Suite" passed={69} failed={0} />',
    '<ProsCons title="Options" pros={["Fast"]} cons={["New schema"]} />',
    '<ScopeFence title="MVP" inScope={["Routing"]} outOfScope={["Billing"]} />',
    '<TradeoffMatrix title="Mode" options={["Subthread", "Fork"]} recommended="Subthread"><Row label="Memory" values={["Continuous", "Ephemeral"]} /></TradeoffMatrix>',
    '<Finding severity="medium" title="Stale state" file="src/app.ts" line={12}>Fix it.</Finding>',
    '<FileRef path="packages/runtime/src/agents/tasks/tasks.ts" line={10} />',
    '<Table columns={["Area", "Status"]}><TableRow cells={["Parser", "`ready`"]} /></Table>',
    '<KeyValue><Item label="Owner">**Runtime** <Badge label="Active" tone="success" /></Item></KeyValue>',
    '<Card title="Rollout"><Checklist><CheckItem status="pass">**Lint** clean</CheckItem></Checklist></Card>',
    '<Tabs><Tab label="Summary"><Callout variant="success" title="Done">All **54** tests passed.</Callout></Tab></Tabs>',
    '<Details summary="Logs"><CodeBlock lang="ts">const ok = true</CodeBlock></Details>',
  ]
  for (const snippet of samples) {
    const blocks = splitMdxUiMarkdown(snippet).filter((segment) => segment.kind === 'mdx-ui')
    expect({ snippet, count: blocks.length }).toEqual({ snippet, count: 1 })
  }
})

it('prefers dovo_task ask_question over built-in ask_question when preferDovoQuestionTool is enabled', () => {
  const standard = modelToolInstructions(disabled).join('\n')
  expect(standard).toContain('Use native question tools for simple questions')
  expect(standard).toContain(
    'Questions/progress: prefer native question/checklist tools; otherwise use dovo_task ask_question/todos.',
  )

  const antigravity = modelToolInstructions({
    ...disabled,
    preferDovoQuestionTool: true,
  }).join('\n')
  expect(antigravity).toContain('Use dovo_task ask_question for simple questions')
  expect(antigravity).toContain('ALWAYS use dovo_task ask_question for user questions')
  expect(antigravity).toContain('do not use the built-in ask_question tool')
  expect(antigravity).not.toContain('prefer native question/checklist tools')
})
