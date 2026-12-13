import { describe, expect, it, vi } from 'vite-plus/test'
import { createDraftStorage } from './storage'
import { runClientEffect } from '@dovo/client-runtime'

function gate() {
  let resolve = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function memoryStorage(values = new Map<string, string>()) {
  return {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      values.set(key, value)
    },
    removeItem: async (key: string) => {
      values.delete(key)
    },
  }
}

describe('persistent draft ordering', () => {
  it('finishes off-screen dictation in its original draft and preserves newer text', async () => {
    const drafts = createDraftStorage(memoryStorage())
    await drafts.write('runtime-a.thread-a', 'Original interim')
    await drafts.write('runtime-b.thread-a', 'Other computer')
    await runClientEffect(
      drafts.finishDictationEffect(
        'runtime-a.thread-a',
        'Original',
        'Original interim',
        'Original final',
        'final',
      ),
    )
    expect(await drafts.read('runtime-a.thread-a')).toBe('Original final')
    expect(await drafts.read('runtime-b.thread-a')).toBe('Other computer')

    await drafts.write('runtime-a.thread-a', 'Newer edit')
    await runClientEffect(
      drafts.finishDictationEffect(
        'runtime-a.thread-a',
        'Original',
        'Original interim',
        'Original final',
        'final',
      ),
    )
    expect(await drafts.read('runtime-a.thread-a')).toBe('Newer edit\n\nfinal')
  })

  it('keeps published typing when loading the prior disk record fails', async () => {
    const storage = memoryStorage()
    let fail = true
    const drafts = createDraftStorage({
      ...storage,
      getItem: async (key) => {
        if (fail) {
          fail = false
          throw new Error('Read unavailable')
        }
        return storage.getItem(key)
      },
    })
    await expect(drafts.write('runtime.task', 'Typing')).rejects.toThrow('Read unavailable')
    await runClientEffect(drafts.appendEffect('runtime.task', 'Result', ''))
    expect(await drafts.read('runtime.task')).toBe('Typing\n\nResult')
  })
  it('releases saved inactive text and reloads it without removing disk drafts', async () => {
    const values = new Map<string, string>()
    const storage = memoryStorage(values)
    const getItem = vi.fn<typeof storage.getItem>(storage.getItem)
    const removeItem = vi.fn<typeof storage.removeItem>(storage.removeItem)
    const drafts = createDraftStorage({ ...storage, getItem, removeItem })
    const unsubscribe = drafts.subscribe('runtime.task', () => {})
    await drafts.write('runtime.task', 'Keep this unsent draft')
    getItem.mockClear()
    expect(await drafts.read('runtime.task')).toBe('Keep this unsent draft')
    expect(getItem).not.toHaveBeenCalled()
    unsubscribe()
    expect(values.get('runtime.task')).toBe('Keep this unsent draft')
    expect(await drafts.read('runtime.task')).toBe('Keep this unsent draft')
    expect(getItem).toHaveBeenCalledOnce()
    expect(removeItem).not.toHaveBeenCalled()
  })

  it('retains a failed write after unsubscribe until a successful flush', async () => {
    const storage = memoryStorage()
    const writing = gate()
    const started = gate()
    let fail = true
    const getItem = vi.fn<typeof storage.getItem>(storage.getItem)
    const drafts = createDraftStorage({
      ...storage,
      getItem,
      setItem: async (key, value) => {
        started.resolve()
        await writing.promise
        if (fail) throw new Error('Disk unavailable')
        await storage.setItem(key, value)
      },
    })
    const unsubscribe = drafts.subscribe('runtime.task', () => {})
    const saved = drafts.write('runtime.task', 'Last unsaved text')
    await started.promise
    unsubscribe()
    writing.resolve()
    await expect(saved).rejects.toThrow('Disk unavailable')
    getItem.mockClear()
    expect(await drafts.read('runtime.task')).toBe('Last unsaved text')
    expect(getItem).not.toHaveBeenCalled()
    fail = false
    await runClientEffect(drafts.flushEffect())
    expect(await drafts.read('runtime.task')).toBe('Last unsaved text')
    expect(getItem).toHaveBeenCalledOnce()
  })

  it('keeps queued append and typing in order when the last subscriber leaves', async () => {
    const storage = memoryStorage()
    const writing = gate()
    const started = gate()
    let hold = false
    const drafts = createDraftStorage({
      ...storage,
      setItem: async (key, value) => {
        if (hold) {
          started.resolve()
          await writing.promise
        }
        await storage.setItem(key, value)
      },
    })
    const unsubscribe = drafts.subscribe('runtime.task', () => {})
    await drafts.write('runtime.task', 'Before')
    hold = true
    const typed = drafts.write('runtime.task', 'Typing')
    await started.promise
    const appended = runClientEffect(drafts.appendEffect('runtime.task', 'Result', '', 'handoff'))
    unsubscribe()
    writing.resolve()
    await Promise.all([typed, appended])
    expect(await drafts.read('runtime.task')).toBe('Typing\n\nResult')
    await runClientEffect(drafts.appendEffect('runtime.task', 'Result', '', 'handoff'))
    expect(await drafts.read('runtime.task')).toBe('Typing\n\nResult')
  })

  it('retains uncertain side-chat create IDs across reopening and restart', async () => {
    const storage = memoryStorage()
    const drafts = createDraftStorage(storage)
    expect(
      await runClientEffect(
        drafts.prepareSideThreadEffect('parent', 'child-one', 'Question', 'Keep draft'),
      ),
    ).toBe('child-one')
    const reopened = createDraftStorage(storage)
    expect(
      await runClientEffect(
        reopened.prepareSideThreadEffect('parent', 'child-two', 'Question', 'Old draft'),
      ),
    ).toBe('child-one')
    await runClientEffect(reopened.finishSideThreadEffect('parent', 'child-one'))
    expect(
      await runClientEffect(
        reopened.prepareSideThreadEffect('parent', 'child-three', 'Question', 'Old draft'),
      ),
    ).toBe('child-three')
    expect(await reopened.read('parent')).toBe('Keep draft')
  })

  it('persists a failed creation journal before allowing its retry', async () => {
    const storage = memoryStorage()
    let fail = true
    const drafts = createDraftStorage({
      ...storage,
      setItem: async (key, value) => {
        if (fail) throw new Error('Disk unavailable')
        await storage.setItem(key, value)
      },
    })
    await expect(
      runClientEffect(drafts.prepareSideThreadEffect('parent', 'child-one', 'Question', 'Draft')),
    ).rejects.toThrow('Disk unavailable')
    await expect(
      runClientEffect(drafts.prepareSideThreadEffect('parent', 'child-two', 'Question', 'Draft')),
    ).rejects.toThrow('Disk unavailable')
    fail = false
    expect(
      await runClientEffect(
        drafts.prepareSideThreadEffect('parent', 'child-two', 'Question', 'Draft'),
      ),
    ).toBe('child-one')
    expect(
      await runClientEffect(
        createDraftStorage(storage).prepareSideThreadEffect(
          'parent',
          'child-three',
          'Question',
          'Draft',
        ),
      ),
    ).toBe('child-one')
  })

  it('migrates an unopened legacy draft before bringing a side-thread result back', async () => {
    const values = new Map([['dovo.draft.parent', 'Legacy local edits']])
    const drafts = createDraftStorage(memoryStorage(values))
    await runClientEffect(
      drafts.appendEffect(
        'runtime.parent',
        'Result',
        'Server draft',
        'child:turn',
        'dovo.draft.parent',
      ),
    )
    expect(await drafts.read('runtime.parent')).toBe('Legacy local edits\n\nResult')
    expect(values.has('dovo.draft.parent')).toBe(false)
  })

  it('uses receipts rather than matching text for existing local drafts', async () => {
    const drafts = createDraftStorage(memoryStorage())
    await drafts.write('runtime.parent', 'A result the user already typed')
    await runClientEffect(
      drafts.appendEffect('runtime.parent', 'A result the user already typed', '', 'new-receipt'),
    )
    expect(await drafts.read('runtime.parent')).toBe(
      'A result the user already typed\n\nA result the user already typed',
    )
  })
  it('brings side-thread results into local drafts once across retries and restarts', async () => {
    const storage = memoryStorage()
    const drafts = createDraftStorage(storage)
    await drafts.write('runtime.parent', 'Unsent local edits')
    await runClientEffect(
      drafts.appendEffect('runtime.parent', '[child:turn] Answer', 'Server draft', 'child:turn'),
    )
    expect(await drafts.read('runtime.parent')).toBe('Unsent local edits\n\n[child:turn] Answer')
    const reopened = createDraftStorage(storage)
    await runClientEffect(
      reopened.appendEffect('runtime.parent', '[child:turn] Answer', '', 'child:turn'),
    )
    expect(await reopened.read('runtime.parent')).toBe('Unsent local edits\n\n[child:turn] Answer')
    await reopened.write('runtime.parent', 'A different draft after sending')
    await runClientEffect(
      reopened.appendEffect('runtime.parent', '[child:turn] Answer', '', 'child:turn'),
    )
    expect(await reopened.read('runtime.parent')).toBe('A different draft after sending')
  })

  it('recognizes a handoff already present in the server draft on a new device', async () => {
    const drafts = createDraftStorage(memoryStorage())
    await runClientEffect(
      drafts.appendEffect(
        'runtime.parent',
        '[child:turn] Answer',
        'Server draft\n\n[child:turn] Answer',
        'child:turn',
      ),
    )
    expect(await drafts.read('runtime.parent')).toBe('Server draft\n\n[child:turn] Answer')
  })

  it('retries a failed receipt save without losing or duplicating the handoff', async () => {
    const storage = memoryStorage()
    let fail = true
    const drafts = createDraftStorage({
      ...storage,
      setItem: async (key, value) => {
        if (fail) {
          fail = false
          throw new Error('Disk unavailable')
        }
        await storage.setItem(key, value)
      },
    })
    await expect(
      runClientEffect(drafts.appendEffect('runtime.parent', 'Answer', 'Draft', 'child:turn')),
    ).rejects.toThrow('Disk unavailable')
    await runClientEffect(drafts.appendEffect('runtime.parent', 'Answer', 'Draft', 'child:turn'))
    expect(await createDraftStorage(storage).read('runtime.parent')).toBe('Draft\n\nAnswer')
  })

  it('updates a reopened composer when the old screen acknowledges its send', async () => {
    const values = new Map([['runtime.task', 'Send this message']])
    const drafts = createDraftStorage(memoryStorage(values))
    let reopenedText = await drafts.read('runtime.task')
    const unsubscribe = drafts.subscribe('runtime.task', (value) => {
      reopenedText = value
    })
    const clearing = drafts.write('runtime.task', '')
    expect(reopenedText).toBe('')
    await clearing
    expect(await drafts.read('runtime.task')).toBe('')
    unsubscribe()
  })

  it('publishes draft changes only to the same computer/thread and releases unmounted listeners', async () => {
    const drafts = createDraftStorage(memoryStorage())
    const changes: string[] = []
    const unsubscribe = drafts.subscribe('runtime-a.task', (value) => changes.push(value))
    await drafts.write('runtime-b.task', 'Other computer')
    await drafts.write('runtime-a.other-task', 'Other task')
    expect(changes).toEqual([])
    await drafts.write('runtime-a.task', 'Current task')
    unsubscribe()
    await drafts.write('runtime-a.task', 'After unmount')
    expect(changes).toEqual(['Current task'])
  })

  it('reopens with the final transcript after the previous screen’s pending saves finish', async () => {
    const values = new Map<string, string>()
    const first = gate()
    const last = gate()
    const writes: string[] = []
    const drafts = createDraftStorage({
      ...memoryStorage(values),
      setItem: async (key, value) => {
        writes.push(value)
        await (value === 'partial' ? first.promise : last.promise)
        values.set(key, value)
      },
    })
    const partial = drafts.write('runtime-a.task', 'partial')
    await vi.waitFor(() => expect(writes).toEqual(['partial']))
    const final = drafts.write('runtime-a.task', 'final transcript')
    const reopened = drafts.read('runtime-a.task')
    await vi.waitFor(() => expect(writes).toEqual(['partial']))
    first.resolve()
    await partial
    await vi.waitFor(() => expect(writes).toEqual(['partial', 'final transcript']))
    last.resolve()
    await final
    expect(await reopened).toBe('final transcript')
  })

  it('keeps devices independent while another device’s save is pending', async () => {
    const storage = memoryStorage()
    const slow = gate()
    const drafts = createDraftStorage({
      ...storage,
      setItem: async (key, value) => {
        if (key === 'runtime-a.task') await slow.promise
        await storage.setItem(key, value)
      },
    })
    const saving = drafts.write('runtime-a.task', 'First device')
    await drafts.write('runtime-b.task', 'Second device')
    expect(await drafts.read('runtime-b.task')).toBe('Second device')
    slow.resolve()
    await saving
    expect(await drafts.read('runtime-a.task')).toBe('First device')
  })

  it('reports a failed save and still accepts a later successful save', async () => {
    const storage = memoryStorage()
    const drafts = createDraftStorage({
      ...storage,
      setItem: async (key, value) => {
        if (value === 'failed') throw new Error('Disk unavailable')
        await storage.setItem(key, value)
      },
    })
    await expect(drafts.write('runtime.task', 'failed')).rejects.toThrow('Disk unavailable')
    await drafts.write('runtime.task', 'Recovered text')
    expect(await drafts.read('runtime.task')).toBe('Recovered text')
  })

  it('finishes legacy migration before later saves without resurrecting a cleared draft', async () => {
    const values = new Map([['legacy.task', 'Legacy text']])
    const drafts = createDraftStorage(memoryStorage(values))
    const loaded = drafts.read('runtime.task', 'legacy.task')
    const cleared = drafts.write('runtime.task', '')
    expect(await loaded).toBe('Legacy text')
    await cleared
    expect(values.has('legacy.task')).toBe(false)
    expect(await drafts.read('runtime.task', 'legacy.task')).toBe('')
  })

  it('preserves legacy text and reports migration errors when saving the new key fails', async () => {
    const values = new Map([['legacy.task', 'Legacy text']])
    const drafts = createDraftStorage({
      ...memoryStorage(values),
      setItem: async () => {
        throw new Error('Disk full')
      },
    })
    await expect(drafts.read('runtime.task', 'legacy.task')).rejects.toThrow('Disk full')
    expect(values.get('legacy.task')).toBe('Legacy text')
  })
})

