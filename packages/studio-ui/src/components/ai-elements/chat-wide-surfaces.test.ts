import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { parseMdxUiBlock } from '@dovo/protocol'
import { MdxUiBlockView } from './mdx-ui-blocks'

describe('desktop wider chat surfaces for tables and HTML views (#161)', () => {
  it('defines container-query breakout rules without page overflow or nested collisions', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../../styles/base.css'), 'utf8')
    expect(css).toContain('container: conversation / inline-size;')
    expect(css).toContain('overflow-x: hidden;')
    expect(css).toContain("[data-chat-wide-surface='table']:not([data-wide-constrained='true'])")
    expect(css).toContain("[data-chat-wide-surface='html']:not([data-wide-constrained='true'])")
    expect(css).toContain('calc(100cqi - 2 * var(--studio-chat-gutter))')
    expect(css).toContain('margin-inline: calc((100% - var(--studio-wide-track)) / 2);')
    expect(css).toContain('min-width: min(100%, var(--studio-chat-column-min));')
    expect(css).toContain('@container conversation (min-width: 54rem)')
  })

  it('wraps MDX tables with data-chat-wide-surface and marks nested grids and cards', () => {
    const tableSource = `<Table title="Benchmark" columns={["Name", "QPS", "P99", "Memory", "Notes"]}><TableRow cells={["A", "120k", "1.2ms", "32MB", "Fast path"]} /></Table>`
    const block = parseMdxUiBlock(tableSource)
    expect(block).toBeTruthy()
    const html = renderToStaticMarkup(
      createElement(MdxUiBlockView, { block: block!, source: tableSource }),
    )
    expect(html).toContain('data-chat-wide-surface="table"')
    expect(html).toContain('data-chat-wide-table-inner="true"')
    expect(html).toContain('data-mdx-table-scroll="true"')

    const nestedSource = `<Grid cols={2}><Card title="One"><Table columns={["K", "V"]}><TableRow cells={["a", "b"]} /></Table></Card></Grid>`
    const nested = parseMdxUiBlock(nestedSource)
    expect(nested).toBeTruthy()
    const nestedHtml = renderToStaticMarkup(
      createElement(MdxUiBlockView, { block: nested!, source: nestedSource }),
    )
    expect(nestedHtml).toContain('data-mdx-grid="true"')
    expect(nestedHtml).toContain('data-mdx-card="true"')
  })
})
