import { beforeEach, expect, it, vi } from 'vite-plus/test'
import type { PendingReview } from './detail/pending-review'

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useCallback: <T>(callback: T) => callback,
  useMemo: <T>(create: () => T) => create(),
  useSyncExternalStore: <T>(_subscribe: unknown, read: () => T) => read(),
}))

const stored = new Map<string, string>()
beforeEach(() => {
  stored.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  })
})

/** A page reload drops every module's memory and keeps localStorage. */
async function openApp() {
  vi.resetModules()
  const { usePullTextDraft } = await import('./text-drafts')
  const { approvalIsOutdated, usePendingReview, withDecision, withoutSubmitted } =
    await import('./detail/pending-review')
  return {
    text: (kind: 'comment' | 'review' | 'reply', pull = 'pull-7') => usePullTextDraft(kind, pull),
    review: (pull = 'pull-7') => usePendingReview(pull),
    approvalIsOutdated,
    withDecision,
    withoutSubmitted,
  }
}
const rejectWrites = () => {
  globalThis.localStorage.setItem = () => {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
  }
}

const comment = (id: string, revision = 'head-1') => ({
  id,
  revision,
  path: 'src/app.ts',
  side: 'additions' as const,
  start: 4,
  end: 6,
  body: `Note ${id}`,
})

it('restores review text after a reload, for that pull request and form only', async () => {
  const before = await openApp()
  before.text('review').setText('Please cover the retry path.')
  const after = await openApp()
  expect(after.text('review').text).toBe('Please cover the retry path.')
  expect(after.text('comment').text).toBe('')
  expect(after.text('review', 'pull-8').text).toBe('')
})

it('clears review text only when the confirmed text is still the saved text', async () => {
  const app = await openApp()
  app.text('review').setText('First')
  app.text('review').confirmSubmitted('First')
  expect(app.text('review').text).toBe('')
  app.text('review').setText('Second')
  app.text('review').confirmSubmitted('First')
  expect(app.text('review').text).toBe('Second')
})

it('restores queued review comments after a reload', async () => {
  const [, update] = (await openApp()).review()
  update((current) => ({ ...current, event: 'APPROVE', comments: [comment('a')] }))
  const [review] = (await openApp()).review()
  expect(review).toEqual({ event: 'APPROVE', body: '', comments: [comment('a')] })
})

it('keeps comments from an earlier commit and edits made while a review was sending', async () => {
  const { withoutSubmitted } = await openApp()
  const submitted: PendingReview = { event: 'APPROVE', body: 'Good', comments: [comment('a')] }
  expect(
    withoutSubmitted(
      {
        event: 'APPROVE',
        body: 'Good, one more thing',
        comments: [comment('old', 'head-0'), comment('a'), comment('new')],
      },
      submitted,
    ),
  ).toEqual({
    event: 'COMMENT',
    body: 'Good, one more thing',
    comments: [comment('old', 'head-0'), comment('new')],
  })
})

it('leaves nothing in storage once a review is confirmed', async () => {
  const app = await openApp()
  const [, update] = app.review()
  const submitted: PendingReview = { event: 'COMMENT', body: 'Done', comments: [comment('a')] }
  update(() => submitted)
  expect(stored.size).toBe(1)
  update((current) => app.withoutSubmitted(current, submitted))
  expect(stored.size).toBe(0)
})

it('keeps a newer edit that storage rejected when an earlier comment is confirmed late', async () => {
  const app = await openApp()
  app.text('comment').setText('First')
  rejectWrites()
  app.text('comment').setText('First, and a correction')
  app.text('comment').confirmSubmitted('First')
  expect(app.text('comment').text).toBe('First, and a correction')
  // The posted text must not return after a reload either.
  expect(stored.size).toBe(0)
})

it('clears a confirmed comment that storage rejected, with the older text behind it', async () => {
  const app = await openApp()
  app.text('comment').setText('Fir')
  rejectWrites()
  app.text('comment').setText('First')
  app.text('comment').confirmSubmitted('First')
  expect(app.text('comment').text).toBe('')
  expect(stored.size).toBe(0)
})

it('keeps text another window saved after this window failed to save', async () => {
  const app = await openApp()
  app.text('comment').setText('Fir')
  const [key] = stored.keys()
  rejectWrites()
  app.text('comment').setText('First')
  stored.set(key!, 'Written in another window')
  app.text('comment').confirmSubmitted('First')
  expect(app.text('comment').text).toBe('Written in another window')
})

it('resets an approval when the PR advances and keeps the summary', async () => {
  const before = await openApp()
  const [, update] = before.review()
  update((current) => before.withDecision({ ...current, body: 'Ship it' }, 'APPROVE', 'head-1'))
  const after = await openApp()
  const [review, updateAfter] = after.review()
  expect(review.body).toBe('Ship it')
  expect(after.approvalIsOutdated(review, 'head-1')).toBe(false)
  expect(after.approvalIsOutdated(review, 'head-2')).toBe(true)
  // Editing the summary does not renew the approval. Choosing Approve again does.
  updateAfter((current) => ({ ...current, body: 'Ship it now' }))
  expect(after.approvalIsOutdated(after.review()[0], 'head-2')).toBe(true)
  updateAfter((current) => after.withDecision(current, 'APPROVE', 'head-2'))
  expect(after.approvalIsOutdated(after.review()[0], 'head-2')).toBe(false)
  expect(after.review()[0].body).toBe('Ship it now')
})

it('treats an approval saved without its commit as outdated', async () => {
  const { approvalIsOutdated } = await openApp()
  expect(approvalIsOutdated({ event: 'APPROVE', body: '', comments: [] }, 'head-1')).toBe(true)
  expect(approvalIsOutdated({ event: 'COMMENT', body: '', comments: [] }, 'head-1')).toBe(false)
})

it('keeps an approval of the new commit when the review of the old one is confirmed', async () => {
  const { withDecision, withoutSubmitted } = await openApp()
  const submitted = withDecision({ event: 'COMMENT', body: '', comments: [] }, 'APPROVE', 'head-1')
  const current = withDecision(submitted, 'APPROVE', 'head-2')
  expect(withoutSubmitted(current, submitted)).toEqual(current)
  expect(withoutSubmitted(submitted, submitted).event).toBe('COMMENT')
})
