# MDX UI in Dovo Studio

Dovo Studio supports MDX in two places:

1. **Inline thread replies (default output format)** — Safe declarative tags rendered directly
   inside chat on desktop, web, and mobile with zero JavaScript execution.
2. **Sandboxed MDX artifacts (`format: "mdx"`, default for `artifact_create`)** — Full MDX + React
   19 + built-in `dovo/ui` components compiled on the runtime into an isolated, networkless preview
   sandbox.

## Inline thread MDX rules

- Write normal Markdown prose and use top-level declarative tags, backtick-wrapped components
  (`` `<Badge label="Ready" tone="success" />` `` or `` `<Kbd keys={["⌘", "K"]} />` ``), or
  ` ```mdx ` / ` ```mdx-ui ` / unlabeled ` ``` ` blocks when structured UI improves clarity.
- Incomplete tag mentions in backticks (such as `` `<Callout>` ``) stay plain inline code.
- Inline tags execute **no JavaScript**: only static string, number, boolean, and static
  string/number array props (`values={[1, 2, 3]}`, `columns={["A", "B"]}`) are accepted.
- Any `import`/`export`, event handler (`onClick`), inline `style`, raw HTML (`<script>`,
  `<iframe>`), or unknown tag falls back cleanly to syntax-highlighted code or plain Markdown.
- Raw-body tags (`<Mermaid>`, `<Diff>`, `<CodeBlock>`, `<Terminal>`, `<Request>`, `<Response>`) read
  verbatim content up to their closing tag so TypeScript generics, JSX, diff hunks, JSON, and
  Mermaid arrows work without escaping.

## Inline component reference (81 components)

### Dynamic live signals (MCP & runtime-backed)

Threads support runtime-persisted **live signals** (gated behind the snapshot capability flag
`mdxSignalsSupported`, with automatic static fallbacks on older runtimes). Agents and MCP servers
can mutate signals at any time without rewriting past messages, and live `mcp_events` subscriptions
can be bound directly to a signal so external events update MDX UI automatically.

- `<Slot name="deploy-card" fallback="Waiting for deploy…" />` — Renders the live declarative MDX
  stored on signal `deploy-card` (strictly parsed with zero JS execution and cycle protection up to
  depth 4). Falls back to children or `fallback` when the signal is absent or on older runtimes.
- **Live prop bindings** — Any string prop on any declarative MDX component accepts
  `$signal:key/json/pointer|fallback` or inline `{{signal:key/json/pointer|fallback}}` interpolation
  (prototype keys such as `__proto__`, `prototype`, and `constructor` are blocked).
  - Example:
    `<Metric label="Latency" value="$signal:perf/p95|pending" delta="{{signal:perf/delta|0%}}" tone="success" />`
- `<SignalAction signal="deploy" event="retry" label="Retry deploy" tone="warning" confirm />` —
  Triggers a pre-registered handler on signal `deploy` via `POST /api/mdx-signals/dispatch`.
  - Unregistered actions are rejected (`403`).
  - Supported handler kinds: `update-signal`, `emit-event`, `send-prompt`, and `mcp-tool`.
  - `send-prompt`, `mcp-tool`, and any action with `confirm: true` require explicit human
    confirmation before execution and cannot be triggered by agent tokens.
- **`mdx_signals` MCP tool** — Supports `list`, `get`, `set`, `patch`, `delete`, `bind_mcp_event`,
  `unbind_mcp_event`, and `read_events` scoped to the current thread (writes blocked in read-only
  runs). Binding an `mcp_events` subscription (`subscriptionId`, optional `pointer`, `mdxPointer`,
  and `merge`) streams both polled and push MCP event batches straight into the signal.

### Layout & summary

- `<Callout variant="info|success|warning|danger|note" title="...">...</Callout>`
- `<Card title="..." subtitle="..." badge="..." tone="neutral|info|success|warning|danger" href="https://...">...</Card>`
- `<Metric label="..." value="..." delta="+12%" caption="..." tone="info|success|warning|danger" />`
- `<Badge label="..." tone="neutral|info|success|warning|danger" />`
- `<Progress label="..." value={75} max={100} caption="..." tone="info" />`
- `<Grid cols={1|2|3|4}>...</Grid>`, `<Stack gap="sm|md|lg">...</Stack>`,
  `<Row gap="sm|md|lg">...</Row>`
- `<Tabs><Tab label="..." badge="...">...</Tab></Tabs>`
- `<Details summary="..." open={false}>...</Details>`
- `<Steps><Step title="..." status="done|active|pending|error">...</Step></Steps>`
- `<KeyValue><Item label="..." value="..." /></KeyValue>`
- `<Compare title="..."><Option title="..." subtitle="..." badge="..." tone="info">...</Option></Compare>`
- `<Table title="..." columns={["Col A", "Col B"]}><TableRow cells={["Val 1", "Val 2"]} /></Table>`

### Engineering, code, review & observability

- `<Mermaid title="..." caption="...">flowchart LR ...</Mermaid>` — Offline SVG diagram rendered
  with Pele.
- `<Diff title="src/auth.ts" lang="ts">...unified diff...</Diff>` or
  `<Diff title="src/auth.ts" before="..." after="..." />`
- `<CodeBlock title="src/main.ts" lang="ts" showLineNumbers>...</CodeBlock>`
- `<Terminal title="Tests" command="pnpm test" exitCode={0}>...output...</Terminal>`
- `<Command title="Verify" cwd="packages/runtime"><Tab label="pnpm">pnpm test</Tab><Tab label="vp">vp test run</Tab></Command>`
  (or `<Command command="pnpm test" />`)
- `<FileRef path="packages/runtime/src/artifacts/artifact-mdx.ts" line={42} endLine={68} label="compileMdxArtifact" />`
  — Clickable file pill that opens the file on desktop/web and previews it on mobile.
- `<ReviewList title="PR Review"><Finding severity="critical|high|medium|low|info" title="..." file="src/routes.ts" line={42} rule="security/csrf" fix="...">...</Finding></ReviewList>`
  (standalone `<Finding>` also works).
- `<Checklist title="Release gates"><CheckItem status="pass|fail|skip|pending" label="..." note="..." /></Checklist>`
  (`checked={true}` maps to `pass`).
- `<Http method="GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS" path="/api/..." status={200} duration="38ms"><Request>...</Request><Response>...</Response></Http>`
  (`<Endpoint>` is an alias; inside full `.mdx` artifacts wrap JSON strings in `{'{...}'}` or pass
  `request='...'` / `response='...'`).
- `<Log title="Runtime"><LogLine level="debug|info|warn|error" time="12:04:01" source="auth">...</LogLine></Log>`
  (also parses raw timestamped log lines).
- `<Timeline title="Rollout"><Event time="10:00" title="..." status="done|active|warning|error|pending">...</Event></Timeline>`
- `<FileTree title="src"><Folder name="api" open><File name="routes.ts" badge="modified" tone="warning" /></Folder></FileTree>`

### Charts & metrics

- `<BarChart title="..." unit="ms"><Bar label="Before" value={420} tone="warning" /><Bar label="After" value={180} tone="success" /></BarChart>`
- `<Sparkline label="p95 latency" value="42ms" delta="-18%" values={[64, 58, 52, 49, 44, 42]} tone="success" />`
  (also accepts comma-separated string `values="64,58,52"`).
- `<DonutChart title="Tests" centerValue="54" centerLabel="Total" unit="tests"><Slice label="Passed" value={52} tone="success" /><Slice label="Failed" value={2} tone="danger" /></DonutChart>`
- `<Gauge label="CPU" value={72} min={0} max={100} unit="%" caption="Peak load" tone="info" />`
- `<Heatmap title="Activity" columns={["M", "T", "W", "T", "F"]} tone="success"><HeatRow label="W1" values={[0, 2, 4, 3, 1]} /></Heatmap>`
- `<Roadmap title="Q1 Plan"><Milestone title="Phase 1" date="Jan" status="done|active|planned|blocked" progress={100}>Shipped.</Milestone></Roadmap>`

### Inline micro-UI, content & engineering extras

- `<Kbd keys={["⌘", "Shift", "P"]} label="Command palette" />` (or `<Kbd>⌘+K</Kbd>`)
- `<StatusDot status="online|active|idle|warning|error|offline" label="Runtime online" pulse />`
- `<TagList title="Stack" items={["TypeScript", "React"]} />` (or `<Tag label="..." tone="..." />`
  children)
- `<Rating label="Confidence" value={4.5} max={5} caption="Verified" tone="warning" />`
- `<Avatar name="Dominic" role="Lead Dev" initials="DB" status="online" tone="info" />`
- `<LinkCard title="Docs" href="https://dovo.dev" description="..." domain="dovo.dev" badge="Guide" />`
- `<Banner title="Release ready" badge="v0.10" tone="success" href="https://...">All checks passed.</Banner>`
- `<Accordion title="FAQ"><AccordionItem title="How it works" badge="1" open>Details.</AccordionItem></Accordion>`
- `<Quote author="Ada" source="Notes" href="https://...">Concise quote.</Quote>`
- `<Divider label="Next phase" tone="neutral" />`
- `<ProsCons title="Trade-offs" pros={["Fast"]} cons={["Larger bundle"]} />` (or `<Pro>` / `<Con>`
  children)
- `<DefinitionList title="Terms"><Def term="Worktree" badge="Git">An isolated checkout.</Def></DefinitionList>`
- `<TestResults title="Unit tests" passed={39} failed={0} skipped={1} duration="2.7s"><TestCase name="auth" status="pass|fail|skip" duration="12ms" /></TestResults>`
- `<EnvVars title="Runtime"><Env name="PORT" value="3000" required secret={false} description="HTTP port" /></EnvVars>`
- `<Schema title="User" kind="interface"><Field name="id" type="string" required default="..." description="Primary key" /></Schema>`
- `<Changelog title="v0.10.0" date="2026-12-21"><Change type="added|changed|fixed|removed|security" scope="desktop">Summary</Change></Changelog>`
- `<GitCommit hash="9eabc1bd8" message="Fix Cua host" author="Dominic" date="Today" branch="main" files={4} additions={80} deletions={12} />`

### Extended primitives, ops, analytics & product components

- `<Pill label="Region" value="eu-west-1" tone="info" />`
- `<CopyText label="Token" value="dovo_live_123" masked />`
- `<Timestamp label="Deployed" value="2026-12-21 11:30" timezone="UTC" relative="2m ago" />`
- `<Breadcrumb><Crumb label="Workspace" href="https://..." /><Crumb label="Settings" /></Breadcrumb>`
- `<ColorSwatch hex="#3B82F6" name="Accent" token="--accent-primary" contrast="4.6:1" usage="Primary actions" />`
- `<Pipeline title="CI" status="pass" duration="4m 12s"><Stage name="Build" status="pass" duration="1m" /><Stage name="Test" status="pass" duration="3m" /></Pipeline>`
- `<ServiceStatus title="Core"><Service name="API" status="operational" latency="24ms" uptime="99.98%" region="eu-west" /></ServiceStatus>`
- `<AlertRule name="High 5xx" severity="high" condition="rate(http_5xx[5m]) > 0.02" threshold="2%" window="5m" status="active" runbookHref="https://..." />`
- `<DependencyList title="Packages"><Dep name="react" version="19.3.1" latest="19.3.1" kind="prod" status="ok" license="MIT" /></DependencyList>`
- `<PermissionMatrix title="RBAC" columns={["Read", "Write", "Admin"]}><PermRow role="Owner" permissions={["yes", "yes", "yes"]} /></PermissionMatrix>`
- `<Benchmark title="Decode" unit="ms" lowerIsBetter><BenchRow name="v2" value={14} baseline={42} tone="success" /></Benchmark>`
- `<Trace title="POST /tasks" totalMs={120}><Span name="auth" start={0} duration={12} service="api" /><Span name="db.insert" start={12} duration={48} service="postgres" depth={1} /></Trace>`
- `<SqlQuery title="Active threads" dialect="postgres" duration="4.2ms" rows={18} plan="Index Scan">SELECT id, title FROM threads WHERE archived = false LIMIT 20;</SqlQuery>`
- `<Vulnerability id="CVE-2026-1234" title="Path traversal" severity="high" cvss={8.1} package="tar" fixedIn="7.5.2" href="https://...">Upgrade to 7.5.2.</Vulnerability>`
- `<Migration title="20261221_mdx"><MigStep order="01" title="Add index" reversible status="applied">Concurrent index creation.</MigStep></Migration>`
- `<StatRow title="Today"><StatItem label="Runs" value="142" delta="+12%" tone="success" /><StatItem label="Failures" value="1" tone="warning" /></StatRow>`
- `<StackedBar title="Bundle" unit="KB"><Segment label="Core" value={120} tone="info" /><Segment label="UI" value={80} tone="success" /></StackedBar>`
- `<Funnel title="Pairing"><FunnelStep label="Opened" value={1000} /><FunnelStep label="Paired" value={840} tone="success" /></Funnel>`
- `<Scorecard title="Release readiness" grade="A"><ScoreRow label="Tests" score={98} max={100} weight="40%" tone="success" /></Scorecard>`
- `<Matrix title="Risk" rows={["High", "Low"]} cols={["Near", "Far"]}><MatrixCell row={0} col={0} label="Auth" tone="danger" /></Matrix>`
- `<Kanban title="Sprint"><KanbanColumn title="Doing" tone="info"><KanbanCard title="Ship MDX" tag="ui" assignee="dominic" priority="P1" /></KanbanColumn></Kanban>`
- `<DecisionRecord id="ADR-14" title="Zero-JS inline MDX" status="accepted" date="2026-12-21" owner="Dominic" context="..." decision="..." consequences="..." />`
- `<ReleaseNotes version="v0.10.0" channel="nightly" date="2026-12-21"><ReleaseItem kind="feature" title="30 new MDX components" pr="#58" /></ReleaseNotes>`
- `<IssueCard key="DOVO-42" title="Stabilize PiP" state="in-progress" priority="P1" assignee="dominic" labels={["desktop", "pip"]} href="https://..." />`
- `<PullRequest number="58" title="Add 30 MDX components" state="open" author="DominicVonk" sourceBranch="feat/mdx" targetBranch="main" additions={900} deletions={20} checks="19/19" href="https://..." />`
- `<EmptyState title="No alerts" description="All systems are healthy." badge="Clear" tone="success" actionLabel="View docs" href="https://..." />`
- `<FeatureGrid title="Highlights" cols={2}><Feature title="Zero JS" badge="Safe" tone="success">Strict AST parsing.</Feature></FeatureGrid>`
- `<PricingTable title="Plans"><Plan name="Local" price="$0" period="mo" badge="Default" highlighted features={["Self-hosted", "Unlimited runs"]} /></PricingTable>`
- `<ApiParamList title="POST /api/artifacts"><Param name="title" type="string" in="body" required>Artifact title.</Param></ApiParamList>`
- `<KeyboardShortcuts title="Navigation"><Shortcut keys={["⌘", "K"]} action="Command palette" scope="Global" /></KeyboardShortcuts>`

## Sandboxed MDX artifacts (`format: "mdx"`)

When creating an artifact with `artifact_create`, `format` defaults to `"mdx"`. The runtime compiles
single-file `.mdx` or multi-file folders (`entrypoint: "index.mdx"` + relative
`.tsx`/`.ts`/`.jsx`/`.js`/`.css`/`.json`/assets) using `@mdx-js/mdx`, `remark-gfm`, and `esbuild`.

- Allowed imports: `'react'`, `'dovo/ui'`, and relative files inside the artifact folder. External
  npm packages and host filesystem imports (`node:fs`, etc.) are rejected.
- All 79 inline components above are pre-injected into MDX scope (including helper components
  declared inside `.mdx` files), plus interactive artifact-only components from `dovo/ui`:
  - `<DataTable columns={[...]} rows={[...]} searchable />` — Sortable, searchable table.
  - `<JsonViewer title="Payload" data={obj} defaultExpandDepth={2} />` — Collapsible, searchable
    JSON tree with copy button.
  - `<BeforeAfter title="..." before={beforeUrl} after={afterUrl} beforeLabel="Before" afterLabel="After" />`
    — Draggable image comparison slider with side-by-side toggle.
  - `<SplitDiff title="..." before="..." after="..." beforeLabel="Before" afterLabel="After" />` —
    Split vs. unified diff toggle with changes-only filter.
  - `<Walkthrough title="..."><Slide title="Step 1">...</Slide><Slide title="Step 2">...</Slide></Walkthrough>`
    — Interactive Next/Prev guided walkthrough.
  - `<Log>` — Adds interactive level filters (`ALL`/`ERROR`/`WARN`/`INFO`/`DEBUG`) and text search
    inside artifacts.
  - `<Input>`, `<Select>`, `<Slider>`, `<Toggle>`, `<Button>`, `<Divider>` — Theme-aware
    (`--preview-*`) interactive controls.
  - `<NoPrint>...</NoPrint>` and `<PageBreak />` — Hide interactive-only controls from PDF/MHTML
    exports (`data-no-print`) and insert print page breaks.
  - **Live signals bridge (`dovo/ui`)** — `useSignal(key, fallback?)`, `useSignals()`,
    `emitSignal(key, event, payload?)`, `<Slot name="..." fallback="..." />`, and
    `<SignalAction signal="..." event="..." label="..." />` stream thread signals into the sandboxed
    iframe via `postMessage` and route actions through the host's confirmation-gated
    `/api/mdx-signals/dispatch` endpoint (confirmations always render outside the sandbox).
