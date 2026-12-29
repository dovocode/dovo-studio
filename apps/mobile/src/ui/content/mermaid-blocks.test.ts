import { expect, it } from 'vite-plus/test'
import { androidSafeMarkers, circularArcsToCurves, mermaidBlocks } from './mermaid-blocks'
it('keeps surrounding Markdown and multiple completed diagrams in order', () => {
  const parts = mermaidBlocks(
    'Before\n\n```mermaid\ngraph TD\nA-->B\n```\n\nBetween\n\n~~~mermaid\nsequenceDiagram\nA->>B: Hi\n~~~\nAfter',
  )
  expect(parts.map((p) => p.kind)).toEqual([
    'markdown',
    'mermaid',
    'markdown',
    'mermaid',
    'markdown',
  ])
  expect(parts[1].text).toBe('graph TD\nA-->B')
  expect(parts[3].text).toBe('sequenceDiagram\nA->>B: Hi')
})
it('keeps unfinished fences as source and does not extract literal fences inside code', () => {
  for (const text of [
    '```mermaid\ngraph TD\nA-->B',
    '````text\n```mermaid\ngraph TD\nA-->B\n```\n````',
    '```js\nconst x = "mermaid"\n```',
    '    ```mermaid\n    A-->B\n    ```',
  ])
    expect(mermaidBlocks(text)).toEqual([{ kind: 'markdown', text, offset: 0 }])
})
it('supports longer closing fences, uppercase labels and Windows line endings', () => {
  expect(mermaidBlocks('```MERMAID\r\ngraph LR\r\nA-->B\r\n````').map((p) => p.kind)).toEqual([
    'mermaid',
  ])
})

/** Point on the last cubic curve of the path at its middle. */
function curveMiddles(path: string) {
  let current = [0, 0]
  const middles: number[][] = []
  for (const [, name, rest] of path.matchAll(/([MLC])([^A-Za-z]*)/g)) {
    const n = rest
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (name === 'C')
      middles.push([
        (current[0] + 3 * n[0] + 3 * n[2] + n[4]) / 8,
        (current[1] + 3 * n[1] + 3 * n[3] + n[5]) / 8,
      ])
    current = n.slice(-2)
  }
  return middles
}

it('draws the same circle after it replaces a circular arc', () => {
  // A half circle with radius 10 around 10,0. Clockwise on screen passes above the center.
  const above = circularArcsToCurves('M0 0A10 10 0 0 1 20 0')
  expect(above).not.toMatch(/a/i)
  expect(above.endsWith('20 0')).toBe(true)
  const middles = curveMiddles(above)
  expect(middles).toHaveLength(2)
  for (const [x, y] of middles) {
    expect(Math.hypot(x - 10, y)).toBeCloseTo(10, 1)
    expect(y).toBeLessThan(0)
  }
  for (const [, y] of curveMiddles(circularArcsToCurves('M0 0A10 10 0 0 0 20 0')))
    expect(y).toBeGreaterThan(0)
})

it('follows the large arc flag and grows a radius that is too small', () => {
  // Three quarters of a circle around 0,0 from 10,0 to 0,-10.
  const large = curveMiddles(circularArcsToCurves('M10 0A10 10 0 1 1 0 -10'))
  expect(large).toHaveLength(3)
  for (const [x, y] of large) expect(Math.hypot(x, y)).toBeCloseTo(10, 1)
  // The points are 20 apart, so radius 1 becomes 10.
  for (const [x, y] of curveMiddles(circularArcsToCurves('M0 0A1 1 0 0 1 20 0')))
    expect(Math.hypot(x - 10, y)).toBeCloseTo(10, 1)
})

it('reads relative arcs, compact flags and the commands around them', () => {
  const path = circularArcsToCurves('M5 5h5a5 5 0 0110 0v5S30 20 40 10z')
  expect(path).toMatch(/^M5 5h5C/)
  expect(path).toContain('20 5v5S30 20 40 10z')
  // S right after an arc starts at the current point instead of mirroring the new curve.
  expect(circularArcsToCurves('M0 0A5 5 0 0 1 10 0S20 10 30 0')).toMatch(/C10 0 20 10 30 0$/)
})

it('leaves ellipses, straight paths and unreadable data unchanged', () => {
  for (const data of [
    'M0 0A20 6 0 0 1 40 0',
    'M0 0L10 10Z',
    'M0 0A5 5 0 0',
    'M0 0 & A1 1 0 0 1 2 2',
  ])
    expect(circularArcsToCurves(data)).toBe(data)
})

it('rewrites arcs only in an SVG that uses markers', () => {
  const arc = 'M0 0A5 5 0 0 1 10 0'
  const marked = `<svg><marker id="m"><path d='${arc}'/></marker><path id="edge" marker-end="url(#m)" d="${arc}"/></svg>`
  const safe = androidSafeMarkers(marked)
  expect(safe).not.toMatch(/d=["'][^"']*A/)
  expect(safe).toContain('id="edge" marker-end="url(#m)"')
  const plain = `<svg><path class="pele-marker" d="${arc}"/></svg>`
  expect(androidSafeMarkers(plain)).toBe(plain)
})
