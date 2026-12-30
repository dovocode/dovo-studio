import { expect, it, vi } from 'vite-plus/test'
import type { StudioNavigation, StudioView } from '@dovo/studio-core'
import type { KnowledgeSearchHit, PinnedSovereignAppLink } from '@dovo/protocol'
import {
  desktopPinnedApps,
  knowledgeCommands,
  localToolCommands,
  pendingDecisionTotal,
} from './local-tool-commands'
import { paletteCommands } from './navigation-commands'

const uiText = (text: string, values?: Record<string, unknown>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key]))
const governance: StudioView & { extensionId: string } = {
  id: 'governance-tools',
  extensionId: 'dovo.settings',
  title: 'Governance & local tools',
  icon: 'runtime',
  order: 0,
  navigationGroup: 'settings',
  keywords: 'egress vaults',
  load: async () => ({ default: () => null }),
}
const app = (id: string, pinnedDesktop: boolean): PinnedSovereignAppLink => ({
  id,
  slug: id,
  name: `App ${id}`,
  activeVersion: 1,
  status: 'running',
  pinnedDesktop,
  pinnedMobile: true,
})
const commands = (input: Partial<Parameters<typeof localToolCommands>[0]> = {}) => {
  const navigate = vi.fn<(target: StudioNavigation) => unknown>()
  const list = localToolCommands({
    views: [governance],
    pinnedApps: [],
    pendingDecisions: 0,
    navigate,
    uiText,
    ...input,
  })
  return { list, navigate }
}

it('pins only the apps that were pinned to Desktop', () => {
  const pinnedSovereignApps = [app('one', true), app('two', false)]
  expect(desktopPinnedApps({ pinnedSovereignApps }).map(({ id }) => id)).toEqual(['one'])
  expect(desktopPinnedApps({})).toEqual([])
  expect(desktopPinnedApps(null)).toEqual([])
})

it('opens each tool and each pinned app from the launcher', () => {
  const { list, navigate } = commands({
    pinnedApps: [{ viewId: 'sovereign-app-runner', entityId: 'one', title: 'App one' }],
  })
  expect(list.map(({ title }) => title)).toEqual([
    'Decision deck',
    'Governance & local tools',
    'App one',
  ])
  list.forEach((command) => command.run())
  expect(navigate.mock.calls.map(([target]) => target)).toEqual([
    { viewId: 'decision-deck' },
    { viewId: 'governance-tools' },
    { viewId: 'sovereign-app-runner', entityId: 'one' },
  ])
})

it('shows a count only while decisions wait, and hides the deck without support', () => {
  expect(commands({ pendingDecisions: 3 }).list[0].subtitle).toBe('3 waiting')
  expect(commands({ pendingDecisions: 0 }).list[0].subtitle).toBeUndefined()
  expect(commands({ pendingDecisions: undefined }).list.map(({ title }) => title)).toEqual([
    'Governance & local tools',
  ])
})

it('replaces the generic settings entry instead of listing Governance twice', () => {
  const merged = paletteCommands({
    views: [governance],
    availability: {
      botsOverviewEnabled: false,
      browserWorkspaceEnabled: true,
      unifiedWorkspaceEnabled: false,
      artifactsEnabled: false,
      showIssues: false,
      showJira: false,
    },
    openSection: () => {},
    threadCommands: [],
    openThreadCommand: () => {},
    extra: commands().list,
    registered: [],
  })
  expect(merged.filter(({ title }) => title.includes('Governance'))).toHaveLength(1)
})

it('counts decisions on online computers once', () => {
  type Input = Parameters<typeof pendingDecisionTotal>[0]
  type Runtime = Input['runtimes'][number]
  const runtime = (id: string, connected: boolean, pendingDecisionCount: number) =>
    ({ profile: { id }, connected, snapshot: { pendingDecisionCount } }) as Runtime
  const input: Input = {
    runtimes: [runtime('here', true, 9), runtime('nas', true, 2), runtime('old', false, 5)],
    snapshot: { pendingDecisionCount: 1 } as Input['snapshot'],
    activeRuntimeId: 'here',
    connected: true,
  }
  expect(pendingDecisionTotal(input)).toBe(3)
  expect(pendingDecisionTotal({ ...input, connected: false })).toBe(2)
})

const hit = (input: Partial<KnowledgeSearchHit>): KnowledgeSearchHit => ({
  documentId: 'doc',
  kind: 'thread_summary',
  title: 'Retry webhooks',
  snippet: 'Use one\n  idempotency key.',
  score: 1,
  ftsScore: 1,
  vectorScore: 1,
  ...input,
})

it('gives every passage its own ID, also for one document on two computers', () => {
  const commandsOf = (runtimeId: string) =>
    knowledgeCommands([hit({}), hit({ snippet: 'Second passage' })], {
      runtimeId,
      threadIds: new Set(),
      openThread: () => {},
      copy: () => {},
      uiText,
    })
  const ids = [...commandsOf('here'), ...commandsOf('nas')].map(({ id }) => id)
  expect(new Set(ids).size).toBe(4)
})

it('opens the thread behind a summary and copies every other record', () => {
  const openThread = vi.fn<(id: string) => void>()
  const copy = vi.fn<(text: string) => void>()
  const [summary, lesson] = knowledgeCommands(
    [
      hit({ documentId: 'a', sourceRef: 'task-1' }),
      hit({ documentId: 'b', kind: 'episodic_lesson', sourceRef: 'removed-task' }),
    ],
    { runtimeId: 'here', threadIds: new Set(['task-1']), openThread, copy, uiText },
  )
  expect(summary.title).toBe('Retry webhooks')
  expect(summary.subtitle).toBe('Use one idempotency key.')
  summary.run()
  expect(openThread).toHaveBeenCalledWith('task-1')
  expect(copy).not.toHaveBeenCalled()
  expect(lesson.title).toBe('Copy Retry webhooks')
  lesson.run()
  expect(copy).toHaveBeenCalledWith('Use one\n  idempotency key.')
})
