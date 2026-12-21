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
})
