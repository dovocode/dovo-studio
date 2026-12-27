import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

const f = vi.hoisted(() => ({
  root: '',
  windows: [] as unknown[],
  open: vi.fn<(path: string) => Promise<string>>(async () => ''),
}))

vi.mock('electron', () => ({
  app: { getPath: () => f.root },
  shell: { openPath: f.open, showItemInFolder: vi.fn<(path: string) => void>() },
  BrowserWindow: class {
    webContents = { downloadURL: () => {} }
    constructor() {
      f.windows.push(this.webContents)
    }
    isDestroyed() {
      return false
    }
    destroy() {}
  },
}))

import {
  createBrowserDownloads,
  type BrowserDownloadsOptions,
  type DownloadMalwareScanner,
} from './browser-downloads'

type MockDownloadItemOptions = {
  filename?: string
  savePath?: string
  url?: string
  urlChain?: string[]
  mimeType?: string
  startTime?: number
  receivedBytes?: number
  totalBytes?: number
  eTag?: string
  lastModified?: string
  state?: 'progressing' | 'completed' | 'cancelled' | 'interrupted'
  paused?: boolean
  canResume?: boolean
  onResume?: (item: MockDownloadItem) => void
  onCancel?: (item: MockDownloadItem) => void
}

type MockDownloadItem = EventEmitter & {
  getFilename: () => string
  getSavePath: () => string
  setSavePath: (value: string) => void
  setSaveDialogOptions: (value: unknown) => void
  getURL: () => string
  getURLChain: () => string[]
  getMimeType: () => string
  getStartTime: () => number
  getETag: () => string
  getLastModifiedTime: () => string
  getState: () => 'progressing' | 'completed' | 'cancelled' | 'interrupted'
  isPaused: () => boolean
  canResume: () => boolean
  getReceivedBytes: () => number
  getTotalBytes: () => number
  pause: ReturnType<typeof vi.fn>
  resume: ReturnType<typeof vi.fn>
  cancel: ReturnType<typeof vi.fn>
  setProgress: (patch: {
    receivedBytes?: number
    totalBytes?: number
    paused?: boolean
    canResume?: boolean
    state?: 'progressing' | 'completed' | 'cancelled' | 'interrupted'
    eTag?: string
    lastModified?: string
    savePath?: string
  }) => void
}

function mockDownloadItem(opts: MockDownloadItemOptions = {}): MockDownloadItem {
  let savePath = opts.savePath ?? ''
  let receivedBytes = opts.receivedBytes ?? 0
  let totalBytes = opts.totalBytes ?? 0
  let paused = opts.paused ?? false
  let resumable = opts.canResume ?? false
  let state = opts.state ?? 'progressing'
  let eTag = opts.eTag ?? ''
  let lastModified = opts.lastModified ?? ''
  const url = opts.url ?? 'https://example.test/archive.bin'
  const urlChain = opts.urlChain ?? [url]

  const native = Object.assign(new EventEmitter(), {
    getFilename: () => opts.filename ?? 'archive.bin',
    getSavePath: () => savePath,
    setSavePath: (value: string) => {
      savePath = value
    },
    setSaveDialogOptions: () => {},
    getURL: () => url,
    getURLChain: () => [...urlChain],
    getMimeType: () => opts.mimeType ?? 'application/octet-stream',
    getStartTime: () => opts.startTime ?? 1_760_000_000,
    getETag: () => eTag,
    getLastModifiedTime: () => lastModified,
    getState: () => state,
    isPaused: () => paused,
    canResume: () => resumable,
    getReceivedBytes: () => receivedBytes,
    getTotalBytes: () => totalBytes,
    pause: vi.fn<() => void>(() => {
      paused = true
      resumable = true
    }),
    resume: vi.fn<() => void>(() => {
      paused = false
      state = 'progressing'
      opts.onResume?.(native)
    }),
    cancel: vi.fn<() => void>(() => {
      state = 'cancelled'
      opts.onCancel?.(native)
    }),
    setProgress: (patch: {
      receivedBytes?: number
      totalBytes?: number
      paused?: boolean
      canResume?: boolean
      state?: 'progressing' | 'completed' | 'cancelled' | 'interrupted'
      eTag?: string
      lastModified?: string
      savePath?: string
    }) => {
      if (patch.receivedBytes !== undefined) receivedBytes = patch.receivedBytes
      if (patch.totalBytes !== undefined) totalBytes = patch.totalBytes
      if (patch.paused !== undefined) paused = patch.paused
      if (patch.canResume !== undefined) resumable = patch.canResume
      if (patch.state !== undefined) state = patch.state
      if (patch.eTag !== undefined) eTag = patch.eTag
      if (patch.lastModified !== undefined) lastModified = patch.lastModified
      if (patch.savePath !== undefined) savePath = patch.savePath
    },
  }) as MockDownloadItem
  return native
}

const trackers: Array<ReturnType<typeof createBrowserDownloads>> = []

beforeEach(async () => {
  f.root = await mkdtemp(join(tmpdir(), 'dovo-downloads-resume-'))
  f.open.mockClear()
  f.windows.length = 0
})

afterEach(async () => {
  for (const tracker of trackers.splice(0)) tracker.dispose()
  await rm(f.root, { recursive: true, force: true })
})

