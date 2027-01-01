import { expect, it, vi } from 'vite-plus/test'
import {
  ingestSharedHandoffs,
  editSharedDraft,
  shareMessageId,
  sharedHandoffText,
  removeInboxEntry,
  restoreShortcutInbox,
  SHORTCUT_INBOX_STORAGE,
  type SharedDraft,
  type SharedHandoff,
} from './shared-inbox'

const handoff: SharedHandoff = {
  id: 'a74a35bf-a7de-49ad-a990-c039a2135d62',
  payloads: [
    { shareType: 'text', value: 'Review this screenshot' },
    {
      shareType: 'image',
      value: 'file:///native/screenshot.png',
      mimeType: 'image/png',
      name: 'Screenshot.png',
    },
  ],
}
const file = {
  id: '51d6c412-1b9a-4d6e-8d71-e027328c9106',
  uri: 'file:///documents/owned.png',
  name: 'Screenshot.png',
  mimeType: 'image/png',
}

it('owns files and persists editable text before acknowledging the native handoff', async () => {
  const order: string[] = []
  const result = await ingestSharedHandoffs([], [handoff], {
    ownFiles: async () => {
      order.push('copy')
      return [file]
    },
    save: async () => {
      order.push('save')
    },
    acknowledge: async () => {
      order.push('acknowledge')
    },
  })
  expect(order).toEqual(['copy', 'save', 'acknowledge'])
  expect(result).toEqual([
    expect.objectContaining({
      id: handoff.id,
      text: 'Review this screenshot',
      files: [file],
      source: 'share',
    }),
  ])
})

it('does not acknowledge native files when durable storage fails', async () => {
  const acknowledge = vi.fn<() => Promise<void>>()
  await expect(
    ingestSharedHandoffs([], [handoff], {
      ownFiles: async () => [file],
      save: async () => {
        throw new Error('disk full')
      },
      acknowledge,
    }),
  ).rejects.toThrow('disk full')
  expect(acknowledge).not.toHaveBeenCalled()
})

it('replays a crash between persistence and acknowledgment without duplicating a draft or its attachment IDs', async () => {
  let durable: SharedDraft[] = []
  const ownFiles = vi.fn<() => Promise<(typeof file)[]>>(async () => [file])
  const save = vi.fn<(items: SharedDraft[]) => Promise<void>>(async (items) => {
    durable = items
  })
  await expect(
    ingestSharedHandoffs<SharedDraft>([], [handoff], {
      ownFiles,
      save,
      acknowledge: async () => {
        throw new Error('process stopped')
      },
    }),
  ).rejects.toThrow('process stopped')
  const acknowledge = vi.fn<() => Promise<void>>(async () => undefined)
  expect(await ingestSharedHandoffs(durable, [handoff], { ownFiles, save, acknowledge })).toEqual(
    durable,
  )
  expect(ownFiles).toHaveBeenCalledTimes(1)
  expect(save).toHaveBeenCalledTimes(1)
  expect(acknowledge).toHaveBeenCalledWith(handoff.id)
})

it('keeps two intentional shares of identical content separate and supports file-only drafts', async () => {
  const ownFiles = vi.fn<() => Promise<(typeof file)[]>>(async () => [file])
  const result = await ingestSharedHandoffs(
    [],
    [
      { ...handoff, payloads: handoff.payloads.slice(1) },
      {
        ...handoff,
        id: 'ec128114-58a4-4c7f-877e-8e59bbfcd24d',
        payloads: handoff.payloads.slice(1),
      },
    ],
    { ownFiles, save: async () => undefined, acknowledge: async () => undefined },
  )
  expect(result).toHaveLength(2)
  expect(result.map((entry) => entry.text)).toEqual(['', ''])
  expect(ownFiles).toHaveBeenCalledTimes(2)
})

