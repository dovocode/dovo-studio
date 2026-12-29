import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import { decode, unifiedMdxBlockSpecSchema } from '@dovo/protocol'
import { UnifiedBlockView, unifiedBlock } from './unified-block'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))

const render = (spec: Parameters<typeof UnifiedBlockView>[0]['spec']) =>
  renderToStaticMarkup(createElement(UnifiedBlockView, { spec }))

const blocks = {
  Checklist: unifiedBlock(
    'Checklist',
    [
      { label: 'Typecheck', status: 'pass' },
      { label: 'Lint', status: 'fail', note: 'One error' },
    ],
    { title: 'Checks' },
  ),
  Steps: unifiedBlock(
    'Steps',
    [{ title: 'Add the schema', status: 'done', detail: 'Two files' }, { title: 'Add the UI' }],
    { title: 'Stack' },
  ),
  Table: unifiedBlock(
    'Table',
    [
      { Model: 'Opus', Passed: 3 },
      { Model: 'Local', Passed: 1, Cost: null },
    ],
    { title: 'Results' },
  ),
  MetricGrid: unifiedBlock('MetricGrid', [{ label: 'Merged pull requests', value: 4 }], {
    title: 'Morning brief',
  }),
  Finding: unifiedBlock(
    'Finding',
    [
      {
        severity: 'high',
        title: 'Lost update',
        file: 'src/store.ts',
        line: 12,
        detail: 'Two tabs',
      },
    ],
    { title: 'Findings' },
  ),
}

describe('unified MDX block adapter', () => {
  it.each(Object.entries(blocks))('builds a canonical and labelled %s block', (kind, spec) => {
    expect(decode(unifiedMdxBlockSpecSchema, spec)).toEqual(spec)
    const html = render(spec)
    expect(html).toContain(`role="group" aria-label="${spec.title}" data-unified-block="${kind}"`)
    expect(html.split(`>${spec.title}<`)).toHaveLength(2)
  })

  it('states the result of each check in text, not only in color', () => {
    const html = render(blocks.Checklist)
    expect(html).toContain('<ul')
    expect(html).toContain('role="img" aria-label="Passed"')
    expect(html).toContain('role="img" aria-label="Failed"')
    expect(html).toContain('One error')
  })

  it('renders steps as an ordered list with their state', () => {
    const html = render(blocks.Steps)
    expect(html).toContain('<ol')
    expect(html).toContain('aria-label="Done"')
    expect(html).toContain('aria-label="Pending"')
    expect(html).toContain('Two files')
  })

  it('builds table columns from every row and leaves missing cells empty', () => {
    const html = render(blocks.Table)
    expect([...html.matchAll(/<th [^>]*>([^<]*)</g)].map((match) => match[1])).toEqual([
      'Model',
      'Passed',
      'Cost',
    ])
    expect(html).toContain('<table')
    expect(html).not.toContain('null')
  })

  it('keeps a finding next to its file and line', () => {
    expect(render(blocks.Finding)).toContain('src/store.ts:12')
  })

  it('reports items it cannot read and still shows the valid items', () => {
    const html = render({
      ...blocks.Checklist,
      items: [...blocks.Checklist.items, { label: 3 }, { status: 'pass' }],
    })
    expect(html).toContain('Typecheck')
    expect(html).toContain('2 items have a format this version cannot show.')
  })

  it('accepts a grouping role but never overrides the native list or table role', () => {
    expect(render({ ...blocks.Table, ariaRole: 'region' })).toContain('role="region"')
    expect(render({ ...blocks.Table, ariaRole: 'button' })).toContain('role="group"')
  })

  it('shows an empty state', () => {
    expect(render(unifiedBlock('Finding', [], { title: 'Findings' }))).toContain(
      'Nothing to show yet.',
    )
  })
})
