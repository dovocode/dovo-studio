import { describe, expect, it } from 'vite-plus/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseMdxUiBlock } from '@dovo/protocol'
import { MdxUiBlockView } from './mdx-ui-blocks'
import MessageResponseImpl from './message-response-impl'

describe('MdxUiBlockView and backtick MDX rendering', () => {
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
})
