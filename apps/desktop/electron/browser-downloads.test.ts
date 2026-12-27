import {
  getSharedBrowserPolicyController,
  resetSharedBrowserPolicyController,
} from './browser-policy'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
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
  shell: { openPath: f.open },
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
  type LocalMalwareScanResult,
} from './browser-downloads'
const trackers: Array<ReturnType<typeof createBrowserDownloads>> = []
beforeEach(async () => {
  f.root = await mkdtemp(join(tmpdir(), 'dovo-downloads-'))
  f.open.mockClear()
})
afterEach(async () => {
  for (const tracker of trackers.splice(0)) tracker.dispose()
  await rm(f.root, { recursive: true, force: true })
})
function profile(
  id: string,
  options?: BrowserDownloadsOptions,
  emit: (event: string, value: unknown) => void = () => {},
) {
  const session = new EventEmitter()
  const tracker = createBrowserDownloads(session as Electron.Session, id, emit, options)
  trackers.push(tracker)
  return { session, tracker }
}
function item(fail = false) {
  let path = ''
  const native = Object.assign(new EventEmitter(), {
    getFilename: () => 'report.csv',
    getSavePath: () => path,
    setSavePath: (value: string) => {
      if (fail) throw new Error('save path failed')
      path = value
    },
    getURL: () => 'https://example.test/report.csv',
    getURLChain: (): string[] => [],
    getMimeType: () => 'text/csv',
    getStartTime: () => 0,
    isPaused: () => false,
    canResume: () => false,
    getReceivedBytes: () => 0,
    getTotalBytes: () => 0,
    cancel: () => {},
  })
  return native
}
async function start(
  fixture: ReturnType<typeof profile>,
  native: ReturnType<typeof item>,
  filename = 'report.csv',
) {
  const request = fixture.tracker.download({
    url: 'https://example.test/report.csv',
    filename,
  })
  fixture.session.emit('will-download', {}, native, f.windows.at(-1))
  return request
}
it('reserves pending destinations across profiles and keeps ownership after profile disposal', async () => {
  const work = profile('work'),
    personal = profile('personal')
  const first = item(),
    second = item(),
    third = item(),
    fourth = item()
  await start(work, first)
  await start(personal, second)
  expect(first.getSavePath()).toBe(join(f.root, 'report.csv'))
  expect(second.getSavePath()).toBe(join(f.root, 'report (1).csv'))
  work.tracker.dispose()
  await start(personal, third)
  expect(third.getSavePath()).toBe(join(f.root, 'report (2).csv'))
  first.emit('done', {}, 'cancelled')
  await start(personal, fourth)
  expect(fourth.getSavePath()).toBe(join(f.root, 'report.csv'))
  for (const native of [second, third, fourth]) native.emit('done', {}, 'cancelled')
})

it.skipIf(process.platform === 'win32')(
  'reserves destinations shared through directory symlinks',
  async () => {
    await mkdir(join(f.root, 'actual'))
    await symlink(join(f.root, 'actual'), join(f.root, 'alias'))
    const work = profile('work'),
      personal = profile('personal')
    const first = item(),
      second = item()
    await start(work, first, 'actual/report.csv')
    await start(personal, second, 'alias/report.csv')
    expect(second.getSavePath()).toBe(join(f.root, 'alias/report (1).csv'))
    first.emit('done', {}, 'cancelled')
    second.emit('done', {}, 'cancelled')
  },
)
it('releases a destination when native setup fails', async () => {
  const work = profile('work'),
    personal = profile('personal')
  await expect(start(work, item(true))).rejects.toThrow('save path failed')
  const next = item()
  await start(personal, next)
  expect(next.getSavePath()).toBe(join(f.root, 'report.csv'))
  next.emit('done', {}, 'cancelled')
})

it('keeps verified file identity when a neighboring download is corrupt', async () => {
  const work = profile('work')
  const native = item()
  const id = await start(work, native)
  await writeFile(native.getSavePath(), 'saved')
  native.emit('done', {}, 'completed')
  work.tracker.dispose()
  const file = join(f.root, 'browser-downloads', 'work.json')
  const store = JSON.parse(await readFile(file, 'utf8'))
  await writeFile(file, JSON.stringify({ ...store, items: [null, ...store.items] }))
  profile('work').tracker.removeFile(id)
  await expect(readFile(native.getSavePath())).rejects.toMatchObject({ code: 'ENOENT' })
})

