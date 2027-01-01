import { expect, it, vi } from 'vite-plus/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { resolveSettingsTarget } from '@dovo/protocol'
import { SettingsScopePage } from './settings-scope-page'

const target = { environmentId: 'server', projectId: 'git:team/app' }
const computer = { profile: { id: 'server' }, connected: false, name: 'Office' }
let answered = false

vi.mock('@dovo/studio-core', async (load) => ({
  ...(await load<typeof import('@dovo/studio-core')>()),
  useStudioHost: () => ({}),
  useSettingsTarget: () => {
    const sources = [
      { ...computer, snapshot: answered ? { workspace: { repositories: [] } } : null },
    ]
    return {
      target,
      sources,
      ...resolveSettingsTarget(sources, target),
      pendingComputer: answered ? undefined : computer,
    }
  },
}))

it('preserves the selected project while waiting for the computer to confirm it is missing', () => {
  const children = vi.fn<() => null>(() => null)
  const render = () =>
    renderToStaticMarkup(
      createElement(SettingsScopePage, { title: 'Agents', description: '', children }),
    )
  const waiting = render()
  expect(waiting).toContain('Waiting for Office')
  expect(waiting).toContain('Loading selected project')
  expect(waiting).not.toContain('unavailable')
  answered = true
  expect(render()).toContain('Project unavailable on this computer')
  expect(children).not.toHaveBeenCalled()
})
