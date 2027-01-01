import { Effect } from 'effect'
import { decode, pullActionSchema, type PullDetail } from '@dovo/protocol'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { elements, hooks } from '../tasks/test-hooks'
import { CreateGithub } from './connections/create-github'
import { CreatePull } from './pulls/list/create-pull'
import { PullChanges } from './pulls/detail/pull-changes'
import { PullActionSheet } from './pulls/list/pull-actions'
import { quickApprove } from './pulls/detail/quick-approve'

const call = vi.fn<() => Promise<unknown>>()
const callEffect = vi.fn(() => Effect.succeed({ number: 7 }))
const readEffect = vi.fn(() => Effect.fail(new Error('Git refused this folder')))
const options = vi.fn(() => Effect.succeed({ draft: false }))
let selected = 'a.ts'
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>()
  const { hooks } = await import('../tasks/test-hooks')
  return { ...react, ...hooks }
})
vi.mock('react-native', () => ({ View: 'View', useWindowDimensions: () => ({ height: 800 }) }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  InterfaceText: 'I18n',
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('../runtime/connection/provider', () => ({
  useRuntime: () => ({ connected: true, readEffect, callEffect }),
}))
vi.mock('../runtime/connection/selector', () => ({
  sameRuntimeSlice: () => true,
  useSelectedRuntime: () => ({ call, pullFileLoadingSupported: true }),
}))
vi.mock('../runtime/state/application-state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('../runtime/state/detail-draft-storage', () => ({ detailDraftStorage: {} }))
vi.mock('../runtime/state/detail-drafts', () => ({
  computerIntegrationDraftKey: () => 'repo',
  createDetailDrafts: () => ({}),
  useDetailDraft: () => ({
    draft: {
      repositoryId: 'repo',
      title: 'Title',
      body: '',
      head: 'topic',
      base: 'main',
      draft: true,
      selected,
      expanded: [],
    },
    setField: (_: string, value: string) => {
      selected = value
    },
    clear() {},
  }),
}))
vi.mock('../runtime/preferences/app-preferences', () => ({}))
vi.mock('./source-reader', () => ({
  useSourceReader: () => ({ readEffect: options, ready: true }),
}))
vi.mock('./review/use-file-review', () => ({ useFileReview: () => ({}) }))
vi.mock('./review/organize-review', () => ({ MobileOrganizeReview: 'Organize' }))
vi.mock('./review/file-review', () => ({ MobileFileReview: 'Review' }))
vi.mock('./pulls/detail/pull-comments', () => ({}))
vi.mock('../tasks/preview/diff-view', () => ({}))
vi.mock('../ui/content/draft-storage-notice', () => ({ DraftStorageNotice: 'Notice' }))
vi.mock('../ui/content/change-summary', () => ({ ChangeSummary: 'Summary' }))
vi.mock('../ui/content/file-tree', () => ({ MobileFileTree: 'Tree' }))
vi.mock('../ui/content/text', () => ({ Text: 'Text' }))
vi.mock('../ui/controls/action', () => ({ Action: 'Action' }))
vi.mock('../ui/controls/use-action', () => ({ useAction: () => ({}) }))
vi.mock('../ui/controls/icon', () => ({ Icon: 'Icon' }))
vi.mock('../ui/controls/choice', () => ({ Choice: 'Choice' }))
vi.mock('../ui/controls/field', () => ({ Field: 'Field' }))
vi.mock('../ui/controls/switch', () => ({ Switch: 'Switch' }))
vi.mock('../ui/layout/sheet', () => ({ Sheet: 'Sheet' }))
vi.mock('../ui/theme', () => ({ useTheme: () => ({ styles: {}, colors: {} }) }))

beforeEach(() => {
  hooks.reset()
  vi.clearAllMocks()
})
const detail: PullDetail = {
  pull: {
    number: 7,
    connectionId: 'default',
    provider: 'gitlab',
    state: 'open',
    draft: false,
    title: 'PR',
    url: 'https://gitlab.com/o/r/-/merge_requests/7',
    repositoryUrl: 'https://gitlab.com/o/r',
    author: 'user',
    updatedAt: '',
    head: 'topic',
    base: 'main',
    labels: [],
    headSha: 'a'.repeat(40),
    baseSha: 'b'.repeat(40),
    body: '',
    additions: 2,
    deletions: 0,
    changedFiles: 2,
    mergeable: null,
    reviewers: [],
    assignees: [],
  },
  comments: [],
  checks: [],
  warnings: [],
  files: ['a.ts', 'b.ts'].map((path) => ({
    path,
    status: 'modified',
    patchOmitted: true,
    additions: 1,
    deletions: 0,
  })),
}

it.each(['https://github.com/o/r/pull/7', 'repo'])(
  'approves %s with selected account and confirmed SHA',
  (repo) => {
    const send = vi.fn((_path: string, _input: unknown) => Effect.fail(new Error('test')))
    const sha = 'a'.repeat(40)
    quickApprove(send, repo, detail, 'selected', sha)
    const [route, body] = send.mock.calls[0]
    expect(route).toBe('/api/scm/pulls/action')
    expect(body).toMatchObject({ repositoryId: repo })
    expect(decode(pullActionSchema, body)).toMatchObject({
      number: 7,
      connectionId: 'selected',
      action: 'review',
      event: 'approve',
      headSha: sha,
    })
  },
)

it.each([false, true])('respects draft support %s with a saved draft preference', async (draft) => {
  options.mockReturnValue(Effect.succeed({ draft }))
  const form = () =>
    elements(
      hooks.render(() =>
        CreatePull({
          repositoryId: 'repo',
          onClose() {},
          onCreated() {},
        }),
      ),
    )
  form()
  await vi.waitFor(() =>
    expect(form().some((item) => item.accessibilityLabel === 'Draft pull request')).toBe(draft),
  )
  const create = form().find((node) => node.label === 'Create pull request')!
  ;(create.onPress as () => void)()
  await vi.waitFor(() =>
    expect(callEffect).toHaveBeenCalledWith(
      '/api/scm/pulls/create',
      expect.objectContaining({ draft }),
      expect.anything(),
    ),
  )
})

it('shows Git status failures even without the Create button', async () => {
  vi.useFakeTimers()
  try {
    const screen = () => elements(hooks.render(() => CreateGithub({ path: '/repo' })))
    screen()
    await vi.advanceTimersByTimeAsync(300)
    expect(screen().some((item) => item.children === 'Git refused this folder')).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

it('keeps a pending patch and its later failure on the requested file', async () => {
  let fail!: (cause: Error) => void
  call.mockReturnValueOnce(
    new Promise((_, reject) => {
      fail = reject
    }),
  )
  const screen = () =>
    elements(
      hooks.render(() =>
        PullChanges({
          detail,
          repositoryId: 'repo',
          discussionScope: 'repo',
          onOpen() {},
        }),
      ),
    )
  const load = screen().find((node) => node.label === 'Load this patch')!
  ;(load.onPress as () => void)()
  const select = screen().find((node) => node.onSelect)!.onSelect as (path: string) => void
  select('b.ts')
  expect(screen().find((node) => node.label === 'Load this patch')?.disabled).toBe(false)
  fail(new Error('a.ts failed'))
  await Promise.resolve()
  expect(screen().some((node) => node.children === 'Error: a.ts failed')).toBe(false)
  select('a.ts')
  expect(screen().some((node) => node.children === 'Error: a.ts failed')).toBe(true)
})

it('blocks an open merge sheet on live failures and keeps the reviewed revision fixed', () => {
  const render = (liveDetail: PullDetail) => {
    const sheet = hooks.render(() =>
      PullActionSheet({
        repositoryId: 'repo',
        detail,
        liveDetail,
        target: { action: 'merge' },
        onClose: vi.fn<() => void>(),
        onDone: vi.fn<() => void>(),
      }),
    )
    return {
      footer: elements(sheet.props.footer)[0],
      warning: elements(sheet).some((node) => node.children === 'Checks failed'),
    }
  }
  expect(render(detail).footer.disabled).toBe(false)
  const failed = render({ ...detail, pull: { ...detail.pull, checksState: 'FAILURE' } })
  expect(failed.warning).toBe(true)
  expect(failed.footer.disabled).toBe(true)
  ;(failed.footer.onPress as () => void)()
  expect(callEffect).not.toHaveBeenCalled()
  expect(
    render({ ...detail, pull: { ...detail.pull, headSha: 'd'.repeat(40) } }).footer.disabled,
  ).toBe(true)
  expect(render(detail).footer.disabled).toBe(false)
})
