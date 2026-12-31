import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vite-plus/test'
import { TerminalPane } from './terminal-pane'
import { TerminalSession } from './terminal-session'

vi.mock('@dovo/studio-core', async (importOriginal) => {
  const store = {
    connected: true,
    connection: { address: 'http://runtime.local', token: 'token' },
    activeRuntimeId: 'runtime',
    runtimes: [],
    workspace: { tasks: [{ id: 'task', execution: 'local' }], repositories: [] },
    snapshot: { terminals: [{ id: 'shell', taskId: 'task', title: 'Shell', exited: false }] },
    request: async () => ({}),
  }
  return {
    ...(await importOriginal<object>()),
    useWorkspace: () => store,
    useWorkspaceSelector: (select: (value: typeof store) => unknown) => select(store),
  }
})

const searchFields = (html: string) => html.match(/<input[^>]*aria-label="Find[^>]*>/g) ?? []

it('opens one find bar with a match counter and step buttons when find is requested', () => {
  const html = renderToStaticMarkup(<TerminalSession id="shell" active findRequest={1} />)
  expect(searchFields(html)).toHaveLength(1)
  expect(html).toContain('aria-label="Previous match"')
  expect(html).toContain('aria-label="Next match"')
  expect(html).toContain('aria-label="Close find bar"')
})

it('keeps the find bar closed until requested, and in terminals that are not shown', () => {
  expect(searchFields(renderToStaticMarkup(<TerminalSession id="shell" active />))).toEqual([])
  expect(
    searchFields(
      renderToStaticMarkup(<TerminalSession id="shell" active={false} findRequest={1} />),
    ),
  ).toEqual([])
})

it('offers find as a toggle in the pane without a second search field', () => {
  const html = renderToStaticMarkup(<TerminalPane taskId="task" />)
  expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>Find<\/button>/)
  expect(html).toContain('data-terminal-session="shell"')
  expect(searchFields(html)).toEqual([])
})
