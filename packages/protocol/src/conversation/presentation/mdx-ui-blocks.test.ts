import { describe, expect, it } from 'vite-plus/test'
import { isMdxUiBlockLanguage, parseMdxUiBlock, splitMdxUiMarkdown } from './mdx-ui-blocks.js'

describe('mdx-ui-blocks', () => {
  it('recognizes mdx UI fence languages', () => {
    expect(isMdxUiBlockLanguage('mdx')).toBe(true)
    expect(isMdxUiBlockLanguage('MDX-UI')).toBe(true)
    expect(isMdxUiBlockLanguage('dovo-ui')).toBe(true)
    expect(isMdxUiBlockLanguage('tsx')).toBe(false)
    expect(isMdxUiBlockLanguage('')).toBe(false)
  })

  it('parses declarative Dovo UI components with nested layouts and static literals', () => {
    const source = `
{/* Release health summary */}
<Grid cols={3}>
  <Metric label="Pass rate" value="99.2%" delta="+1.4%" tone="success" />
  <Metric label="P95 latency" value="142 ms" caption="Last 24h" />
  <Progress label="Rollout" value={75} max={100} tone="info" />
</Grid>
<Tabs>
  <Tab label="Summary" badge="2">
    <Callout variant="warning" title="Pending check">
      Verify the **staging** rollout before promoting.
    </Callout>
  </Tab>
  <Tab label="Breakdown">
    <BarChart title="Latency by stage" unit="ms">
      <Bar label="Compile" value={42} tone="info" />
      <Bar label="Verify" value={100} tone="success" />
    </BarChart>
  </Tab>
</Tabs>
<Steps>
  <Step title="Build" status="done">Compiled cleanly.</Step>
  <Step title="Deploy" status="active">Rolling out to canary.</Step>
</Steps>
<KeyValue>
  <Item label="Branch" value="main" />
  <Item label="Commit">abc1234</Item>
</KeyValue>
<Details summary="More details" open>
  <Card title="Docs" href="https://dovo.dev/docs" badge="Guide">
    Read the rollout guide.
  </Card>
</Details>
`
    const parsed = parseMdxUiBlock(source)
    expect(parsed).not.toBeNull()
    expect(parsed?.nodes).toHaveLength(5)
    expect(parsed?.nodes[0]).toMatchObject({ kind: 'grid', cols: 3 })
    expect(parsed?.nodes[1]).toMatchObject({
      kind: 'tabs',
      tabs: [{ label: 'Summary', badge: '2' }, { label: 'Breakdown' }],
    })
    expect(parsed?.nodes[2]).toMatchObject({ kind: 'steps' })
    expect(parsed?.nodes[3]).toMatchObject({
      kind: 'key-value',
      items: [
        { label: 'Branch', value: 'main' },
        { label: 'Commit', value: 'abc1234' },
      ],
    })
    expect(parsed?.nodes[4]).toMatchObject({ kind: 'details', summary: 'More details', open: true })
  })

  it('rejects JS expressions, event handlers, scripts, imports, unknown tags, and unsafe URLs', () => {
    expect(parseMdxUiBlock('import Chart from "./chart"\n<Card title="Hi" />')).toBeNull()
    expect(parseMdxUiBlock('<Callout onClick={() => alert(1)}>Oops</Callout>')).toBeNull()
    expect(parseMdxUiBlock('<Metric label="X" value={window.location.href} />')).toBeNull()
    expect(parseMdxUiBlock('<Callout><script>alert(1)</script></Callout>')).toBeNull()
    expect(parseMdxUiBlock('<Card title="Bad" href="javascript:alert(1)">Link</Card>')).toBeNull()
    expect(parseMdxUiBlock('<CustomWidget foo="bar" />')).toBeNull()
    expect(parseMdxUiBlock('<Card style="color:red">Styled</Card>')).toBeNull()
    expect(parseMdxUiBlock('<Callout title="Unclosed">Missing end')).toBeNull()
  })

  it('splits top-level allowlisted tags in Markdown while ignoring code fences and incomplete streaming tags', () => {
    const markdown = [
      'Here is the summary:',
      '',
      '<Callout variant="success" title="All green">',
      'Every check passed.',
      '</Callout>',
      '',
      '```tsx',
      '<Callout variant="info">Inside code fence</Callout>',
      '```',
      '',
      '<Metric label="Tests" value="233" tone="success" />',
      '',
      '<Callout variant="info" title="Streaming">',
      'Still arriving...',
    ].join('\n')

    const segments = splitMdxUiMarkdown(markdown)
    const uiSegments = segments.filter((segment) => segment.kind === 'mdx-ui')
    expect(uiSegments).toHaveLength(2)
    expect(uiSegments[0]?.block.nodes[0]).toMatchObject({
      kind: 'callout',
      variant: 'success',
      title: 'All green',
    })
    expect(uiSegments[1]?.block.nodes[0]).toMatchObject({
      kind: 'metric',
      label: 'Tests',
      value: '233',
    })

    // Code fence content and incomplete streaming tag remain literal markdown
    const mdText = segments
      .filter((segment) => segment.kind === 'markdown')
      .map((segment) => segment.text)
      .join('\n')
    expect(mdText).toContain('Inside code fence')
    expect(mdText).toContain('Still arriving...')
  })

  it('parses Mermaid, Diff, CodeBlock, Terminal, Timeline, FileTree, Compare, and Table components', () => {
    const source = `
<Mermaid title="Auth flow" caption="Token exchange">
flowchart LR
  Client --> Runtime
  Runtime --> DB
</Mermaid>
<Diff title="src/auth.ts" lang="ts">
@@ -10,3 +10,3 @@
 const ok = check()
-return false
+return ok && verify<User>()
</Diff>
<Diff title="inline.ts" before="const a = 1\nconst b = 2" after="const a = 1\nconst b = 3" />
<CodeBlock title="src/main.ts" lang="ts" showLineNumbers>
export async function load(): Promise<string> {
  return "ok"
}
</CodeBlock>
<Terminal title="Tests" command="pnpm test" exitCode={0}>
✓ 42 passed
</Terminal>
<Timeline title="Rollout">
  <Event time="02:10" title="Built" status="done">Compiled packages.</Event>
  <Event time="02:12" title="Verified" status="active">Running smoke checks.</Event>
</Timeline>
<FileTree title="packages/runtime">
  <Folder name="src" open>
    <File name="artifact-mdx.ts" badge="added" tone="success" />
    <File name="artifacts.ts" badge="modified" tone="warning" />
  </Folder>
</FileTree>
<Compare title="Renderers">
  <Option title="Sandboxed MDX" badge="Recommended" tone="success">
    Full React state inside an isolated iframe.
  </Option>
  <Option title="Inline MDX-lite" badge="Fast" tone="info">
    Zero JS execution directly inside streaming chat.
  </Option>
</Compare>
<Table title="Benchmarks" headers="Case|Before|After">
  <TableRow values="Cold start|420 ms|180 ms" />
  <TableRow values="Rebuild|95 ms|40 ms" />
</Table>
`
    const parsed = parseMdxUiBlock(source)
    expect(parsed).not.toBeNull()
    expect(parsed?.nodes).toHaveLength(9)
    expect(parsed?.nodes[0]).toMatchObject({
      kind: 'mermaid',
      title: 'Auth flow',
      caption: 'Token exchange',
    })
    expect(parsed?.nodes[1]).toMatchObject({
      kind: 'diff',
      title: 'src/auth.ts',
      added: 1,
      removed: 1,
    })
    expect(parsed?.nodes[2]).toMatchObject({
      kind: 'diff',
      title: 'inline.ts',
      added: 1,
      removed: 1,
    })
    expect(parsed?.nodes[3]).toMatchObject({
      kind: 'code-block',
      title: 'src/main.ts',
      lang: 'ts',
      showLineNumbers: true,
    })
    expect(parsed?.nodes[4]).toMatchObject({
      kind: 'terminal',
      command: 'pnpm test',
      exitCode: 0,
    })
    expect(parsed?.nodes[5]).toMatchObject({ kind: 'timeline', title: 'Rollout' })
    expect(parsed?.nodes[6]).toMatchObject({ kind: 'file-tree', title: 'packages/runtime' })
    expect(parsed?.nodes[7]).toMatchObject({ kind: 'compare', title: 'Renderers' })
    expect(parsed?.nodes[8]).toMatchObject({
      kind: 'table',
      title: 'Benchmarks',
      headers: ['Case', 'Before', 'After'],
      rows: [
        ['Cold start', '420 ms', '180 ms'],
        ['Rebuild', '95 ms', '40 ms'],
      ],
    })
  })

  it('parses ReviewList, Finding, Checklist, Http, Log, Sparkline, DonutChart, Command, FileRef, and static array props', () => {
    const parsed = parseMdxUiBlock(`
<ReviewList title="PR Review">
  <Finding severity="high" title="Missing CSRF guard" file="src/routes.ts" line={42} rule="security/csrf" fix="Verify Origin header">
    State-changing POST lacks origin verification.
  </Finding>
</ReviewList>
<Checklist title="Release gates">
  <CheckItem status="pass" label="Typecheck" note="32/32 packages" />
  <CheckItem checked={false} label="iOS device check" />
</Checklist>
<Http method="POST" path="/api/artifacts/create" status={201} duration="38ms">
  <Request>{"title": "Report", "format": "mdx"}</Request>
  <Response>{"id": "art_1", "revision": 1}</Response>
</Http>
<Log title="Runtime">
  <LogLine level="warn" time="12:04:01" source="auth">Token nearing expiry</LogLine>
  12:04:02 [ERROR] worker: Failed to reconnect
</Log>
<Sparkline label="p95 latency" value="42ms" delta="-18%" values={[64, 58, 52, 49, 44, 42]} tone="success" />
<DonutChart title="Tests" centerValue="54" centerLabel="Total">
  <Slice label="Passed" value={52} tone="success" />
  <Slice label="Failed" value={2} tone="danger" />
</DonutChart>
<Command title="Run tests" cwd="packages/runtime">
  <Tab label="pnpm">pnpm test</Tab>
  <Tab label="vp">vp test run</Tab>
</Command>
<FileRef path="packages/runtime/src/artifacts/artifact-mdx.ts" line={10} endLine={24} label="compileMdxArtifact" />
<Table columns={["Metric", "Value"]}>
  <TableRow cells={["Latency", "42ms"]} />
</Table>
`)
    expect(parsed?.nodes).toHaveLength(9)
    expect(parsed?.nodes[0]).toMatchObject({
      kind: 'review-list',
      title: 'PR Review',
      findings: [
        {
          kind: 'finding',
          severity: 'high',
          title: 'Missing CSRF guard',
          file: 'src/routes.ts',
          line: 42,
          rule: 'security/csrf',
          fix: 'Verify Origin header',
        },
      ],
    })
    expect(parsed?.nodes[1]).toMatchObject({
      kind: 'checklist',
      items: [
        { label: 'Typecheck', status: 'pass', note: '32/32 packages' },
        { label: 'iOS device check', status: 'pending' },
      ],
    })
    expect(parsed?.nodes[2]).toMatchObject({
      kind: 'http',
      method: 'POST',
      path: '/api/artifacts/create',
      status: 201,
      duration: '38ms',
      request: '{"title": "Report", "format": "mdx"}',
      response: '{"id": "art_1", "revision": 1}',
    })
    expect(parsed?.nodes[3]).toMatchObject({
      kind: 'log',
      entries: [
        { level: 'warn', time: '12:04:01', source: 'auth', message: 'Token nearing expiry' },
        { level: 'error', time: '12:04:02', source: 'worker', message: 'Failed to reconnect' },
      ],
    })
    expect(parsed?.nodes[4]).toMatchObject({
      kind: 'sparkline',
      label: 'p95 latency',
      values: [64, 58, 52, 49, 44, 42],
    })
    expect(parsed?.nodes[5]).toMatchObject({
      kind: 'donut-chart',
      centerValue: '54',
      slices: [
        { label: 'Passed', value: 52, tone: 'success' },
        { label: 'Failed', value: 2, tone: 'danger' },
      ],
    })
    expect(parsed?.nodes[6]).toMatchObject({
      kind: 'command',
      cwd: 'packages/runtime',
      variants: [
        { label: 'pnpm', command: 'pnpm test' },
        { label: 'vp', command: 'vp test run' },
      ],
    })
    expect(parsed?.nodes[7]).toMatchObject({
      kind: 'file-ref',
      path: 'packages/runtime/src/artifacts/artifact-mdx.ts',
      line: 10,
      endLine: 24,
      label: 'compileMdxArtifact',
    })
    expect(parsed?.nodes[8]).toMatchObject({
      kind: 'table',
      headers: ['Metric', 'Value'],
      rows: [['Latency', '42ms']],
    })
  })

  it('parses all 20 extended declarative MDX components', () => {
    const parsed = parseMdxUiBlock(`
<Kbd keys={["⌘", "K"]} label="Command palette" />
<StatusDot status="online" label="Runtime connected" detail="12ms" pulse />
<TagList title="Labels">
  <Tag label="mdx" tone="info" />
  <Tag label="verified" tone="success" />
</TagList>
<Rating label="Confidence" value={4.5} max={5} caption="High" />
<Avatar name="Dominic" subtitle="Maintainer" status="online" size="md" src="https://example.com/avatar.png" />
<LinkCard title="MDX UI Docs" href="https://dovo.dev/docs/mdx-ui" description="Zero-JS declarative components." badge="Guide" domain="dovo.dev" />
<Banner tone="warning" title="Maintenance window" badge="Scheduled" href="https://status.dovo.dev">
  Brief restart expected at **03:00 UTC**.
</Banner>
<Accordion title="FAQ">
  <AccordionItem title="Does it execute JS?" open badge="Safe">
    No. Inline MDX is parsed into a strict AST.
  </AccordionItem>
  <AccordionItem title="Works on mobile?">
    Yes, native React Native renderers are included.
  </AccordionItem>
</Accordion>
<Quote author="Dominic" source="Design Notes" href="https://dovo.dev/notes" tone="info">
  Keep the public API small and strongly typed.
</Quote>
<Divider label="Architecture" tone="info" />
<ProsCons title="Inline MDX vs iframe">
  <Pro>Renders directly in streaming chat with zero iframe overhead.</Pro>
  <Con>No arbitrary React hooks or custom JavaScript.</Con>
</ProsCons>
<DefinitionList title="Glossary">
  <Def term="AST">Abstract syntax tree produced without executing JS.</Def>
  <Def term="SWR" description="Stale-while-revalidate background refresh." />
</DefinitionList>
<TestResults title="Suite summary" duration="1.4s">
  <TestCase name="parses 20 new tags" status="pass" duration="4ms" suite="protocol" />
  <TestCase name="blocks javascript URLs" status="fail" duration="2ms" message="Expected null" />
  <TestCase name="ios simulator smoke" status="skip" />
</TestResults>
<EnvVars title="Runtime environment">
  <Env name="DOVO_PORT" value="3100" required description="HTTP listener port" />
  <Env name="DOVO_TOKEN" value="super-secret" secret />
</EnvVars>
<Schema title="CreateArtifactInput">
  <Field name="title" type="string" required description="Artifact title" />
  <Field name="format" type="'mdx' | 'html'" defaultValue="mdx" />
</Schema>
<Changelog title="v0.9.0" version="0.9.0" date="2026-12-21">
  <Change type="added" scope="mdx">Added 20 declarative UI components.</Change>
  <Change type="fixed" scope="pip">Kept Teams browser PiP visible across switches.</Change>
  <Change type="removed">Removed computer history.</Change>
</Changelog>
<GitCommit hash="a1b2c3d4e5" message="Add 20 MDX UI components" author="Dominic" date="2m ago" branch="main" files={7} additions={420} deletions={12} />
<Gauge label="CPU headroom" value={78} max={100} unit="%" tone="success" caption="Healthy" />
<Heatmap title="Activity" columns={["Mon", "Tue", "Wed"]} unit="runs">
  <HeatRow label="CI" values={[2, 5, 9]} />
  <HeatRow label="Deploys" values={[1, 0, 3]} />
</Heatmap>
<Roadmap title="Q1 Rollout">
  <Milestone title="Parser & AST" status="done" date="Dec 18" progress={100}>All 49 tags validated.</Milestone>
  <Milestone title="Renderers" status="in-progress" date="Dec 21" progress={80}>Desktop, web, and mobile.</Milestone>
  <Milestone title="Templates" status="planned" date="Jan 10">Preset blocks.</Milestone>
</Roadmap>
`)
    expect(parsed).not.toBeNull()
    expect(parsed?.nodes).toHaveLength(20)
    expect(parsed?.nodes.map((node) => node.kind)).toEqual([
      'kbd',
      'status-dot',
      'tag-list',
      'rating',
      'avatar',
      'link-card',
      'banner',
      'accordion',
      'quote',
      'divider',
      'pros-cons',
      'definition-list',
      'test-results',
      'env-vars',
      'schema',
      'changelog',
      'git-commit',
      'gauge',
      'heatmap',
      'roadmap',
    ])
    expect(parsed?.nodes[0]).toMatchObject({
      kind: 'kbd',
      keys: ['⌘', 'K'],
      label: 'Command palette',
    })
    expect(parsed?.nodes[1]).toMatchObject({ kind: 'status-dot', status: 'online', pulse: true })
    expect(parsed?.nodes[12]).toMatchObject({
      kind: 'test-results',
      passed: 1,
      failed: 1,
      skipped: 1,
    })
    expect(parsed?.nodes[16]).toMatchObject({
      kind: 'git-commit',
      hash: 'a1b2c3d4e5',
      files: 7,
      additions: 420,
      deletions: 12,
    })
    expect(parsed?.nodes[18]).toMatchObject({
      kind: 'heatmap',
      columns: ['Mon', 'Tue', 'Wed'],
      rows: [
        { label: 'CI', values: [2, 5, 9] },
        { label: 'Deploys', values: [1, 0, 3] },
      ],
    })
  })

  it('rejects unsafe URLs on newly added URL-bearing components', () => {
    expect(parseMdxUiBlock('<LinkCard title="Bad" href="javascript:alert(1)" />')).toBeNull()
    expect(parseMdxUiBlock('<Avatar name="Bad" src="javascript:alert(1)" />')).toBeNull()
    expect(parseMdxUiBlock('<Banner title="Bad" href="javascript:alert(1)">Hi</Banner>')).toBeNull()
    expect(
      parseMdxUiBlock('<Quote author="A" source="S" href="javascript:alert(1)">Hi</Quote>'),
    ).toBeNull()
  })

  it('extracts standalone backtick-wrapped MDX components while keeping incomplete mentions and explicit code fences literal', () => {
    const markdown = [
      'Standalone single-backtick self-closing:',
      '',
      '`<Badge label="Ready" tone="success" />`',
      '',
      'Standalone double-backtick:',
      '',
      '``<Kbd keys={["⌘", "K"]} />``',
      '',
      'Standalone multi-line backtick:',
      '',
      '`<Callout variant="info" title="Wrapped">',
      'Rendered from backticks.',
      '</Callout>`',
      '',
      'Incomplete tag mention stays markdown:',
      '',
      '`<Callout>`',
      '',
      'Explicit tsx fence stays code:',
      '',
      '```tsx',
      '<Badge label="Literal" tone="neutral" />',
      '```',
    ].join('\n')

    const segments = splitMdxUiMarkdown(markdown)
    const uiSegments = segments.filter((segment) => segment.kind === 'mdx-ui')
    expect(uiSegments).toHaveLength(3)
    expect(uiSegments[0]?.block.nodes[0]).toMatchObject({
      kind: 'badge',
      label: 'Ready',
      tone: 'success',
    })
    expect(uiSegments[1]?.block.nodes[0]).toMatchObject({
      kind: 'kbd',
      keys: ['⌘', 'K'],
    })
    expect(uiSegments[2]?.block.nodes[0]).toMatchObject({
      kind: 'callout',
      variant: 'info',
      title: 'Wrapped',
    })

    const mdText = segments
      .filter((segment) => segment.kind === 'markdown')
      .map((segment) => segment.text)
      .join('\n')
    expect(mdText).toContain('`<Callout>`')
    expect(mdText).toContain('```tsx')
    expect(mdText).toContain('<Badge label="Literal" tone="neutral" />')
  })

  it('parses all 30 additional declarative MDX components and rejects unsafe colors and URLs', () => {
    const parsed = parseMdxUiBlock(`
<Pill label="Region" value="eu-west-1" tone="info" />
<CopyText label="Token" value="dovo_live_secret" masked />
<Timestamp label="Deployed" value="2026-12-21 11:30" timezone="UTC" relative="2m ago" tone="success" />
<Breadcrumb>
  <Crumb label="Workspace" href="https://dovo.dev/workspace" />
  <Crumb label="Settings" />
</Breadcrumb>
<ColorSwatch hex="#3B82F6" name="Accent" token="--accent-primary" contrast="4.6:1" usage="Primary actions" />
<Pipeline title="CI" status="pass" duration="4m 12s">
  <Stage name="Build" status="pass" duration="1m" />
  <Stage name="Test" status="pass" duration="3m" detail="37 suites" />
</Pipeline>
<ServiceStatus title="Core Services">
  <Service name="API" status="operational" latency="24ms" uptime="99.98%" region="eu-west" />
  <Service name="Relay" status="degraded" latency="140ms" />
</ServiceStatus>
<AlertRule name="High 5xx" severity="high" condition="rate(http_5xx[5m]) > 0.02" threshold="2%" window="5m" status="active" runbookHref="https://dovo.dev/runbooks/5xx" />
<DependencyList title="Packages">
  <Dep name="react" version="19.3.1" latest="19.3.1" license="MIT" kind="prod" status="ok" />
  <Dep name="tar" version="6.2.0" latest="7.5.2" kind="prod" status="vulnerable" />
</DependencyList>
<PermissionMatrix title="RBAC" columns={["Read", "Write", "Admin"]}>
  <PermRow role="Owner" permissions={["yes", "yes", "yes"]} />
  <PermRow role="Viewer" permissions={["yes", "no", "no"]} />
</PermissionMatrix>
<Benchmark title="Decode latency" unit="ms" lowerIsBetter>
  <BenchRow name="v2 parser" value={14} baseline={42} tone="success" />
  <BenchRow name="v1 parser" value={42} tone="warning" />
</Benchmark>
<Trace title="POST /api/tasks" totalMs={120}>
  <Span name="auth" start={0} duration={12} service="api" />
  <Span name="db.insert" start={12} duration={48} service="postgres" depth={1} status="slow" />
</Trace>
<SqlQuery title="Active threads" dialect="postgres" duration="4.2ms" rows={18} plan="Index Scan">
SELECT id, title FROM threads WHERE archived = false AND priority > 1 LIMIT 20;
</SqlQuery>
<Vulnerability id="CVE-2026-1234" title="Path traversal" severity="high" cvss={8.1} package="tar" fixedIn="7.5.2" href="https://nvd.nist.gov/vuln/detail/CVE-2026-1234">
  Upgrade to 7.5.2 or newer.
</Vulnerability>
<Migration title="20261221_mdx">
  <MigStep order="01" title="Add index" reversible status="applied">Concurrent index creation.</MigStep>
  <MigStep order="02" title="Drop legacy table" reversible={false} status="pending">Cleanup.</MigStep>
</Migration>
<StatRow title="Today">
  <StatItem label="Runs" value="142" delta="+12%" tone="success" />
  <StatItem label="Failures" value="1" tone="warning" />
</StatRow>
<StackedBar title="Bundle size" unit="KB">
  <Segment label="Core" value={120} tone="info" />
  <Segment label="UI" value={80} tone="success" />
</StackedBar>
<Funnel title="Pairing flow">
  <FunnelStep label="Opened" value={1000} />
  <FunnelStep label="Paired" value={840} note="84% conversion" tone="success" />
</Funnel>
<Scorecard title="Release readiness" grade="A">
  <ScoreRow label="Tests" score={98} max={100} weight="40%" tone="success" />
  <ScoreRow label="Docs" score={90} max={100} weight="20%" tone="info" />
</Scorecard>
<Matrix title="Risk" rows={["High", "Low"]} cols={["Near", "Far"]}>
  <MatrixCell row={0} col={0} label="Auth" tone="danger" />
  <MatrixCell row={1} col={1} label="Docs" tone="success" />
</Matrix>
<Kanban title="Sprint">
  <KanbanColumn title="Doing" tone="info">
    <KanbanCard title="Ship 30 MDX components" tag="ui" assignee="dominic" priority="P1" />
  </KanbanColumn>
</Kanban>
<DecisionRecord id="ADR-14" title="Zero-JS inline MDX" status="accepted" date="2026-12-21" owner="Dominic" context="Inline chat safety" decision="Parse static AST" consequences="No custom hooks inline" />
<ReleaseNotes version="v0.10.0" channel="nightly" date="2026-12-21">
  <ReleaseItem kind="feature" title="Added 30 MDX components" pr="#58">Across desktop, web, and mobile.</ReleaseItem>
</ReleaseNotes>
<IssueCard key="DOVO-42" title="Keep Linux PiP sticky" state="in-progress" priority="P1" assignee="dominic" labels={["desktop", "pip"]} href="https://github.com/dovocode/dovo-studio/issues/42">
  Verify across workspaces.
</IssueCard>
<PullRequest number="58" title="Add 30 MDX components" state="open" author="DominicVonk" sourceBranch="feat/mdx" targetBranch="main" additions={900} deletions={20} checks="19/19" href="https://github.com/dovocode/dovo-studio/pull/58">
  Full parity across clients.
</PullRequest>
<EmptyState title="No alerts" description="All systems are healthy." badge="Clear" tone="success" actionLabel="View docs" href="https://dovo.dev/docs" />
<FeatureGrid title="Highlights" cols={2}>
  <Feature title="Zero JS" badge="Safe" tone="success">Strict allowlist parser.</Feature>
  <Feature title="Backtick support" badge="Inline" tone="info">Renders inside backticks.</Feature>
</FeatureGrid>
<PricingTable title="Plans">
  <Plan name="Local" price="$0" period="mo" badge="Default" highlighted features={["Self-hosted", "Unlimited runs"]} />
</PricingTable>
<ApiParamList title="POST /api/artifacts">
  <Param name="title" type="string" in="body" required defaultValue="Untitled">Artifact title.</Param>
</ApiParamList>
<KeyboardShortcuts title="Navigation">
  <Shortcut keys={["⌘", "K"]} action="Command palette" scope="Global" />
</KeyboardShortcuts>
`)
    expect(parsed).not.toBeNull()
    expect(parsed?.nodes).toHaveLength(30)
    expect(parsed?.nodes.map((node) => node.kind)).toEqual([
      'pill',
      'copy-text',
      'timestamp',
      'breadcrumb',
      'color-swatch',
      'pipeline',
      'service-status',
      'alert-rule',
      'dependency-list',
      'permission-matrix',
      'benchmark',
      'trace',
      'sql-query',
      'vulnerability',
      'migration',
      'stat-row',
      'stacked-bar',
      'funnel',
      'scorecard',
      'matrix',
      'kanban',
      'decision-record',
      'release-notes',
      'issue-card',
      'pull-request',
      'empty-state',
      'feature-grid',
      'pricing-table',
      'api-param-list',
      'keyboard-shortcuts',
    ])

    // Security rejections on unsafe URLs and invalid CSS color strings
    expect(parseMdxUiBlock('<ColorSwatch hex="red; background-image: url(evil)" />')).toBeNull()
    expect(
      parseMdxUiBlock('<Breadcrumb><Crumb label="Bad" href="javascript:alert(1)" /></Breadcrumb>'),
    ).toBeNull()
    expect(
      parseMdxUiBlock(
        '<AlertRule name="Bad" condition="x > 1" runbookHref="javascript:alert(1)" />',
      ),
    ).toBeNull()
    expect(
      parseMdxUiBlock('<Vulnerability id="CVE-1" title="Bad" href="javascript:alert(1)" />'),
    ).toBeNull()
    expect(
      parseMdxUiBlock('<IssueCard key="D-1" title="Bad" href="javascript:alert(1)" />'),
    ).toBeNull()
    expect(
      parseMdxUiBlock('<PullRequest number="1" title="Bad" href="javascript:alert(1)" />'),
    ).toBeNull()
    expect(parseMdxUiBlock('<EmptyState title="Bad" href="javascript:alert(1)" />')).toBeNull()
  })

  it('parses all 11 ideation and feasibility MDX components cleanly', () => {
    const parsed = parseMdxUiBlock(`
<IdeaCard title="Live preview diff strip" summary="Show visual before/after thumbnails inline on UI PRs" stage="recommended" impact="high" effort="s" confidence="high" audience="Reviewers" nextStep="Prototype on desktop preview pane">
  Reduces branch-switching during UI review.
</IdeaCard>
<Feasibility title="Inline visual diff" verdict="conditional" effort="m" summary="Feasible with existing screenshot capture">
  <FeasibilityItem dimension="Desktop UI" verdict="feasible" effort="s" detail="Reuses preview snapshot pipeline" />
  <FeasibilityItem dimension="Mobile" verdict="conditional" effort="m" detail="Needs thumbnail compression" mitigation="Downscale to 480px JPEG on runtime" />
</Feasibility>
<ScopeFence title="MVP boundary">
  <InScope>Static desktop + mobile screenshots</InScope>
  <OutOfScope>Interactive pixel-by-pixel scrubber</OutOfScope>
  <Later>Video timeline scrubbing</Later>
</ScopeFence>
<AssumptionList title="Key assumptions">
  <Assumption statement="Reviewers trust 480px thumbnails for layout checks" status="unvalidated" risk="high" test="Run 5 PR reviews with Dominic" owner="Dominic" />
  <Assumption statement="Runtime storage can hold 50 thumbnails per repo" status="validated" risk="low" />
</AssumptionList>
<Hypothesis title="Faster UI sign-off" status="proposed" belief="Reviewers skip checking mobile viewports because setup takes 3 minutes" change="Embed desktop + mobile screenshots right in the thread" outcome="Mobile regressions get caught before merge" metric="Review turnaround time" confidence="high" effort="s" killCriteria="Less than 20% usage after 2 weeks" />
<OpenQuestions title="Decisions needed">
  <Question question="Store snapshots in SQLite or filesystem cache?" blocking owner="Dominic" defaultOption="Filesystem cache" options={["SQLite blob", "Filesystem cache"]}>
    Filesystem cache keeps DB backups small.
  </Question>
</OpenQuestions>
<TradeoffMatrix title="Capture transport" options={["Playwright", "Cua", "Native WebView"]} recommended="Playwright">
  <TradeoffRow criterion="Determinism" weight="High" values={["High", "Medium", "Medium"]} winner="Playwright" />
  <TradeoffRow criterion="Setup cost" weight="Medium" values={["Low", "Medium", "High"]} winner="Playwright" />
</TradeoffMatrix>
<UserJourney title="Reviewing a UI tweak" persona="Lead dev">
  <JourneyStage stage="Open thread" touchpoint="Desktop" pain="Only sees raw git diff" opportunity="Attach inline wireframe + preview" outcome="Understands intent in 5s" tone="info" />
  <JourneyStage stage="Approve" touchpoint="Mobile" outcome="Approves from phone" tone="success" />
</UserJourney>
<PriorityMap title="Ideation triage">
  <PriorityItem title="Inline Wireframe tag" quadrant="quick-wins" tag="MDX" note="Zero-JS layout sketch" recommended />
  <PriorityItem title="Live collaborative canvas" quadrant="big-bets" tag="Canvas" />
  <PriorityItem title="Custom theme picker" impact="low" effort="low" />
  <PriorityItem title="3D graph explorer" impact="low" effort="high" />
</PriorityMap>
<ConceptShift title="Ideation handoff" beforeLabel="Today" afterLabel="With Ideation MDX">
  <ShiftItem area="Scope" before="Buried in paragraph 4 of prose" after="Explicit In / Out / Later ScopeFence" impact="Prevents scope creep" />
</ConceptShift>
<Wireframe title="Ideation Workspace" device="desktop" caption="Proposed split ideation view">
  <WireRegion label="Top Bar" area="header" badge="v1" items={["Title", "Stage pill", "Approve"]} />
  <WireRegion label="Ideas" area="sidebar" items={["Idea A", "Idea B"]} />
  <WireRegion label="Feasibility & Tradeoffs" area="main" tone="info" note="Primary evaluation canvas" />
  <WireRegion label="Open Questions" area="aside" tone="warning" items={["Storage?", "Auth?"]} />
  <WireRegion label="Action Bar" area="footer" items={["Ship Tracer Bullet", "Park"]} />
</Wireframe>
`)
    expect(parsed).not.toBeNull()
    expect(parsed?.nodes).toHaveLength(11)
    expect(parsed?.nodes.map((node) => node.kind)).toEqual([
      'idea-card',
      'feasibility',
      'scope-fence',
      'assumption-list',
      'hypothesis',
      'open-questions',
      'tradeoff-matrix',
      'user-journey',
      'priority-map',
      'concept-shift',
      'wireframe',
    ])

    // Verify PriorityMap infers quadrants from impact + effort when quadrant is omitted.
    const priorityMap = parsed?.nodes.find((n) => n.kind === 'priority-map')
    expect(
      priorityMap?.kind === 'priority-map' && priorityMap.items.map((i) => i.quadrant),
    ).toEqual(['quick-wins', 'big-bets', 'fill-ins', 'defer'])

    // Verify ScopeFence prop shorthand works too.
    const scopeShort = parseMdxUiBlock(
      '<ScopeFence title="v1" inScope={["Auth"]} outOfScope={["Billing"]} later={["SSO"]} />',
    )
    expect(scopeShort?.nodes[0]).toMatchObject({
      kind: 'scope-fence',
      inScope: ['Auth'],
      outOfScope: ['Billing'],
      later: ['SSO'],
    })

    // Verify splitMdxUiMarkdown detects new top-level ideation tags in prose.
    const segments = splitMdxUiMarkdown(
      'Here is the concept:\n\n<IdeaCard title="Fast path" stage="spark" />\n\nLet me know.',
    )
    expect(segments.map((s) => s.kind)).toEqual(['markdown', 'mdx-ui', 'markdown'])
  })

  it('parses all 15 additional ideation and feasibility MDX components cleanly', () => {
    const parsed = parseMdxUiBlock(`
<ProblemFrame title="Slow mobile PR triage" who="Freelance lead devs" problem="Reviewers cannot judge UI changes from raw git diffs on mobile" rootCause="No visual preview or structured trade-off summary" costOfInaction="Merges stall until back at a desk" evidence="3 blocked PRs this week" urgency="high">
  Needs a lightweight inline summary format.
</ProblemFrame>
<Persona name="Dominic" role="Full-stack lead" goal="Approve UI ideas in 30 seconds" pain="Long prose hides scope and risk" context="Often reviews from iPhone between meetings" quote="Show me what changes and how we verify it." needs={["Clear scope", "Concrete next step"]} tone="info" />
<Scenario title="Offline reconnect recovery" actor="Mobile reviewer" given="Draft note is open on unstable Wi-Fi" when="Connection drops mid-edit and returns" then="Draft survives and syncs cleanly" edgeCase="Server revision changed while offline" outcome="Zero lost edits" tone="success" />
<DecisionTree title="Transport selection" root="Does the harness support local HTTP MCP?">
  <Branch condition="Yes (Claude, Codex, ACP)" outcome="Use in-process Streamable HTTP MCP" action="Skip stdio child spawn" recommended tone="success" />
  <Branch condition="No (legacy stdio only)" outcome="Spawn node server.js subprocess" tone="neutral" />
</DecisionTree>
<NonGoals title="Explicitly excluded from v1">
  <NonGoal item="Drag-and-drop wireframe editor" reason="Inline chat must remain zero-JS declarative MDX" revisitWhen="Users ask to author wireframes manually" />
</NonGoals>
<RiskRegister title="Delivery risks">
  <RiskItem risk="Mobile text truncation on narrow screens" likelihood="medium" impact="medium" mitigation="Stack columns vertically on mobile" fallback="Horizontal scroll for wide matrices" owner="Dominic" />
</RiskRegister>
<TracerBullet title="End-to-end ideation render slice" goal="Prove parser -> desktop -> mobile -> artifact pipeline" effort="s" proves="Zero-JS AST parses cleanly across all clients" cuts={["Skip custom animations"]} layers={["@dovo/protocol", "@dovo/studio-ui", "@dovo/mobile", "@dovo/runtime"]} demo="Render an ideation thread in desktop + mobile" exitCriteria="All 5 package test suites green" />
<SlicePlan title="Incremental delivery">
  <SliceItem slice="v1" title="Protocol AST + Desktop" value="Immediate readability in desktop threads" effort="s" verification="Unit + SSR render tests" status="now" />
  <SliceItem slice="v2" title="Mobile + Artifact parity" value="Same ideation cards everywhere" effort="s" verification="Mobile copy + artifact compile tests" status="next" />
</SlicePlan>
<SystemFlow title="Ideation MDX pipeline">
  <FlowHop from="Agent reply" to="Protocol parser" label="parseMdxUiBlock" protocol="Static AST" data="MdxUiBlock" tone="info" />
  <FlowHop from="Protocol parser" to="Web & Mobile UI" label="Render" data="Declarative cards" tone="success" />
</SystemFlow>
<BlastRadius title="MDX component expansion" risk="low" rollback="Revert single commit; unknown tags fall back cleanly to code">
  <AffectedSurface surface="@dovo/protocol" change="Add 15 AST node kinds" impact="low" compat="Backward compatible with older clients" />
  <AffectedSurface surface="@dovo/mobile" change="Add React Native render cases + i18n keys" impact="medium" compat="Requires studio-core copy list update" />
</BlastRadius>
<DependencyMap title="Prerequisites & unlocks">
  <DepLink item="Protocol AST types" kind="requires" status="ready" owner="Runtime" />
  <DepLink item="Richer RFC & brainstorm threads" kind="unlocks" status="pending" note="Available immediately once rendered" />
</DependencyMap>
<SuccessCriteria title="Definition of done">
  <Criterion metric="Parser safety" baseline="0 JS eval" target="0 JS eval across all 107 tags" method="Protocol security unit tests" mustHave />
  <Criterion metric="Cross-client parity" baseline="92 tags" target="107 tags on web, mobile, and artifacts" method="Client render + compile suites" mustHave />
</SuccessCriteria>
<RolloutPlan title="Safe rollout" flag="none (additive tags)" rollback="Revert branch; older runtimes keep static Markdown fallback">
  <RolloutPhase phase="Phase 1" audience="Local dev worktree" gate="All 5 test suites pass" duration="Today" status="active" />
  <RolloutPhase phase="Phase 2" audience="Main release" gate="CI green + mobile install check" duration="Next release" status="planned" />
</RolloutPlan>
<EffortBreakdown title="Implementation sizing" total="~2h" confidence="high">
  <EffortTask area="Protocol AST & tests" size="s" estimate="30m" />
  <EffortTask area="Web + Mobile + Artifact renderers" size="m" estimate="90m" />
</EffortBreakdown>
<StateFlow title="Idea lifecycle" initial="spark">
  <StateNode state="spark" description="Raw concept" transitions={["exploring", "parked"]} tone="info" />
  <StateNode state="exploring" description="Feasibility & scope check" transitions={["recommended", "parked"]} tone="warning" />
  <StateNode state="recommended" description="Ready for tracer bullet" transitions={["validated"]} tone="success" />
  <StateNode state="validated" description="Shipped & proven" terminal tone="success" />
</StateFlow>
`)
    expect(parsed).not.toBeNull()
    expect(parsed?.nodes).toHaveLength(15)
    expect(parsed?.nodes.map((node) => node.kind)).toEqual([
      'problem-frame',
      'persona',
      'scenario',
      'decision-tree',
      'non-goals',
      'risk-register',
      'tracer-bullet',
      'slice-plan',
      'system-flow',
      'blast-radius',
      'dependency-map',
      'success-criteria',
      'rollout-plan',
      'effort-breakdown',
      'state-flow',
    ])

    const segments = splitMdxUiMarkdown(
      'Start with a slice:\n\n<TracerBullet title="Vertical slice" effort="s" proves="Works end to end" />\n\nDone.',
    )
    expect(segments.map((s) => s.kind)).toEqual(['markdown', 'mdx-ui', 'markdown'])
  })

  it('parses all 43 dynamic interactive MDX components safely with zero JS execution', () => {
    const parsed = parseMdxUiBlock(`
<Poll question="Which cache layer?" signal="vote" event="cast">
  <PollOption label="SQLite WAL" votes={4} note="Local-first" />
  <PollOption label="Redis" votes={2} />
</Poll>
<Ranker title="Top priorities" items={["Reliability", "Speed", "DX"]} />
<OptionPicker title="Sync mode" options={["Push", "Poll", "Hybrid"]} descriptions={["Instant", "Simple", "Resilient"]} selected="Hybrid" />
<ProsConsVoter title="SQLite vs Postgres" pros={["Zero setup", "Fast local"]} cons={["Single writer"]} />
<ConfidenceSlider label="Launch readiness" value={75} signal="readiness" event="set" />
<ImpactEstimator title="RICE score" reach={1200} impact={2} confidence={80} effort={3} />
<ScopeToggle title="v1 scope" items={["Parser", "Web UI", "Mobile UI", "Animations"]} defaultIncluded={["Parser", "Web UI", "Mobile UI"]} />
<EffortSizer title="Sprint sizing" tasks={["Protocol", "Desktop", "Mobile"]} sizes={["s", "m", "m"]} />
<RiskSlider label="Error rate ceiling" min={0} max={10} value={2} step={0.5} unit="%" safeMax={2} warnMax={5} />
<BudgetAllocator title="Engineering split" total={100} unit="%" categories={["Core", "UI", "Tests"]} values={[40, 40, 20]} />
<WhatIf title="Cache hit rate" label="Hit rate" baseValue={60} min={0} max={100} step={5} unit="%" multiplier={2.5} resultLabel="Saved queries/s" resultUnit="qps" />
<CostCalculator title="Seat pricing" unitLabel="seats" unitPrice={15} quantity={12} min={1} max={100} currency="$" period="mo" fixedCost={20} />
<LatencyBudget title="API budget" budgetMs={200}>
  <BudgetStage name="Auth" ms={25} tone="info" />
  <BudgetStage name="Query" ms={90} tone="warning" />
</LatencyBudget>
<CapacityPlanner title="Worker pool" rps={800} perNodeRps={300} nodes={4} maxNodes={16} unit="req/s" />
<RolloutDial title="Canary rollout" percent={10} totalUsers={25000} flag="dynamic-mdx" />
<ABTestCalc title="Onboarding flow" metric="Activation" controlRate={18} variantRate={22} visitors={4000} />
<SLACalculator title="Availability target" target={99.9} />
<UnitConverter title="Payload size" value={512} fromUnit="KB">
  <ConvertOption label="Megabytes" factor={0.001} unit="MB" />
  <ConvertOption label="Bytes" factor={1024} unit="B" />
</UnitConverter>
<FilterableList title="Endpoints" placeholder="Filter endpoints">
  <FilterItem label="GET /tasks" tag="read" detail="List threads" tone="info" />
  <FilterItem label="POST /signals" tag="write" detail="Update signal" tone="success" />
</FilterableList>
<SortableTable title="Benchmarks" columns={["Engine", "ms"]} searchable>
  <TableRow cells={["V8", "12"]} />
  <TableRow cells={["JSC", "15"]} />
</SortableTable>
<SearchableGlossary title="Terms">
  <GlossaryEntry term="AST" definition="Abstract syntax tree" tag="compiler" />
  <GlossaryEntry term="WAL" definition="Write-ahead log" tag="db" />
</SearchableGlossary>
<ExpandableJson title="Signal payload">
{"ok": true, "revision": 3, "tags": ["mdx", "live"]}
</ExpandableJson>
<DiffToggle title="Config change" before="timeout=5s" after="timeout=15s" />
<VariantSwitch title="Target platform">
  <Variant label="Desktop" badge="React">Desktop layout details.</Variant>
  <Variant label="Mobile" badge="RN">Mobile layout details.</Variant>
</VariantSwitch>
<InspectDrawer title="Components">
  <InspectItem label="Parser" badge="AST" tone="info">Zero-JS allowlist parser.</InspectItem>
  <InspectItem label="Signals" badge="Live" tone="success">Runtime-backed state.</InspectItem>
</InspectDrawer>
<ComparisonSlider title="Density" leftLabel="Compact" rightLabel="Spacious" leftText="More rows visible" rightText="More breathing room" initial={40} />
<InteractiveChecklist title="Release checklist">
  <CheckTask label="Build protocol" checked />
  <CheckTask label="Run mobile tests" note="Includes i18n check" />
</InteractiveChecklist>
<GuidedTour title="Quick tour">
  <TourStop title="Parse" badge="Step 1">Strict allowlist parser.</TourStop>
  <TourStop title="Render" badge="Step 2">Native web and mobile UI.</TourStop>
</GuidedTour>
<DecisionWizard title="Need a new runtime flag?">
  <WizardStep prompt="Does it require a new runtime endpoint?" yesLabel="Yes" noLabel="No" yesResult="Gate with snapshot capability flag" noResult="Ship purely client-side" />
</DecisionWizard>
<QuizCard question="Does inline MDX execute JavaScript?" options={["Yes", "No, static AST only"]} answerIndex={1} explanation="Inline tags are strictly parsed with zero JS eval." />
<Spoiler label="Root cause details" revealLabel="Show root cause" hideLabel="Hide">Stale cache key prevented re-render.</Spoiler>
<Flashcard front="What is a tracer bullet?" back="A narrow end-to-end slice proving all layers connect." badge="Concept" tone="info" />
<StateSimulator title="PR lifecycle" initial="draft">
  <SimState state="draft" description="Work in progress" next={["review", "closed"]} tone="neutral" />
  <SimState state="review" description="Awaiting approval" next={["merged", "draft"]} tone="info" />
  <SimState state="merged" description="Landed on main" next={[]} tone="success" />
</StateSimulator>
<PlaybookRunner title="Hotfix runbook">
  <PlaybookStep title="Run tests" command="pnpm test" check="Exit code 0" />
  <PlaybookStep title="Deploy" note="Verify canary health" />
</PlaybookRunner>
<LiveCounter label="Retries" value={3} step={1} min={0} max={10} unit="x" />
<Stopwatch label="Demo timer" />
<Countdown label="Canary bake" seconds={300} tone="warning" />
<LiveToggle label="Auto-resume" checked activeLabel="Enabled" inactiveLabel="Paused" description="Resume after rate limit" />
<LiveSelect label="Environment" options={["local", "staging", "prod"]} value="staging" />
<LiveRange label="Concurrency" min={1} max={16} step={1} value={4} unit="workers" />
<LiveFeed title="Recent events" maxItems={10}>
  <FeedEvent time="15:20" label="Build passed" detail="0 errors" tone="success" />
  <FeedEvent time="15:21" label="Canary active" tone="info" />
</LiveFeed>
<ApprovalGate title="Ship v1.2" summary="All checks green" status="pending" signal="release" approveEvent="approve" rejectEvent="reject" />
<QuickForm title="Feedback" submitLabel="Send" signal="feedback" event="submit">
  <FormField name="owner" label="Owner" kind="text" placeholder="Dominic" />
  <FormField name="priority" label="Priority" kind="select" options={["P0", "P1", "P2"]} defaultValue="P1" />
  <FormField name="notify" label="Notify channel" kind="toggle" defaultValue="true" />
</QuickForm>
`)
    expect(parsed).not.toBeNull()
    expect(parsed?.nodes).toHaveLength(43)
    expect(parsed?.nodes.map((node) => node.kind)).toEqual([
      'poll',
      'ranker',
      'option-picker',
      'pros-cons-voter',
      'confidence-slider',
      'impact-estimator',
      'scope-toggle',
      'effort-sizer',
      'risk-slider',
      'budget-allocator',
      'what-if',
      'cost-calculator',
      'latency-budget',
      'capacity-planner',
      'rollout-dial',
      'ab-test-calc',
      'sla-calculator',
      'unit-converter',
      'filterable-list',
      'sortable-table',
      'searchable-glossary',
      'expandable-json',
      'diff-toggle',
      'variant-switch',
      'inspect-drawer',
      'comparison-slider',
      'interactive-checklist',
      'guided-tour',
      'decision-wizard',
      'quiz-card',
      'spoiler',
      'flashcard',
      'state-simulator',
      'playbook-runner',
      'live-counter',
      'stopwatch',
      'countdown',
      'live-toggle',
      'live-select',
      'live-range',
      'live-feed',
      'approval-gate',
      'quick-form',
    ])

    const segments = splitMdxUiMarkdown(
      'Try this:\n\n<LiveCounter label="Seats" value={5} min={1} max={20} />\n\nDone.',
    )
    expect(segments.map((s) => s.kind)).toEqual(['markdown', 'mdx-ui', 'markdown'])
  })

  it('splits multi-line opening tags where attributes start on the next line', () => {
    const markdown = [
      'Options compared:',
      '',
      '<TradeoffMatrix',
      '  options={["1. NemoChonk layer-major groups", "2. CPU-staged pread check", "3. M5 A8 prefill (NemoChonk)", "4. Cross-machine helper"]}',
      '  recommended="1. NemoChonk layer-major groups"',
      '>',
      '  <Row label="Where it helps" values={["Single Mac, streamed NemoChonk 16K–128K", "Single Mac, ExpertStore & safetensors LatentExpertStore", "Single M5+ Mac, NemoChonk prefill", "2+ Macs or Mac + NVIDIA PC"]} />',
      '  <Row label="Splash status today" values={["Built for Qwen, missing in NemoChonk", "GGUF NemoChonk stages; ExpertStore & safetensors don\'t", "Built for Qwen/GGUF, missing in HybridText", "Not built (single-node)"]} />',
      '  <Row label="Effort / risk" values={["Medium (PR #1312 follow-up)", "Tiny (~20-line A/B test)", "Medium (Metal kernels)", "Large (new distributed subsystem)"]} />',
      '  <Row label="Expected gain" values={["Up to 2–4× less prefill SSD traffic", "Eliminates GPU stall during overlapped I/O (verify)", "~15% on M5 (per oMLX #6917)", "1.5–3× prefill with fast helper"]} />',
      '</TradeoffMatrix>',
      '',
      'Next step.',
    ].join('\n')

    const segments = splitMdxUiMarkdown(markdown)
    expect(segments.map((s) => s.kind)).toEqual(['markdown', 'mdx-ui', 'markdown'])
    const uiSegment = segments[1]
    expect(uiSegment?.kind).toBe('mdx-ui')
    if (uiSegment?.kind === 'mdx-ui') {
      const node = uiSegment.block.nodes[0]
      expect(node?.kind).toBe('tradeoff-matrix')
      if (node?.kind === 'tradeoff-matrix') {
        expect(node.options).toHaveLength(4)
        expect(node.recommended).toBe('1. NemoChonk layer-major groups')
        expect(node.rows).toHaveLength(4)
        expect(node.rows[1]?.values[1]).toContain("don't")
      }
    }

    const backtickWrapped = '`<Callout\n  variant="info"\n  title="Multi-line"\n>Body</Callout>`'
    expect(splitMdxUiMarkdown(backtickWrapped).map((s) => s.kind)).toEqual(['mdx-ui'])
  })

  it('accepts TradeoffMatrix rows passed via the rows prop as a fallback to Row children', () => {
    const parsed = parseMdxUiBlock(
      '<TradeoffMatrix title="DB layout" options={["Monolith", "3-tier"]} recommended="3-tier" rows={[{"criterion":"Backups","values":["Full copy","Core only"],"winner":"3-tier"},{"label":"Complexity","cells":["Low","Medium"]}]} />',
    )
    expect(parsed?.nodes).toEqual([
      {
        kind: 'tradeoff-matrix',
        title: 'DB layout',
        options: ['Monolith', '3-tier'],
        recommended: '3-tier',
        rows: [
          {
            criterion: 'Backups',
            weight: undefined,
            values: ['Full copy', 'Core only'],
            winner: '3-tier',
          },
          {
            criterion: 'Complexity',
            weight: undefined,
            values: ['Low', 'Medium'],
            winner: undefined,
          },
        ],
      },
    ])
  })

  it('allows Markdown code fences, inline code spans with generics/tags, and autolinks inside MDX components while still rejecting raw HTML', () => {
    const source = [
      '<Card title="Migration">',
      'Update `Array<string>` and avoid `<div>` or `<Callout>` leaks. See <https://dovo.dev/docs>.',
      '',
      '```ts',
      'const value: Record<string, Array<number>> = { ok: [1] }',
      'const literal = "</Card><div>test</div>"',
      '```',
      '</Card>',
    ].join('\n')

    const parsed = parseMdxUiBlock(source)
    expect(parsed).not.toBeNull()
    expect(parsed?.nodes).toHaveLength(1)
    const card = parsed?.nodes[0]
    expect(card?.kind).toBe('card')
    if (card?.kind === 'card') {
      expect(card.children).toHaveLength(1)
      expect(card.children[0]).toMatchObject({ kind: 'text' })
      if (card.children[0]?.kind === 'text') {
        expect(card.children[0].text).toContain('`Array<string>`')
        expect(card.children[0].text).toContain('<https://dovo.dev/docs>')
        expect(card.children[0].text).toContain('Record<string, Array<number>>')
      }
    }

    // Raw HTML outside backticks/code fences is still rejected
    expect(parseMdxUiBlock('<Card title="Unsafe"><div>raw</div></Card>')).toBeNull()
    expect(parseMdxUiBlock('<Card title="Unsafe"><script>alert(1)</script></Card>')).toBeNull()

    // splitMdxUiMarkdown splits a bare component containing a fenced code block cleanly
    const segments = splitMdxUiMarkdown(`Intro\n\n${source}\n\nOutro`)
    expect(segments.map((s) => s.kind)).toEqual(['markdown', 'mdx-ui', 'markdown'])
  })

  it('supports nested components inside KeyValue, Checklist, ProsCons, Changelog, ReleaseNotes, Kanban, EmptyState, ApprovalGate, and deep nesting', () => {
    const source = `
<Tabs>
  <Tab label="Nested">
    <Grid cols={2}>
      <Card title="Outer">
        <Stack gap="sm">
          <Details summary="More" open>
            <Callout variant="success" title="Deep">
              <KeyValue>
                <Item label="Health"><StatusDot status="online" label="Ready" /></Item>
                <Item label="Commit">**abc123**</Item>
              </KeyValue>
              <Checklist title="Gates">
                <CheckItem status="pass" label="Typecheck">
                  All **32** packages passed <Badge label="CI" tone="success" />
                </CheckItem>
              </Checklist>
              <ProsCons>
                <Pro>**Zero JS** <Badge label="Safe" tone="success" /></Pro>
                <Con>Static AST only <FileRef path="packages/protocol/src/index.ts" line={1} /></Con>
              </ProsCons>
              <Changelog>
                <Change type="fixed" scope="mdx">Rendered **markdown** in <FileRef path="src/app.ts" /></Change>
              </Changelog>
              <ApprovalGate title="Deploy">
                Ready with <Badge label="Green" tone="success" />
              </ApprovalGate>
            </Callout>
          </Details>
        </Stack>
      </Card>
    </Grid>
  </Tab>
</Tabs>
`
    const parsed = parseMdxUiBlock(source)
    expect(parsed).not.toBeNull()
    expect(parsed?.nodes[0]?.kind).toBe('tabs')
    const tab = parsed?.nodes[0]?.kind === 'tabs' ? parsed.nodes[0].tabs[0] : undefined
    const grid = tab?.children[0]
    expect(grid?.kind).toBe('grid')
    const card = grid?.kind === 'grid' ? grid.children[0] : undefined
    const stack = card?.kind === 'card' ? card.children[0] : undefined
    const details = stack?.kind === 'stack' ? stack.children[0] : undefined
    const callout = details?.kind === 'details' ? details.children[0] : undefined
    expect(callout?.kind).toBe('callout')
    if (callout?.kind === 'callout') {
      const [kv, checklist, prosCons, changelog, gate] = callout.children
      expect(kv).toMatchObject({
        kind: 'key-value',
        items: [
          { label: 'Health', children: [{ kind: 'status-dot', status: 'online', label: 'Ready' }] },
          { label: 'Commit', value: '**abc123**' },
        ],
      })
      expect(checklist).toMatchObject({
        kind: 'checklist',
        items: [
          {
            label: 'Typecheck',
            status: 'pass',
            children: [
              { kind: 'text', text: 'All **32** packages passed' },
              { kind: 'badge', label: 'CI', tone: 'success' },
            ],
          },
        ],
      })
      expect(prosCons?.kind).toBe('pros-cons')
      if (prosCons?.kind === 'pros-cons') {
        expect(prosCons.proNodes?.[0]?.[1]).toMatchObject({ kind: 'badge', label: 'Safe' })
        expect(prosCons.conNodes?.[0]?.[1]).toMatchObject({ kind: 'file-ref' })
      }
      expect(changelog?.kind).toBe('changelog')
      if (changelog?.kind === 'changelog') {
        expect(changelog.changes[0]?.children?.[1]).toMatchObject({ kind: 'file-ref' })
      }
      expect(gate?.kind).toBe('approval-gate')
      if (gate?.kind === 'approval-gate') {
        expect(gate.children?.[1]).toMatchObject({ kind: 'badge', label: 'Green' })
      }
    }
  })

  it('allows mixed Markdown and components in explicit mdx fences while keeping unlabeled mode strict', () => {
    const mixed = [
      '### Release health',
      '',
      '<Grid cols={2}>',
      '  <Metric label="Pass" value="100%" tone="success" />',
      '  <Metric label="Errors" value="0" tone="success" />',
      '</Grid>',
      '',
      'All **checks** passed.',
    ].join('\n')

    expect(parseMdxUiBlock(mixed)).toBeNull()
    const parsed = parseMdxUiBlock(mixed, { allowMixedMarkdown: true })
    expect(parsed).not.toBeNull()
    expect(parsed?.nodes.map((n) => n.kind)).toEqual(['text', 'grid', 'text'])

    // JS imports still fail even in mixed-markdown mode
    expect(
      parseMdxUiBlock('import Foo from "./foo"\n<Card title="Hi">Body</Card>', {
        allowMixedMarkdown: true,
      }),
    ).toBeNull()
    // Plain markdown without any MDX component still returns null
    expect(
      parseMdxUiBlock('### Only markdown\n\nNo components here.', { allowMixedMarkdown: true }),
    ).toBeNull()
  })

  it('splits top-level MDX tags concatenated mid-line after prose while ignoring inline code spans', () => {
    const routineReport = [
      'Routine: CLIProxyAPI: check and safely update every 4 hours',
      'Status: completed',
      '',
      'Check and safely update CLIProxyAPI',
      'Worker thread: 67285e51-9a50-4e80-a854-b0f3c8197266',
      'I’ll check the live image labels before deciding whether an upgrade is needed.<Callout variant="success" title="CLIProxyAPI is current">',
      'The live image label reports upstream `v8.1.37`, matching GitHub’s latest stable release. [GitHub release](https://github.com/router-for-me/CLIProxyAPI/releases/tag/v8.1.37)',
      '</Callout>',
    ].join('\n')

    const segments = splitMdxUiMarkdown(routineReport)
    expect(segments.map((s) => s.kind)).toEqual(['markdown', 'mdx-ui'])
    expect(segments[0]?.kind === 'markdown' && segments[0].text).toContain(
      'deciding whether an upgrade is needed.',
    )
    expect(segments[1]).toMatchObject({
      kind: 'mdx-ui',
      block: {
        nodes: [
          {
            kind: 'callout',
            variant: 'success',
            title: 'CLIProxyAPI is current',
          },
        ],
      },
    })

    // Trailing prose on the same line after a closing tag stays markdown.
    const inlineBoth = splitMdxUiMarkdown(
      'Before. <Callout variant="info" title="Note">Body</Callout> After.',
    )
    expect(inlineBoth.map((s) => s.kind)).toEqual(['markdown', 'mdx-ui', 'markdown'])
    expect(inlineBoth[2]?.kind === 'markdown' && inlineBoth[2].text.trim()).toBe('After.')

    // Tags inside inline code spans stay literal markdown.
    const inlineCode = splitMdxUiMarkdown(
      'Use `<Callout variant="info" title="Doc">Example</Callout>` in replies.',
    )
    expect(inlineCode.map((s) => s.kind)).toEqual(['markdown'])
  })
})
