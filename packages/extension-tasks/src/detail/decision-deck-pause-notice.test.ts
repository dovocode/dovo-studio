import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vite-plus/test'
import type { Task } from '@dovo/studio-core'
import { DecisionDeckPauseNotice } from './decision-deck-pause-notice'

const workspaceState = {
  connected: true,
  request: vi.fn<() => Promise<unknown>>(),
  snapshot: { decisionDeckSupported: true },
}

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))

vi.mock('@dovo/studio-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dovo/studio-core')>()),
  useStudioHost: () => ({ navigate: vi.fn<(to: string) => void>() }),
}))

vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: (selector: (store: typeof workspaceState) => unknown) =>
    selector(workspaceState),
}))

const baseTask = {
  id: 'task-1',
  title: 'Inference thread',
} as Task

it('renders nothing when the task has no active Decision Deck pause', () => {
  const html = renderToStaticMarkup(createElement(DecisionDeckPauseNotice, { task: baseTask }))
  expect(html).toBe('')
})

it('renders the pause reason with Continue work and Open Decision Deck actions', () => {
  workspaceState.connected = true
  const html = renderToStaticMarkup(
    createElement(DecisionDeckPauseNotice, {
      task: {
        ...baseTask,
        decisionDeckPause: {
          itemId: 'pause-1',
          title: 'Repeated turn error',
          summary: 'Antigravity recorded a provider error for this turn.',
          createdAt: '2027-01-02T02:42:29.410Z',
        },
      },
    }),
  )
  expect(html).toContain('Paused in Decision Deck: Repeated turn error.')
  expect(html).toContain('Antigravity recorded a provider error for this turn.')
  expect(html).toContain('Continue work')
  expect(html).toContain('Open Decision Deck')
})

it('disables Continue work while disconnected', () => {
  workspaceState.connected = false
  const html = renderToStaticMarkup(
    createElement(DecisionDeckPauseNotice, {
      task: {
        ...baseTask,
        decisionDeckPause: {
          itemId: 'pause-1',
          title: 'Repeated turn error',
          summary: 'Repeated turn error',
          createdAt: '2027-01-02T02:42:29.410Z',
        },
      },
    }),
  )
  const continueButton = html.match(/<button[^>]*>Continue work<\/button>/)?.[0] ?? ''
  expect(continueButton).toContain('disabled=""')
})