function createSessionFixture(
  id: string,
  options?: BrowserDownloadsOptions & {
    onCreateInterrupted?: (
      createOptions: Electron.CreateInterruptedDownloadOptions,
      session: EventEmitter,
    ) => void
    omitCreateInterrupted?: boolean
  },
) {
  const events: Array<{ event: string; value: unknown }> = []
  const session = new EventEmitter() as EventEmitter & {
    createInterruptedDownload?: ReturnType<
      typeof vi.fn<(createOptions: Electron.CreateInterruptedDownloadOptions) => void>
    >
  }
  const createInterruptedDownload = vi.fn<
    (item: Electron.CreateInterruptedDownloadOptions) => void
  >((createOptions: Electron.CreateInterruptedDownloadOptions) => {
    options?.onCreateInterrupted?.(createOptions, session)
  })
  if (!options?.omitCreateInterrupted) {
    session.createInterruptedDownload = createInterruptedDownload
  }
  const tracker = createBrowserDownloads(
    session as unknown as Electron.Session,
    id,
    (event, value) => events.push({ event, value }),
    options,
  )
  trackers.push(tracker)
  return { session, tracker, events, createInterruptedDownload }
}

async function startDownload(
  fixture: ReturnType<typeof createSessionFixture>,
  native: MockDownloadItem,
  opts: {
    saveAs?: boolean
    url?: string
    filename?: string
    extension?: { id: string; name: string }
  } = {},
) {
  const request = fixture.tracker.download(
    {
      url: opts.url ?? native.getURL(),
      filename: opts.filename ?? native.getFilename(),
      saveAs: opts.saveAs,
    },
    opts.extension,
  )
  fixture.session.emit('will-download', {}, native, f.windows.at(-1))
  return request
}

function createResumedNative(
  createOptions: Electron.CreateInterruptedDownloadOptions,
  extra: Partial<MockDownloadItemOptions> = {},
) {
  return mockDownloadItem({
    savePath: createOptions.path,
    url: createOptions.urlChain[0],
    urlChain: createOptions.urlChain,
    mimeType: createOptions.mimeType,
    startTime: createOptions.startTime,
    receivedBytes: createOptions.offset,
    totalBytes: createOptions.length,
    eTag: createOptions.eTag,
    lastModified: createOptions.lastModified,
    state: 'interrupted',
    canResume: true,
    ...extra,
  })
}

function simulateAppRestart(
  fixture: ReturnType<typeof createSessionFixture>,
  activeItems: readonly MockDownloadItem[],
  teardownState: 'cancelled' | 'interrupted' = 'cancelled',
) {
  fixture.tracker.dispose()
  // In a real app restart the old process exits and releases native DownloadItem ownership.
  // Emitting done after dispose also verifies teardown events cannot clobber saved resume state.
  for (const native of activeItems) native.emit('done', {}, teardownState)
}

it('does not trigger network traffic on startup and durably resumes an interrupted download across restart (sync and async will-download)', async () => {
  const firstSession = createSessionFixture('work')
  const native = mockDownloadItem({
    filename: 'release.tar.gz',
    url: 'https://downloads.example.test/start',
    urlChain: [
      'https://downloads.example.test/start',
      'https://cdn.example.test/files/release.tar.gz',
    ],
    mimeType: 'application/gzip',
    startTime: 1_760_000_123,
    totalBytes: 20,
    eTag: '"etag-v1"',
    lastModified: 'Mon, 14 Dec 2026 06:00:00 GMT',
  })
  const id = await startDownload(firstSession, native, {
    url: 'https://downloads.example.test/start',
    filename: 'release.tar.gz',
  })
  const savePath = native.getSavePath()
  await writeFile(savePath, '0123456789')
  native.setProgress({ receivedBytes: 10, totalBytes: 20 })
  native.emit('updated', {}, 'progressing')

  // Clean dispose snapshots state; subsequent Electron teardown cancellation must not clobber it.
  firstSession.tracker.dispose()
  native.emit('done', {}, 'cancelled')

  const storeFile = join(f.root, 'browser-downloads', 'work.json')
  const store = JSON.parse(await readFile(storeFile, 'utf8'))
  await writeFile(storeFile, JSON.stringify({ ...store, items: [...store.items, null] }))

  let resumedNative: MockDownloadItem | undefined
  const secondSession = createSessionFixture('work', {
    onCreateInterrupted: (opts, session) => {
      resumedNative = createResumedNative(opts)
      // Simulate asynchronous Electron will-download delivery.
      queueMicrotask(() => {
        session.emit('will-download', {}, resumedNative, null)
      })
    },
  })

  // Startup must not call createInterruptedDownload or initiate any network activity.
  expect(secondSession.createInterruptedDownload).not.toHaveBeenCalled()
  const beforeResume = secondSession.tracker.search({ id })[0]
  expect(beforeResume).toMatchObject({
    id,
    state: 'interrupted',
    error: 'CRASH',
    canResume: true,
    bytesReceived: 10,
    totalBytes: 20,
    exists: true,
  })

  // Explicit user resume creates the interrupted download and resumes it under the same ID.
  secondSession.tracker.resume(id)
  expect(secondSession.createInterruptedDownload).toHaveBeenCalledExactlyOnceWith({
    path: expect.stringContaining('release.tar.gz'),
    urlChain: [
      'https://downloads.example.test/start',
      'https://cdn.example.test/files/release.tar.gz',
    ],
    mimeType: 'application/gzip',
    offset: 10,
    length: 20,
    eTag: '"etag-v1"',
    lastModified: 'Mon, 14 Dec 2026 06:00:00 GMT',
    startTime: 1_760_000_123,
  })
  // Immediately shows in_progress while awaiting async will-download.
  expect(secondSession.tracker.search({ id })[0]?.state).toBe('in_progress')

  await Promise.resolve()
  expect(resumedNative?.resume).toHaveBeenCalledOnce()
  expect(secondSession.events.some((entry) => entry.event === 'downloads.onCreated')).toBe(false)
  expect(secondSession.events.some((entry) => entry.event === 'downloads.onChanged')).toBe(true)

  // Complete the resumed download.
  await writeFile(savePath, '0123456789abcdefghij')
  resumedNative!.setProgress({ receivedBytes: 20, totalBytes: 20, state: 'completed' })
  resumedNative!.emit('done', {}, 'completed')

  const completed = secondSession.tracker.search({ id })[0]
  expect(completed).toMatchObject({
    id,
    state: 'complete',
    canResume: false,
    bytesReceived: 20,
    fileSize: 20,
    exists: true,
  })
  expect(secondSession.tracker.search({})).toHaveLength(1)

  // Completed resumed file passes original-file identity verification and opens.
  await secondSession.tracker.open(id)
  expect(f.open).toHaveBeenCalledWith(completed!.filename)
})