it('combines queued keystrokes but keeps a send record between earlier and later typing', async () => {
  const storage = memoryStorage()
  const blocked = gate()
  const writes: string[] = []
  const drafts = createDraftStorage({
    ...storage,
    setItem: async (key, value) => {
      writes.push(value)
      if (value === 'first') await blocked.promise
      await storage.setItem(key, value)
    },
  })
  const first = drafts.write('task', 'first')
  await vi.waitFor(() => expect(writes).toEqual(['first']))
  const typing = Array.from({ length: 75 }, (_, index) => drafts.write('task', `typed ${index}`))
  const attempt = { id: 'send', text: 'typed 74', attachmentIds: [], mode: 'queue' as const }
  const staging = runClientEffect(drafts.stageEffect('task', attempt, attempt.text))
  const later = drafts.write('task', 'Next message')
  blocked.resolve()
  await Promise.all([first, ...typing, staging, later])
  expect(writes).toHaveLength(4)
  expect(writes.slice(0, 2)).toEqual(['first', 'typed 74'])
  const staged = JSON.parse(writes[2]!.slice('dovo-draft-record-v1:'.length))
  expect(staged.text).toBe(attempt.text)
  expect(staged.submission.attempt.id).toBe(attempt.id)
  const reopened = await runClientEffect(createDraftStorage(storage).readRecordEffect('task'))
  expect(reopened?.text).toBe('Next message')
  expect(reopened?.submission?.attempt.id).toBe(attempt.id)
})