it('persists a native rejection as a discardable inbox item without trying to read files', async () => {
  const ownFiles = vi.fn<() => Promise<(typeof file)[]>>(async () => [file])
  const result = await ingestSharedHandoffs(
    [],
    [{ ...handoff, payloads: [], error: 'Attach up to 5 files per message.' }],
    {
      ownFiles,
      save: async () => undefined,
      acknowledge: async () => undefined,
    },
  )
  expect(result[0]).toMatchObject({
    shareError: 'Attach up to 5 files per message.',
    files: [],
    text: '',
  })
  expect(ownFiles).not.toHaveBeenCalled()
})

it('keeps a saved draft and its files until native acknowledgment succeeds when consuming it', async () => {
  const saved = await ingestSharedHandoffs<SharedDraft>([], [handoff], {
    ownFiles: async () => [file],
    save: async () => undefined,
    acknowledge: async () => undefined,
  })
  const save = vi.fn<() => Promise<void>>(async () => undefined)
  const release = vi.fn<() => void>()
  await expect(
    removeInboxEntry(saved, handoff.id, {
      acknowledge: async () => {
        throw new Error('native busy')
      },
      save,
      release,
    }),
  ).rejects.toThrow('native busy')
  expect(save).not.toHaveBeenCalled()
  expect(release).not.toHaveBeenCalled()
  const ownFiles = vi.fn<() => Promise<(typeof file)[]>>(async () => [file])
  expect(
    await ingestSharedHandoffs(saved, [handoff], {
      ownFiles,
      save,
      acknowledge: async () => undefined,
    }),
  ).toEqual(saved)
  expect(ownFiles).not.toHaveBeenCalled()
  expect(
    await removeInboxEntry(saved, handoff.id, {
      acknowledge: async () => undefined,
      save,
      release,
    }),
  ).toEqual([])
  expect(save).toHaveBeenCalledWith([])
  expect(release).toHaveBeenCalledWith(handoff.id)
})

it('archives damaged persisted inbox bytes and preserves recoverable files on later clean reads', async () => {
  for (const corrupt of ['{broken', JSON.stringify([{ id: 'valid' }, { unexpected: true }])]) {
    const storage = new Map([[SHORTCUT_INBOX_STORAGE, corrupt]])
    const cleanup = vi.fn<() => void>()
    const ports = {
      read: async (key: string) => storage.get(key) ?? null,
      write: async (key: string, value: string) => {
        storage.set(key, value)
      },
      decode: (entry: unknown) =>
        typeof entry === 'object' && entry !== null && 'id' in entry && typeof entry.id === 'string'
          ? { id: entry.id }
          : undefined,
      cleanup,
    }
    const restored = await restoreShortcutInbox(ports)
    expect(storage.get(`${SHORTCUT_INBOX_STORAGE}.recovery`)).toBe(corrupt)
    expect(await restoreShortcutInbox(ports)).toEqual(restored)
    expect(cleanup).not.toHaveBeenCalled()
  }
})

it('does not rewrite damaged storage when its recovery archive cannot be saved', async () => {
  const cleanup = vi.fn<() => void>()
  const write = vi.fn<(key: string, value: string) => Promise<void>>(async () => {
    throw new Error('disk full')
  })
  await expect(
    restoreShortcutInbox({
      read: async (key) => (key === SHORTCUT_INBOX_STORAGE ? '{broken' : null),
      write,
      decode: () => undefined,
      cleanup,
    }),
  ).rejects.toThrow('disk full')
  expect(write).toHaveBeenCalledTimes(1)
  expect(write).toHaveBeenCalledWith(`${SHORTCUT_INBOX_STORAGE}.recovery`, '{broken')
  expect(cleanup).not.toHaveBeenCalled()
})