it('supports resuming across multiple restarts with advancing offsets and synchronous will-download', async () => {
  const s1 = createSessionFixture('work')
  const item1 = mockDownloadItem({
    filename: 'multi.bin',
    url: 'http://100.64.0.10:8080/multi.bin',
    urlChain: ['http://100.64.0.10:8080/multi.bin'],
    totalBytes: 30,
    eTag: '"multi-1"',
  })
  const id = await startDownload(s1, item1)
  const savePath = item1.getSavePath()
  await writeFile(savePath, 'aaaaaaaaaa')
  item1.setProgress({ receivedBytes: 10, totalBytes: 30 })
  item1.emit('updated', {}, 'progressing')
  simulateAppRestart(s1, [item1])

  let item2: MockDownloadItem | undefined
  const s2 = createSessionFixture('work', {
    onCreateInterrupted: (opts, session) => {
      item2 = createResumedNative(opts)
      session.emit('will-download', {}, item2, null)
    },
  })
  s2.tracker.resume(id)
  // HTTP LAN/VPN URL is preserved without silently upgrading to HTTPS.
  expect(s2.createInterruptedDownload).toHaveBeenCalledWith(
    expect.objectContaining({
      urlChain: ['http://100.64.0.10:8080/multi.bin'],
      offset: 10,
      length: 30,
    }),
  )
  expect(item2?.resume).toHaveBeenCalledOnce()

  await writeFile(savePath, 'aaaaaaaaaabbbbbbbbbb')
  item2!.setProgress({ receivedBytes: 20, totalBytes: 30 })
  item2!.emit('updated', {}, 'progressing')
  simulateAppRestart(s2, [item2!])

  let item3: MockDownloadItem | undefined
  const s3 = createSessionFixture('work', {
    onCreateInterrupted: (opts, session) => {
      item3 = createResumedNative(opts)
      session.emit('will-download', {}, item3, null)
    },
  })
  expect(s3.tracker.search({ id })[0]).toMatchObject({
    id,
    state: 'interrupted',
    canResume: true,
    bytesReceived: 20,
    totalBytes: 30,
  })
  s3.tracker.resume(id)
  expect(s3.createInterruptedDownload).toHaveBeenCalledWith(
    expect.objectContaining({
      urlChain: ['http://100.64.0.10:8080/multi.bin'],
      offset: 20,
      length: 30,
    }),
  )
  await writeFile(savePath, 'aaaaaaaaaabbbbbbbbbbcccccccccc')
  item3!.setProgress({ receivedBytes: 30, totalBytes: 30, state: 'completed' })
  item3!.emit('done', {}, 'completed')
  expect(s3.tracker.search({ id })[0]?.state).toBe('complete')
  expect(await readFile(savePath, 'utf8')).toBe('aaaaaaaaaabbbbbbbbbbcccccccccc')
})

it('preserves executable blocking and optional local malware scanning after durable resume completes', async () => {
  const scanFile = vi.fn<DownloadMalwareScanner['scanFile']>(async () => ({
    status: 'clean' as const,
    scanner: 'clamav' as const,
    checkedAt: '2026-12-14T07:00:00.000Z',
  }))
  const scanner: DownloadMalwareScanner = {
    detect: () => [{ id: 'clamav', name: 'ClamAV', path: '/usr/bin/clamscan' }],
    scanFile,
  }

  const s1 = createSessionFixture('work', { scanner })
  s1.tracker.setMalwareScanSettings({ enabled: true })

  const script = mockDownloadItem({
    filename: 'install.sh',
    url: 'https://example.test/install.sh',
    mimeType: 'text/plain',
    totalBytes: 24,
    lastModified: 'Mon, 14 Dec 2026 06:00:00 GMT',
  })
  const scriptId = await startDownload(s1, script)
  await writeFile(script.getSavePath(), '#!/bin/sh\n')
  script.setProgress({ receivedBytes: 10, totalBytes: 24 })
  script.emit('updated', {}, 'progressing')

  const doc = mockDownloadItem({
    filename: 'notes.txt',
    url: 'https://example.test/notes.txt',
    mimeType: 'text/plain',
    totalBytes: 12,
    lastModified: 'Mon, 14 Dec 2026 06:00:00 GMT',
  })
  const docId = await startDownload(s1, doc)
  await writeFile(doc.getSavePath(), 'hello ')
  doc.setProgress({ receivedBytes: 6, totalBytes: 12 })
  doc.emit('updated', {}, 'progressing')
  simulateAppRestart(s1, [script, doc])

  const resumedItems = new Map<string, MockDownloadItem>()
  const s2 = createSessionFixture('work', {
    scanner,
    onCreateInterrupted: (opts, session) => {
      const created = createResumedNative(opts)
      resumedItems.set(opts.path, created)
      session.emit('will-download', {}, created, null)
    },
  })

  // Resume and complete executable script: direct open must still be blocked.
  s2.tracker.resume(scriptId)
  const resumedScript = [...resumedItems.values()].find((entry) =>
    entry.getSavePath().endsWith('install.sh'),
  )!
  await writeFile(resumedScript.getSavePath(), '#!/bin/sh\necho resumed!\n')
  resumedScript.setProgress({ receivedBytes: 24, totalBytes: 24, state: 'completed' })
  resumedScript.emit('done', {}, 'completed')
  expect(s2.tracker.search({ id: scriptId })[0]?.danger).toBe('file')
  await expect(s2.tracker.open(scriptId)).rejects.toThrow(/folder/)
  expect(f.open).not.toHaveBeenCalled()

  // Resume and complete text file: local malware scan runs before opening.
  s2.tracker.resume(docId)
  const resumedDoc = [...resumedItems.values()].find((entry) =>
    entry.getSavePath().endsWith('notes.txt'),
  )!
  await writeFile(resumedDoc.getSavePath(), 'hello world!')
  resumedDoc.setProgress({ receivedBytes: 12, totalBytes: 12, state: 'completed' })
  resumedDoc.emit('done', {}, 'completed')
  await s2.tracker.open(docId)
  expect(scanFile).toHaveBeenCalledTimes(1)
  expect(f.open).toHaveBeenCalledWith(resumedDoc.getSavePath())
  expect(s2.tracker.search({ id: docId })[0]?.danger).toBe('safe')
})