it('reports a failed combined write to all its callers and permits a later retry', async () => {
  const storage = memoryStorage()
  const blocked = gate()
  const writes: string[] = []
  const drafts = createDraftStorage({
    ...storage,
    setItem: async (key, value) => {
      writes.push(value)
      if (value === 'first') await blocked.promise
      if (value === 'latest') throw new Error('Disk unavailable')
      await storage.setItem(key, value)
    },
  })
  const first = drafts.write('task', 'first')
  await vi.waitFor(() => expect(writes).toEqual(['first']))
  const outcomes = Promise.allSettled([
    drafts.write('task', 'earlier'),
    drafts.write('task', 'latest'),
  ])
  blocked.resolve()
  await first
  expect((await outcomes).map((outcome) => outcome.status)).toEqual(['rejected', 'rejected'])
  expect(writes).toEqual(['first', 'latest'])
  await drafts.write('task', 'Recovered')
  expect(await createDraftStorage(storage).read('task')).toBe('Recovered')
})

it('retries after the initial combined draft load fails', async () => {
  const storage = memoryStorage()
  const blocked = gate()
  let fail = true
  const drafts = createDraftStorage({
    ...storage,
    getItem: async (key) => {
      await blocked.promise
      if (fail) throw new Error('Storage unavailable')
      return storage.getItem(key)
    },
  })
  const outcomes = Promise.allSettled([
    drafts.write('task', 'First'),
    drafts.write('task', 'Latest'),
  ])
  blocked.resolve()
  expect((await outcomes).map((outcome) => outcome.status)).toEqual(['rejected', 'rejected'])
  fail = false
  await drafts.write('task', 'Retry')
  expect(await createDraftStorage(storage).read('task')).toBe('Retry')
})