it('preserves a different file at a saved download path after restart', async () => {
  const work = profile('work')
  const native = item()
  const id = await start(work, native)
  const path = native.getSavePath()
  await writeFile(path, 'original download')
  native.emit('done', {}, 'completed')
  work.tracker.dispose()
  await rm(path)
  await writeFile(path, 'replacement document')
  const restored = profile('work').tracker
  await expect(restored.open(id)).rejects.toThrow(/original downloaded file/)
  expect(() => restored.removeFile(id)).toThrow('original downloaded file could not be verified')
  expect(await readFile(path, 'utf8')).toBe('replacement document')
  expect(restored.erase({ id })).toEqual([id])
})

it('retains assigned native ownership through a setup and cancellation failure until done', async () => {
  const work = profile('work'),
    personal = profile('personal')
  const failed = item(),
    second = item(),
    third = item()
  vi.spyOn(failed, 'getMimeType').mockImplementation(() => {
    throw new Error('native metadata failed')
  })
  vi.spyOn(failed, 'cancel').mockImplementation(() => {
    throw new Error('native cancel failed')
  })
  await expect(start(work, failed)).rejects.toThrow('Download setup and cancellation failed')
  await start(personal, second)
  expect(second.getSavePath()).toBe(join(f.root, 'report (1).csv'))
  failed.emit('done', {}, 'cancelled')
  await start(personal, third)
  expect(third.getSavePath()).toBe(join(f.root, 'report.csv'))
  second.emit('done', {}, 'cancelled')
  third.emit('done', {}, 'cancelled')
})

it('filters by start and end instants, not by ISO string order', async () => {
  const work = profile('work')
  const native = item()
  await start(work, native)
  // The download starts at 1970-01-01T00:00:00.000Z. Both filters name the same instant
  // range in other forms that sort differently as strings.
  const ids = (query: Parameters<typeof work.tracker.search>[0]) =>
    work.tracker.search(query).map((download) => download.id)
  const [id] = ids({})
  expect(ids({ startedAfter: '1970-01-01T01:00:00+02:00' })).toEqual([id])
  expect(ids({ startedBefore: '1970-01-01T00:00:00.5Z' })).toEqual([id])
  expect(ids({ startedBefore: '1969-12-31T19:00:00-05:00' })).toEqual([])
  expect(ids({ endedAfter: '1970-01-01T00:00:00Z' })).toEqual([])
  expect(() => ids({ startedAfter: 'yesterday' })).toThrow('Invalid query filter')
  native.emit('done', {}, 'cancelled')
})

it('cancels a running private download when its profile closes, but not a saved profile download', async () => {
  const privateProfile = profile('private-00000000-0000-4000-8000-000000000000'),
    work = profile('work')
  const hidden = item(),
    saved = item()
  const cancelHidden = vi.spyOn(hidden, 'cancel'),
    cancelSaved = vi.spyOn(saved, 'cancel')
  await start(privateProfile, hidden)
  await start(work, saved)
  privateProfile.tracker.dispose()
  work.tracker.dispose()
  expect(cancelHidden).toHaveBeenCalledOnce()
  expect(cancelSaved).not.toHaveBeenCalled()
  hidden.emit('done', {}, 'cancelled')
  saved.emit('done', {}, 'cancelled')
})

it('keeps valid records from a damaged store and preserves the original', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const directory = join(f.root, 'browser-downloads')
  await mkdir(directory, { recursive: true })
  const record = {
    id: 4,
    url: 'https://example.test/kept.csv',
    finalUrl: 'https://example.test/kept.csv',
    filename: join(f.root, 'kept.csv'),
    mime: 'text/csv',
    startTime: '2026-01-01T00:00:00.000Z',
    endTime: '2026-01-01T00:00:01.000Z',
    state: 'complete',
    paused: false,
    canResume: false,
    danger: 'safe',
    bytesReceived: 1,
    totalBytes: 1,
    fileSize: 1,
    exists: true,
    incognito: false,
  }
  const damaged = JSON.stringify({ nextId: 9, items: [record, { id: 'broken' }] })
  await writeFile(join(directory, 'work.json'), damaged)
  const work = profile('work')
  expect(work.tracker.search({}).map((download) => download.id)).toEqual([4])
  expect(work.tracker.search({ danger: 'safe' })).toEqual([])
  const [backup] = (await readdir(directory)).filter((name) => name.includes('.damaged-'))
  expect(await readFile(join(directory, backup!), 'utf8')).toBe(damaged)
  // Erased IDs are not reused: the next ID survives recovery.
  const native = item()
  await expect(start(work, native)).resolves.toBe(9)
  native.emit('done', {}, 'cancelled')
  logged.mockRestore()
})

