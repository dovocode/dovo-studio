import { describe, expect, it } from 'vite-plus/test'
import { artifactBundleSource, artifactFile, artifactSourceMarkdown } from '@dovo/protocol'
import { compileMdxArtifact } from './artifact-mdx.js'
import { artifactPrintContent } from './artifact-print.js'

describe('compileMdxArtifact', () => {
  it('compiles single-file MDX with built-in dovo/ui components and React state', async () => {
    const source = `
import { useState } from 'react'

export function Counter() {
  const [count, setCount] = useState(0)
  return (
    <Button variant="primary" onClick={() => setCount((c) => c + 1)}>
      Count: {count}
    </Button>
  )
}

# Release Summary

<Grid cols={2}>
  <Metric label="Pass rate" value="100%" tone="success" />
  <Progress label="Rollout" value={80} max={100} />
</Grid>

<Callout variant="info" title="Interactive">
  Click below to verify state updates inside the sandbox.
</Callout>

<Counter />
`
    const html = await compileMdxArtifact({ source })
    expect(html).toContain('<style>')
    expect(html).toContain('<div id="root"></div>')
    expect(html).toContain('<script>')
    expect(html).toContain('Release Summary')
    expect(html).toContain('Pass rate')
    expect(html).toContain('Count: ')
    // No unescaped closing script tag inside the bundled script body
    const scriptStart = html.indexOf('<script>') + '<script>'.length
    const scriptEnd = html.lastIndexOf('</script>')
    expect(html.slice(scriptStart, scriptEnd)).not.toContain('</script>')
  })

  it('compiles multi-file MDX folders with relative TSX, CSS, and JSON imports', async () => {
    const html = await compileMdxArtifact({
      entrypoint: 'index.mdx',
      files: [
        {
          path: 'index.mdx',
          content: `
import './theme.css'
import data from './metrics.json'
import { SummaryBadge } from './badge.tsx'

# Dashboard

<SummaryBadge count={data.passed} />
`,
        },
        {
          path: 'badge.tsx',
          content: `
import { Badge } from 'dovo/ui'
export function SummaryBadge({ count }: { count: number }) {
  return <Badge tone="success" label={\`\${count} checks passed\`} />
}
`,
        },
        {
          path: 'metrics.json',
          content: JSON.stringify({ passed: 42 }),
        },
        {
          path: 'theme.css',
          content: '.custom-accent { letter-spacing: 0.02em; }',
        },
      ],
    })

    expect(html).toContain('checks passed')
    expect(html).toContain('custom-accent')
  })

  it('compiles MDX artifacts using live signal hooks (useSignal, useSignals, emitSignal) and <Slot>/<SignalAction>', async () => {
    const source = `
import { useSignal, useSignals, emitSignal } from 'dovo/ui'

export function LiveDeployPanel() {
  const status = useSignal('deploy/status', 'idle')
  const { supported } = useSignals()
  return (
    <Card title="Live Deploy" badge={status}>
      <Slot name="deploy" fallback="Waiting for signal" />
      <SignalAction signal="deploy" event="retry" label="Retry deploy" tone="warning" />
      <Button disabled={!supported} onClick={() => void emitSignal('deploy', 'ping', { source: 'artifact' })}>
        Ping
      </Button>
    </Card>
  )
}

# Dynamic Artifact

<LiveDeployPanel />
`
    const html = await compileMdxArtifact({ source })
    expect(html).toContain('dovo:signals-ready')
    expect(html).toContain('dovo:signal-action')
    expect(html).toContain('Live Deploy')
    expect(html).toContain('Retry deploy')
  })

  it('rejects disallowed bare package imports and host filesystem imports', async () => {
    await expect(
      compileMdxArtifact({
        source: `import fs from 'node:fs'\n\n# Nope\n`,
      }),
    ).rejects.toThrow(/Disallowed import "node:fs"/)

    await expect(
      compileMdxArtifact({
        source: `import axios from 'axios'\n\n# Nope\n`,
      }),
    ).rejects.toThrow(/Disallowed import "axios"/)
  })

  it('escapes literal </script> strings inside MDX content safely', async () => {
    const html = await compileMdxArtifact({
      source: `# Safety\n\n<Callout title="Payload">{"</script><img src=x onerror=alert(1)>"}</Callout>\n`,
    })
    expect(html.match(/<\/script>/gi)).toHaveLength(1)
  })

  it('compiles Mermaid, Diff, CodeBlock, Terminal, Timeline, FileTree, Compare, and Table components', async () => {
    const source = `
# Engineering Review

<Mermaid title="Request Flow">{\`
flowchart LR
  Client --> Runtime --> Sandbox
\`}</Mermaid>

<Diff title="auth.ts" before="const ok = false" after="const ok = true" />

<CodeBlock language="ts" filename="example.ts" highlight="1">{\`const value = 42\`}</CodeBlock>

<Terminal command="pnpm test" exitCode={0}>{\`All checks passed\`}</Terminal>

<Timeline>
  <Event time="10:00" title="Built bundle" status="success" />
</Timeline>

<FileTree title="Layout">
  <Folder name="src" open>
    <File name="index.ts" badge="modified" />
  </Folder>
</FileTree>

<Compare cols={2}>
  <Option title="Option A" recommended>Simple</Option>
  <Option title="Option B">Complex</Option>
</Compare>

<Table columns={["Check", "Result"]}>
  <TableRow cells={["Lint", "Pass"]} />
</Table>
`
    const html = await compileMdxArtifact({ source })
    expect(html).toContain('Request Flow')
    expect(html).toContain('auth.ts')
    expect(html).toContain('example.ts')
    expect(html).toContain('pnpm test')
    expect(html).toContain('Built bundle')
    expect(html).toContain('index.ts')
    expect(html).toContain('Option A')
    expect(html).toContain('Lint')
  })

  it('compiles review, observability, chart, interactive explorer, form, and print-control components', async () => {
    const source = `
import { useState } from 'react'

export function Simulator() {
  const [threads, setThreads] = useState(4)
  const [strict, setStrict] = useState(true)
  return (
    <NoPrint>
      <Slider label="Workers" min={1} max={16} value={threads} onChange={setThreads} />
      <Toggle label="Strict mode" checked={strict} onChange={setStrict} />
      <Select label="Target" options={['desktop', 'web', 'mobile']} value="desktop" />
      <Input label="Tag" value="v1" />
    </NoPrint>
  )
}

<ReviewList title="Security Review">
  <Finding severity="high" title="Missing origin check" file="src/http.ts" line={18} fix="Validate Origin">
    POST route accepts cross-origin calls.
  </Finding>
</ReviewList>

<Checklist title="Checks">
  <CheckItem status="pass" label="Build" />
</Checklist>

<Http method="POST" path="/api/run" status={200} duration="19ms">
  <Request>{'{"ok":true}'}</Request>
  <Response>{'{"id":"run_1"}'}</Response>
</Http>

<Log title="Worker log">
  <LogLine level="error" time="12:00:00" source="sync">Connection dropped</LogLine>
</Log>

<Sparkline label="Latency" values={[50, 42, 38, 35]} tone="success" />

<DonutChart title="Coverage" centerValue="96%">
  <Slice label="Covered" value={96} tone="success" />
  <Slice label="Uncovered" value={4} tone="danger" />
</DonutChart>

<Command title="Verify"><Tab label="pnpm">pnpm check</Tab></Command>
<FileRef path="src/http.ts" line={18} />
<JsonViewer title="Payload" data={{ ok: true, nested: { count: 3 } }} />
<BeforeAfter title="UI Diff" before="data:image/svg+xml,<svg/>" after="data:image/svg+xml,<svg/>" />
<SplitDiff title="routes.ts" before="const a = 1" after="const a = 2" />

<Walkthrough title="Migration">
  <Slide title="Step 1">Prepare schema</Slide>
  <Slide title="Step 2">Migrate callers</Slide>
</Walkthrough>

<Simulator />
<PageBreak />
`
    const html = await compileMdxArtifact({ source })
    expect(html).toContain('Security Review')
    expect(html).toContain('Missing origin check')
    expect(html).toContain('/api/run')
    expect(html).toContain('Connection dropped')
    expect(html).toContain('Coverage')
    expect(html).toContain('pnpm check')
    expect(html).toContain('Payload')
    expect(html).toContain('Migration')
    expect(html).toContain('data-no-print')
  })

  it('preserves authored MDX source for downloads, source views, and print output', async () => {
    const rawMdx = '# Plan\n\n<Metric label="Tasks" value="3" />\n'
    const compiled = await compileMdxArtifact({ source: rawMdx })
    const artifact = {
      id: '00000000-0000-4000-8000-000000000001',
      taskId: 'task-1',
      title: 'Release Plan',
      format: 'mdx' as const,
      revision: 1,
      content: compiled,
      source: rawMdx,
      createdAt: '2026-12-21T00:00:00.000Z',
      updatedAt: '2026-12-21T00:00:00.000Z',
    }
    expect(artifactFile(artifact)).toEqual({ name: 'Release Plan.mdx', mime: 'text/mdx' })
    expect(artifactBundleSource(artifact, '')).toMatchObject({
      content: rawMdx,
      format: 'code',
      language: 'mdx',
    })
    expect(artifactSourceMarkdown(artifact)).toBe(`\`\`\`mdx\n${rawMdx}\n\`\`\``)
    expect(artifactPrintContent(artifact)).toBe(compiled)
  })

  it('compiles all 20 extended declarative UI components from dovo/ui', async () => {
    const source = `
# Extended Showcase

<Kbd keys={['⌘', 'K']} label="Palette" />
<StatusDot status="online" label="Healthy" detail="8ms" pulse />
<TagList title="Tags"><Tag label="mdx" tone="info" /><Tag label="ready" tone="success" /></TagList>
<Rating label="Score" value={4.5} max={5} />
<Avatar name="Dominic" subtitle="Lead" status="online" />
<LinkCard title="Docs" href="https://dovo.dev" description="Guide" badge="New" />
<Banner tone="info" title="Heads up" badge="Beta">Check the rollout notes.</Banner>
<Accordion title="FAQ">
  <AccordionItem title="Fast?" open>Yes.</AccordionItem>
</Accordion>
<Quote author="Dominic" source="Notes">Keep it simple.</Quote>
<Divider label="Section" tone="info" />
<ProsCons title="Tradeoffs">
  <Pro>Zero JS overhead</Pro>
  <Con>Static props only</Con>
</ProsCons>
<DefinitionList title="Terms">
  <Def term="MDX">Markdown + JSX</Def>
</DefinitionList>
<TestResults title="Unit Tests" duration="1.1s">
  <TestCase name="compiles all components" status="pass" duration="12ms" />
</TestResults>
<EnvVars title="Env">
  <Env name="DOVO_ENV" value="prod" required />
  <Env name="DOVO_SECRET" value="hidden" secret />
</EnvVars>
<Schema title="Payload">
  <Field name="id" type="string" required />
</Schema>
<Changelog title="v1.0" version="1.0.0" date="2026-12-21">
  <Change type="added" scope="ui">20 new components</Change>
</Changelog>
<GitCommit hash="abc1234" message="Add MDX components" author="Dominic" additions={50} deletions={2} />
<Gauge label="Coverage" value={92} max={100} unit="%" tone="success" />
<Heatmap title="Deploys" columns={['Mon', 'Tue']} unit="runs">
  <HeatRow label="Web" values={[3, 7]} />
</Heatmap>
<Roadmap title="Plan">
  <Milestone title="Ship" status="done" date="Dec 21" progress={100}>Done</Milestone>
</Roadmap>
`
    const html = await compileMdxArtifact({ source })
    expect(html).toContain('Extended Showcase')
    expect(html).toContain('Palette')
    expect(html).toContain('Healthy')
    expect(html).toContain('Heads up')
    expect(html).toContain('Keep it simple.')
    expect(html).toContain('Tradeoffs')
    expect(html).toContain('DOVO_ENV')
    expect(html).toContain('abc1234')
    expect(html).toContain('Coverage')
    expect(html).toContain('Deploys')
    expect(html).toContain('Ship')
  })

  it('compiles all 30 additional declarative UI components from dovo/ui', async () => {
    const source = `
# Full Component Showcase

<Pill label="Region" value="eu-west-1" tone="info" />
<CopyText label="Token" value="secret" masked />
<Timestamp label="Deployed" value="2026-12-21 11:30" timezone="UTC" />
<Breadcrumb><Crumb label="Workspace" /><Crumb label="Settings" /></Breadcrumb>
<ColorSwatch hex="#3B82F6" name="Accent" token="--accent" />
<Pipeline title="CI" status="pass"><Stage name="Build" status="pass" /></Pipeline>
<ServiceStatus title="Services"><Service name="API" status="operational" latency="24ms" /></ServiceStatus>
<AlertRule name="High 5xx" severity="high" condition="rate(http_5xx[5m]) > 0.02" status="active" />
<DependencyList title="Packages"><Dep name="react" version="19.3.1" status="ok" /></DependencyList>
<PermissionMatrix title="RBAC" columns={['Read', 'Write']}><PermRow role="Owner" permissions={['yes', 'yes']} /></PermissionMatrix>
<Benchmark title="Decode" unit="ms"><BenchRow name="v2" value={14} baseline={42} /></Benchmark>
<Trace title="POST /tasks" totalMs={120}><Span name="auth" start={0} duration={12} service="api" /></Trace>
<SqlQuery title="Threads" dialect="postgres" query="SELECT id FROM threads LIMIT 10;" rows={10} />
<Vulnerability id="CVE-2026-1234" title="Path traversal" severity="high" cvss={8.1} fixedIn="7.5.2" />
<Migration title="20261221_mdx"><MigStep order="01" title="Add index" status="applied" /></Migration>
<StatRow title="Today"><StatItem label="Runs" value="142" /></StatRow>
<StackedBar title="Bundle" unit="KB"><Segment label="Core" value={120} /></StackedBar>
<Funnel title="Pairing"><FunnelStep label="Opened" value={1000} /><FunnelStep label="Paired" value={840} /></Funnel>
<Scorecard title="Readiness" grade="A"><ScoreRow label="Tests" score={98} max={100} /></Scorecard>
<Matrix title="Risk" rows={['High']} cols={['Near']}><MatrixCell row={0} col={0} label="Auth" /></Matrix>
<Kanban title="Sprint"><KanbanColumn title="Doing"><KanbanCard title="Ship MDX" /></KanbanColumn></Kanban>
<DecisionRecord id="ADR-14" title="Zero-JS MDX" status="accepted" />
<ReleaseNotes version="v0.10.0"><ReleaseItem kind="feature" title="30 components" /></ReleaseNotes>
<IssueCard issueKey="DOVO-42" title="Keep PiP sticky" state="in-progress" />
<PullRequest number="58" title="Add 30 MDX components" state="open" />
<EmptyState title="No alerts" description="All systems healthy." />
<FeatureGrid title="Highlights" cols={2}><Feature title="Zero JS" /></FeatureGrid>
<PricingTable title="Plans"><Plan name="Local" price="$0" features={['Self-hosted']} /></PricingTable>
<ApiParamList title="POST /artifacts"><Param name="title" type="string" in="body" required /></ApiParamList>
<KeyboardShortcuts title="Shortcuts"><Shortcut keys={['⌘', 'K']} action="Command palette" /></KeyboardShortcuts>
`
    const html = await compileMdxArtifact({ source })
    expect(html).toContain('Full Component Showcase')
    expect(html).toContain('eu-west-1')
    expect(html).toContain('#3B82F6')
    expect(html).toContain('High 5xx')
    expect(html).toContain('CVE-2026-1234')
    expect(html).toContain('ADR-14')
    expect(html).toContain('DOVO-42')
    expect(html).toContain('No alerts')
    expect(html).toContain('Command palette')
  })

  it('compiles all 11 ideation and feasibility components from dovo/ui', async () => {
    const source = `
# Ideation RFC

<IdeaCard title="Inline layout sketch" summary="Low-fi sketches inside chat" stage="recommended" impact="high" effort="s" confidence="high" nextStep="Build tracer bullet">
  Makes proposals concrete before coding.
</IdeaCard>
<Feasibility title="Inline sketch" verdict="feasible" effort="s">
  <FeasibilityItem dimension="Parser" verdict="feasible" effort="s" detail="Static AST tags" />
</Feasibility>
<ScopeFence title="MVP fence" inScope={['11 ideation tags']} outOfScope={['Drag editor']} later={['Figma export']} />
<AssumptionList title="Assumptions">
  <Assumption statement="Readers prefer visual wireframes" status="unvalidated" risk="medium" test="Run 3 design threads" />
</AssumptionList>
<Hypothesis title="Faster sign-off" status="proposed" belief="Prose hides trade-offs" change="Use TradeoffMatrix" outcome="Faster decisions" metric="Turns to approve" />
<OpenQuestions title="Open decisions">
  <Question question="Default wireframe frame?" blocking defaultOption="desktop" options={['desktop', 'mobile']} />
</OpenQuestions>
<TradeoffMatrix title="Syntax" options={['Tags', 'ASCII']} recommended="Tags">
  <TradeoffRow criterion="Mobile layout" weight="High" values={['Responsive', 'Wraps']} winner="Tags" />
</TradeoffMatrix>
<UserJourney title="Review pitch" persona="Lead dev">
  <JourneyStage stage="Scan" touchpoint="Chat" pain="Long prose" opportunity="IdeaCard" outcome="Quick decision" />
</UserJourney>
<PriorityMap title="Triage">
  <PriorityItem title="Wireframe" quadrant="quick-wins" tag="MDX" recommended />
</PriorityMap>
<ConceptShift title="Workflow shift">
  <ShiftItem area="Scope" before="Buried in prose" after="ScopeFence" impact="No scope creep" />
</ConceptShift>
<Wireframe title="Review pane" device="desktop" caption="Proposed layout">
  <WireRegion label="Header" area="header" items={['Title', 'Approve']} />
  <WireRegion label="Canvas" area="main" note="Primary ideation view" />
</Wireframe>
`
    const html = await compileMdxArtifact({ source })
    expect(html).toContain('Ideation RFC')
    expect(html).toContain('Inline layout sketch')
    expect(html).toContain('11 ideation tags')
    expect(html).toContain('Readers prefer visual wireframes')
    expect(html).toContain('Turns to approve')
    expect(html).toContain('Default wireframe frame?')
    expect(html).toContain('recommended:"Tags"')
    expect(html).toContain('Quick decision')
    expect(html).toContain('ScopeFence')
    expect(html).toContain('Proposed layout')
  })

  it('compiles all 15 extended ideation and delivery-feasibility components from dovo/ui', async () => {
    const source = `
# Delivery Ideation RFC

<ProblemFrame title="Slow thread ideation" who="Lead devs" problem="Tradeoffs buried in prose" rootCause="No visual blocks" costOfInaction="Extra turns" evidence="4 threads" urgency="high">
  Start small.
</ProblemFrame>
<Persona name="Dominic" role="Full-stack lead" goal="Decide scope fast" pain="Walls of text" context="Desktop + iOS" quote="Show the blast radius." needs={['Fast scan', 'Rollback']} />
<Scenario title="Offline reconnect" actor="Mobile user" given="Draft typed" when="Signal returns" then="Draft sends once" edgeCase="Expired token" outcome="No lost draft" tone="success" />
<DecisionTree title="Storage choice" root="Need cross-device sync?">
  <Branch condition="Multi-device" outcome="Server SQLite" action="Snapshot sync" recommended tone="success" />
</DecisionTree>
<NonGoals title="Non-goals">
  <NonGoal item="Drag editor" reason="Too costly" revisitWhen="Weekly edits" />
</NonGoals>
<RiskRegister title="Risks">
  <RiskItem risk="Mobile overflow" likelihood="medium" impact="high" mitigation="Stack cards" fallback="Scroll" owner="UI" />
</RiskRegister>
<TracerBullet title="End-to-end ProblemFrame" goal="Prove vertical slice" effort="s" proves="Parser to UI" layers={['protocol', 'web', 'mobile']} cuts={['Animations']} demo="Live thread" exitCriteria="Green tests" />
<SlicePlan title="Slices">
  <SliceItem slice="S1" title="Protocol + Web" value="Desktop works" effort="s" verification="vp test" status="now" />
</SlicePlan>
<SystemFlow title="Pipeline">
  <FlowHop from="Agent" to="Protocol" label="Parse" protocol="AST" data="MdxUiBlock" />
</SystemFlow>
<BlastRadius title="Impact" risk="low" rollback="Revert commits">
  <AffectedSurface surface="Desktop chat" change="15 components" impact="low" compat="Additive" />
</BlastRadius>
<DependencyMap title="Dependencies">
  <DepLink item="protocol build" kind="requires" status="ready" owner="Core" note="Exports types" />
</DependencyMap>
<SuccessCriteria title="Success">
  <Criterion metric="Render errors" baseline="0" target="0" method="SSR tests" mustHave />
</SuccessCriteria>
<RolloutPlan title="Rollout" flag="mdx-ideation-v2" rollback="Disable flag">
  <RolloutPhase phase="Internal" audience="Team" gate="Zero bugs" duration="2d" status="active" />
</RolloutPlan>
<EffortBreakdown title="Estimate" total="1 day" confidence="high">
  <EffortTask area="Protocol + Web" size="s" estimate="3h" owner="Agent" note="Strict AST" />
</EffortBreakdown>
<StateFlow title="Proposal lifecycle" initial="draft">
  <StateNode state="draft" description="Exploring" transitions={['review']} tone="info" />
  <StateNode state="approved" description="Ready" terminal tone="success" />
</StateFlow>
`
    const html = await compileMdxArtifact({ source })
    expect(html).toContain('Delivery Ideation RFC')
    expect(html).toContain('Slow thread ideation')
    expect(html).toContain('Show the blast radius.')
    expect(html).toContain('Offline reconnect')
    expect(html).toContain('Server SQLite')
    expect(html).toContain('Drag editor')
    expect(html).toContain('Mobile overflow')
    expect(html).toContain('End-to-end ProblemFrame')
    expect(html).toContain('Protocol + Web')
    expect(html).toContain('MdxUiBlock')
    expect(html).toContain('Revert commits')
    expect(html).toContain('protocol build')
    expect(html).toContain('Render errors')
    expect(html).toContain('mdx-ideation-v2')
    expect(html).toContain('Proposal lifecycle')
  })

  it('compiles all 43 dynamic interactive components from dovo/ui', async () => {
    const source = `
# Dynamic Interactive Showcase

<Poll question="Pick rollout strategy" signal="rollout" event="vote">
  <PollOption label="Canary" votes={3} note="Lowest risk" />
  <PollOption label="Blue/green" votes={1} />
</Poll>
<Ranker title="Priority order" items={['Reliability', 'Speed', 'Polish']} />
<OptionPicker title="Cache tier" options={['Memory', 'SQLite', 'Redis']} defaultValue="SQLite" />
<ProsConsVoter title="Inline tags" pros={['Zero JS', 'Mobile parity']} cons={['Static AST']} />
<ConfidenceSlider label="Launch confidence" value={75} />
<ImpactEstimator title="Scope impact" reach={1000} impact={2} confidence={80} effort={4} />
<ScopeToggle title="MVP cuts" items={['Parser', 'Web', 'Mobile', 'Export']} excluded={['Export']} />
<EffortSizer title="Workstreams" items={['Protocol', 'Web', 'Mobile']} />
<RiskSlider title="Migration risk" likelihood={2} impact={4} />
<BudgetAllocator title="Sprint budget" total={100} unit="pts" items={['Core', 'Tests', 'Docs']} />
<WhatIf title="Growth model" baseLabel="Users" base={500} multiplierLabel="Conversion" multiplier={1.5} unit="signups" />
<CostCalculator title="Infra estimate" unitLabel="seats" unitPrice={12} quantity={25} currency="$" />
<LatencyBudget title="Request p95" budgetMs={200}>
  <BudgetStage name="Auth" ms={15} />
  <BudgetStage name="Query" ms={85} />
  <BudgetStage name="Render" ms={40} />
</LatencyBudget>
<CapacityPlanner title="Worker pool" rps={400} perInstance={120} headroom={25} />
<RolloutDial title="Feature rollout" percent={25} totalUsers={10000} />
<ABTestCalc title="Checkout experiment" visitorsA={5000} conversionsA={250} visitorsB={5000} conversionsB={310} />
<SLACalculator title="API SLA" target={99.95} />
<UnitConverter title="Byte converter" value={2048}>
  <ConvertOption label="Bytes" factor={1} />
  <ConvertOption label="KB" factor={1024} />
  <ConvertOption label="MB" factor={1048576} />
</UnitConverter>
<FilterableList title="Tasks">
  <FilterItem title="Wire artifacts" tag="runtime" note="57 exports" />
  <FilterItem title="Update docs" tag="docs" />
</FilterableList>
<SortableTable title="Benchmarks" columns={['Engine', 'Latency']}>
  <TableRow cells={['SQLite', '4ms']} />
  <TableRow cells={['Postgres', '12ms']} />
</SortableTable>
<SearchableGlossary title="Terms">
  <GlossaryEntry term="AST" definition="Abstract syntax tree" category="Compiler" />
</SearchableGlossary>
<ExpandableJson title="Snapshot" json='{"ok": true, "revision": 3}' />
<DiffToggle title="Config change" before="timeout: 5s" after="timeout: 15s" />
<VariantSwitch title="Runtime output">
  <Variant label="Desktop">Rendered on desktop</Variant>
  <Variant label="Mobile">Rendered on mobile</Variant>
</VariantSwitch>
<InspectDrawer title="Deep dive">
  <InspectItem label="Parser" summary="Zero JS" detail="Static AST allowlist" />
</InspectDrawer>
<ComparisonSlider title="Before / After" leftLabel="Old" rightLabel="New" leftValue="420ms" rightValue="110ms" />
<InteractiveChecklist title="Ship gates">
  <CheckTask label="Build protocol" done />
  <CheckTask label="Run tests" />
</InteractiveChecklist>
<GuidedTour title="Quick tour">
  <TourStop title="Parse" caption="Step 1">Strict AST check</TourStop>
  <TourStop title="Render" caption="Step 2">Interactive controls</TourStop>
</GuidedTour>
<DecisionWizard title="Storage picker">
  <WizardStep question="Need local offline?" options={['Yes', 'No']} />
  <WizardStep question="Need multi-device?" options={['Yes', 'No']} />
</DecisionWizard>
<QuizCard question="Does inline MDX run user JS?" options={['Yes', 'No']} answer={1} explanation="Inline tags are strictly static." />
<Spoiler label="Show root cause">Attribute names starting with on are blocked.</Spoiler>
<Flashcard front="What does vp check run?" back="Format, lint, and type checks." />
<StateSimulator title="PR lifecycle" initial="draft">
  <SimState name="draft" description="Work in progress" next={['review']} />
  <SimState name="review" description="Ready for review" next={['merged']} />
  <SimState name="merged" description="Landed" />
</StateSimulator>
<PlaybookRunner title="Release playbook">
  <PlaybookStep title="Run suite" command="pnpm test" check="All green" />
</PlaybookRunner>
<LiveCounter label="Replicas" value={3} min={1} max={10} />
<Stopwatch label="Deploy timer" />
<Countdown label="Canary bake" seconds={120} />
<LiveToggle label="Verbose logs" activeLabel="Enabled" inactiveLabel="Disabled" />
<LiveSelect label="Region" options={['eu-west', 'us-east', 'ap-south']} value="eu-west" />
<LiveRange label="Batch size" min={10} max={200} step={10} value={50} unit="rows" />
<LiveFeed title="Recent events">
  <FeedEvent time="12:00" label="Build green" detail="All suites passed" />
</LiveFeed>
<ApprovalGate title="Production deploy" summary="Ready to promote canary" />
<QuickForm title="Feedback" submitLabel="Send">
  <FormField name="note" label="Note" placeholder="Short note" />
</QuickForm>
`
    const html = await compileMdxArtifact({ source })
    expect(html).toContain('Dynamic Interactive Showcase')
    expect(html).toContain('Pick rollout strategy')
    expect(html).toContain('Priority order')
    expect(html).toContain('Request p95')
    expect(html).toContain('Worker pool')
    expect(html).toContain('Byte converter')
    expect(html).toContain('Benchmarks')
    expect(html).toContain('Abstract syntax tree')
    expect(html).toContain('Rendered on desktop')
    expect(html).toContain('Ship gates')
    expect(html).toContain('Storage picker')
    expect(html).toContain('PR lifecycle')
    expect(html).toContain('Release playbook')
    expect(html).toContain('Production deploy')
    expect(html).toContain('Quick form')
  })

  it('injects the runtime asset resolver for relative Markdown images in MDX folders', async () => {
    const html = await compileMdxArtifact({
      entrypoint: 'index.mdx',
      files: [
        {
          path: 'index.mdx',
          content: '# Visual report\n\n![After screenshot](images/after.webp)\n',
        },
        { path: 'images/after.webp', content: 'BBBB', encoding: 'base64' },
      ],
    })
    expect(html).toContain('resolveAsset')
    expect(html).toContain('"images/after.webp":"data:image/webp;base64,BBBB"')
    expect(html.indexOf('resolveAsset')).toBeLessThan(html.indexOf('<div id="root"></div>'))
  })

  it('renders TradeoffMatrix when rows are supplied via the rows prop', async () => {
    const html = await compileMdxArtifact({
      source: `<TradeoffMatrix title="Storage" options={['Single', '3-tier']} recommended="3-tier" rows={[{ criterion: 'Backups', values: ['Slow', 'Fast'], winner: '3-tier' }]} />`,
    })
    expect(html).toContain('Storage')
    expect(html).toContain('Backups')
    expect(html).toContain('3-tier')
  })
})

it('resolves bare CSS assets relative to the importing MDX stylesheet and retains fragments', async () => {
  const html = await compileMdxArtifact({
    entrypoint: 'pages/index.mdx',
    files: [
      { path: 'pages/index.mdx', content: "import '../styles/theme.css'\n\n# Icons" },
      {
        path: 'styles/theme.css',
        content:
          '.icon { mask: url(icons.svg#check); filter: url(#blur); background: url(data:image/png;base64,AAAA) }',
      },
      { path: 'styles/icons.svg', content: '<svg/>' },
    ],
  })
  expect(html).toContain('#blur')
  expect(html).toContain('data:image/png;base64,AAAA')
  expect(html).toMatch(/data:image\/svg\+xml[^)]*#check/)
})