it('retries accepted-send persistence after a failed confirmation without clearing new input', async () => {
  const storage = memoryStorage()
  let fail = false
  const drafts = createDraftStorage({
    ...storage,
    setItem: async (key, value) => {
      if (fail) throw new Error('Disk full')
      await storage.setItem(key, value)
    },
  })
  const attempt = { id: 'send', text: 'Hello', attachmentIds: [], mode: 'queue' as const }
  await runClientEffect(drafts.stageEffect('task', attempt, attempt.text))
  fail = true
  await expect(runClientEffect(drafts.confirmEffect('task', attempt, true))).rejects.toThrow(
    'Disk full',
  )
  fail = false
  await runClientEffect(drafts.confirmEffect('task', attempt, true))
  const reopened = await runClientEffect(createDraftStorage(storage).readRecordEffect('task'))
  expect(reopened?.text).toBe('')
  expect(reopened?.submission?.accepted).toBe(true)
  await drafts.write('task', 'Next message')
  await runClientEffect(drafts.confirmEffect('task', attempt, true))
  expect(await createDraftStorage(storage).read('task')).toBe('Next message')
})

it('does not rewrite an already durable accepted send when its snapshot confirms it again', async () => {
  const storage = memoryStorage()
  const save = vi.spyOn(storage, 'setItem')
  const drafts = createDraftStorage(storage)
  const attempt = { id: 'send', text: 'Hello', attachmentIds: [], mode: 'queue' as const }
  await runClientEffect(drafts.stageEffect('task', attempt, attempt.text))
  await runClientEffect(drafts.confirmEffect('task', attempt, true))
  save.mockClear()
  await runClientEffect(drafts.confirmEffect('task', attempt, true))
  expect(save).not.toHaveBeenCalled()
  expect(await createDraftStorage(storage).read('task')).toBe('')
})

it('persists the stop version for a retry and discards only the rejected submission', async () => {
  const storage = memoryStorage()
  const drafts = createDraftStorage(storage)
  const attempt = {
    id: 'resume',
    text: 'Continue',
    attachmentIds: [],
    mode: 'queue' as const,
    resumeStoppedChild: 'stop-1',
  }
  await runClientEffect(drafts.stageEffect('task', attempt, attempt.text))
  const reopened = createDraftStorage(storage)
  expect(await runClientEffect(reopened.readRecordEffect('task'))).toMatchObject({
    submission: { attempt, accepted: false },
  })
  await runClientEffect(reopened.discardSubmissionEffect('task', 'other-attempt'))
  expect(await runClientEffect(reopened.readRecordEffect('task'))).toMatchObject({
    submission: { attempt },
  })
  await runClientEffect(reopened.discardSubmissionEffect('task', attempt.id))
  expect(await runClientEffect(createDraftStorage(storage).readRecordEffect('task'))).toEqual({
    text: 'Continue',
  })
})

