import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vite-plus/test'
import type { SovereignApp } from '@dovo/protocol'
import SovereignAppView from './sovereign-app-view'

const at = '2026-12-29T10:00:00.000Z'
const version = (number: number) => ({
  version: number,
  bundleHash: `hash-${number}`,
  summary: `Release ${number}`,
  smokeTestPassed: true,
  createdAt: at,
})
const app = {
  id: 'app-1',
  name: 'Release board',
  description: '',
  activeVersion: 3,
  previousVersion: 2,
  migrations: [],
  versions: [version(1), version(2), version(3)],
  updatedAt: at,
} as unknown as SovereignApp

const fixture = vi.hoisted(() => ({
  clicks: new Map<string, () => void>(),
  request: vi.fn<(path: string, body: unknown) => Promise<unknown>>(),
  reload: vi.fn<() => void>(),
  confirmed: true,
}))
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspace: () => ({ snapshot: {}, activeRuntimeId: 'here' }),
  useStudioHost: () => ({ navigate: () => {} }),
  useConfirmation: () => async () => fixture.confirmed,
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))
vi.mock('@dovo/studio-core/use-fleet', () => ({
  useFleetClient: () => ({
    connected: true,
    request: fixture.request,
    snapshot: { sovereignAppsSupported: true },
    uiText: String,
  }),
  useFleetRead: (feature: string) => ({
    data: feature === 'sovereign-apps' ? { apps: [app] } : undefined,
    unavailable: '',
    error: '',
    loading: false,
    reload: fixture.reload,
  }),
}))
vi.mock('@dovo/studio-ui', async (original) => ({
  ...(await original<typeof import('@dovo/studio-ui')>()),
  Button: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => {
    if (onClick) fixture.clicks.set(renderToStaticMarkup(children), onClick)
    return createElement('button', null, children)
  },
}))

const rollBack = async () => {
  fixture.request.mockClear()
  fixture.reload.mockClear()
  renderToStaticMarkup(createElement(SovereignAppView, { entityId: 'app-1' }))
  fixture.clicks.get('Roll back to v2')?.()
  await new Promise((resolve) => setTimeout(resolve))
}

it('asks for exactly the version that the person confirmed', async () => {
  fixture.request.mockResolvedValue({ app })
  await rollBack()
  expect(fixture.request.mock.calls.map(([path, body]) => [path, body])).toEqual([
    ['/api/sovereign-apps/rollback', { id: 'app-1', targetVersion: 2 }],
  ])
  expect(fixture.reload).toHaveBeenCalledOnce()
})

it('reads the apps again after the computer refuses the rollback', async () => {
  fixture.request.mockRejectedValue(new Error('This app has another version now.'))
  await rollBack()
  expect(fixture.reload).toHaveBeenCalledOnce()
})

it('changes nothing until the person confirms', async () => {
  fixture.confirmed = false
  await rollBack()
  expect(fixture.request).not.toHaveBeenCalled()
})
