import type { TerminalViewport } from '@dovo/terminal'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vite-plus/test'
import { LivePillButton, scrolledView } from './terminal-live-pill'

const viewport: TerminalViewport = {
  cols: 80,
  rows: 24,
  top: 100,
  history: 100,
  lines: [],
  metrics: { cellWidth: 8, cellHeight: 16 },
  cursor: { x: 2, y: 23 },
  mouseTracking: false,
  linesFromBottom: 0,
  altScreen: false,
}

it('has nothing to jump to while following output or in a full-screen program', () => {
  expect(scrolledView(viewport)).toBeUndefined()
  expect(scrolledView({ ...viewport, top: 0, history: 0, altScreen: true })).toBeUndefined()
})

it('counts the lines below a scrolled view', () => {
  const scrolled = { ...viewport, top: 60, linesFromBottom: 40, cursor: { x: 2, y: 63 } }
  expect(scrolledView(scrolled)?.linesBelow).toBe(40)
  expect(scrolledView({ ...scrolled, linesFromBottom: undefined })?.linesBelow).toBe(40)
})

it('tells output apart from scrolling', () => {
  const at = (top: number, history: number, column = 2) =>
    scrolledView({
      ...viewport,
      top,
      history,
      linesFromBottom: history - top,
      cursor: { x: column, y: history + 23 - top },
    })?.liveCursor
  expect(at(60, 100)).toBe(at(20, 100))
  expect(at(60, 101)).not.toBe(at(60, 100))
  expect(at(60, 100, 3)).not.toBe(at(60, 100))
})

it('names the action and marks new output', () => {
  const view = { linesBelow: 1204, liveCursor: '1:1' }
  const html = renderToStaticMarkup(<LivePillButton view={view} newOutput onJump={() => {}} />)
  expect(html).toContain(`aria-label="Jump to live output, ${(1204).toLocaleString()} lines below"`)
  expect(html).toContain('data-new-output="true"')
  expect(
    renderToStaticMarkup(
      <LivePillButton view={{ ...view, linesBelow: 1 }} newOutput={false} onJump={() => {}} />,
    ),
  ).toContain('1 line below')
})