it('rejects resume when partial file is missing, modified, replaced by a symlink, or parent dir is swapped', async () => {
  const s1 = createSessionFixture('work')
  const deletedItem = mockDownloadItem({
    filename: 'deleted.bin',
    totalBytes: 20,
    eTag: '"d1"',
  })
  const deletedId = await startDownload(s1, deletedItem)
  await writeFile(deletedItem.getSavePath(), '1234567890')
  deletedItem.setProgress({ receivedBytes: 10, totalBytes: 20 })
  deletedItem.emit('updated', {}, 'progressing')

  const modifiedItem = mockDownloadItem({
    filename: 'modified.bin',
    totalBytes: 20,
    eTag: '"m1"',
  })
  const modifiedId = await startDownload(s1, modifiedItem)
  await writeFile(modifiedItem.getSavePath(), '1234567890')
  modifiedItem.setProgress({ receivedBytes: 10, totalBytes: 20 })
  modifiedItem.emit('updated', {}, 'progressing')

  await mkdir(join(f.root, 'nested'), { recursive: true })
  const dirSwapItem = mockDownloadItem({
    filename: 'nested/target.bin',
    totalBytes: 20,
    eTag: '"s1"',
  })
  const dirSwapId = await startDownload(s1, dirSwapItem, { filename: 'nested/target.bin' })
  await writeFile(dirSwapItem.getSavePath(), '1234567890')
  dirSwapItem.setProgress({ receivedBytes: 10, totalBytes: 20 })
  dirSwapItem.emit('updated', {}, 'progressing')
  simulateAppRestart(s1, [deletedItem, modifiedItem, dirSwapItem])

  // Delete first partial file (and any shutdown-preserved .crdownload sibling), replace second with different content.
  await rm(deletedItem.getSavePath())
  await rm(`${deletedItem.getSavePath()}.crdownload`, { force: true })
  await rm(modifiedItem.getSavePath())
  await writeFile(modifiedItem.getSavePath(), 'XXXXXXXXXX')

  const s2 = createSessionFixture('work')
  expect(s2.tracker.search({ id: deletedId })[0]?.canResume).toBe(false)
  expect(() => s2.tracker.resume(deletedId)).toThrow(/cannot be resumed|missing/i)
  expect(s2.tracker.search({ id: modifiedId })[0]?.canResume).toBe(false)
  expect(() => s2.tracker.resume(modifiedId)).toThrow(/cannot be resumed|changed/i)

  // Dynamically detect tampering AFTER startup before resume() is called.
  expect(s2.tracker.search({ id: dirSwapId })[0]?.canResume).toBe(true)
  expect(s2.createInterruptedDownload).not.toHaveBeenCalled()
  if (process.platform === 'win32') return
  const decoyDir = join(f.root, 'decoy')
  await mkdir(decoyDir, { recursive: true })
  await rename(join(f.root, 'nested', 'target.bin'), join(decoyDir, 'target.bin'))
  await rm(join(f.root, 'nested'), { recursive: true })
  await symlink(decoyDir, join(f.root, 'nested'))
  expect(s2.tracker.search({ id: dirSwapId })[0]?.canResume).toBe(false)
  expect(() => s2.tracker.resume(dirSwapId)).toThrow(
    /destination changed|cannot be safely resumed/i,
  )
  expect(s2.createInterruptedDownload).not.toHaveBeenCalled()
})

it.skipIf(process.platform === 'win32')(
  'rejects resume when partial file is replaced with a symlink to another file',
  async () => {
    const s1 = createSessionFixture('work')
    const native = mockDownloadItem({
      filename: 'linkcheck.bin',
      totalBytes: 20,
      eTag: '"l1"',
    })
    const id = await startDownload(s1, native)
    const savePath = native.getSavePath()
    await writeFile(savePath, '1234567890')
    native.setProgress({ receivedBytes: 10, totalBytes: 20 })
    native.emit('updated', {}, 'progressing')
    simulateAppRestart(s1, [native])

    const outside = join(f.root, 'other.bin')
    await rename(savePath, outside)
    await symlink(outside, savePath)

    const s2 = createSessionFixture('work')
    expect(s2.tracker.search({ id })[0]?.canResume).toBe(false)
    expect(() => s2.tracker.resume(id)).toThrow(/not a regular file|cannot be resumed/i)
    expect(s2.createInterruptedDownload).not.toHaveBeenCalled()
  },
)