it('checks the final file name and refuses to launch scripts from download history', async () => {
  const work = profile('work')
  const native = item()
  const id = await start(work, native)
  expect(work.tracker.search({ id })[0]?.danger).toBe('unverified')
  native.setSavePath(join(f.root, 'invoice.pdf.EXE'))
  await writeFile(native.getSavePath(), 'fixture')
  native.emit('done', {}, 'completed')
  expect(work.tracker.search({ id })[0]?.danger).toBe('file')
  await expect(work.tracker.open(id)).rejects.toThrow(/folder/)
  expect(f.open).not.toHaveBeenCalledWith(native.getSavePath())
  const report = item()
  const reportId = await start(work, report)
  await writeFile(report.getSavePath(), 'report')
  report.emit('done', {}, 'completed')
  await work.tracker.open(reportId)
  expect(f.open).toHaveBeenCalledWith(report.getSavePath())
})

function stubScanner(
  impl: (
    request: Parameters<DownloadMalwareScanner['scanFile']>[0],
  ) => Promise<LocalMalwareScanResult> | LocalMalwareScanResult,
): {
  scanner: DownloadMalwareScanner
  scanFile: ReturnType<typeof vi.fn<DownloadMalwareScanner['scanFile']>>
} {
  const scanFile = vi.fn<DownloadMalwareScanner['scanFile']>(async (request) => impl(request))
  return {
    scanFile,
    scanner: {
      detect: () => [{ id: 'clamav', name: 'ClamAV', path: '/usr/bin/clamscan' }],
      scanFile,
    },
  }
}

it('keeps local malware checks optional by default and never silently labels unscanned files safe', async () => {
  const { scanner, scanFile } = stubScanner(() => ({
    status: 'clean',
    scanner: 'clamav',
    checkedAt: '2026-12-14T00:00:00.000Z',
  }))
  const work = profile('work', { scanner })
  expect(work.tracker.malwareScanSettings().enabled).toBe(false)
  const native = item()
  const id = await start(work, native)
  await writeFile(native.getSavePath(), 'plain csv fixture')
  native.emit('done', {}, 'completed')

  await work.tracker.open(id)
  expect(scanFile).not.toHaveBeenCalled()
  expect(f.open).toHaveBeenCalledWith(native.getSavePath())
  expect(work.tracker.search({ id })[0]?.danger).toBe('unverified')
  expect(work.tracker.search({ id })[0]?.malwareScan).toBeUndefined()
})

it('scans before direct open when enabled, reuses verified clean scans, and supports reversible toggling', async () => {
  const events: Array<{ event: string; value: unknown }> = []
  const { scanner, scanFile } = stubScanner((req) => ({
    status: 'clean',
    scanner: req.preference === 'defender' ? 'defender' : 'clamav',
    checkedAt: '2026-12-14T00:00:00.000Z',
  }))
  const work = profile('work', { scanner }, (event, value) => events.push({ event, value }))
  expect(
    work.tracker.setMalwareScanSettings({ enabled: true, scanner: 'auto', timeoutMs: 15_000 }),
  ).toEqual({ enabled: true, scanner: 'auto', timeoutMs: 15_000 })

  const native = item()
  const id = await start(work, native)
  await writeFile(native.getSavePath(), 'safe report fixture')
  native.emit('done', {}, 'completed')

  await work.tracker.open(id)
  expect(scanFile).toHaveBeenCalledTimes(1)
  expect(f.open).toHaveBeenCalledWith(native.getSavePath())
  expect(work.tracker.search({ id })[0]).toMatchObject({
    danger: 'safe',
    malwareScan: { status: 'clean', scanner: 'clamav', checkedAt: '2026-12-14T00:00:00.000Z' },
  })
  expect(events.some((entry) => entry.event === 'downloads.onChanged')).toBe(true)

  // Opening the same unchanged file again reuses the verified clean scan.
  await work.tracker.open(id)
  expect(scanFile).toHaveBeenCalledTimes(1)

  // Persisted clean status survives restart for the unchanged file.
  work.tracker.dispose()
  const restored = profile('work', { scanner }).tracker
  expect(restored.malwareScanSettings()).toEqual({
    enabled: true,
    scanner: 'auto',
    timeoutMs: 15_000,
  })
  expect(restored.search({ id })[0]).toMatchObject({
    danger: 'safe',
    malwareScan: { status: 'clean', scanner: 'clamav' },
  })
  await restored.open(id)
  expect(scanFile).toHaveBeenCalledTimes(1)

  // Switching scanner preference forces a fresh scan with the requested scanner.
  restored.setMalwareScanSettings({ scanner: 'defender' })
  await restored.open(id)
  expect(scanFile).toHaveBeenCalledTimes(2)
  expect(restored.search({ id })[0]?.malwareScan?.scanner).toBe('defender')

  // Disabling is reversible.
  expect(restored.setMalwareScanSettings({ enabled: false }).enabled).toBe(false)
})

