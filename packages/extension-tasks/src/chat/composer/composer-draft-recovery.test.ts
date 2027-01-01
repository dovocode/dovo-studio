import { createElement } from 'react'
import { draftStashScope, MAX_STASHED_DRAFTS } from '@dovo/protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { mount } from '@dovo/extension-runtime/testing'
import { ComposerDraftRecovery } from './composer-draft-recovery'
import { stashDraftText } from './draft-stash'

vi.mock('@dovo/studio-ui', () => ({ Button: 'button', Textarea: 'textarea' }))

const scope = draftStashScope('runtime', 'thread')
const recovered = 'Recovered: cover the retry path.'
let draft: { text: string }
let recoveryText: string
const element = (onStash = (text: string) => stashDraftText(scope, text)) =>
  createElement(ComposerDraftRecovery, {
    text: recoveryText,
    current: draft,
    hasCurrentDraft: true,
    onStash,
    onRestore: (text) => {
      draft.text = text
      recoveryText = ''
    },
    onAppend: () => {},
    onDiscard: () => {},
  })
const notice = (screen: ReturnType<typeof mount>) =>
  screen.nodes().find((node) => node.props.role === 'alert')?.text
const stashedTexts = () =>
  Object.values(localStorage).map((value) => (JSON.parse(String(value)) as { text: string }).text)

beforeEach(() => {
  draft = { text: 'Current: keep drafts on reconnect.' }
  recoveryText = recovered
  // Object.keys(localStorage) lists entries, as it does in a browser.
  const storage = Object.create({
    getItem: (key: string) => (storage as Record<string, string>)[key] ?? null,
    setItem: (key: string, value: string) =>
      void ((storage as Record<string, string>)[key] = value),
    removeItem: (key: string) => void delete (storage as Record<string, string>)[key],
  }) as Storage
  vi.stubGlobal('localStorage', storage)
})
afterEach(() => vi.unstubAllGlobals())

it('stashes the current draft, then restores the saved one', async () => {
  const screen = mount(element())
  screen.click('Restore (stash current)')
  await vi.waitFor(() => expect(draft.text).toBe(recovered))
  expect(stashedTexts()).toEqual(['Current: keep drafts on reconnect.'])
})

it('keeps both drafts and names the limit when the stash is full', async () => {
  for (let index = 0; index < MAX_STASHED_DRAFTS; index++)
    await stashDraftText(scope, `Stashed ${index}`)
  const screen = mount(element())
  screen.click('Restore (stash current)')
  await vi.waitFor(() => expect(notice(screen)).toContain('Keep up to 20 stashed drafts'))
  expect(draft.text).toBe('Current: keep drafts on reconnect.')
  expect(recoveryText).toBe(recovered)
  expect(stashedTexts()).not.toContain('Current: keep drafts on reconnect.')
  expect(screen.get('Restore (stash current)').props.disabled).toBe(false)
})

it.each([
  [
    'browser storage is full',
    () => {
      localStorage.setItem = () => {
        throw new Error('The quota has been exceeded.')
      }
    },
    'The quota has been exceeded.',
  ],
  [
    'the draft is too long to stash',
    () => {
      draft.text = 'x'.repeat(100_001)
    },
    'Keep stashed drafts to 100,000 characters or fewer.',
  ],
])('keeps both drafts when %s', async (_, arrange, reason) => {
  arrange()
  const before = draft.text
  const screen = mount(element())
  screen.click('Restore (stash current)')
  await vi.waitFor(() => expect(notice(screen)).toContain(reason))
  expect(draft.text).toBe(before)
  expect(recoveryText).toBe(recovered)
})

it('keeps words typed while the current draft was being stashed', async () => {
  let finish = () => {}
  const screen = mount(element(() => new Promise((resolve) => (finish = resolve))))
  screen.click('Restore (stash current)')
  draft.text += ' And the outbox.'
  finish()
  await vi.waitFor(() => expect(notice(screen)).toContain('You edited your draft'))
  expect(draft.text).toBe('Current: keep drafts on reconnect. And the outbox.')
  expect(recoveryText).toBe(recovered)
})

it('does not write into a draft that replaced this one while stashing', async () => {
  let finish = () => {}
  const onStash = () => new Promise<void>((resolve) => (finish = resolve))
  const screen = mount(element(onStash))
  screen.click('Restore (stash current)')
  const first = draft
  draft = { text: 'Queued message edit' }
  screen.update(element(onStash))
  finish()
  await vi.waitFor(() => expect(screen.get('Restore (stash current)').props.disabled).toBe(false))
  expect(first.text).toBe('Current: keep drafts on reconnect.')
  expect(draft.text).toBe('Queued message edit')
})
