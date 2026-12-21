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
})