it('blocks direct open on infected findings and keeps them blocked across restart and toggle-off', async () => {
  const { scanner } = stubScanner(() => ({
    status: 'infected',
    scanner: 'clamav',
    checkedAt: '2026-12-14T00:00:00.000Z',
    threat: 'Fixture.Safe.Marker',
    message: 'ClamAV detected a threat (Fixture.Safe.Marker).',
  }))
  const work = profile('work', { scanner })
  work.tracker.setMalwareScanSettings({ enabled: true })

  const native = item()
  const id = await start(work, native)
  await writeFile(native.getSavePath(), 'harmless fixture bytes')
  native.emit('done', {}, 'completed')

  await expect(work.tracker.open(id)).rejects.toThrow(/Fixture\.Safe\.Marker/)
  expect(f.open).not.toHaveBeenCalled()
  expect(work.tracker.search({ id })[0]).toMatchObject({
    danger: 'content',
    malwareScan: { status: 'infected', scanner: 'clamav', threat: 'Fixture.Safe.Marker' },
  })

  // Disabling optional scanning and restarting must still block direct open of a flagged threat.
  work.tracker.setMalwareScanSettings({ enabled: false })
  work.tracker.dispose()
  const restored = profile('work', { scanner }).tracker
  await expect(restored.open(id)).rejects.toThrow(/threat/)
  expect(f.open).not.toHaveBeenCalled()
})

it('blocks direct open on scanner unavailability, errors, and timeouts without labeling clean', async () => {
  const results: LocalMalwareScanResult[] = [
    {
      status: 'unavailable',
      checkedAt: '2026-12-14T00:00:01.000Z',
      message: 'No trusted local malware scanner is available.',
    },
    {
      status: 'error',
      scanner: 'clamav',
      checkedAt: '2026-12-14T00:00:02.000Z',
      message: 'ClamAV could not complete the local scan.',
    },
    {
      status: 'timeout',
      scanner: 'clamav',
      checkedAt: '2026-12-14T00:00:03.000Z',
      message: 'ClamAV scan timed out after 10s.',
    },
  ]
  const { scanner } = stubScanner(() => results.shift()!)
  const work = profile('work', { scanner })
  work.tracker.setMalwareScanSettings({ enabled: true })

  const native = item()
  const id = await start(work, native)
  await writeFile(native.getSavePath(), 'safe csv fixture')
  native.emit('done', {}, 'completed')

  for (const expected of ['unavailable', 'error', 'timeout'] as const) {
    await expect(work.tracker.open(id)).rejects.toThrow(/folder|retry/)
    expect(f.open).not.toHaveBeenCalled()
    const record = work.tracker.search({ id })[0]
    expect(record?.danger).toBe('unverified')
    expect(record?.malwareScan?.status).toBe(expected)
  }
})