it('archives a second distinct damaged inbox before repairing the active value', async () => {
  const storage = new Map([
    [SHORTCUT_INBOX_STORAGE, '{new damage'],
    [`${SHORTCUT_INBOX_STORAGE}.recovery`, '{old damage'],
  ])
  const cleanup = vi.fn<() => void>()
  await restoreShortcutInbox({
    read: async (key) => storage.get(key) ?? null,
    write: async (key, value) => {
      storage.set(key, value)
    },
    decode: () => undefined,
    cleanup,
  })
  expect(storage.get(`${SHORTCUT_INBOX_STORAGE}.recovery`)).toBe('{old damage')
  expect(storage.get(`${SHORTCUT_INBOX_STORAGE}.recovery.1`)).toBe('{new damage')
  expect(storage.get(SHORTCUT_INBOX_STORAGE)).toBe('[]')
  expect(cleanup).not.toHaveBeenCalled()
})

it('retries a copy failure and keeps the saved draft selections', async () => {
  const ownFiles = vi
    .fn<() => Promise<(typeof file)[]>>()
    .mockRejectedValueOnce(new Error('Free storage first'))
    .mockResolvedValueOnce([file])
  const acknowledge = vi.fn<(id: string) => Promise<void>>(async () => {})
  const save = vi.fn<(items: SharedDraft[]) => Promise<void>>(async () => {})
  const ports = { ownFiles, acknowledge, save }
  const [failed] = await ingestSharedHandoffs<SharedDraft>([], [handoff], ports)
  expect(acknowledge).not.toHaveBeenCalled()
  const [recovered] = await ingestSharedHandoffs(
    [{ ...failed, title: 'Edited title', repositoryId: 'project' }],
    [handoff],
    ports,
  )
  expect(recovered).toMatchObject({
    title: 'Edited title',
    repositoryId: 'project',
    files: [file],
  })
  expect(recovered.shareError).toBeUndefined()
  expect(acknowledge).toHaveBeenCalledExactlyOnceWith(handoff.id)
})

it('makes oversized text and unreadable files discardable without blocking later valid shares', async () => {
  const oversized = {
    ...handoff,
    payloads: [{ shareType: 'text' as const, value: 'x'.repeat(12001) }],
  }
  const unreadable = { ...handoff, id: 'f5de9966-32b4-4399-946b-845f574c8238' }
  const valid = { ...handoff, id: '86f4f639-9389-42cf-b6a9-a089be93f012' }
  const acknowledged: string[] = []
  const result = await ingestSharedHandoffs<SharedDraft>([], [oversized, unreadable, valid], {
    ownFiles: async (item) => {
      if (item.id === unreadable.id) throw new Error('Shared file is unreadable')
      return [file]
    },
    save: async () => undefined,
    acknowledge: async (id) => {
      acknowledged.push(id)
    },
  })
  expect(result).toHaveLength(3)
  expect(result[0]).toMatchObject({ shareError: expect.stringContaining('too long'), files: [] })
  expect(result[1]).toMatchObject({
    shareError: 'Shared file is unreadable',
    text: 'Review this screenshot',
    files: [],
  })
  expect(result[2]).toMatchObject({ files: [file] })
  expect(acknowledged).toEqual([valid.id])
  const remaining = await removeInboxEntry(result, unreadable.id, {
    acknowledge: async (id) => {
      acknowledged.push(id)
    },
    save: async () => undefined,
    release: () => undefined,
  })
  expect(remaining).toHaveLength(2)
  expect(acknowledged).toEqual([valid.id, unreadable.id])
})

it('preserves share-sheet targetThreadId, targetRuntimeId, and note on ingested drafts', async () => {
  const targeted = {
    ...handoff,
    id: '2a7e0a8d-7d5c-44b0-9f7e-3c1a2a89c3b1',
    targetThreadId: 'task-99',
    targetRuntimeId: 'mac-studio',
    note: 'Please check this',
  }
  const [draft] = await ingestSharedHandoffs<SharedDraft>([], [targeted], {
    ownFiles: async () => [file],
    save: async () => undefined,
    acknowledge: async () => undefined,
  })
  expect(draft).toMatchObject({
    targetThreadId: 'task-99',
    targetRuntimeId: 'mac-studio',
    text: 'Please check this\n\nReview this screenshot',
  })
})

