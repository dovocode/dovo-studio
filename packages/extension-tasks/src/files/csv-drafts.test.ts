import { createElement } from 'react'
import type { ChangedFile } from '@dovo/protocol'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { mount } from '@dovo/extension-runtime/testing'
import { SavedFilePreview } from './saved-file-preview'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText:
    () =>
    (text: string, values: Record<string, unknown> = {}) =>
      text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])),
}))
vi.mock('@dovo/studio-ui', () => ({ Button: 'button', ChoicePicker: 'select', Input: 'input' }))
vi.mock('./saved-file-diff', () => ({
  CheckpointDiff: ({ headerActions }: { headerActions: unknown }) => headerActions,
  HighlightedCodeExcerpt: () => null,
}))
vi.mock('../chat/competitive-workspace-ui', () => ({ HtmlArtifactSearchAndCommentBar: () => null }))

let disk: Record<string, string>
const request = vi.fn(async (endpoint: string, input: Record<string, string>) => {
  const path = input.path!
  if (endpoint === '/api/tasks/files/write') {
    if (disk[path] !== input.expectedContents)
      throw new Error('This file changed on disk. Reload it before saving.')
    disk[path] = input.contents!
    return {}
  }
  const text = disk[path]!
  return { before: null, after: { kind: 'text', text, size: text.length, truncated: false } }
})
vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: (select: (store: unknown) => unknown) =>
    select({
      request,
      activeRuntimeId: 'runtime',
      connected: true,
      snapshot: { richDataViewersSupported: true },
    }),
}))

let task = 0
beforeEach(() => {
  task++
  disk = { 'prices.csv': 'plan,price\nteam,10\n', 'notes.csv': 'note\nhello\n' }
  request.mockClear()
})
/** The review pane keys each preview by its path, so choosing a file mounts a new preview. */
const preview = (path: string) =>
  createElement(SavedFilePreview, {
    key: path,
    file: { path, before: '', after: '', viewed: false } satisfies ChangedFile,
    taskId: `thread-${task}`,
    working: true,
  })
async function openTable(screen: ReturnType<typeof mount>, name = 'Open table view') {
  await vi.waitFor(() => expect(screen.find(name)).toBeDefined())
  screen.click(name)
}
const price = (screen: ReturnType<typeof mount>) => screen.find('price, row 1')?.props.value
const writes = () => request.mock.calls.filter(([endpoint]) => endpoint.endsWith('/write'))

it('keeps unsaved cells after another file is opened, then saves them', async () => {
  const screen = mount(preview('prices.csv'))
  await openTable(screen)
  screen.type('price, row 1', '12')
  screen.update(preview('notes.csv'))
  await openTable(screen)
  expect(screen.get('note, row 1').props.value).toBe('hello')
  screen.update(preview('prices.csv'))
  await openTable(screen, 'Open table view (unsaved edits)')
  expect(price(screen)).toBe('12')
  screen.click('Save')
  await vi.waitFor(() => expect(disk['prices.csv']).toContain('team,12'))
})

it('refuses to overwrite a file that changed after editing began', async () => {
  const screen = mount(preview('prices.csv'))
  await openTable(screen)
  screen.type('price, row 1', '12')
  disk['prices.csv'] = 'plan,price\nteam,10\nenterprise,90\n'
  screen.update(preview('notes.csv'))
  screen.update(preview('prices.csv'))
  await openTable(screen, 'Open table view (unsaved edits)')
  expect(screen.text()).toContain('This file changed on disk after you started editing.')
  screen.click('Save')
  await vi.waitFor(() => expect(screen.text()).toContain('Reload it before saving.'))
  expect(writes()[0]![1].expectedContents).toBe('plan,price\nteam,10\n')
  expect(disk['prices.csv']).toContain('enterprise,90')
  expect(price(screen)).toBe('12')
  screen.click('Revert')
  expect(price(screen)).toBe('10')
  expect(screen.get('plan, row 2').props.value).toBe('enterprise')
})

it('keeps an edit made after reopening the file while the first save was still running', async () => {
  let finish = () => {}
  const screen = mount(preview('prices.csv'))
  await openTable(screen)
  screen.type('price, row 1', '12')
  request.mockImplementationOnce(
    (_, input) =>
      new Promise((resolve) => {
        finish = () => {
          disk[input.path!] = input.contents!
          resolve({} as never)
        }
      }),
  )
  screen.click('Save')
  screen.update(preview('notes.csv'))
  screen.update(preview('prices.csv'))
  await openTable(screen, 'Open table view (unsaved edits)')
  screen.type('price, row 1', '15')
  finish()
  await vi.waitFor(() => expect(disk['prices.csv']).toContain('team,12'))
  await Promise.resolve()
  expect(price(screen)).toBe('15')
  screen.click('Save')
  await vi.waitFor(() => expect(disk['prices.csv']).toContain('team,15'))
})