it('invalidates an earlier clean scan when the file is replaced on disk or swapped mid-scan', async () => {
  const { scanner } = stubScanner(async (request) => {
    if (request.filePath.endsWith('swap-during.csv')) {
      await writeFile(request.filePath, 'swapped during scan with extra bytes!')
    }
    return {
      status: 'clean',
      scanner: 'clamav',
      checkedAt: '2026-12-14T00:00:00.000Z',
    }
  })
  const work = profile('work', { scanner })
  work.tracker.setMalwareScanSettings({ enabled: true })

  // Case 1: Clean scan followed by file replacement before second open.
  const first = item()
  const firstId = await start(work, first)
  await writeFile(first.getSavePath(), 'original clean report')
  first.emit('done', {}, 'completed')
  await work.tracker.open(firstId)
  expect(work.tracker.search({ id: firstId })[0]?.danger).toBe('safe')

  await rm(first.getSavePath())
  await writeFile(first.getSavePath(), 'replaced file at same path')
  expect(work.tracker.search({ id: firstId })[0]?.danger).toBe('unverified')
  expect(work.tracker.search({ id: firstId })[0]?.malwareScan).toBeUndefined()
  expect(work.tracker.search({ danger: 'safe' })).toEqual([])
  await expect(work.tracker.open(firstId)).rejects.toThrow(/original downloaded file/)

  // Reloading after restart also drops stale clean status for a replaced file.
  work.tracker.dispose()
  const restored = profile('work', { scanner }).tracker
  expect(restored.search({ id: firstId })[0]?.danger).toBe('unverified')
  expect(restored.search({ id: firstId })[0]?.malwareScan).toBeUndefined()

  // Case 2: File replaced while scanner is running, even though scanner reports clean.
  const second = item()
  const secondId = await start(profile('work', { scanner }), second, 'swap-during.csv')
  await writeFile(second.getSavePath(), 'initial')
  second.emit('done', {}, 'completed')
  f.open.mockClear()
  const latestTracker = trackers.at(-1)!
  await expect(latestTracker.open(secondId)).rejects.toThrow(/changed during scanning/)
  expect(f.open).not.toHaveBeenCalled()
  expect(latestTracker.search({ id: secondId })[0]?.danger).toBe('unverified')
  expect(latestTracker.search({ id: secondId })[0]?.malwareScan?.status).toBe('error')
})

it('handles older records, tampered clean markers, and crashed mid-scan records safely', async () => {
  const directory = join(f.root, 'browser-downloads')
  await mkdir(directory, { recursive: true })
  const legacyNoIdentity = join(f.root, 'legacy-no-id.csv')
  const crashedScan = join(f.root, 'crashed-scan.csv')
  await Promise.all([writeFile(legacyNoIdentity, 'legacy 1'), writeFile(crashedScan, 'crashed')])

  // Record real downloads first to capture valid fileIdentities format, then craft older records.
  const seed = profile('work')
  const seededLegacy = item()
  const seededLegacyId = await start(seed, seededLegacy, 'legacy-with-id.csv')
  await writeFile(seededLegacy.getSavePath(), 'legacy 2')
  seededLegacy.emit('done', {}, 'completed')
  const seededTampered = item()
  const seededTamperedId = await start(seed, seededTampered, 'tampered-with-id.csv')
  await writeFile(seededTampered.getSavePath(), 'tampered with id')
  seededTampered.emit('done', {}, 'completed')
  const seededStore = JSON.parse(await readFile(join(directory, 'work.json'), 'utf8'))
  const legacyIdentity = seededStore.fileIdentities[String(seededLegacyId)]
  const tamperedIdentity = seededStore.fileIdentities[String(seededTamperedId)]
  seed.tracker.dispose()

  const baseRecord = (id: number, filename: string) => ({
    id,
    url: `https://example.test/${id}.csv`,
    finalUrl: `https://example.test/${id}.csv`,
    filename,
    mime: 'text/csv',
    startTime: '2026-01-01T00:00:00.000Z',
    endTime: '2026-01-01T00:00:01.000Z',
    state: 'complete',
    paused: false,
    canResume: false,
    bytesReceived: 8,
    totalBytes: 8,
    fileSize: 8,
    exists: true,
    incognito: false,
  })

  await writeFile(
    join(directory, 'work.json'),
    JSON.stringify({
      nextId: 20,
      items: [
        { ...baseRecord(1, legacyNoIdentity), danger: 'safe' },
        { ...baseRecord(2, seededLegacy.getSavePath()), danger: 'safe' },
        {
          ...baseRecord(3, seededTampered.getSavePath()),
          danger: 'safe',
          malwareScan: {
            status: 'clean',
            scanner: 'clamav',
            checkedAt: '2026-01-01T00:00:02.000Z',
          },
        },
        {
          ...baseRecord(4, crashedScan),
          danger: 'unverified',
          malwareScan: {
            status: 'scanning',
            scanner: 'clamav',
            checkedAt: '2026-01-01T00:00:02.000Z',
          },
        },
      ],
      fileIdentities: {
        '2': legacyIdentity,
        '3': tamperedIdentity,
      },
    }),
  )

  const { scanner, scanFile } = stubScanner(() => ({
    status: 'clean',
    scanner: 'clamav',
    checkedAt: '2026-12-14T00:00:00.000Z',
  }))
  const work = profile('work', { scanner })
  work.tracker.setMalwareScanSettings({ enabled: true })

  // None of the older/tampered/crashed records should be labeled safe on load.
  expect(work.tracker.search({ danger: 'safe' })).toEqual([])
  expect(work.tracker.search({ id: 3 })[0]?.malwareScan).toBeUndefined()
  expect(work.tracker.search({ id: 4 })[0]?.malwareScan).toBeUndefined()

  // Older record without file identity is blocked without invoking scanner.
  await expect(work.tracker.open(1)).rejects.toThrow(/original downloaded file/)
  await expect(work.tracker.scan(1)).rejects.toThrow(/original downloaded file/)
  expect(scanFile).not.toHaveBeenCalled()

  // Older record WITH valid fileIdentities is genuinely scanned before opening.
  await work.tracker.open(2)
  expect(scanFile).toHaveBeenCalledTimes(1)
  expect(f.open).toHaveBeenCalledWith(seededLegacy.getSavePath())
  expect(work.tracker.search({ id: 2 })[0]?.danger).toBe('safe')

  // Tampered record with valid fileIdentities but missing scanIdentities is NOT trusted and must be rescanned.
  await work.tracker.open(3)
  expect(scanFile).toHaveBeenCalledTimes(2)
  expect(f.open).toHaveBeenCalledWith(seededTampered.getSavePath())
})

