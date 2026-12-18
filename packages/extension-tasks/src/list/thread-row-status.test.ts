import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { ThreadRowStatus } from './thread-row-status'

describe('ThreadRowStatus', () => {
  it('omits the status icon for open Ready threads while keeping the age', () => {
    const iconTime = renderToStaticMarkup(
      createElement(ThreadRowStatus, {
        state: 'Ready',
        label: 'Ready',
        age: '1h',
        tone: 'neutral',
        format: 'icon-time',
      }),
    )
    expect(iconTime).not.toContain('studio-thread-status-icon')
    expect(iconTime).toContain('>1h<')

    const iconLabelTime = renderToStaticMarkup(
      createElement(ThreadRowStatus, {
        state: 'Ready',
        label: 'Ready',
        age: '1h',
        tone: 'neutral',
        format: 'icon-label-time',
      }),
    )
    expect(iconLabelTime).not.toContain('studio-thread-status-icon')
    expect(iconLabelTime).toContain('>Ready<')
    expect(iconLabelTime).toContain('· 1h')

    const defaultOpen = renderToStaticMarkup(
      createElement(ThreadRowStatus, {
        state: '',
        label: '1h ago',
        age: '1h',
        tone: 'neutral',
      }),
    )
    expect(defaultOpen).not.toContain('studio-thread-status-icon')
    expect(defaultOpen).toContain('>1h<')
  })

  it('keeps status icons for active and explicit states', () => {
    for (const state of ['Working', 'Done', 'Needs input', 'Failed', 'Waiting', 'Offline']) {
      const html = renderToStaticMarkup(
        createElement(ThreadRowStatus, {
          state,
          label: state,
          age: '2m',
          tone: 'neutral',
          format: 'icon-time',
        }),
      )
      expect(html).toContain('studio-thread-status-icon')
      expect(html).toContain('>2m<')
    }
  })
})
