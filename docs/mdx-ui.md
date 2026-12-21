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

## Inline component reference (49 components)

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

## Sandboxed MDX artifacts (`format: "mdx"`)

When creating an artifact with `artifact_create`, `format` defaults to `"mdx"`. The runtime compiles
single-file `.mdx` or multi-file folders (`entrypoint: "index.mdx"` + relative
`.tsx`/`.ts`/`.jsx`/`.js`/`.css`/`.json`/assets) using `@mdx-js/mdx`, `remark-gfm`, and `esbuild`.

- Allowed imports: `'react'`, `'dovo/ui'`, and relative files inside the artifact folder. External
  npm packages and host filesystem imports (`node:fs`, etc.) are rejected.
- All 49 inline components above are pre-injected into MDX scope (including helper components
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
