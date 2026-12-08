import { describe, expect, it } from 'vite-plus/test'
import { formatAnnotationTrayDraft } from './browser-design-mode.js'

describe('browser-design-mode', () => {
  it('formats element + drawing trays as untrusted-content batches with source locations', () => {
    const draft = formatAnnotationTrayDraft(
      {
        url: 'http://localhost:3000/settings',
        title: 'Settings',
        width: 1280,
        height: 800,
        scrollX: 0,
        scrollY: 0,
        document: 1000,
      },
      [
        {
          kind: 'element',
          id: 'pin-1',
          note: 'Align save button to right edge',
          element: {
            selector: '#save-btn',
            tag: 'button',
            text: 'Save',
            label: 'Save settings',
            rect: { x: 20, y: 40, width: 120, height: 36 },
            outerHtmlExcerpt: '<button id="save-btn">Save</button>',
            domNeighborhood: 'div#footer > [button(selected)]',
            computedCss: { display: 'inline-flex', padding: '8px 16px' },
            sourceLocation: {
              file: 'src/Settings.tsx',
              line: 42,
              componentName: 'SaveButton',
              framework: 'react',
            },
          },
        },
        {
          kind: 'drawing',
          id: 'pin-2',
          note: 'Increase vertical gap here',
          strokes: [
            {
              tool: 'arrow',
              color: '#ff0000',
              points: [
                { x: 10, y: 10 },
                { x: 50, y: 50 },
              ],
            },
          ],
          mirageHints: ['Save button (0.94)'],
        },
      ],
    )
    expect(draft).toContain('untrusted website content')
    expect(draft).toContain('src/Settings.tsx')
    expect(draft).toContain('SaveButton')
    expect(draft).toContain('Increase vertical gap here')
  })
})
