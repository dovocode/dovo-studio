import { afterEach, expect, test, vi } from 'vite-plus/test'
import {
  composerCaretRecoveryKey,
  composerRecoveryKey,
  createComposerRecovery,
} from './composer-recovery'
import { createComposerDraft } from '../../../extension-tasks/src/chat/composer/composer-draft'
import * as recoveryModule from './composer-recovery'
import { createTask } from './actions'
import { createWorkspace } from './seed'
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
function disk() {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    get length() {
      return data.size
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  })
  return data
}
test('a reload before debounce restores the exact offline draft', () => {
  vi.useFakeTimers()
  disk()
  const recovery = createComposerRecovery('thread')
  const write = vi.fn<(text: string) => void>()
  const draft = createComposerDraft('', write, vi.fn(), recovery.protect)
  draft.update('Offline\nunsent text')
  expect(write).not.toHaveBeenCalled()
  expect(createComposerRecovery('thread').text).toBe('Offline\nunsent text')
  draft.flush()
})
test('a startup draft finds its task ID again before the workspace saves it', () => {
  vi.useFakeTimers()
  const data = disk()
  const connection = { address: 'http://lan:3000', token: 'paired' }
  const workspace = createWorkspace()
  const repositoryId = workspace.repositories[0].id
  const task = createTask({ title: 'New thread', agentId: '', objective: '', repositoryId })
  const key = composerRecoveryKey(connection, task.id, 'paired-profile')
  const journal = createComposerRecovery(key, repositoryId)
  const save = vi.fn<(text: string) => void>()
  const draft = createComposerDraft('', save, vi.fn(), journal.protect)
  draft.update('Unsaved first text')
  expect(save).not.toHaveBeenCalled()
  expect(JSON.parse(data.get(key) ?? '{}')).toMatchObject({
    text: 'Unsaved first text',
    startup: { repositoryId },
  })
  expect(
    recoveryModule.recoverStartupComposer(
      { ...connection, runtimeId: 'learned-during-startup' },
      'paired-profile',
      workspace,
    ),
  ).toMatchObject({
    taskId: task.id,
    repositoryId,
  })
  expect(
    recoveryModule.recoverStartupComposer(
      { ...connection, token: 'another pairing' },
      'paired-profile',
      workspace,
    ),
  ).toBeUndefined()
  expect(
    recoveryModule.recoverStartupComposer(connection, 'paired-profile', {
      ...workspace,
      tasks: [task],
    }),
  ).toBeUndefined()
  draft.flush()
  const reopened = createComposerRecovery(key)
  reopened.protect('Text typed after the thread opens')
  expect(
    recoveryModule.recoverStartupComposer(connection, 'paired-profile', workspace)?.taskId,
  ).toBe(task.id)
  reopened.retire(reopened.checkpoint())
  expect(
    recoveryModule.recoverStartupComposer(connection, 'paired-profile', workspace),
  ).toBeUndefined()
})
test('delayed acknowledgements cannot clear newer or identical remounted edits', () => {
  disk()
  const old = createComposerRecovery('thread')
  old.protect('Submitted')
  const reopened = createComposerRecovery('thread')
  reopened.protect('Submitted')
  old.protect('', 'Submitted')
  expect(createComposerRecovery('thread').text).toBe('Submitted')
  const checkpoint = reopened.checkpoint()
  reopened.protect('New text')
  reopened.retire(checkpoint)
  expect(createComposerRecovery('thread').text).toBe('New text')
})
test('storage failure reports an error while text remains in the controller', () => {
  disk()
  const recovery = createComposerRecovery('thread')
  vi.stubGlobal('localStorage', {
    setItem: () => {
      throw new Error('quota')
    },
  })
  const error = vi.fn<(cause: unknown) => void>()
  const draft = createComposerDraft('', vi.fn(), error, recovery.protect)
  draft.update('Keep me')
  expect(draft.text).toBe('Keep me')
  expect(error).toHaveBeenCalled()
  expect(() => draft.flush()).toThrow('quota')
  disk()
  draft.flush()
  expect(createComposerRecovery('thread').text).toBe('Keep me')
})
test('keys isolate credentials, computers and thread identities without plaintext tokens', () => {
  const connection = { address: 'http://lan:3000', token: 'secret' }
  const key = composerRecoveryKey(connection, 'thread')
  expect(key).not.toContain('secret')
  expect(composerRecoveryKey({ ...connection, token: 'replacement' }, 'thread')).not.toBe(key)
  expect(composerRecoveryKey({ ...connection, address: 'http://vpn:3000' }, 'thread')).not.toBe(key)
  expect(composerRecoveryKey(connection, 'other')).not.toBe(key)
})

test('retired records keep revision identity without replaying already synced text', () => {
  disk()
  const old = createComposerRecovery('thread')
  old.protect('Submitted')
  const reopened = createComposerRecovery('thread')
  reopened.protect('Submitted')
  reopened.retire(reopened.checkpoint())
  expect(createComposerRecovery('thread').text).toBeNull()
  expect(createComposerRecovery('thread').backup).toBe('Submitted')
  expect(old.protect('', 'Submitted')).toBe(false)
  old.retire(old.checkpoint(), 'Submitted')
  expect(createComposerRecovery('thread').backup).toBe('Submitted')
})