it('re-verifies partial file in will-download (TOCTOU guard) and cancels native item if swapped mid-resume', async () => {
  const s1 = createSessionFixture('work')
  const native = mockDownloadItem({
    filename: 'toctou.bin',
    totalBytes: 20,
    eTag: '"t1"',
  })
  const id = await startDownload(s1, native)
  const savePath = native.getSavePath()
  await writeFile(savePath, '1234567890')
  native.setProgress({ receivedBytes: 10, totalBytes: 20 })
  native.emit('updated', {}, 'progressing')
  simulateAppRestart(s1, [native])

  let pendingEmit: (() => void) | undefined
  let createdItem: MockDownloadItem | undefined
  const s2 = createSessionFixture('work', {
    onCreateInterrupted: (opts, session) => {
      createdItem = createResumedNative(opts)
      pendingEmit = () => session.emit('will-download', {}, createdItem, null)
    },
  })

  s2.tracker.resume(id)
  // File gets replaced after resume() started, right before async will-download fires.
  await rm(savePath)
  await writeFile(savePath, 'TAMPERED!!')
  pendingEmit!()

  expect(createdItem?.resume).not.toHaveBeenCalled()
  expect(createdItem?.cancel).toHaveBeenCalledOnce()
  expect(s2.tracker.search({ id })[0]).toMatchObject({
    id,
    state: 'interrupted',
    error: 'FILE_FAILED',
    canResume: false,
  })
})

it('refuses durable resume for weak/missing validators, canceled downloads, unapproved paths, private profiles, and tampered stores', async () => {
  // 1. Missing validators or weak ETag only
  const s1 = createSessionFixture('work')
  const noValidator = mockDownloadItem({
    filename: 'noval.bin',
    totalBytes: 20,
  })
  const noValId = await startDownload(s1, noValidator)
  await writeFile(noValidator.getSavePath(), '1234567890')
  noValidator.setProgress({ receivedBytes: 10, totalBytes: 20 })
  noValidator.emit('updated', {}, 'progressing')

  const weakEtag = mockDownloadItem({
    filename: 'weak.bin',
    totalBytes: 20,
    eTag: 'W/"weak-only"',
  })
  const weakId = await startDownload(s1, weakEtag)
  await writeFile(weakEtag.getSavePath(), '1234567890')
  weakEtag.setProgress({ receivedBytes: 10, totalBytes: 20 })
  weakEtag.emit('updated', {}, 'progressing')

  // 2. User-canceled download
  const canceled = mockDownloadItem({
    filename: 'canceled.bin',
    totalBytes: 20,
    eTag: '"c1"',
  })
  const canceledId = await startDownload(s1, canceled)
  await writeFile(canceled.getSavePath(), '1234567890')
  canceled.setProgress({ receivedBytes: 10, totalBytes: 20 })
  canceled.emit('updated', {}, 'progressing')
  canceled.emit('done', {}, 'cancelled')

  // 3. Unapproved website download (no savePath confirmed yet)
  const unapproved = mockDownloadItem({
    filename: 'unapproved.bin',
    savePath: '',
    totalBytes: 20,
    eTag: '"u1"',
  })
  s1.session.emit('will-download', {}, unapproved, { id: 1 })
  simulateAppRestart(s1, [noValidator, weakEtag, unapproved])

  const s2 = createSessionFixture('work')
  expect(s2.tracker.search({ id: noValId })[0]?.canResume).toBe(false)
  expect(s2.tracker.search({ id: weakId })[0]?.canResume).toBe(false)
  expect(s2.tracker.search({ id: canceledId })[0]?.canResume).toBe(false)
  for (const blockedId of [noValId, weakId, canceledId]) {
    expect(() => s2.tracker.resume(blockedId)).toThrow(/resum|cancel|destination/i)
  }
  const allUnapproved = s2.tracker.search({}).find((entry) => entry.filename === '')
  expect(allUnapproved?.canResume).toBe(false)
  s2.tracker.dispose()

  // 4. Private profile never persists or resumes across restart
  const priv = createSessionFixture('private-00000000-0000-4000-8000-000000000099')
  const privItem = mockDownloadItem({
    filename: 'secret.bin',
    totalBytes: 20,
    eTag: '"p1"',
  })
  await startDownload(priv, privItem)
  await writeFile(privItem.getSavePath(), '1234567890')
  privItem.setProgress({ receivedBytes: 10, totalBytes: 20 })
  privItem.emit('updated', {}, 'progressing')
  priv.tracker.dispose()
  expect(privItem.cancel).toHaveBeenCalledOnce()

  const privRestored = createSessionFixture('private-00000000-0000-4000-8000-000000000099')
  expect(privRestored.tracker.search({})).toEqual([])

  // 5. Tampered store with unsafe URL scheme (file://) or credentials is rejected
  const storeFile = join(f.root, 'browser-downloads', 'tampered.json')
  const forgedPath = join(f.root, 'forged.bin')
  await writeFile(forgedPath, '1234567890')
  await mkdir(join(f.root, 'browser-downloads'), { recursive: true })
  await writeFile(
    storeFile,
    JSON.stringify({
      nextId: 5,
      items: [
        {
          id: 1,
          url: 'file:///etc/passwd',
          finalUrl: 'file:///etc/passwd',
          filename: forgedPath,
          mime: 'application/octet-stream',
          startTime: '2026-12-14T00:00:00.000Z',
          state: 'interrupted',
          paused: false,
          canResume: true,
          danger: 'unverified',
          bytesReceived: 10,
          totalBytes: 20,
          fileSize: -1,
          exists: true,
          error: 'CRASH',
          incognito: false,
        },
        {
          id: 2,
          url: 'https://user:secret@example.test/file.bin',
          finalUrl: 'https://user:secret@example.test/file.bin',
          filename: forgedPath,
          mime: 'application/octet-stream',
          startTime: '2026-12-14T00:00:00.000Z',
          state: 'interrupted',
          paused: false,
          canResume: true,
          danger: 'unverified',
          bytesReceived: 10,
          totalBytes: 20,
          fileSize: -1,
          exists: true,
          error: 'CRASH',
          incognito: false,
        },
      ],
      resumeMetadata: {
        '1': {
          path: forgedPath,
          canonicalPath: forgedPath,
          urlChain: ['file:///etc/passwd'],
          mimeType: 'application/octet-stream',
          offset: 10,
          length: 20,
          eTag: '"x"',
          startTime: 100,
          partialFileIdentity: 'fake',
          confinedToDownloads: true,
        },
        '2': {
          path: forgedPath,
          canonicalPath: forgedPath,
          urlChain: ['https://user:secret@example.test/file.bin'],
          mimeType: 'application/octet-stream',
          offset: 10,
          length: 20,
          eTag: '"x"',
          startTime: 100,
          partialFileIdentity: 'fake',
          confinedToDownloads: true,
        },
      },
    }),
  )
  const tampered = createSessionFixture('tampered')
  expect(tampered.tracker.search({ id: 1 })[0]?.canResume).toBe(false)
  expect(tampered.tracker.search({ id: 2 })[0]?.canResume).toBe(false)
  expect(() => tampered.tracker.resume(1)).toThrow(/resum|cancel|destination/i)
  expect(() => tampered.tracker.resume(2)).toThrow(/resum|cancel|destination/i)
  expect(tampered.createInterruptedDownload).not.toHaveBeenCalled()
})