it('keeps executable warnings on clean manual scans and blocks direct open', async () => {
  const { scanner } = stubScanner(() => ({
    status: 'clean',
    scanner: 'clamav',
    checkedAt: '2026-12-14T00:00:00.000Z',
  }))
  const work = profile('work', { scanner })
  work.tracker.setMalwareScanSettings({ enabled: true })

  const script = item()
  const id = await start(work, script, 'setup.sh')
  await writeFile(script.getSavePath(), '#!/bin/sh\necho safe fixture\n')
  script.emit('done', {}, 'completed')

  const result = await work.tracker.scan(id)
  expect(result.status).toBe('clean')
  expect(work.tracker.search({ id })[0]).toMatchObject({
    danger: 'file',
    malwareScan: { status: 'clean', scanner: 'clamav' },
  })
  await expect(work.tracker.open(id)).rejects.toThrow(/folder/)
  expect(f.open).not.toHaveBeenCalled()
})

it('deduplicates concurrent open scans, aborts scans on dispose, and applies settings to private profiles', async () => {
  let releaseScan: ((value: LocalMalwareScanResult) => void) | undefined
  let aborted = false
  const { scanner, scanFile } = stubScanner(
    (request) =>
      new Promise<LocalMalwareScanResult>((resolve) => {
        request.signal?.addEventListener('abort', () => {
          aborted = true
          resolve({
            status: 'error',
            scanner: 'clamav',
            checkedAt: '2026-12-14T00:00:00.000Z',
            message: 'Local malware scan was canceled.',
          })
        })
        releaseScan = resolve
      }),
  )

  const work = profile('work', { scanner })
  work.tracker.setMalwareScanSettings({ enabled: true })
  const first = item()
  const firstId = await start(work, first)
  await writeFile(first.getSavePath(), 'concurrent fixture')
  first.emit('done', {}, 'completed')

  const openA = work.tracker.open(firstId)
  const openB = work.tracker.open(firstId)
  expect(work.tracker.search({ id: firstId })[0]?.malwareScan?.status).toBe('scanning')
  releaseScan!({ status: 'clean', scanner: 'clamav', checkedAt: '2026-12-14T00:00:00.000Z' })
  await Promise.all([openA, openB])
  expect(scanFile).toHaveBeenCalledTimes(1)

  // Private profile honors persisted malware scan settings and aborts in-flight scan on dispose.
  const priv = profile('private-00000000-0000-4000-8000-000000000001', { scanner })
  expect(priv.tracker.malwareScanSettings().enabled).toBe(true)
  const second = item()
  const secondId = await start(priv, second, 'private.csv')
  await writeFile(second.getSavePath(), 'private fixture')
  second.emit('done', {}, 'completed')
  f.open.mockClear()

  const pending = priv.tracker.open(secondId)
  priv.tracker.dispose()
  await expect(pending).rejects.toThrow(/Browser profile closed/)
  expect(aborted).toBe(true)
  expect(f.open).not.toHaveBeenCalled()
})