test('a send clears its matching backup even when draft sync completes again later', () => {
  disk()
  const recovery = createComposerRecovery('thread')
  recovery.protect(' Submitted\n')
  const checkpoint = recovery.checkpoint()
  recovery.retire(checkpoint)
  recovery.retire(checkpoint, 'Different message')
  expect(createComposerRecovery('thread').backup).toBe(' Submitted\n')
  recovery.retire(checkpoint, 'Submitted')
  recovery.retire(checkpoint)
  expect(createComposerRecovery('thread').backup).toBe('')
  expect(createComposerRecovery('thread').checkpoint()).toBe(checkpoint)
})

test('an unflushed old send cannot replace a remounted composer', () => {
  disk()
  const oldRecovery = createComposerRecovery('thread')
  const write = vi.fn<(text: string) => void>()
  const old = createComposerDraft('', write, vi.fn(), oldRecovery.protect)
  old.update('Sent')
  const newRecovery = createComposerRecovery('thread')
  const current = createComposerDraft('Sent', write, vi.fn(), newRecovery.protect)
  current.update('New typing')
  old.accept('Sent')
  expect(write).not.toHaveBeenCalled()
  expect(createComposerRecovery('thread').text).toBe('New typing')
  current.flush()
})

test('caret scope includes the thread and does not expose credential-bearing history scope', () => {
  const scope = JSON.stringify(['runtime', 'http://lan:3000', 'secret-token'])
  expect(composerCaretRecoveryKey(scope, 'a')).not.toContain('secret-token')
  expect(composerCaretRecoveryKey(scope, 'a')).not.toBe(composerCaretRecoveryKey(scope, 'b'))
})

test('retiring many drafts prunes older empty tombstones while preserving active drafts and backups', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  const data = disk()
  const connection = { address: 'http://lan:3000', token: 'paired' }

  const activeKey = composerRecoveryKey(connection, 'active-thread')
  createComposerRecovery(activeKey).protect('Still editing')

  const backupKey = composerRecoveryKey(connection, 'backup-thread')
  const withBackup = createComposerRecovery(backupKey)
  withBackup.protect('Synced backup')
  withBackup.retire(withBackup.checkpoint())

  for (let i = 0; i < 45; i++) {
    vi.advanceTimersByTime(1000)
    const key = composerRecoveryKey(connection, `retired-${i}`)
    const rec = createComposerRecovery(key)
    rec.protect(`Message ${i}`)
    rec.retire(rec.checkpoint(), `Message ${i}`)
  }

  expect(data.has(activeKey)).toBe(true)
  expect(data.has(backupKey)).toBe(true)
  expect(data.size).toBeLessThanOrEqual(34)
  // Latest retired tombstone is kept so immediate remounts still see its checkpoint.
  expect(data.has(composerRecoveryKey(connection, 'retired-44'))).toBe(true)
  expect(data.has(composerRecoveryKey(connection, 'retired-0'))).toBe(false)
})

test('a late flush in a second tab cannot replay a sent recovery revision', () => {
  disk()
  const b = createComposerRecovery('thread')
  const write = vi.fn<(text: string) => void>()
  const draft = createComposerDraft('', write, vi.fn(), b.protect, b.consumed)
  draft.update('Send once')
  const a = createComposerRecovery('thread')
  expect(a.retire(a.checkpoint(), 'Send once')).toBe(true)
  draft.flush()
  expect(write).not.toHaveBeenCalled()
  expect(draft.text).toBe('')
  draft.update('Send once')
  draft.flush()
  expect(write).toHaveBeenCalledWith('Send once')
  draft.update('New edit')
  expect(a.retire(a.checkpoint(), 'Send once')).toBe(false)
  draft.flush()
  expect(write).toHaveBeenLastCalledWith('New edit')
})

test('reclaims empty retired tombstones when localStorage quota is hit during protect', () => {
  const data = new Map<string, string>()
  const connection = { address: 'http://lan:3000', token: 'paired' }
  const staleKey = composerRecoveryKey(connection, 'stale-retired')
  data.set(staleKey, JSON.stringify({ text: null, id: 'old-id', backup: '', retiredAt: 1 }))
  let quotaExceededOnce = true
  vi.stubGlobal('localStorage', {
    get length() {
      return data.size
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (quotaExceededOnce && data.has(staleKey)) {
        quotaExceededOnce = false
        throw new Error('QuotaExceededError')
      }
      data.set(key, value)
    },
    removeItem: (key: string) => data.delete(key),
  })
  const activeKey = composerRecoveryKey(connection, 'new-draft')
  const recovery = createComposerRecovery(activeKey)
  expect(recovery.protect('Recovered after prune')).toBe(true)
  expect(data.has(staleKey)).toBe(false)
  expect(createComposerRecovery(activeKey).text).toBe('Recovered after prune')
})