it('keeps a native write serialized after its owning fiber is interrupted', async () => {
  const { Effect, Fiber } = await import('effect')
  const values = new Map<string, string>()
  const blocked = gate()
  const storage = memoryStorage(values)
  const writes: string[] = []
  const drafts = createDraftStorage({
    ...storage,
    setItem: async (key, value) => {
      writes.push(value)
      if (value === 'first') await blocked.promise
      await storage.setItem(key, value)
    },
  })
  const first = Effect.runFork(drafts.writeEffect('task', 'first'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const interrupted = Effect.runPromise(Fiber.interrupt(first))
  const second = drafts.write('task', 'second')
  expect(writes).toEqual(['first'])
  blocked.resolve()
  await interrupted
  await second
  expect(writes).toEqual(['first', 'second'])
  expect(await drafts.read('task')).toBe('second')
})

const submission = {
  id: 'sent-message',
  text: 'Send this message',
  attachmentIds: ['attachment'],
  preserveQueuePause: true,
  mode: 'queue' as const,
  turnSettings: { provider: 'codex' as const, model: 'large', reasoning: 'high' },
}

it.each(['queue', 'direct'] as const)(
  'persists %s delivery identity with the draft and restores it after a process restart',
  async (mode) => {
    const attempt = {
      ...submission,
      mode,
      draftSyncVersion: 'a'.repeat(64),
      preserveQueuePause: mode === 'queue',
    }
    const { Effect } = await import('effect')
    const { createSendAttempts } = await import('../composer/send-attempts')
    const values = new Map<string, string>()
    const storage = memoryStorage(values)
    const first = createDraftStorage(storage)
    await first.write('runtime.task', attempt.text)
    await Effect.runPromise(first.stageEffect('runtime.task', attempt, attempt.text))
    const restarted = createDraftStorage(storage)
    const recovered = await Effect.runPromise(restarted.readRecordEffect('runtime.task'))
    expect(recovered).toEqual({
      text: attempt.text,
      submission: { attempt, accepted: false },
    })
    const attempts = createSendAttempts(() => 'new-id')
    const scope = { runtimeId: 'runtime', taskId: 'task' }
    if (!recovered?.submission) throw new Error('Submission was not saved')
    attempts.restore(scope, recovered.submission.attempt)
    expect(attempts.begin(scope, attempt).id).toBe(attempt.id)
    expect(attempts.reconcile(scope, { text: attempt.text, attachmentIds: [] }, [attempt.id])).toBe(
      true,
    )
    await Effect.runPromise(restarted.confirmEffect('runtime.task', attempt, true))
    expect(await createDraftStorage(storage).read('runtime.task')).toBe('')
  },
)

it('keeps accepted message metadata and clearing together, even without a cached server snapshot', async () => {
  const { Effect } = await import('effect')
  const { createSendAttempts } = await import('../composer/send-attempts')
  const storage = memoryStorage()
  const drafts = createDraftStorage(storage)
  await drafts.write('runtime.task', submission.text)
  await Effect.runPromise(drafts.stageEffect('runtime.task', submission, submission.text))
  await Effect.runPromise(drafts.confirmEffect('runtime.task', submission, true))
  const saved = await Effect.runPromise(
    createDraftStorage(storage).readRecordEffect('runtime.task'),
  )
  expect(saved?.text).toBe('')
  expect(saved?.submission?.accepted).toBe(true)
  const attempts = createSendAttempts(() => 'new-id')
  const scope = { runtimeId: 'runtime', taskId: 'task' }
  attempts.restore(scope, submission, true)
  expect(attempts.reconcile(scope, { text: submission.text, attachmentIds: [] }, [])).toBe(true)
  // Deliberately composing the same message again is still a new submission.
  expect(attempts.begin(scope, submission).id).toBe('new-id')
})

it('preserves newer composer text and a newer send when an older acknowledgement arrives', async () => {
  const { Effect } = await import('effect')
  const storage = memoryStorage()
  const drafts = createDraftStorage(storage)
  await drafts.write('runtime.task', submission.text)
  await Effect.runPromise(drafts.stageEffect('runtime.task', submission, submission.text))
  await drafts.write('runtime.task', 'My next message')
  await Effect.runPromise(drafts.confirmEffect('runtime.task', submission, true))
  expect(await createDraftStorage(storage).read('runtime.task')).toBe('My next message')
  const next = { ...submission, id: 'next', text: 'My next message' }
  await Effect.runPromise(drafts.stageEffect('runtime.task', next, next.text))
  await Effect.runPromise(drafts.confirmEffect('runtime.task', submission, true))
  const saved = await Effect.runPromise(
    createDraftStorage(storage).readRecordEffect('runtime.task'),
  )
  expect(saved?.submission).toEqual({ attempt: next, accepted: false })
})

it('retains an accepted clear in memory after a disk failure and flushes it on the next lifecycle save', async () => {
  const { Effect } = await import('effect')
  const values = new Map<string, string>()
  const base = memoryStorage(values)
  let fail = false
  const storage = {
    ...base,
    setItem: async (key: string, value: string) => {
      if (fail) throw new Error('Disk unavailable')
      await base.setItem(key, value)
    },
  }
  const drafts = createDraftStorage(storage)
  await drafts.write('runtime.task', submission.text)
  await Effect.runPromise(drafts.stageEffect('runtime.task', submission, submission.text))
  fail = true
  await expect(
    Effect.runPromise(drafts.confirmEffect('runtime.task', submission, true)),
  ).rejects.toThrow('Disk unavailable')
  expect(await drafts.read('runtime.task')).toBe('')
  // The durable pre-send record lets the next process reconcile a lost acknowledgement.
  expect(
    (await Effect.runPromise(createDraftStorage(storage).readRecordEffect('runtime.task')))
      ?.submission?.attempt.id,
  ).toBe(submission.id)
  fail = false
  await Effect.runPromise(drafts.flushEffect())
  expect(await createDraftStorage(storage).read('runtime.task')).toBe('')
})

it('reconciles a lost send acknowledgement before exposing its saved text', async () => {
  const { Effect } = await import('effect')
  const storage = memoryStorage()
  const first = createDraftStorage(storage)
  await first.write('runtime.task', submission.text)
  await Effect.runPromise(first.stageEffect('runtime.task', submission, submission.text))
  const reopened = createDraftStorage(storage)
  const record = await Effect.runPromise(
    reopened.readRecordEffect('runtime.task', undefined, [submission.id]),
  )
  expect(record?.text).toBe('')
  expect(record?.submission?.accepted).toBe(true)
  await Effect.runPromise(reopened.flushEffect())
  expect(await createDraftStorage(storage).read('runtime.task')).toBe('')
})
it('does not append text from a delivered submission when restoring a queued message after reopening', async () => {
  const { Effect } = await import('effect')
  const drafts = createDraftStorage(memoryStorage())
  await drafts.write('runtime.task', submission.text)
  await Effect.runPromise(drafts.stageEffect('runtime.task', submission, submission.text))
  await Effect.runPromise(drafts.readRecordEffect('runtime.task', undefined, [submission.id]))
  await Effect.runPromise(drafts.appendEffect('runtime.task', submission.text, ''))
  expect(await drafts.read('runtime.task')).toBe(submission.text)
})
it('keeps an intentional identical follow-up after a previously accepted send', async () => {
  const { Effect } = await import('effect')
  const storage = memoryStorage()
  const drafts = createDraftStorage(storage)
  await drafts.write('runtime.task', submission.text)
  await Effect.runPromise(drafts.stageEffect('runtime.task', submission, submission.text))
  await Effect.runPromise(drafts.confirmEffect('runtime.task', submission, true))
  await drafts.write('runtime.task', submission.text)
  const record = await Effect.runPromise(
    createDraftStorage(storage).readRecordEffect('runtime.task', undefined, [submission.id]),
  )
  expect(record?.text).toBe(submission.text)
  expect(record?.submission).toBeUndefined()
})

it('does not publish an old send clear over newer typing while disk writes are pending', async () => {
  const values = new Map([['runtime.task', 'Sent message']])
  const storage = memoryStorage(values)
  const blocked = gate()
  let block = false
  const drafts = createDraftStorage({
    ...storage,
    setItem: async (key, value) => {
      if (block) await blocked.promise
      await storage.setItem(key, value)
    },
  })
  const attempt = { id: 'sent', text: 'Sent message', attachmentIds: [], mode: 'queue' as const }
  await runClientEffect(drafts.stageEffect('runtime.task', attempt, attempt.text))
  const displayed: string[] = []
  drafts.subscribe('runtime.task', (text) => displayed.push(text))
  block = true
  const saving = drafts.write('runtime.task', attempt.text)
  const confirming = runClientEffect(drafts.confirmEffect('runtime.task', attempt, true))
  const typing = drafts.write('runtime.task', 'Next message')
  expect(displayed.at(-1)).toBe('Next message')
  blocked.resolve()
  await Promise.all([saving, confirming, typing])
  expect(displayed).toEqual(['Sent message', 'Next message'])
  expect(await drafts.read('runtime.task')).toBe('Next message')
})

it('persists local keystrokes without echoing them into their originating composer', async () => {
  const drafts = createDraftStorage(memoryStorage())
  const composer = vi.fn<(value: string) => void>()
  const otherComposer = vi.fn<(value: string) => void>()
  drafts.subscribe('runtime.task', composer)
  drafts.subscribe('runtime.task', otherComposer)
  const first = drafts.writeEffect('runtime.task', 'h', composer)
  const second = drafts.writeEffect('runtime.task', 'hi', composer)
  await runClientEffect(first)
  await runClientEffect(second)
  expect(composer).not.toHaveBeenCalled()
  expect(otherComposer.mock.calls).toEqual([['h'], ['hi']])
  expect(await drafts.read('runtime.task')).toBe('hi')
  // External replacements and clearing after a send still reach the same field.
  await drafts.write('runtime.task', 'dictated')
  await drafts.write('runtime.task', '')
  expect(composer.mock.calls).toEqual([['dictated'], ['']])
})

it('appends a restored queue item to the latest typing without a delayed save overwriting it', async () => {
  const values = new Map<string, string>()
  const storage = memoryStorage(values)
  const blocked = gate()
  const drafts = createDraftStorage({
    ...storage,
    setItem: async (key, value) => {
      if (value === 'Earlier typing') await blocked.promise
      await storage.setItem(key, value)
    },
  })
  const first = drafts.write('runtime.task', 'Earlier typing')
  await new Promise((resolve) => setTimeout(resolve, 0))
  const restoring = runClientEffect(
    drafts.appendEffect('runtime.task', 'Queued message', 'Stale draft'),
  )
  const typing = drafts.write('runtime.task', 'Newest typing')
  await drafts.write('other.task', 'Other thread')
  blocked.resolve()
  await Promise.all([first, restoring, typing])
  expect(await drafts.read('runtime.task')).toBe('Newest typing\n\nQueued message')
  expect(await createDraftStorage(storage).read('runtime.task')).toBe(
    'Newest typing\n\nQueued message',
  )
  expect(await drafts.read('other.task')).toBe('Other thread')
})

it('keeps restored queue text in memory and flushes it after a failed disk write', async () => {
  const storage = memoryStorage()
  let fail = false
  const drafts = createDraftStorage({
    ...storage,
    setItem: async (key, value) => {
      if (fail) throw new Error('Disk full')
      await storage.setItem(key, value)
    },
  })
  await drafts.write('runtime.task', 'Draft')
  fail = true
  await expect(
    runClientEffect(drafts.appendEffect('runtime.task', 'Restored', '')),
  ).rejects.toThrow('Disk full')
  expect(await drafts.read('runtime.task')).toBe('Draft\n\nRestored')
  fail = false
  await runClientEffect(drafts.flushEffect())
  expect(await createDraftStorage(storage).read('runtime.task')).toBe('Draft\n\nRestored')
})

const restore = {
  requestId: 'restore-operation',
  messageId: 'queued-message',
  text: 'Queued message',
  attachmentIds: ['queued-file'],
  turnSettings: submission.turnSettings,
  draftTurnSettings: submission.turnSettings,
  plan: true,
  draftPlan: false,
  connection: 'original-connection-fingerprint',
}

it('durably stages a restore before the request and survives restart with submission/settings intact', async () => {
  const storage = memoryStorage()
  const first = createDraftStorage(storage)
  await first.write('runtime-a.task', 'Existing draft')
  await runClientEffect(first.stageEffect('runtime-a.task', submission, ''))
  await runClientEffect(first.stageRestoreEffect('runtime-a.task', restore, ''))
  const reopened = createDraftStorage(storage)
  expect(await runClientEffect(reopened.readRecordEffect('runtime-a.task'))).toMatchObject({
    text: 'Existing draft',
    restore,
    submission: { attempt: submission, accepted: false },
  })
  expect(await reopened.read('runtime-b.task')).toBeNull()
  await reopened.write('runtime-a.task', 'Intervening typing')
  await runClientEffect(reopened.confirmRestoreEffect('runtime-a.task', restore.requestId))
  await runClientEffect(reopened.confirmRestoreEffect('runtime-a.task', restore.requestId))
  const after = await runClientEffect(
    createDraftStorage(storage).readRecordEffect('runtime-a.task'),
  )
  expect(after).toMatchObject({
    text: 'Intervening typing\n\nQueued message',
    submission: { attempt: submission },
  })
  expect(after?.restore).toBeUndefined()
})

it('reopens a pending restore saved by an older build without Plan values', async () => {
  const storage = memoryStorage()
  const { plan: _plan, draftPlan: _draftPlan, ...older } = restore
  await runClientEffect(createDraftStorage(storage).stageRestoreEffect('runtime.task', older, ''))
  const record = await runClientEffect(createDraftStorage(storage).readRecordEffect('runtime.task'))
  expect(record?.restore).toEqual(older)
})

it('does not duplicate a confirmed restore after final disk failure, retry or process restart', async () => {
  const values = new Map<string, string>()
  const base = memoryStorage(values)
  let fail = false
  const storage = {
    ...base,
    setItem: async (key: string, value: string) => {
      if (fail) throw new Error('Disk full')
      await base.setItem(key, value)
    },
  }
  const drafts = createDraftStorage(storage)
  await drafts.write('runtime.task', 'Draft')
  await runClientEffect(drafts.stageRestoreEffect('runtime.task', restore, ''))
  fail = true
  await expect(
    runClientEffect(drafts.confirmRestoreEffect('runtime.task', restore.requestId)),
  ).rejects.toThrow('Disk full')
  expect(await drafts.read('runtime.task')).toBe('Draft\n\nQueued message')
  // The disk still contains the pending intent, so a fresh process retries it once.
  const restarted = createDraftStorage(storage)
  expect((await runClientEffect(restarted.readRecordEffect('runtime.task')))?.restore).toEqual(
    restore,
  )
  fail = false
  await runClientEffect(restarted.confirmRestoreEffect('runtime.task', restore.requestId))
  expect(await createDraftStorage(storage).read('runtime.task')).toBe('Draft\n\nQueued message')
  // Retrying in the original process also keeps the already published append once.
  await runClientEffect(drafts.stageRestoreEffect('runtime.task', restore, ''))
  await runClientEffect(drafts.confirmRestoreEffect('runtime.task', restore.requestId))
  expect(await createDraftStorage(storage).read('runtime.task')).toBe('Draft\n\nQueued message')
})

it('keeps a pending restore through typing and rejects replacing it until explicitly discarded', async () => {
  const drafts = createDraftStorage(memoryStorage())
  await runClientEffect(drafts.stageRestoreEffect('runtime.task', restore, 'Initial draft'))
  await drafts.write('runtime.task', 'Newer draft')
  await expect(
    runClientEffect(
      drafts.stageRestoreEffect('runtime.task', { ...restore, requestId: 'other' }, ''),
    ),
  ).rejects.toThrow('pending')
  expect((await runClientEffect(drafts.readRecordEffect('runtime.task')))?.restore).toEqual(restore)
  await runClientEffect(drafts.discardRestoreEffect('runtime.task', 'not-this-request'))
  expect((await runClientEffect(drafts.readRecordEffect('runtime.task')))?.restore).toEqual(restore)
  await runClientEffect(drafts.discardRestoreEffect('runtime.task', restore.requestId))
  expect(await runClientEffect(drafts.readRecordEffect('runtime.task'))).toEqual({
    text: 'Newer draft',
    restore: undefined,
  })
})

const fork = {
  id: 'fork-id',
  sourceTaskId: 'task',
  text: 'Fork this draft',
  draftText: '  Fork this draft  ',
  attachmentIds: ['source-file'],
  connection: 'original-owner',
  accepted: false,
}

it('persists a fork identity before sending and recovers its original payload across restarts', async () => {
  const storage = memoryStorage()
  const first = createDraftStorage(storage)
  await first.write('runtime.task', fork.draftText)
  await runClientEffect(first.stageForkEffect('runtime.task', fork, ''))
  const reopened = createDraftStorage(storage)
  const record = await runClientEffect(reopened.readRecordEffect('runtime.task'))
  expect(record?.fork).toEqual(fork)
  await reopened.write('runtime.task', 'Newer browser insertion')
  await runClientEffect(reopened.confirmForkEffect('runtime.task', fork.id))
  const accepted = await runClientEffect(
    createDraftStorage(storage).readRecordEffect('runtime.task'),
  )
  expect(accepted?.text).toBe('Newer browser insertion')
  expect(accepted?.fork).toEqual({ ...fork, accepted: true })
})

it('conditionally clears fork text against latest published keystrokes rather than a stale render', async () => {
  const storage = memoryStorage()
  const block = gate()
  let slow = false
  const drafts = createDraftStorage({
    ...storage,
    setItem: async (key, value) => {
      if (slow) await block.promise
      await storage.setItem(key, value)
    },
  })
  await drafts.write('runtime.task', fork.draftText)
  await runClientEffect(drafts.stageForkEffect('runtime.task', fork, ''))
  slow = true
  const saving = drafts.write('runtime.task', fork.draftText)
  const confirming = runClientEffect(drafts.confirmForkEffect('runtime.task', fork.id))
  const typing = drafts.write('runtime.task', 'Latest native text')
  block.resolve()
  await Promise.all([saving, confirming, typing])
  expect(await createDraftStorage(storage).read('runtime.task')).toBe('Latest native text')
  // An accepted retry cannot clear an intentionally identical follow-up.
  await drafts.write('runtime.task', fork.draftText)
  await runClientEffect(drafts.confirmForkEffect('runtime.task', fork.id))
  expect(await drafts.read('runtime.task')).toBe(fork.draftText)
})

it('preserves an edited draft that matches the original fork text when the reply arrives', async () => {
  const storage = memoryStorage()
  const drafts = createDraftStorage(storage)
  const key = 'runtime.task'
  await drafts.write(key, fork.draftText)
  await runClientEffect(drafts.stageForkEffect(key, fork, ''))
  await drafts.write(key, 'A different direction')
  await drafts.write(key, fork.draftText)

  const reopened = createDraftStorage(storage)
  const retry = await runClientEffect(reopened.stageForkEffect(key, fork, ''))
  expect(retry.id).toBe(fork.id)
  await runClientEffect(reopened.confirmForkEffect(key, retry.id))
  await runClientEffect(reopened.finishForkEffect(key, retry.id))
  expect(await createDraftStorage(storage).read(key)).toBe(fork.draftText)
})

it('preserves retyped fork text published while confirmation waits for draft storage', async () => {
  const storage = memoryStorage()
  const entered = gate()
  const release = gate()
  let blocked = false
  const drafts = createDraftStorage({
    ...storage,
    setItem: async (key, value) => {
      if (blocked) {
        entered.resolve()
        await release.promise
      }
      await storage.setItem(key, value)
    },
  })
  const key = 'runtime.task'
  await drafts.write(key, fork.draftText)
  blocked = true
  const staging = runClientEffect(drafts.stageForkEffect(key, fork, ''))
  await entered.promise
  const confirmation = runClientEffect(drafts.confirmForkEffect(key, fork.id))
  const editing = drafts.write(key, 'New direction')
  const retyping = drafts.write(key, fork.draftText)
  release.resolve()
  await Promise.all([staging, confirmation, editing, retyping])

  expect(await createDraftStorage(storage).read(key)).toBe(fork.draftText)
})

it('stores fork acceptance with conditional clearing and retries failed disk writes without clearing newer input', async () => {
  const base = memoryStorage()
  let fail = false
  const storage = {
    ...base,
    setItem: async (key: string, value: string) => {
      if (fail) throw new Error('Disk unavailable')
      await base.setItem(key, value)
    },
  }
  const drafts = createDraftStorage(storage)
  await drafts.write('runtime.task', fork.draftText)
  await runClientEffect(drafts.stageForkEffect('runtime.task', fork, ''))
  fail = true
  await expect(runClientEffect(drafts.confirmForkEffect('runtime.task', fork.id))).rejects.toThrow(
    'Disk unavailable',
  )
  expect(await drafts.read('runtime.task')).toBe('')
  expect(
    (await runClientEffect(createDraftStorage(storage).readRecordEffect('runtime.task')))?.fork
      ?.accepted,
  ).toBe(false)
  fail = false
  await drafts.write('runtime.task', fork.draftText)
  const pending = await runClientEffect(drafts.stageForkEffect('runtime.task', fork, ''))
  expect(pending.accepted).toBe(true)
  await runClientEffect(drafts.confirmForkEffect('runtime.task', fork.id))
  expect(await drafts.read('runtime.task')).toBe(fork.draftText)
  await runClientEffect(drafts.finishForkEffect('runtime.task', fork.id))
  expect(
    (await runClientEffect(createDraftStorage(storage).readRecordEffect('runtime.task')))?.fork,
  ).toBeUndefined()
})

it('preserves other draft journals and scopes while refusing conflicting pending operations', async () => {
  const drafts = createDraftStorage(memoryStorage())
  await drafts.write('runtime.task', 'Draft')
  await runClientEffect(drafts.stageEffect('runtime.task', submission, ''))
  await expect(runClientEffect(drafts.stageForkEffect('runtime.task', fork, ''))).rejects.toThrow(
    'pending message delivery',
  )
  await runClientEffect(drafts.confirmEffect('runtime.task', submission, false))
  await runClientEffect(drafts.stageForkEffect('runtime.task', fork, ''))
  expect(
    (await runClientEffect(drafts.readRecordEffect('runtime.task')))?.submission?.accepted,
  ).toBe(true)
  await expect(runClientEffect(drafts.stageEffect('runtime.task', submission, ''))).rejects.toThrow(
    'pending fork',
  )
  await expect(
    runClientEffect(drafts.stageRestoreEffect('runtime.task', restore, '')),
  ).rejects.toThrow('pending fork')
  await expect(
    runClientEffect(drafts.stageForkEffect('runtime.task', { ...fork, id: 'another' }, '')),
  ).rejects.toThrow('pending fork')
  expect(await drafts.read('other-runtime.task')).toBeNull()
  await runClientEffect(drafts.discardForkEffect('runtime.task', 'other'))
  expect((await runClientEffect(drafts.readRecordEffect('runtime.task')))?.fork).toEqual(fork)
  await runClientEffect(drafts.discardForkEffect('runtime.task', fork.id))
  await runClientEffect(drafts.stageRestoreEffect('runtime.task', restore, ''))
  await expect(runClientEffect(drafts.stageForkEffect('runtime.task', fork, ''))).rejects.toThrow(
    'pending queued-message restore',
  )
  expect((await runClientEffect(drafts.readRecordEffect('runtime.task')))?.restore).toEqual(restore)
})

it('retains completed fork acceptance for stale retries and persists retried discards after disk failure', async () => {
  const base = memoryStorage()
  let fail = false
  const storage = {
    ...base,
    setItem: async (key: string, value: string) => {
      if (fail) throw new Error('Disk unavailable')
      await base.setItem(key, value)
    },
  }
  const drafts = createDraftStorage(storage)
  await drafts.write('runtime.task', fork.draftText)
  await runClientEffect(drafts.stageForkEffect('runtime.task', fork, ''))
  await runClientEffect(drafts.confirmForkEffect('runtime.task', fork.id))
  await runClientEffect(drafts.finishForkEffect('runtime.task', fork.id))
  await drafts.write('runtime.task', fork.draftText)
  expect((await runClientEffect(drafts.stageForkEffect('runtime.task', fork, ''))).accepted).toBe(
    true,
  )
  await runClientEffect(drafts.confirmForkEffect('runtime.task', fork.id))
  expect(await drafts.read('runtime.task')).toBe(fork.draftText)
  fail = true
  await expect(runClientEffect(drafts.discardForkEffect('runtime.task', fork.id))).rejects.toThrow(
    'Disk unavailable',
  )
  fail = false
  await runClientEffect(drafts.discardForkEffect('runtime.task', fork.id))
  expect(
    (await runClientEffect(createDraftStorage(storage).readRecordEffect('runtime.task')))?.fork,
  ).toBeUndefined()
})

it('preserves text edited back to the submitted wording after send and restart', async () => {
  const storage = memoryStorage()
  const drafts = createDraftStorage(storage)
  await drafts.write('runtime.task', submission.text)
  await runClientEffect(drafts.stageEffect('runtime.task', submission, submission.text))
  await drafts.write('runtime.task', 'Different draft')
  await drafts.write('runtime.task', submission.text)

  const restarted = createDraftStorage(storage)
  const received = await runClientEffect(
    restarted.readRecordEffect('runtime.task', undefined, [submission.id]),
  )
  expect(received?.text).toBe(submission.text)
  await runClientEffect(restarted.confirmEffect('runtime.task', submission, true))
  expect(await createDraftStorage(storage).read('runtime.task')).toBe(submission.text)
})