it('guards against duplicate resume, destination collisions across profiles, cancellation before will-download, and timeouts', async () => {
  const s1 = createSessionFixture('work')
  const native = mockDownloadItem({
    filename: 'shared.bin',
    totalBytes: 20,
    eTag: '"sh1"',
  })
  const id = await startDownload(s1, native)
  const savePath = native.getSavePath()
  await writeFile(savePath, '1234567890')
  native.setProgress({ receivedBytes: 10, totalBytes: 20 })
  native.emit('updated', {}, 'progressing')
  simulateAppRestart(s1, [native])

  let delayedEmit: (() => void) | undefined
  let delayedItem: MockDownloadItem | undefined
  const work = createSessionFixture('work', {
    resumeTimeoutMs: 50,
    onCreateInterrupted: (opts, session) => {
      delayedItem = createResumedNative(opts)
      delayedEmit = () => session.emit('will-download', {}, delayedItem, null)
    },
  })
  const other = createSessionFixture('personal')

  // Start async durable resume: reserves path and blocks duplicate resume.
  work.tracker.resume(id)
  expect(() => work.tracker.resume(id)).toThrow(/already resuming/i)

  // Another profile's uniquify download avoids the reserved resume destination.
  const concurrent = mockDownloadItem({ filename: 'shared.bin' })
  await startDownload(other, concurrent)
  expect(concurrent.getSavePath()).toBe(join(f.root, 'shared (1).bin'))
  concurrent.emit('done', {}, 'cancelled')

  // Cancel while will-download is still pending: marks USER_CANCELED and cancels delayed native item.
  work.tracker.cancel(id)
  expect(work.tracker.search({ id })[0]).toMatchObject({
    id,
    state: 'interrupted',
    error: 'USER_CANCELED',
    canResume: false,
  })
  delayedEmit!()
  expect(delayedItem?.cancel).toHaveBeenCalledOnce()
  expect(work.tracker.search({})).toHaveLength(1)

  // Now test timeout recovery when will-download never arrives.
  const s3 = createSessionFixture('timeout-profile')
  const timedItem = mockDownloadItem({
    filename: 'stalled.bin',
    totalBytes: 20,
    eTag: '"st1"',
  })
  const timedId = await startDownload(s3, timedItem)
  await writeFile(timedItem.getSavePath(), '1234567890')
  timedItem.setProgress({ receivedBytes: 10, totalBytes: 20 })
  timedItem.emit('updated', {}, 'progressing')
  simulateAppRestart(s3, [timedItem])

  let lateItem: MockDownloadItem | undefined
  let lateEmit: (() => void) | undefined
  const s4 = createSessionFixture('timeout-profile', {
    resumeTimeoutMs: 25,
    onCreateInterrupted: (opts, session) => {
      lateItem = createResumedNative(opts)
      lateEmit = () => session.emit('will-download', {}, lateItem, null)
    },
  })
  s4.tracker.resume(timedId)
  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(s4.tracker.search({ id: timedId })[0]).toMatchObject({
    id: timedId,
    state: 'interrupted',
    error: 'NETWORK_FAILED',
    canResume: false,
  })
  // Late will-download after timeout is canceled instead of creating a duplicate download.
  lateEmit!()
  expect(lateItem?.cancel).toHaveBeenCalledOnce()
  expect(s4.tracker.search({})).toHaveLength(1)
})

it('resumes a retry saved outside Downloads through the native dialog', async () => {
  const chosen = await mkdtemp(join(tmpdir(), 'dovo-chosen-'))
  try {
    const session = createSessionFixture('retry')
    const savePath = join(chosen, 'retry.bin')
    const native = mockDownloadItem({ savePath, totalBytes: 20, eTag: '"retry"' })
    const id = await startDownload(session, native, { saveAs: true })
    await writeFile(savePath, '0123456789')
    native.setProgress({ receivedBytes: 10 })
    native.emit('updated', {}, 'progressing')
    native.emit('done', {}, 'interrupted')
    expect(session.tracker.search({ id })[0]?.canResume).toBe(true)
  } finally {
    await rm(chosen, { recursive: true, force: true })
  }
})

