import { describe, expect, it } from 'vite-plus/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseMdxUiBlock } from '@dovo/protocol'
import { MdxUiBlockView } from './mdx-ui-blocks'
import MessageResponseImpl from './message-response-impl'

describe('MdxUiBlockView and backtick MDX rendering', () => {
  it('scales progress and checklist fills without resizing their layout boxes', () => {
    const source = `
<Progress label="Rollout" value={3} max={4} />
<InteractiveChecklist title="Release checklist">
  <CheckTask label="Build" checked />
  <CheckTask label="Publish" />
</InteractiveChecklist>
`
    const block = parseMdxUiBlock(source)
    const html = renderToStaticMarkup(createElement(MdxUiBlockView, { block: block!, source }))
    expect(html).toContain('transform:scaleX(0.75)')
    expect(html).toContain('transform:scaleX(0.5)')
    expect(html).not.toContain('transition-[width]')
  })

  it('renders all 20 extended declarative MDX components without errors', () => {
    const source = `
<Kbd keys={["⌘", "K"]} label="Command palette" />
<StatusDot status="online" label="Runtime online" detail="9ms" pulse />
<TagList title="Labels"><Tag label="mdx" tone="info" /><Tag label="stable" tone="success" /></TagList>
<Rating label="Confidence" value={4.5} max={5} caption="High" />
<Avatar name="Dominic" subtitle="Lead" status="online" />
<LinkCard title="MDX UI Docs" href="https://dovo.dev/docs" description="Declarative blocks" badge="Guide" />
<Banner tone="warning" title="Maintenance" badge="Soon">Restart at 03:00 UTC.</Banner>
<Accordion title="FAQ">
  <AccordionItem title="Safe?" open>Zero JS executed.</AccordionItem>
</Accordion>
<Quote author="Dominic" source="Notes">Keep APIs small.</Quote>
<Divider label="Details" tone="info" />
<ProsCons title="Tradeoffs">
  <Pro>Fast inline rendering</Pro>
  <Con>No custom hooks</Con>
</ProsCons>
<DefinitionList title="Glossary">
  <Def term="AST">Abstract syntax tree</Def>
</DefinitionList>
<TestResults title="Suite" duration="1.2s">
  <TestCase name="renders all tags" status="pass" duration="3ms" />
  <TestCase name="flags failure" status="fail" message="Mismatch" />
</TestResults>
<EnvVars title="Env">
  <Env name="PORT" value="3000" required />
  <Env name="TOKEN" value="secret-val" secret />
</EnvVars>
<Schema title="Request">
  <Field name="id" type="string" required />
</Schema>
<Changelog title="v1.0" version="1.0.0" date="2026-12-21">
  <Change type="added" scope="mdx">Added 20 components.</Change>
</Changelog>
<GitCommit hash="a1b2c3d" message="Add MDX components" author="Dominic" additions={120} deletions={4} />
<Gauge label="Pass rate" value={96} max={100} unit="%" tone="success" />
<Heatmap title="Activity" columns={["Mon", "Tue"]} unit="runs">
  <HeatRow label="CI" values={[3, 8]} />
</Heatmap>
<Roadmap title="Rollout">
  <Milestone title="Ship" status="done" date="Dec 21" progress={100}>Completed.</Milestone>
</Roadmap>
`
    const block = parseMdxUiBlock(source)
    expect(block).not.toBeNull()
    expect(block?.nodes).toHaveLength(20)

    const html = renderToStaticMarkup(createElement(MdxUiBlockView, { block: block!, source }))
    expect(html).toContain('data-mdx-ui-block')
    expect(html).toContain('Command palette')
    expect(html).toContain('Runtime online')
    expect(html).toContain('MDX UI Docs')
    expect(html).toContain('Maintenance')
    expect(html).toContain('Zero JS executed.')
    expect(html).toContain('Keep APIs small.')
    expect(html).toContain('Tradeoffs')
    expect(html).toContain('Abstract syntax tree')
    expect(html).toContain('renders all tags')
    expect(html).toContain('PORT')
    expect(html).not.toContain('secret-val')
    expect(html).toContain('a1b2c3d')
    expect(html).toContain('Pass rate')
    expect(html).toContain('Activity')
    expect(html).toContain('Rollout')
  })

  it('renders inline backtick MDX and unlabeled MDX fences while keeping incomplete tag mentions and tsx fences as code', () => {
    const markdown = [
      'Press `<Kbd keys={["⌘", "K"]} />` and verify `<StatusDot status="online" label="Healthy" />`.',
      '',
      'Incomplete tag mention `<Callout>` stays code.',
      '',
      '`<Badge label="Standalone" tone="success" />`',
      '',
      '```',
      '<GitCommit hash="deadbee" message="Unlabeled fence" author="Dominic" />',
      '```',
      '',
      '```tsx',
      '<Badge label="Literal tsx" tone="neutral" />',
      '```',
    ].join('\n')

    const html = renderToStaticMarkup(createElement(MessageResponseImpl, { children: markdown }))
    expect(html).toContain('data-mdx-ui-inline')
    expect(html).toContain('⌘')
    expect(html).toContain('Healthy')
    expect(html).toContain('Standalone')
    expect(html).toContain('Unlabeled fence')
    expect(html).toContain('deadbee')
    // Incomplete mention and tsx fence remain literal code, not rendered as MDX UI
    expect(html).toContain('&lt;Callout&gt;')
    expect(html).toContain('Literal tsx')
  })

  it('renders all 30 additional declarative MDX components including inline backtick primitives', () => {
    const source = `
<Pill label="Region" value="eu-west-1" tone="info" />
<CopyText label="Token" value="dovo_live_secret" masked />
<Timestamp label="Deployed" value="2026-12-21 11:30" timezone="UTC" relative="2m ago" />
<Breadcrumb><Crumb label="Workspace" /><Crumb label="Settings" /></Breadcrumb>
<ColorSwatch hex="#3B82F6" name="Accent" token="--accent-primary" contrast="4.6:1" />
<Pipeline title="CI" status="pass" duration="4m"><Stage name="Build" status="pass" duration="1m" /></Pipeline>
<ServiceStatus title="Services"><Service name="API" status="operational" latency="24ms" /></ServiceStatus>
<AlertRule name="High 5xx" severity="high" condition="rate(http_5xx[5m]) > 0.02" threshold="2%" window="5m" status="active" />
<DependencyList title="Packages"><Dep name="react" version="19.3.1" status="ok" /></DependencyList>
<PermissionMatrix title="RBAC" columns={["Read", "Write"]}><PermRow role="Owner" permissions={["yes", "yes"]} /></PermissionMatrix>
<Benchmark title="Decode" unit="ms"><BenchRow name="v2" value={14} baseline={42} tone="success" /></Benchmark>
<Trace title="POST /tasks" totalMs={120}><Span name="auth" start={0} duration={12} service="api" /></Trace>
<SqlQuery title="Active threads" dialect="postgres" duration="4ms" rows={18}>SELECT id FROM threads LIMIT 20;</SqlQuery>
<Vulnerability id="CVE-2026-1234" title="Path traversal" severity="high" cvss={8.1} package="tar" fixedIn="7.5.2">Upgrade.</Vulnerability>
<Migration title="20261221_mdx"><MigStep order="01" title="Add index" status="applied">Done.</MigStep></Migration>
<StatRow title="Today"><StatItem label="Runs" value="142" delta="+12%" tone="success" /></StatRow>
<StackedBar title="Bundle" unit="KB"><Segment label="Core" value={120} tone="info" /><Segment label="UI" value={80} tone="success" /></StackedBar>
<Funnel title="Pairing"><FunnelStep label="Opened" value={1000} /><FunnelStep label="Paired" value={840} tone="success" /></Funnel>
<Scorecard title="Readiness" grade="A"><ScoreRow label="Tests" score={98} max={100} tone="success" /></Scorecard>
<Matrix title="Risk" rows={["High"]} cols={["Near"]}><MatrixCell row={0} col={0} label="Auth" tone="danger" /></Matrix>
<Kanban title="Sprint"><KanbanColumn title="Doing"><KanbanCard title="Ship MDX" tag="ui" /></KanbanColumn></Kanban>
<DecisionRecord id="ADR-14" title="Zero-JS MDX" status="accepted" context="Safety" decision="Static AST" />
<ReleaseNotes version="v0.10.0" channel="nightly"><ReleaseItem kind="feature" title="30 components" pr="#58" /></ReleaseNotes>
<IssueCard key="DOVO-42" title="Keep PiP sticky" state="in-progress" assignee="dominic" labels={["pip"]} />
<PullRequest number="58" title="Add 30 MDX components" state="open" author="DominicVonk" additions={900} deletions={20} />
<EmptyState title="No alerts" description="All healthy." badge="Clear" tone="success" />
<FeatureGrid title="Highlights" cols={2}><Feature title="Zero JS" badge="Safe" tone="success">Safe AST.</Feature></FeatureGrid>
<PricingTable title="Plans"><Plan name="Local" price="$0" period="mo" highlighted features={["Self-hosted"]} /></PricingTable>
<ApiParamList title="POST /artifacts"><Param name="title" type="string" in="body" required>Title</Param></ApiParamList>
<KeyboardShortcuts title="Nav"><Shortcut keys={["⌘", "K"]} action="Palette" scope="Global" /></KeyboardShortcuts>
`
    const block = parseMdxUiBlock(source)
    expect(block).not.toBeNull()
    expect(block?.nodes).toHaveLength(30)

    const html = renderToStaticMarkup(createElement(MdxUiBlockView, { block: block!, source }))
    expect(html).toContain('eu-west-1')
    expect(html).not.toContain('dovo_live_secret')
    expect(html).toContain('#3B82F6')
    expect(html).toContain('High 5xx')
    expect(html).toContain('CVE-2026-1234')
    expect(html).toContain('SELECT id FROM threads LIMIT 20;')
    expect(html).toContain('ADR-14')
    expect(html).toContain('DOVO-42')
    expect(html).toContain('#58')
    expect(html).toContain('No alerts')

    const inlineHtml = renderToStaticMarkup(
      createElement(MessageResponseImpl, {
        children:
          'Region `<Pill label="Region" value="eu-west-1" tone="info" />` swatch `<ColorSwatch hex="#3B82F6" name="Accent" />`.',
      }),
    )
    expect(inlineHtml).toContain('data-mdx-ui-inline')
    expect(inlineHtml).toContain('eu-west-1')
    expect(inlineHtml).toContain('#3B82F6')
  })

  it('renders live <Slot> swaps, $signal: prop bindings, and <SignalAction> with older-runtime fallback', () => {
    const source = `
<Slot name="deploy-card" fallback="Waiting for deploy" />
<Metric label="Latency" value="$signal:perf/p95|pending" tone="success" />
<SignalAction signal="deploy-card" event="retry" label="Retry deploy" tone="warning" />
`
    const block = parseMdxUiBlock(source)!
    const signals = new Map([
      [
        'deploy-card',
        {
          taskId: 'task-1',
          key: 'deploy-card',
          revision: 1,
          updatedAt: '2026-12-21T12:00:00.000Z',
          source: 'agent' as const,
          mdx: '<Badge label="Live Ready" tone="success" />',
        },
      ],
      [
        'perf',
        {
          taskId: 'task-1',
          key: 'perf',
          revision: 1,
          updatedAt: '2026-12-21T12:00:00.000Z',
          source: 'mcp-event' as const,
          value: { p95: '14ms' },
        },
      ],
    ])

    const liveHtml = renderToStaticMarkup(
      createElement(MdxUiBlockView, {
        block,
        source,
        mdxSignals: { signals, supported: true },
      }),
    )
    expect(liveHtml).toContain('Live Ready')
    expect(liveHtml).not.toContain('Waiting for deploy')
    expect(liveHtml).toContain('14ms')
    expect(liveHtml).toContain('Retry deploy')

    const fallbackHtml = renderToStaticMarkup(
      createElement(MdxUiBlockView, {
        block,
        source,
        mdxSignals: { signals: new Map(), supported: false },
      }),
    )
    expect(fallbackHtml).toContain('Waiting for deploy')
    expect(fallbackHtml).toContain('pending')
    expect(fallbackHtml).toContain('disabled=""')
  })

  it('renders all 11 ideation and feasibility MDX components cleanly', () => {
    const source = `
<IdeaCard title="Inline layout sketch" summary="Let agents draw low-fi layouts right in chat" stage="recommended" impact="high" effort="s" confidence="high" audience="Product devs" nextStep="Ship protocol + web + mobile">
  Helps readers react to concrete structure.
</IdeaCard>
<Feasibility title="Visual sketch" verdict="feasible" effort="s" summary="Zero external dependencies">
  <FeasibilityItem dimension="Parser" verdict="feasible" effort="s" detail="Static AST tags" />
  <FeasibilityItem dimension="Mobile" verdict="conditional" effort="s" detail="Single-column stack" mitigation="Collapse sidebar under main" />
</Feasibility>
<ScopeFence title="v1 boundaries" inScope={["11 ideation tags"]} outOfScope={["Drag-and-drop editor"]} later={["Export to Figma"]} />
<AssumptionList title="Assumptions">
  <Assumption statement="Readers prefer visual wireframes over ASCII boxes" status="unvalidated" risk="medium" test="Try on 3 design threads" owner="Dominic" />
</AssumptionList>
<Hypothesis title="Faster alignment" status="proposed" belief="Walls of text hide trade-offs" change="Use TradeoffMatrix and ScopeFence" outcome="Decisions resolve in one turn" metric="Turns to approval" confidence="high" effort="s" killCriteria="Unused after 2 weeks" />
<OpenQuestions title="Open decisions">
  <Question question="Default wireframe device?" blocking owner="Dominic" defaultOption="desktop" options={["desktop", "mobile"]}>
    Desktop fits wide panes best.
  </Question>
</OpenQuestions>
<TradeoffMatrix title="Layout syntax" options={["Declarative tags", "ASCII art"]} recommended="Declarative tags">
  <TradeoffRow criterion="Mobile readability" weight="High" values={["Responsive", "Wraps badly"]} winner="Declarative tags" />
</TradeoffMatrix>
<UserJourney title="Feature pitch" persona="Lead dev">
  <JourneyStage stage="Read proposal" touchpoint="Chat" pain="Too much prose" opportunity="Scan IdeaCard + ScopeFence" outcome="Approves v1 scope" tone="success" />
</UserJourney>
<PriorityMap title="Backlog">
  <PriorityItem title="Wireframe block" quadrant="quick-wins" tag="MDX" recommended />
  <PriorityItem title="Collaborative whiteboard" quadrant="big-bets" />
</PriorityMap>
<ConceptShift title="Before & After">
  <ShiftItem area="Options" before="Long bullet lists" after="Highlighted TradeoffMatrix" impact="Instant decision" />
</ConceptShift>
<Wireframe title="Split review" device="desktop" caption="Proposed review layout">
  <WireRegion label="Header" area="header" items={["Branch", "Status"]} />
  <WireRegion label="Files" area="sidebar" items={["app.tsx"]} />
  <WireRegion label="Canvas" area="main" tone="info" note="Main preview" />
  <WireRegion label="Footer" area="footer" items={["Approve"]} />
</Wireframe>
`
    const block = parseMdxUiBlock(source)
    expect(block).not.toBeNull()
    expect(block?.nodes).toHaveLength(11)

    const html = renderToStaticMarkup(createElement(MdxUiBlockView, { block: block!, source }))
    expect(html).toContain('Inline layout sketch')
    expect(html).toContain('Collapse sidebar under main')
    expect(html).toContain('11 ideation tags')
    expect(html).toContain('Drag-and-drop editor')
    expect(html).toContain('Export to Figma')
    expect(html).toContain('Try on 3 design threads')
    expect(html).toContain('Turns to approval')
    expect(html).toContain('Blocking')
    expect(html).toContain('Recommended: Declarative tags')
    expect(html).toContain('Approves v1 scope')
    expect(html).toContain('Quick wins')
    expect(html).toContain('Instant decision')
    expect(html).toContain('Proposed review layout')
  })

  it('renders all 15 extended ideation and delivery-feasibility MDX components cleanly', () => {
    const source = `
<ProblemFrame title="Slow thread ideation" who="Lead devs" problem="Design tradeoffs get buried in prose" rootCause="No compact visual blocks" costOfInaction="Extra back-and-forth turns" evidence="4 threads took 6+ replies" urgency="high">
  Start with high-signal blocks.
</ProblemFrame>
<Persona name="Dominic" role="Full-stack lead" goal="Decide scope in one pass" pain="Reading walls of text" context="Desktop + iOS" quote="Show me the diff and the blast radius." needs={["Fast scan", "Clear rollback"]} tone="info" />
<Scenario title="Offline reconnect" actor="Mobile user" given="Draft message typed" when="Phone regains signal" then="Draft survives and sends once" edgeCase="Token expired mid-send" outcome="No lost draft" tone="success" />
<DecisionTree title="Storage choice" root="Need cross-device sync?">
  <Branch condition="Yes, multi-device" outcome="Server-backed SQLite" action="Sync via snapshot" recommended tone="success" />
  <Branch condition="Local only" outcome="AsyncStorage" tone="neutral" />
</DecisionTree>
<NonGoals title="Explicit non-goals">
  <NonGoal item="Visual drag-and-drop editor" reason="High UI maintenance" revisitWhen="Users edit diagrams weekly" />
</NonGoals>
<RiskRegister title="Delivery risks">
  <RiskItem risk="Mobile text overflow" likelihood="medium" impact="high" mitigation="Stack multi-column cards" fallback="Scrollable table" owner="UI" />
</RiskRegister>
<TracerBullet title="End-to-end ProblemFrame" goal="Prove parser through UI" effort="s" proves="AST to desktop/mobile render" layers={["protocol", "studio-ui", "mobile"]} cuts={["Animations"]} demo="Render in live thread" exitCriteria="All unit tests green" />
<SlicePlan title="Delivery slices">
  <SliceItem slice="S1" title="Protocol + Web" value="Desktop preview works" effort="s" verification="vp test" status="now" />
  <SliceItem slice="S2" title="Mobile + Artifacts" value="Full parity" effort="m" status="next" />
</SlicePlan>
<SystemFlow title="MDX pipeline">
  <FlowHop from="Agent" to="Protocol" label="Parse tags" protocol="AST" data="MdxUiBlock" tone="info" />
  <FlowHop from="Protocol" to="Renderer" label="Paint cards" tone="success" />
</SystemFlow>
<BlastRadius title="Change impact" risk="low" rollback="Revert MDX commits">
  <AffectedSurface surface="Desktop chat" change="15 new renderers" impact="low" compat="Additive" />
</BlastRadius>
<DependencyMap title="Dependencies">
  <DepLink item="protocol build" kind="requires" status="ready" owner="Core" note="Exports new node kinds" />
  <DepLink item="i18n copy keys" kind="blocks" status="pending" owner="Mobile" />
</DependencyMap>
<SuccessCriteria title="Success metrics">
  <Criterion metric="Render errors" baseline="0" target="0" method="SSR tests" mustHave />
</SuccessCriteria>
<RolloutPlan title="Ship plan" flag="mdx-ideation-v2" rollback="Disable flag">
  <RolloutPhase phase="Internal" audience="Team threads" gate="Zero layout bugs" duration="2d" status="active" />
</RolloutPlan>
<EffortBreakdown title="Estimate" total="1 day" confidence="high">
  <EffortTask area="Protocol + Web" size="s" estimate="3h" owner="Agent" note="Strict AST + Tailwind" />
</EffortBreakdown>
<StateFlow title="Proposal lifecycle" initial="draft">
  <StateNode state="draft" description="Exploring options" transitions={["review", "dropped"]} tone="info" />
  <StateNode state="approved" description="Ready to build" terminal tone="success" />
</StateFlow>
`
    const block = parseMdxUiBlock(source)
    expect(block).not.toBeNull()
    expect(block?.nodes).toHaveLength(15)

    const html = renderToStaticMarkup(createElement(MdxUiBlockView, { block: block!, source }))
    expect(html).toContain('Slow thread ideation')
    expect(html).toContain('Show me the diff and the blast radius.')
    expect(html).toContain('Offline reconnect')
    expect(html).toContain('Server-backed SQLite')
    expect(html).toContain('Visual drag-and-drop editor')
    expect(html).toContain('Mobile text overflow')
    expect(html).toContain('End-to-end ProblemFrame')
    expect(html).toContain('Desktop preview works')
    expect(html).toContain('MdxUiBlock')
    expect(html).toContain('Revert MDX commits')
    expect(html).toContain('protocol build')
    expect(html).toContain('Must-have')
    expect(html).toContain('mdx-ideation-v2')
    expect(html).toContain('High confidence')
    expect(html).toContain('Proposal lifecycle')
  })

  it('renders all 43 dynamic interactive MDX components cleanly', () => {
    const source = `
<Poll question="Which cache layer?" signal="vote" event="cast">
  <PollOption label="SQLite WAL" votes={4} note="Local-first" />
  <PollOption label="Redis" votes={2} />
</Poll>
<Ranker title="Top priorities" items={["Reliability", "Speed", "DX"]} />
<OptionPicker title="Sync mode" options={["Push", "Poll"]} descriptions={["Instant", "Simple"]} selected="Push" />
<ProsConsVoter title="SQLite vs Postgres" pros={["Zero setup"]} cons={["Single writer"]} />
<ConfidenceSlider label="Launch readiness" value={75} />
<ImpactEstimator title="RICE score" reach={1200} impact={2} confidence={80} effort={3} />
<ScopeToggle title="v1 scope" items={["Parser", "Web UI"]} defaultIncluded={["Parser"]} />
<EffortSizer title="Sprint sizing" tasks={["Protocol", "Desktop"]} sizes={["s", "m"]} />
<RiskSlider label="Error rate ceiling" min={0} max={10} value={2} step={0.5} unit="%" safeMax={2} warnMax={5} />
<BudgetAllocator title="Engineering split" total={100} unit="%" categories={["Core", "UI"]} values={[60, 40]} />
<WhatIf title="Cache hit rate" label="Hit rate" baseValue={60} min={0} max={100} step={5} unit="%" multiplier={2.5} resultLabel="Saved queries/s" resultUnit="qps" />
<CostCalculator title="Seat pricing" unitLabel="seats" unitPrice={15} quantity={12} min={1} max={100} currency="$" period="mo" fixedCost={20} />
<LatencyBudget title="API budget" budgetMs={200}><BudgetStage name="Auth" ms={25} tone="info" /></LatencyBudget>
<CapacityPlanner title="Worker pool" rps={800} perNodeRps={300} nodes={4} maxNodes={16} unit="req/s" />
<RolloutDial title="Canary rollout" percent={10} totalUsers={25000} flag="dynamic-mdx" />
<ABTestCalc title="Onboarding flow" metric="Activation" controlRate={18} variantRate={22} visitors={4000} />
<SLACalculator title="Availability target" target={99.9} />
<UnitConverter title="Payload size" value={512} fromUnit="KB"><ConvertOption label="Megabytes" factor={0.001} unit="MB" /></UnitConverter>
<FilterableList title="Endpoints"><FilterItem label="GET /tasks" tag="read" detail="List threads" tone="info" /></FilterableList>
<SortableTable title="Benchmarks" columns={["Engine", "ms"]} searchable><TableRow cells={["V8", "12"]} /></SortableTable>
<SearchableGlossary title="Terms"><GlossaryEntry term="AST" definition="Abstract syntax tree" tag="compiler" /></SearchableGlossary>
<ExpandableJson title="Signal payload">
{"ok": true, "revision": 3}
</ExpandableJson>
<DiffToggle title="Config change" before="timeout=5s" after="timeout=15s" />
<VariantSwitch title="Target platform"><Variant label="Desktop" badge="React">Desktop layout</Variant></VariantSwitch>
<InspectDrawer title="Components"><InspectItem label="Parser" badge="AST" tone="info">Zero-JS allowlist</InspectItem></InspectDrawer>
<ComparisonSlider title="Density" leftLabel="Compact" rightLabel="Spacious" leftText="More rows" rightText="More space" initial={40} />
<InteractiveChecklist title="Release checklist"><CheckTask label="Build protocol" checked /></InteractiveChecklist>
<GuidedTour title="Quick tour"><TourStop title="Parse" badge="Step 1">Strict allowlist</TourStop></GuidedTour>
<DecisionWizard title="Need a flag?"><WizardStep prompt="New endpoint?" yesResult="Gate with capability flag" noResult="Ship client-side" /></DecisionWizard>
<QuizCard question="Does inline MDX run JS?" options={["Yes", "No"]} answerIndex={1} explanation="Static AST only." />
<Spoiler label="Root cause details" revealLabel="Show root cause" hideLabel="Hide">Stale cache key.</Spoiler>
<Flashcard front="What is a tracer bullet?" back="Narrow vertical slice." badge="Concept" tone="info" />
<StateSimulator title="PR lifecycle" initial="draft"><SimState state="draft" description="WIP" next={["merged"]} /><SimState state="merged" next={[]} tone="success" /></StateSimulator>
<PlaybookRunner title="Hotfix runbook"><PlaybookStep title="Run tests" command="pnpm test" check="Exit 0" /></PlaybookRunner>
<LiveCounter label="Retries" value={3} step={1} min={0} max={10} unit="x" />
<Stopwatch label="Demo timer" />
<Countdown label="Canary bake" seconds={300} tone="warning" />
<LiveToggle label="Auto-resume" checked activeLabel="Enabled" inactiveLabel="Paused" description="Resume automatically" />
<LiveSelect label="Environment" options={["local", "staging", "prod"]} value="staging" />
<LiveRange label="Concurrency" min={1} max={16} step={1} value={4} unit="workers" />
<LiveFeed title="Recent events"><FeedEvent time="15:20" label="Build passed" detail="0 errors" tone="success" /></LiveFeed>
<ApprovalGate title="Ship v1.2" summary="All checks green" status="pending" />
<QuickForm title="Feedback" submitLabel="Send"><FormField name="owner" label="Owner" kind="text" placeholder="Dominic" /></QuickForm>
`
    const block = parseMdxUiBlock(source)
    expect(block).not.toBeNull()
    expect(block?.nodes).toHaveLength(43)

    const html = renderToStaticMarkup(createElement(MdxUiBlockView, { block: block!, source }))
    expect(html).toContain('aria-label="Filter items…"')
    expect(html).toContain('aria-label="Filter table rows"')
    expect(html).toContain('aria-label="Search terms…"')
    expect(html).toContain('Which cache layer?')
    expect(html).toContain('Launch readiness')
    expect(html).toContain('Seat pricing')
    expect(html).toContain('Canary rollout')
    expect(html).toContain('Availability target')
    expect(html).toContain('Signal payload')
    expect(html).toContain('Release checklist')
    expect(html).toContain('What is a tracer bullet?')
    expect(html).toContain('PR lifecycle')
    expect(html).toContain('Auto-resume')
    expect(html).toContain('Ship v1.2')
    expect(html).toContain('>Pending<')
    expect(html).toMatch(/aria-pressed="true"[^>]*>To do</)
    expect(html).toContain('Feedback')
  })

  it('renders a multi-line TradeoffMatrix opening tag through MessageResponseImpl instead of falling back to blockquote/raw text', () => {
    const markdown = [
      '<TradeoffMatrix',
      '  options={["1. NemoChonk layer-major groups", "2. CPU-staged pread check", "3. M5 A8 prefill (NemoChonk)", "4. Cross-machine helper"]}',
      '  recommended="1. NemoChonk layer-major groups"',
      '>',
      '  <Row label="Where it helps" values={["Single Mac, streamed NemoChonk 16K–128K", "Single Mac, ExpertStore & safetensors LatentExpertStore", "Single M5+ Mac, NemoChonk prefill", "2+ Macs or Mac + NVIDIA PC"]} />',
      '  <Row label="Expected gain" values={["Up to 2–4× less prefill SSD traffic", "Eliminates GPU stall during overlapped I/O (verify)", "~15% on M5 (per oMLX #6917)", "1.5–3× prefill with fast helper"]} />',
      '</TradeoffMatrix>',
    ].join('\n')

    const html = renderToStaticMarkup(createElement(MessageResponseImpl, null, markdown))
    expect(html).toContain('data-mdx-ui-block="true"')
    expect(html).toContain('1. NemoChonk layer-major groups ★')
    expect(html).toContain('Where it helps')
    expect(html).toContain('Up to 2–4× less prefill SSD traffic')
    expect(html).not.toContain('&lt;TradeoffMatrix')
    expect(html).not.toContain('<blockquote')
    expect(html).not.toContain('Show MDX source')
    expect(html).not.toContain('>MDX<')
  })

  it('renders Markdown and deeply nested components inside MDX blocks without an MDX label', () => {
    const markdown = [
      '```mdx',
      '### Status overview',
      '',
      '<Card title="Release">',
      'Verify **`sync.ts`** (`Array<string>`) and <https://dovo.dev/docs>:',
      '',
      '<KeyValue>',
      '  <Item label="Health"><StatusDot status="online" label="Healthy" /></Item>',
      '  <Item label="Docs">Read **guide**</Item>',
      '</KeyValue>',
      '',
      '<Checklist title="Checks">',
      '  <CheckItem status="pass" label="Run **tests**">',
      '    Passed on `32/32` packages <Badge label="Green" tone="success" />',
      '  </CheckItem>',
      '</Checklist>',
      '',
      '<Table headers={["Check", "Result"]}>',
      '  <TableRow cells={["**Typecheck**", "`32/32`"]} />',
      '</Table>',
      '</Card>',
      '```',
    ].join('\n')

    const html = renderToStaticMarkup(createElement(MessageResponseImpl, null, markdown))
    expect(html).toContain('data-mdx-ui-block="true"')
    expect(html).toContain('Status overview')
    expect(html).toContain('Healthy')
    expect(html).toContain('sync.ts')
    expect(html).toContain('Array&lt;string&gt;')
    expect(html).toContain('https://dovo.dev/docs')
    expect(html).toContain('Green')
    expect(html).toContain('32/32')
    // Bold markdown inside MDX components renders as strong/semibold markup rather than literal asterisks
    expect(html).not.toContain('**guide**')
    expect(html).not.toContain('**Typecheck**')
    // No MDX label or source toggle above the component
    expect(html).not.toContain('Show MDX source')
    expect(html).not.toContain('>MDX<')
  })

  it('adds horizontal scroll wrappers and readable column width tiers to multi-column MDX tables', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const css = readFileSync(
      resolve(import.meta.dirname, '../../../../web-ui/src/markdown.css'),
      'utf8',
    )
    expect(css).toContain('[data-mdx-ui-block] [data-mdx-table-scroll]')
    expect(css).toContain('overflow-x: auto;')
    expect(css).toContain('overflow-wrap: break-word;')
    expect(css).toContain("[data-mdx-col='prose']")

    const source = `
<Card title="Audit">
  <Table columns={["#", "Sev", "Location", "Bug"]}>
    <TableRow cells={["1", "High", "[server-uploads.ts:46](file:///a)", "ServerUploadStore falls back to process.cwd() when DOVO_DATA_ROOT is unset."]} />
  </Table>
</Card>
`
    const block = parseMdxUiBlock(source)
    expect(block).not.toBeNull()
    const html = renderToStaticMarkup(createElement(MdxUiBlockView, { block: block!, source }))
    expect(html).toContain('data-mdx-table-scroll="true"')
    expect(html).toContain('overscroll-x-contain')
    expect(html).toContain('data-mdx-col="short"')
    expect(html).toContain('data-mdx-col="wide"')
    expect(html).toContain('data-mdx-col="prose"')
  })
})
