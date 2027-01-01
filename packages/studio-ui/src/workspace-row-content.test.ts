import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { defaultWorkspaceRowLayouts, type WorkspaceRowLayout } from '@dovo/protocol'
import { WorkspaceRowContent } from './workspace-row-content'

describe('WorkspaceRowContent', () => {
  it('merges adjacent project and branch into one shrinkable inline run and keeps right badges non-shrinkable', () => {
    const layout: WorkspaceRowLayout = {
      ...defaultWorkspaceRowLayouts.thread,
      statusFormat: 'icon-time',
    }
    const html = renderToStaticMarkup(
      createElement(WorkspaceRowContent, {
        layout,
        values: {
          icon: { content: createElement('span', null, 'MI') },
          title: { text: 'Propose user-friendly permissions for runtime tools' },
          status: { content: createElement('span', null, '1d') },
          project: { text: 'milence-it-eng/milence-platform' },
          branch: {
            text: 'docs-permissions',
            label: 'dovo/docs-permissions',
            icon: createElement('svg'),
          },
          pulls: { content: createElement('span', null, '#1146') },
          provider: { text: 'Antigravity', icon: createElement('svg') },
          computer: { text: 'Studio Mac', icon: createElement('svg') },
        },
      }),
    )

    expect(html).toContain('data-row-pair="project-branch"')
    expect(html).toContain('data-row-field="project"')
    expect(html).toContain('data-row-field="branch"')
    expect(html).toContain('aria-label="dovo/docs-permissions"')
    expect(html).toContain('> · <')
    expect(html).not.toContain('max-w-[58%]')
    expect(html).not.toContain('min-w-1 grow')
    expect(html).toMatch(
      /data-row-line="bottom"[^>]*w-full min-w-0 items-center gap-1 overflow-hidden/,
    )
    expect(html).toMatch(/aria-hidden="true" class="min-w-0 flex-1"/)
    expect(html).toMatch(/data-row-field="pulls"[^>]*shrink-0/)
    expect(html).toMatch(/data-row-field="provider"[^>]*shrink-0/)
    expect(html).toMatch(/data-row-field="computer"[^>]*shrink-0/)
    expect(html).toMatch(/data-row-field="status"[^>]*shrink-0/)
  })

  it('keeps standalone project and branch shrinkable without a fixed minimum width', () => {
    const layout = defaultWorkspaceRowLayouts.terminal
    const html = renderToStaticMarkup(
      createElement(WorkspaceRowContent, {
        layout,
        values: {
          title: { text: 'Shell' },
          project: { text: 'milence-it-eng/milence-platform' },
          branch: {
            text: '/projects/milence',
            keepIcon: true,
            icon: createElement('svg'),
          },
          computer: { text: 'Studio Mac', icon: createElement('svg') },
        },
      }),
    )

    expect(html).not.toContain('data-row-pair="project-branch"')
    const projectMatch = html.match(/<span[^>]*data-row-field="project"[^>]*>/)
    const branchMatch = html.match(/<span[^>]*data-row-field="branch"[^>]*>/)
    expect(projectMatch?.[0]).not.toContain('shrink-0')
    expect(projectMatch?.[0]).not.toContain('max-w-[58%]')
    expect(branchMatch?.[0]).not.toContain('min-w-8')
  })

  it('trims trailing spacers, keeps leading spacers, and avoids fighting title flex-1 when a spacer is on the top line', () => {
    const withoutRightItems = renderToStaticMarkup(
      createElement(WorkspaceRowContent, {
        layout: defaultWorkspaceRowLayouts.thread,
        values: {
          title: { text: 'Local only' },
          project: { text: 'fp-pipeline' },
          branch: { text: 'main' },
        },
      }),
    )
    expect(withoutRightItems).not.toContain('class="min-w-0 flex-1"')

    const rightOnly = renderToStaticMarkup(
      createElement(WorkspaceRowContent, {
        layout: defaultWorkspaceRowLayouts.thread,
        values: {
          title: { text: 'Scratch thread' },
          computer: { text: 'Studio Mac', icon: createElement('svg') },
        },
      }),
    )
    expect(rightOnly).toContain('class="min-w-0 flex-1"')

    const topWithSpacer: WorkspaceRowLayout = {
      ...defaultWorkspaceRowLayouts.thread,
      lines: {
        ...defaultWorkspaceRowLayouts.thread.lines,
        top: ['icon', 'title', 'spacer-1', 'status'],
        bottom: ['project', 'branch'],
      },
    }
    const html = renderToStaticMarkup(
      createElement(WorkspaceRowContent, {
        layout: topWithSpacer,
        values: {
          title: { text: 'Spaced title' },
          status: { text: 'Waiting', time: '1d' },
        },
      }),
    )
    const titleTag = html.match(/<span[^>]*data-row-field="title"[^>]*>/)?.[0] ?? ''
    expect(titleTag).not.toContain('flex-1')
    expect(titleTag).toContain('shrink')
  })
})