it('preserves shareIntent and formats Query repo and Start fix handoffs deterministically', async () => {
  const queryHandoff: SharedHandoff = {
    ...handoff,
    id: '7d139ef0-6714-4d88-b6a3-04224a7ab001',
    shareIntent: 'query_repo',
    note: 'Where is rate limiting enforced?',
  }
  const fixHandoff: SharedHandoff = {
    ...handoff,
    id: '7d139ef0-6714-4d88-b6a3-04224a7ab002',
    shareIntent: 'start_fix',
    note: 'Fix crash on empty diff',
  }
  const drafts = await ingestSharedHandoffs<SharedDraft>([], [queryHandoff, fixHandoff], {
    ownFiles: async () => [file],
    save: async () => undefined,
    acknowledge: async () => undefined,
  })
  expect(drafts[0]).toMatchObject({
    shareIntent: 'query_repo',
    text: 'Query repo:\nWhere is rate limiting enforced?\n\nReview this screenshot',
  })
  expect(drafts[1]).toMatchObject({
    shareIntent: 'start_fix',
    text: 'Start fix:\nFix crash on empty diff\n\nReview this screenshot',
  })
})

it('keeps 11,998 characters plus a note editable and native-owned until shortened', async () => {
  const incoming: SharedHandoff = {
    ...handoff,
    note: 'x',
    payloads: [{ shareType: 'text', value: 'a'.repeat(11998) }, handoff.payloads[1]!],
  }
  const acknowledge = vi.fn<() => Promise<void>>(async () => {})
  const ports = { acknowledge, ownFiles: async () => [file], save: async () => {} }
  const draft = await ingestSharedHandoffs<SharedDraft>([], [incoming], ports)
  expect(draft[0]).toMatchObject({ text: '', shareOverflow: true, files: [file] })
  expect(sharedHandoffText(incoming)).toHaveLength(12001)
  expect(acknowledge).not.toHaveBeenCalled()
  const destination = { kind: 'new' } as const
  expect(() =>
    editSharedDraft(draft, handoff.id, { destination, text: sharedHandoffText(incoming) }),
  ).toThrow('too long')
  const edited = editSharedDraft(draft, handoff.id, {
    destination,
    text: sharedHandoffText(incoming).slice(0, 12000),
  })
  expect(edited[0].text).toHaveLength(12000)
  expect(edited[0].shareError).toBeUndefined()
  await ingestSharedHandoffs(edited, [incoming], ports)
  expect(acknowledge).toHaveBeenCalledExactlyOnceWith(handoff.id)
})

it('counts Start fix and separators in the limit and preserves the retry for only the same delivery', async () => {
  const incoming: SharedHandoff = {
    ...handoff,
    shareIntent: 'start_fix',
    destination: { kind: 'new' },
    payloads: [{ shareType: 'text', value: 'a'.repeat(11990) }],
  }
  const acknowledge = vi.fn<() => Promise<void>>(async () => {})
  const draft = await ingestSharedHandoffs<SharedDraft>([], [incoming], {
    acknowledge,
    ownFiles: async () => [],
    save: async () => {},
  })
  expect(acknowledge).not.toHaveBeenCalled()
  expect(draft[0]).toMatchObject({
    shareIntent: 'start_fix',
    destination: { kind: 'new' },
    shareOverflow: true,
  })
  const [saved] = editSharedDraft(draft, handoff.id, {
    destination: { kind: 'existing', runtimeId: 'mac', threadId: 'thread' },
    text: 'Edited',
    shareAttempt: { intent: 'send', messageId: file.id },
  })
  const restored = JSON.parse(JSON.stringify(saved)) as SharedDraft
  const target = { runtimeId: 'mac', taskId: 'thread' }
  expect(shareMessageId(restored, target, 'send', 'Edited')).toBe(file.id)
  expect(shareMessageId(restored, target, 'queue', 'Edited')).toBeUndefined()
  expect(shareMessageId(restored, { ...target, runtimeId: 'pc' }, 'send', 'Edited')).toBeUndefined()
  expect(shareMessageId(restored, target, 'send', 'Different')).toBeUndefined()
})