it('preserves durable resume after network interruption (done interrupted) and rejects when session lacks createInterruptedDownload', async () => {
  const s1 = createSessionFixture('work')
  const native = mockDownloadItem({
    filename: 'dropped.bin',
    totalBytes: 20,
    eTag: '"drop-1"',
  })
  const id = await startDownload(s1, native)
  await writeFile(native.getSavePath(), '1234567890')
  native.setProgress({ receivedBytes: 10, totalBytes: 20 })
  native.emit('updated', {}, 'progressing')
  native.emit('done', {}, 'interrupted')

  expect(s1.tracker.search({ id })[0]).toMatchObject({
    id,
    state: 'interrupted',
    error: 'NETWORK_FAILED',
    canResume: true,
    bytesReceived: 10,
    totalBytes: 20,
  })
  s1.tracker.dispose()

  // Session without createInterruptedDownload rejects clearly without corrupting state.
  const unsupported = createSessionFixture('work', { omitCreateInterrupted: true })
  expect(() => unsupported.tracker.resume(id)).toThrow(/unavailable/i)
  expect(unsupported.tracker.search({ id })[0]?.canResume).toBe(true)
  unsupported.tracker.dispose()

  // Full session resumes the previously network-interrupted download.
  let resumed: MockDownloadItem | undefined
  const restored = createSessionFixture('work', {
    onCreateInterrupted: (opts, session) => {
      resumed = createResumedNative(opts)
      session.emit('will-download', {}, resumed, null)
    },
  })
  restored.tracker.resume(id)
  expect(resumed?.resume).toHaveBeenCalledOnce()
  await writeFile(native.getSavePath(), '12345678901234567890')
  resumed!.setProgress({ receivedBytes: 20, totalBytes: 20, state: 'completed' })
  resumed!.emit('done', {}, 'completed')
  expect(restored.tracker.search({ id })[0]?.state).toBe('complete')
})

it('blocks durable resume if an earlier native download still holds the destination in-process, and preserves state if disposed mid-resume', async () => {
  const s1 = createSessionFixture('work')
  const stillRunning = mockDownloadItem({
    filename: 'active.bin',
    totalBytes: 20,
    eTag: '"a1"',
  })
  const id = await startDownload(s1, stillRunning)
  await writeFile(stillRunning.getSavePath(), '1234567890')
  stillRunning.setProgress({ receivedBytes: 10, totalBytes: 20 })
  stillRunning.emit('updated', {}, 'progressing')
  // Dispose without finishing stillRunning (simulating reopened profile while native item is active).
  s1.tracker.dispose()

  const s2 = createSessionFixture('work')
  expect(() => s2.tracker.resume(id)).toThrow(/Another download is currently using this file path/i)
  expect(s2.createInterruptedDownload).not.toHaveBeenCalled()

  // Once the earlier native item finishes, durable resume is allowed.
  stillRunning.emit('done', {}, 'interrupted')
  // Start async resume and dispose before will-download arrives: record stays resumable.
  s2.tracker.resume(id)
  expect(s2.createInterruptedDownload).toHaveBeenCalledOnce()
  s2.tracker.dispose()

  const s3 = createSessionFixture('work')
  expect(s3.tracker.search({ id })[0]).toMatchObject({
    id,
    state: 'interrupted',
    canResume: true,
    bytesReceived: 10,
    totalBytes: 20,
  })
})

it('enforces Downloads confinement for extension downloads even if confinedToDownloads is tampered', async () => {
  const outsideRoot = await mkdtemp(join(tmpdir(), 'dovo-outside-'))
  try {
    const outsideFile = join(outsideRoot, 'escaped.bin')
    await writeFile(outsideFile, '1234567890')
    const s1 = createSessionFixture('ext-confinement')
    // Capture a real partial file identity for outsideFile by writing store directly with real stat identity.
    s1.tracker.dispose()

    const { downloadFileIdentity } = await import('./browser-downloads-resume')
    const realIdentity = downloadFileIdentity(outsideFile)!
    expect(realIdentity).toBeTruthy()
    await mkdir(join(f.root, 'browser-downloads'), { recursive: true })
    await writeFile(
      join(f.root, 'browser-downloads', 'ext-confinement.json'),
      JSON.stringify({
        nextId: 2,
        items: [
          {
            id: 1,
            url: 'https://example.test/escaped.bin',
            finalUrl: 'https://example.test/escaped.bin',
            filename: outsideFile,
            mime: 'application/octet-stream',
            startTime: '2026-12-14T00:00:00.000Z',
            state: 'interrupted',
            paused: false,
            canResume: true,
            danger: 'unverified',
            bytesReceived: 10,
            totalBytes: 20,
            fileSize: -1,
            exists: true,
            error: 'CRASH',
            byExtensionId: 'ext-123',
            byExtensionName: 'Test Extension',
            incognito: false,
          },
        ],
        resumeMetadata: {
          '1': {
            path: outsideFile,
            canonicalPath: outsideFile,
            urlChain: ['https://example.test/escaped.bin'],
            mimeType: 'application/octet-stream',
            offset: 10,
            length: 20,
            eTag: '"ext-1"',
            startTime: 100,
            partialFileIdentity: realIdentity,
            confinedToDownloads: false,
          },
        },
      }),
    )

    const s2 = createSessionFixture('ext-confinement')
    expect(s2.tracker.search({ id: 1 })[0]?.canResume).toBe(false)
    expect(() => s2.tracker.resume(1)).toThrow(/cannot be resumed|escapes/i)
    expect(s2.createInterruptedDownload).not.toHaveBeenCalled()
  } finally {
    await rm(outsideRoot, { recursive: true, force: true })
  }
})