it('refuses to open when malware scan settings file is damaged instead of silently bypassing', async () => {
  const work = profile('work')
  const native = item()
  const id = await start(work, native)
  await writeFile(native.getSavePath(), 'fixture')
  native.emit('done', {}, 'completed')

  await writeFile(join(f.root, 'browser-downloads-settings.json'), '{broken json')
  await expect(work.tracker.open(id)).rejects.toThrow(
    'Download malware scan settings could not be read.',
  )
  expect(f.open).not.toHaveBeenCalled()

  // Explicit user update recovers cleanly.
  work.tracker.setMalwareScanSettings({ enabled: false })
  await work.tracker.open(id)
  expect(f.open).toHaveBeenCalledWith(native.getSavePath())
})

it('waits for a manual scan before opening, even if automatic checks are off', async () => {
  const result = Promise.withResolvers<LocalMalwareScanResult>()
  const { scanner, scanFile } = stubScanner(() => result.promise)
  const work = profile('work', { scanner })
  const file = item()
  const id = await start(work, file)
  await writeFile(file.getSavePath(), 'fixture')
  file.emit('done', {}, 'completed')
  const manual = work.tracker.scan(id)
  const open = work.tracker.open(id)
  result.resolve({
    status: 'infected',
    scanner: 'clamav',
    checkedAt: '2026-12-14T00:00:00.000Z',
    message: 'Threat found',
  })
  await manual
  await expect(open).rejects.toThrow(/blocked/i)
  expect(f.open).not.toHaveBeenCalled()
  expect(scanFile).toHaveBeenCalledTimes(1)
})

it('checks policy before starting a request and after redirects, and enforces managed scans', async () => {
  const path = join(f.root, 'policy.json')
  await writeFile(
    path,
    JSON.stringify({
      version: 1,
      downloads: {
        restrictions: 'block_dangerous',
        urlBlocklist: ['blocked.test'],
        requireMalwareScan: true,
      },
    }),
  )
  vi.stubEnv('DOVO_BROWSER_POLICY_PATH', path)
  resetSharedBrowserPolicyController()
  try {
    const { scanner } = stubScanner(() => ({
      status: 'unavailable',
      message: 'Missing scanner',
      checkedAt: '2026-12-14T00:00:00.000Z',
    }))
    const fixture = profile('work', { scanner })
    const { tracker } = fixture
    expect(() => tracker.download({ url: 'https://blocked.test/a.csv' })).toThrow(/blocked/i)
    expect(() => tracker.download({ url: 'https://example.test/a', filename: 'a.exe' })).toThrow(
      /dangerous/i,
    )
    expect(() => tracker.setMalwareScanSettings({ enabled: false })).toThrow(/required/)
    const redirected = item()
    redirected.getURLChain = () => ['https://blocked.test/report.csv']
    const cancel = vi.spyOn(redirected, 'cancel')
    await expect(start(fixture, redirected)).rejects.toThrow(/blocked/i)
    expect(cancel).toHaveBeenCalledOnce()
    expect(tracker.search({})).toEqual([])
    const accepted = item()
    const id = await start(fixture, accepted)
    await writeFile(accepted.getSavePath(), 'fixture')
    accepted.emit('done', {}, 'completed')
    await expect(tracker.open(id)).rejects.toThrow(/Missing scanner/)
    expect(f.open).not.toHaveBeenCalled()
    await writeFile(path, JSON.stringify({ version: 1, downloads: { restrictions: 'block_all' } }))
    getSharedBrowserPolicyController().reload()
    await expect(tracker.open(id)).rejects.toThrow(/disabled/)
    tracker.removeFile(id)
    expect(tracker.search({ id })[0].exists).toBe(false)
  } finally {
    vi.unstubAllEnvs()
    resetSharedBrowserPolicyController()
  }
})
