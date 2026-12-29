import { expect, it } from 'vite-plus/test'
import { logWindow } from './log-window'

const log = (count: number) =>
  Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n')

it('shows the last lines of a 50,000-line log and says that earlier lines exist', () => {
  const view = logWindow(log(50_000))
  const lines = view.text.split('\n')
  expect(lines).toHaveLength(200)
  expect([lines[0], lines.at(-1)]).toEqual(['line 49801', 'line 50000'])
  expect(view.earlier).toBe(true)
})

it('adds earlier lines above the same end', () => {
  const lines = logWindow(log(50_000), 400).text.split('\n')
  expect([lines.length, lines[0], lines.at(-1)]).toEqual([400, 'line 49601', 'line 50000'])
})

it('follows new output while the command runs', () => {
  expect(logWindow(`${log(300)}\nnewest`).text.endsWith('line 300\nnewest')).toBe(true)
})

it('shows a short log completely', () => {
  for (const text of ['', 'one', log(200), `${log(200)}\n`])
    expect(logWindow(text)).toEqual({ text, earlier: false })
})

it('limits one giant line without cutting an emoji in half', () => {
  const view = logWindow('😀'.repeat(50_001))
  expect(view.earlier).toBe(true)
  expect(view.text.length).toBeLessThanOrEqual(200 * 160)
  expect(view.text.startsWith('😀')).toBe(true)
  expect(logWindow(`a${'😀'.repeat(50_000)}x`).text.startsWith('😀')).toBe(true)
})