it('preserves paused/in-progress partial bytes in .crdownload across Chromium shutdown unlink and restores atomically on resume', async () => {
  const s1 = createSessionFixture('work')
  const native = mockDownloadItem({
    filename: 'paused.bin',
    url: 'http://127.0.0.1:8080/paused.bin',
    urlChain: ['http://127.0.0.1:8080/paused.bin'],
    totalBytes: 20,
    eTag: '"pause-etag"',
  })
  const id = await startDownload(s1, native)
  const savePath = native.getSavePath()
  const preservedPath = `${savePath}.crdownload`
  // Simulate Chromium DownloadFile flushing 15 bytes to disk while UI receivedBytes is still 10.
  await writeFile(savePath, '0123456789abcde')
  native.setProgress({ receivedBytes: 10, totalBytes: 20, paused: true, canResume: true })
  native.emit('updated', {}, 'progressing')

  // Dispose preserves partial bytes in .crdownload, then Chromium shutdown unlinks savePath.
  s1.tracker.dispose()
  expect(existsSync(preservedPath)).toBe(true)
  await rm(savePath)
  native.emit('done', {}, 'cancelled')
  expect(existsSync(savePath)).toBe(false)
  expect(existsSync(preservedPath)).toBe(true)

  let resumedNative: MockDownloadItem | undefined
  const s2 = createSessionFixture('work', {
    onCreateInterrupted: (opts, session) => {
      // Partial file must already be restored to savePath before createInterruptedDownload runs.
      expect(existsSync(opts.path)).toBe(true)
      expect(existsSync(preservedPath)).toBe(false)
      resumedNative = createResumedNative(opts)
      session.emit('will-download', {}, resumedNative, null)
    },
  })

  expect(s2.createInterruptedDownload).not.toHaveBeenCalled()
  const before = s2.tracker.search({ id })[0]
  expect(before).toMatchObject({
    id,
    state: 'interrupted',
    canResume: true,
    bytesReceived: 15,
    totalBytes: 20,
    exists: true,
  })

  s2.tracker.resume(id)
  expect(s2.createInterruptedDownload).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      path: await realpath(savePath),
      offset: 15,
      length: 20,
      eTag: '"pause-etag"',
    }),
  )
  expect(resumedNative?.resume).toHaveBeenCalledOnce()

  await writeFile(savePath, '0123456789abcdefghij')
  resumedNative!.setProgress({ receivedBytes: 20, totalBytes: 20, state: 'completed' })
  resumedNative!.emit('done', {}, 'completed')
  expect(s2.tracker.search({ id })[0]).toMatchObject({
    id,
    state: 'complete',
    bytesReceived: 20,
    fileSize: 20,
    exists: true,
  })
  expect(existsSync(preservedPath)).toBe(false)
})

it('refuses preserved .crdownload resume when tampered, symlinked, or destination savePath is occupied by another file', async () => {
  const s1 = createSessionFixture('work')
  const tamperedItem = mockDownloadItem({
    filename: 'cr-tampered.bin',
    totalBytes: 20,
    eTag: '"t-cr"',
  })
  const tamperedId = await startDownload(s1, tamperedItem)
  await writeFile(tamperedItem.getSavePath(), '0123456789')
  tamperedItem.setProgress({ receivedBytes: 10, totalBytes: 20, paused: true, canResume: true })
  tamperedItem.emit('updated', {}, 'progressing')

  const occupiedItem = mockDownloadItem({
    filename: 'cr-occupied.bin',
    totalBytes: 20,
    eTag: '"o-cr"',
  })
  const occupiedId = await startDownload(s1, occupiedItem)
  await writeFile(occupiedItem.getSavePath(), '0123456789')
  occupiedItem.setProgress({ receivedBytes: 10, totalBytes: 20, paused: true, canResume: true })
  occupiedItem.emit('updated', {}, 'progressing')

  const symlinkItem = mockDownloadItem({
    filename: 'cr-symlink.bin',
    totalBytes: 20,
    eTag: '"s-cr"',
  })
  const symlinkId = await startDownload(s1, symlinkItem)
  await writeFile(symlinkItem.getSavePath(), '0123456789')
  symlinkItem.setProgress({ receivedBytes: 10, totalBytes: 20, paused: true, canResume: true })
  symlinkItem.emit('updated', {}, 'progressing')

  s1.tracker.dispose()
  // Simulate Chromium shutdown unlinking primary savePaths while .crdownload siblings remain.
  await rm(tamperedItem.getSavePath())
  await rm(occupiedItem.getSavePath())
  await rm(symlinkItem.getSavePath())
  for (const item of [tamperedItem, occupiedItem, symlinkItem]) item.emit('done', {}, 'cancelled')

  // 1. Tamper with preserved .crdownload
  const tamperedCr = `${tamperedItem.getSavePath()}.crdownload`
  await rm(tamperedCr)
  await writeFile(tamperedCr, 'ZZZZZZZZZZ')

  // 2. Place a different user file at primary savePath while .crdownload still exists
  await writeFile(occupiedItem.getSavePath(), 'USER-FILE!')

  // 3. Replace .crdownload with a symlink
  const symlinkCr = `${symlinkItem.getSavePath()}.crdownload`
  if (process.platform !== 'win32') {
    const target = join(f.root, 'symlink-target.bin')
    await rename(symlinkCr, target)
    await symlink(target, symlinkCr)
  }

  const s2 = createSessionFixture('work')
  expect(s2.tracker.search({ id: tamperedId })[0]?.canResume).toBe(false)
  expect(() => s2.tracker.resume(tamperedId)).toThrow(/changed|cannot be resumed/i)

  expect(s2.tracker.search({ id: occupiedId })[0]?.canResume).toBe(false)
  expect(() => s2.tracker.resume(occupiedId)).toThrow(/changed|cannot be resumed/i)
  // User file at savePath must remain completely untouched.
  expect(await readFile(occupiedItem.getSavePath(), 'utf8')).toBe('USER-FILE!')

  expect(s2.createInterruptedDownload).not.toHaveBeenCalled()
  if (process.platform === 'win32') return
  expect(s2.tracker.search({ id: symlinkId })[0]?.canResume).toBe(false)
  expect(() => s2.tracker.resume(symlinkId)).toThrow(/not a regular file|cannot be resumed/i)
  expect(s2.createInterruptedDownload).not.toHaveBeenCalled()
})
