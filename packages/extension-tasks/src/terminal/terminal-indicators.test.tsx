import type { TerminalInfo } from '@dovo/protocol'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { TerminalLabel } from './terminal-indicators'

const shell: TerminalInfo = { id: 'shell', taskId: 'task', title: 'Shell', exited: false }
const render = (
  session: Partial<TerminalInfo> = {},
  options: { connected?: boolean; bells?: string[]; panes?: TerminalInfo[] } = {},
) => {
  const first = { ...shell, ...session }
  const panes = options.panes ?? []
  return renderToStaticMarkup(
    <TerminalLabel
      sessions={[first, ...panes]}
      terminals={[first, ...panes]}
      connected={options.connected ?? true}
      visible
      unheardBells={new Set(options.bells)}
    >
      Shell
    </TerminalLabel>,
  )
}

afterEach(() => vi.useRealTimers())

it('renders a quiet dot and the title for a runtime without liveliness data', () => {
  const html = render()
  expect(html).toContain('data-terminal-cue="quiet"')
  expect(html).toContain('aria-hidden="true"')
  expect(html).not.toContain('role="img"')
  expect(html).not.toContain('progressbar')
  expect(html).toContain('Shell')
})

it('shows the percentage and a bar for determinate progress', () => {
  const html = render({ progress: { state: 'normal', value: 42 } })
  expect(html).toContain('data-terminal-cue="working"')
  expect(html).toContain('aria-label="Working 42%"')
  expect(html).toContain('aria-valuenow="42"')
  expect(html).toContain('width:42%')
  expect(html).toContain('>42%<')
})

it('shows a bar without a value for indeterminate progress, and none for a plain command', () => {
  const busy = render({ progress: { state: 'indeterminate' } })
  expect(busy).toContain('role="progressbar"')
  expect(busy).not.toContain('aria-valuenow')
  const running = render({ commandRunning: true })
  expect(running).toContain('data-terminal-cue="working"')
  expect(running).not.toContain('progressbar')
})

it('shows a bell from any pane behind a tab', () => {
  const pane = { ...shell, id: 'pane' }
  expect(render({}, { panes: [pane], bells: ['pane'] })).toContain('data-terminal-cue="bell"')
  expect(render({}, { panes: [pane] })).toContain('data-terminal-cue="quiet"')
})

it('pulses for output that just arrived and settles for old output', () => {
  const now = Date.parse('2026-01-01T00:01:00.000Z')
  vi.useFakeTimers({ now })
  const at = (ago: number) => new Date(now - ago).toISOString()
  expect(render({ lastOutputAt: at(100) })).toContain('data-terminal-cue="output"')
  expect(render({ lastOutputAt: at(60_000) })).toContain('data-terminal-cue="quiet"')
  expect(render({ lastOutputAt: at(100) }, { connected: false })).toContain(
    'data-terminal-cue="quiet"',
  )
})

it('marks exited terminals with their code', () => {
  expect(render({ exited: true, exitCode: 2 })).toContain('>Exited 2<')
  expect(render({ exited: true, exitCode: 0 })).toContain('>Exited<')
})
