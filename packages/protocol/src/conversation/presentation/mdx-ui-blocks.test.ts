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
})
