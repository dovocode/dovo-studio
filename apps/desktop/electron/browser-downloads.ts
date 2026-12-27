import { getSharedBrowserPolicyController } from './browser-policy.js'
import { app, BrowserWindow, shell } from 'electron'
import { existsSync, mkdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Schema } from 'effect'
import { isPrivateBrowserProfile } from '@dovo/protocol'
import {
  createLocalMalwareScanner,
  downloadMalwareScanSchema,
  readDownloadMalwareScanSettings,
  scannerDisplayName,
  writeDownloadMalwareScanSettings,
  type DetectedMalwareScanner,
  type DownloadMalwareScan,
  type DownloadMalwareScanner,
  type DownloadMalwareScanSettings,
  type LocalMalwareScanResult,
  type MalwareScannerPreference,
} from './browser-download-scanner.js'
import {
  captureResumeMetadata,
  cleanupPreservedPartialFile,
  downloadFileIdentity,
  downloadResumeMetadataSchema,
  matchesInterruptedDownloadItem,
  preservePartialDownloadOnDispose,
  restorePreservedPartialDownload,
  stripPreservedMetadata,
  verifyDurableResume,
  type DownloadResumeMetadata,
} from './browser-downloads-resume.js'
import { readBrowserProfileStore } from './browser-profile-store.js'

export type {
  DetectedMalwareScanner,
  DownloadMalwareScan,
  DownloadMalwareScanner,
  DownloadMalwareScanSettings,
  LocalMalwareScanResult,
  MalwareScannerPreference,
}

const itemSchema = Schema.Struct({
  id: Schema.Number,
  url: Schema.String,
  finalUrl: Schema.String,
  filename: Schema.String,
  mime: Schema.String,
  startTime: Schema.String,
  endTime: Schema.optional(Schema.String),
  state: Schema.Literals(['in_progress', 'complete', 'interrupted']),
  paused: Schema.Boolean,
  canResume: Schema.Boolean,
  danger: Schema.String,
  bytesReceived: Schema.Number,
  totalBytes: Schema.Number,
  fileSize: Schema.Number,
  exists: Schema.Boolean,
  error: Schema.optional(Schema.String),
  byExtensionId: Schema.optional(Schema.String),
  byExtensionName: Schema.optional(Schema.String),
  incognito: Schema.Boolean,
  malwareScan: Schema.optional(downloadMalwareScanSchema),
})
export type BrowserDownload = Schema.Schema.Type<typeof itemSchema>
const storeSchema = Schema.Struct({
  nextId: Schema.Number,
  items: Schema.Array(itemSchema),
  fileIdentities: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  scanIdentities: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  resumeMetadata: Schema.optional(Schema.Record(Schema.String, downloadResumeMetadataSchema)),
})

// Filename and type can justify a warning, never a malware clearance.
function downloadDanger(filename: string, mime: string) {
  const name = filename.replace(/[. ]+$/, '')
  return /\.(?:app|appimage|apk|bat|cmd|com|command|cpl|deb|desktop|dll|dmg|exe|hta|inf|iso|jar|js|jse|lnk|mjs|msi|msix|msp|pkg|ps1|reg|rpm|run|scf|scr|sh|url|vbe|vbs|wsf|zsh)$/i.test(
    name,
  ) ||
    /^(?:application\/(?:x-(?:msdownload|dosexec|executable|sh|shellscript)|java-archive|javascript)|text\/javascript)(?:;|$)/i.test(
      mime,
    )
    ? 'file'
    : 'unverified'
}

const downloadIdentity = downloadFileIdentity
type DownloadStore = Schema.Schema.Type<typeof storeSchema>
/** Keep each valid download record. The next ID is derived again from the kept records. */
const salvageStore = (value: unknown): DownloadStore => {
  const items: unknown = value && typeof value === 'object' ? Reflect.get(value, 'items') : []
  const nextId: unknown = value && typeof value === 'object' ? Reflect.get(value, 'nextId') : 1
  const validItems = Array.isArray(items) ? items.filter(Schema.is(itemSchema)) : []
  const metadata = <T>(key: string, valid: (entry: unknown) => entry is T) => {
    const raw: unknown = value && typeof value === 'object' ? Reflect.get(value, key) : undefined
    const kept: Record<string, T> = {}
    if (raw && typeof raw === 'object') {
      for (const item of validItems) {
        const entry: unknown = Reflect.get(raw, String(item.id))
        if (valid(entry)) kept[item.id] = entry
      }
    }
    return kept
  }
  return {
    nextId: typeof nextId === 'number' && Number.isFinite(nextId) ? nextId : 1,
    items: validItems,
    fileIdentities: metadata('fileIdentities', Schema.is(Schema.String)),
    scanIdentities: metadata('scanIdentities', Schema.is(Schema.String)),
    resumeMetadata: metadata('resumeMetadata', Schema.is(downloadResumeMetadataSchema)),
  }
}
export type DownloadOptions = {
  url: string
  filename?: string
  saveAs?: boolean
  conflictAction?: 'uniquify' | 'overwrite' | 'prompt'
  headers?: readonly { name: string; value: string }[]
}
export type DownloadQuery = Partial<
  Pick<
    BrowserDownload,
    | 'id'
    | 'url'
    | 'filename'
    | 'state'
    | 'paused'
    | 'danger'
    | 'exists'
    | 'mime'
    | 'totalBytes'
    | 'bytesReceived'
    | 'error'
  >
> & {
  query?: readonly string[]
  limit?: number
  orderBy?: readonly string[]
  startedAfter?: string
  startedBefore?: string
  endedAfter?: string
  endedBefore?: string
  totalBytesGreater?: number
  totalBytesLess?: number
  urlRegex?: string
  filenameRegex?: string
}
/** Chrome filenames are relative paths under Downloads, regardless of platform. */
export function downloadFilename(root: string, name: string) {
  if (
    !name ||
    isAbsolute(name) ||
    /^[a-z]:/i.test(name) ||
    name.includes('\\') ||
    name.split('').some((character) => character.charCodeAt(0) < 32) ||
    name.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new Error('Invalid download filename.')
  const path = resolve(root, name)
  if (!path.startsWith(resolve(root) + sep)) throw new Error('Invalid download filename.')
  if (existsSync(root)) {
    const realRoot = realpathSync(root)
    let ancestor = path
    while (!existsSync(ancestor)) ancestor = dirname(ancestor)
    const actual = realpathSync(ancestor)
    if (actual !== realRoot && !actual.startsWith(realRoot + sep))
      throw new Error('Download filename escapes the Downloads folder.')
  }
  return path
}
// Every profile writes to the same Downloads folder. Keep reservations until the
// native item finishes, even when its profile tracker has been disposed.
const pendingDownloadPaths = new Map<Electron.DownloadItem, string>()
const pendingResumeDestinations = new Map<object, string>()
const isDestinationReserved = (key: string) => {
  for (const reserved of pendingDownloadPaths.values()) if (reserved === key) return true
  for (const reserved of pendingResumeDestinations.values()) if (reserved === key) return true
  return false
}
const DEFAULT_RESUME_TIMEOUT_MS = 15_000
const DEFAULT_RESUME_PERSIST_INTERVAL_MS = 2_000
const ABANDONED_RESUME_TTL_MS = 30_000
const destinationKey = (path: string) => {
  let ancestor = resolve(path)
  const missing: string[] = []
  while (!existsSync(ancestor)) {
    missing.unshift(basename(ancestor))
    ancestor = dirname(ancestor)
  }
  const canonical = join(realpathSync(ancestor), ...missing)
  // Conservative folding also protects the usual case-insensitive macOS volumes.
  return process.platform === 'linux' ? canonical : canonical.toLowerCase()
}
export type BrowserDownloadsOptions = {
  scanner?: DownloadMalwareScanner
  resumeTimeoutMs?: number
  resumePersistIntervalMs?: number
}
export function createBrowserDownloads(
  session: Electron.Session,
  profileId: string,
  emit: (event: string, value: unknown) => void,
  options: BrowserDownloadsOptions = {},
) {
  const userData = app.getPath('userData')
  const policy = getSharedBrowserPolicyController()
  const directory = join(userData, 'browser-downloads')
  const path = join(directory, `${profileId}.json`)
  const settingsPath = join(userData, 'browser-downloads-settings.json')
  const scanner = options.scanner ?? createLocalMalwareScanner()
  const resumeTimeoutMs = options.resumeTimeoutMs ?? DEFAULT_RESUME_TIMEOUT_MS
  const resumePersistIntervalMs =
    options.resumePersistIntervalMs ?? DEFAULT_RESUME_PERSIST_INTERVAL_MS
  const privateProfile = isPrivateBrowserProfile(profileId)
  const write = (store: DownloadStore) => {
    mkdirSync(directory, { recursive: true })
    const temporary = `${path}.${randomUUID()}.tmp`
    writeFileSync(temporary, JSON.stringify(store), { mode: 0o600 })
    renameSync(temporary, path)
  }
  let stored: DownloadStore = { nextId: 1, items: [] }
  if (!privateProfile) {
    try {
      stored =
        readBrowserProfileStore(path, Schema.decodeUnknownSync(storeSchema), salvageStore, write) ??
        stored
    } catch (error) {
      throw new Error('Browser download history could not be read.', { cause: error })
    }
  }
  const fileIdentities = new Map(
    Object.entries(stored.fileIdentities ?? {}).map(([id, identity]) => [Number(id), identity]),
  )
  const scanIdentities = new Map(
    Object.entries(stored.scanIdentities ?? {}).map(([id, identity]) => [Number(id), identity]),
  )
  const resumeMetadata = new Map<number, DownloadResumeMetadata>(
    privateProfile
      ? []
      : Object.entries(stored.resumeMetadata ?? {}).map(([id, metadata]) => [Number(id), metadata]),
  )
  const downloadsRootOnLoad = app.getPath('downloads')
  const records = new Map<number, BrowserDownload>(
    stored.items.map((item) => {
      const baseDanger = downloadDanger(item.filename, item.mime)
      const savedIdentity = fileIdentities.get(item.id)
      const scannedIdentity = scanIdentities.get(item.id)
      const currentIdentity =
        item.state === 'complete' ? downloadIdentity(item.filename) : undefined
      const verifiedCleanScan =
        item.state === 'complete' &&
        item.malwareScan?.status === 'clean' &&
        savedIdentity !== undefined &&
        scannedIdentity !== undefined &&
        savedIdentity === scannedIdentity &&
        currentIdentity === scannedIdentity
      if (!verifiedCleanScan) scanIdentities.delete(item.id)
      const { malwareScan: rawScan, ...withoutScan } = item
      const malwareScan =
        rawScan?.status === 'scanning'
          ? undefined
          : rawScan?.status === 'clean'
            ? verifiedCleanScan
              ? rawScan
              : undefined
            : rawScan
      const danger =
        item.danger === 'content'
          ? 'content'
          : item.danger === 'safe'
            ? verifiedCleanScan && baseDanger !== 'file'
              ? 'safe'
              : baseDanger
            : baseDanger === 'file'
              ? 'file'
              : item.danger
      const normalized: BrowserDownload = {
        ...withoutScan,
        danger,
        ...(malwareScan ? { malwareScan } : {}),
        ...(item.state === 'in_progress'
          ? { state: 'interrupted' as const, error: 'CRASH', paused: false, canResume: false }
          : {}),
      }
      if (normalized.state === 'complete') {
        resumeMetadata.delete(item.id)
        return [item.id, normalized]
      }
      // Startup performs only local file verification and never initiates network traffic.
      const resumeCheck = verifyDurableResume(normalized, resumeMetadata.get(item.id), {
        privateProfile,
        downloadsRoot: downloadsRootOnLoad,
      })
      if (resumeCheck.ok) {
        return [
          item.id,
          {
            ...normalized,
            canResume: true,
            bytesReceived: resumeCheck.metadata.offset,
            totalBytes: resumeCheck.metadata.length,
            exists: true,
          },
        ]
      }
      if (resumeCheck.invalidate) resumeMetadata.delete(item.id)
      return [item.id, { ...normalized, canResume: false }]
    }),
  )
  let nextId = Math.max(stored.nextId, Math.max(0, ...records.keys()) + 1)
  let disposed = false
  const live = new Map<number, Electron.DownloadItem>()
  const confinedIds = new Set<number>()
  const lastProgressPersist = new Map<number, { at: number; bytes: number }>()
  type PendingResume = {
    id: number
    token: object
    path: string
    canonicalPath: string
    destinationKey: string
    urlChain: readonly string[]
    metadata: DownloadResumeMetadata
    previousError: string | undefined
    previousEndTime: string | undefined
    timer: ReturnType<typeof setTimeout>
    syncError?: Error
  }
  const pendingResumes = new Map<number, PendingResume>()
  const abandonedResumes: Array<{
    path: string
    canonicalPath: string
    urlChain: readonly string[]
    expiresAt: number
  }> = []
  const inFlightScans = new Map<
    number,
    {
      preference: MalwareScannerPreference
      controller: AbortController
      promise: Promise<LocalMalwareScanResult>
    }
  >()
  const activeScanControllers = new Set<AbortController>()
  const requests = new Map<
    Electron.WebContents,
    {
      options: DownloadOptions
      extension?: { id: string; name: string }
      resolve: (id: number) => void
      reject: (error: Error) => void
      close: () => void
    }
  >()
  const persist = () => {
    if (privateProfile) return
    const items = [...records.values()].slice(-10_000)
    const identities = Object.fromEntries(
      items.flatMap(({ id }) => {
        const identity = fileIdentities.get(id)
        return identity === undefined ? [] : [[id, identity]]
      }),
    )
    const verifiedScans = Object.fromEntries(
      items.flatMap(({ id }) => {
        const identity = scanIdentities.get(id)
        return identity === undefined ? [] : [[id, identity]]
      }),
    )
    const savedResume = Object.fromEntries(
      items.flatMap(({ id }) => {
        const metadata = resumeMetadata.get(id)
        return metadata === undefined ? [] : [[id, metadata]]
      }),
    )
    write({
      nextId,
      items,
      fileIdentities: identities,
      ...(Object.keys(verifiedScans).length > 0 ? { scanIdentities: verifiedScans } : {}),
      ...(Object.keys(savedResume).length > 0 ? { resumeMetadata: savedResume } : {}),
    })
  }
  const save = () => {
    try {
      persist()
    } catch (error) {
      console.error('Could not save browser downloads.', error)
    }
  }
  const get = (id: number) => {
    const item = records.get(id)
    if (!item) throw new Error('Invalid download ID.')
    return item
  }
  const active = (id: number) => {
    get(id)
    const item = live.get(id)
    if (!item) throw new Error('Download is no longer active.')
    return item
  }
  const change = (id: number, next: BrowserDownload) => {
    const previous = get(id)
    records.set(id, next)
    const delta: Record<string, unknown> = { id }
    const keys = new Set([...Object.keys(previous), ...Object.keys(next)])
    for (const key of keys) {
      const current = Reflect.get(next, key)
      const old = Reflect.get(previous, key)
      const same =
        key === 'malwareScan' ? JSON.stringify(current) === JSON.stringify(old) : current === old
      if (!same) delta[key] = { previous: old, current }
    }
    if (Object.keys(delta).length > 1) emit('downloads.onChanged', delta)
  }
  const invalidateCleanScan = (id: number, item: BrowserDownload) => {
    const hadScanIdentity = scanIdentities.delete(id)
    if (item.danger !== 'safe' && item.malwareScan?.status !== 'clean') {
      if (hadScanIdentity) save()
      return
    }
    const { malwareScan: _stale, ...rest } = item
    change(id, {
      ...rest,
      exists: existsSync(item.filename),
      danger: item.danger === 'safe' ? downloadDanger(item.filename, item.mime) : item.danger,
    })
    save()
  }
  const verifyOriginalFile = (id: number, item: BrowserDownload) => {
    const identity = fileIdentities.get(id)
    if (!identity || downloadIdentity(item.filename) !== identity) {
      invalidateCleanScan(id, item)
      throw new Error(
        'The original downloaded file could not be verified. Show it in its folder instead.',
      )
    }
    return identity
  }
  const readSettings = () => {
    const saved = readDownloadMalwareScanSettings(settingsPath)
    return policy.isDownloadMalwareScanRequired() ? { ...saved, enabled: true } : saved
  }
  const checkDownload = (item: BrowserDownload, chain?: readonly string[]) =>
    policy.assertDownloadAllowed({
      profileId,
      url: item.url,
      urlChain: chain ?? [item.finalUrl],
      filename: item.filename,
      danger: item.danger,
    })
  const performScan = async (
    id: number,
    preference: MalwareScannerPreference,
    timeoutMs: number,
    force: boolean,
  ): Promise<LocalMalwareScanResult> => {
    if (disposed) throw new Error('Browser profile closed.')
    const item = get(id)
    if (item.state !== 'complete') throw new Error('Download is not complete.')
    const identity = verifyOriginalFile(id, item)

    const existing = inFlightScans.get(id)
    if (existing) {
      if (existing.preference === preference) return existing.promise
      await existing.promise.catch(() => {})
      return performScan(id, preference, timeoutMs, force)
    }

    const latestBefore = get(id)
    if (
      !force &&
      latestBefore.malwareScan?.status === 'clean' &&
      latestBefore.malwareScan.scanner &&
      scanIdentities.get(id) === identity &&
      (preference === 'auto' || latestBefore.malwareScan.scanner === preference)
    ) {
      if (downloadIdentity(latestBefore.filename) === identity) {
        return {
          status: 'clean',
          scanner: latestBefore.malwareScan.scanner,
          checkedAt: latestBefore.malwareScan.checkedAt,
        }
      }
      invalidateCleanScan(id, latestBefore)
      throw new Error(
        'The original downloaded file could not be verified. Show it in its folder instead.',
      )
    }

    const controller = new AbortController()
    activeScanControllers.add(controller)
    const run = (async (): Promise<LocalMalwareScanResult> => {
      change(id, {
        ...latestBefore,
        malwareScan: {
          status: 'scanning',
          ...(preference === 'auto' ? {} : { scanner: preference }),
          checkedAt: new Date().toISOString(),
        },
      })
      try {
        let result = await scanner.scanFile({
          filePath: latestBefore.filename,
          preference,
          timeoutMs,
          signal: controller.signal,
        })
        if (disposed) throw new Error('Browser profile closed.')
        const latestAfter = records.get(id)
        if (!latestAfter) return result

        // Re-check saved download identity after scanning so replaced files are never marked clean.
        if (result.status === 'clean' && downloadIdentity(latestAfter.filename) !== identity) {
          result = {
            status: 'error',
            scanner: result.scanner,
            checkedAt: result.checkedAt,
            fileChanged: true,
            message:
              'The original downloaded file changed during scanning and could not be verified.',
          }
        }

        const baseDanger = downloadDanger(latestAfter.filename, latestAfter.mime)
        if (result.status === 'clean') {
          scanIdentities.set(id, identity)
          change(id, {
            ...latestAfter,
            exists: true,
            danger: baseDanger === 'file' ? 'file' : 'safe',
            malwareScan: {
              status: 'clean',
              scanner: result.scanner,
              checkedAt: result.checkedAt,
            },
          })
        } else if (result.status === 'infected') {
          scanIdentities.delete(id)
          change(id, {
            ...latestAfter,
            danger: 'content',
            malwareScan: {
              status: 'infected',
              scanner: result.scanner,
              checkedAt: result.checkedAt,
              ...(result.threat ? { threat: result.threat } : {}),
              message: result.message,
            },
          })
        } else {
          scanIdentities.delete(id)
          change(id, {
            ...latestAfter,
            exists: existsSync(latestAfter.filename),
            danger: latestAfter.danger === 'content' ? 'content' : baseDanger,
            malwareScan: {
              status: result.status,
              ...(result.scanner ? { scanner: result.scanner } : {}),
              checkedAt: result.checkedAt,
              message: result.message,
            },
          })
        }
        save()
        return result
      } finally {
        activeScanControllers.delete(controller)
        if (inFlightScans.get(id)?.controller === controller) inFlightScans.delete(id)
      }
    })()

    inFlightScans.set(id, { preference, controller, promise: run })
    return run
  }
  const refreshLiveResumeMetadata = (id: number, item: Electron.DownloadItem): boolean => {
    if (privateProfile) return false
    const hadMeta = resumeMetadata.has(id)
    const captured = captureResumeMetadata(item, {
      confinedToDownloads: confinedIds.has(id),
      downloadsRoot: app.getPath('downloads'),
    })
    if (captured) {
      resumeMetadata.set(id, captured)
      return !hadMeta
    }
    return false
  }
  const attachDownloadItem = (
    id: number,
    item: Electron.DownloadItem,
    confinedToDownloads: boolean,
  ) => {
    live.set(id, item)
    if (confinedToDownloads) confinedIds.add(id)
    else confinedIds.delete(id)
    const onUpdated = (_event: Electron.Event, updatedState?: 'progressing' | 'interrupted') => {
      if (disposed) return
      const savePath = item.getSavePath()
      if (savePath) pendingDownloadPaths.set(item, destinationKey(savePath))
      const current = records.get(id)
      if (!current) return
      if (savePath && savePath !== current.filename) {
        const decision = policy.evaluateDownload({
          profileId,
          url: item.getURL(),
          urlChain: item.getURLChain(),
          filename: savePath,
          danger: downloadDanger(savePath, current.mime),
        })
        if (!decision.allowed) {
          item.cancel()
          return
        }
      }
      const newlyResumable = refreshLiveResumeMetadata(id, item)
      const isInterrupted = updatedState === 'interrupted'
      const nextPaused = isInterrupted ? false : item.isPaused()
      const nextState = isInterrupted ? ('interrupted' as const) : ('in_progress' as const)
      const nextBytes = item.getReceivedBytes()
      change(id, {
        ...current,
        filename: savePath,
        danger: downloadDanger(savePath || item.getFilename(), current.mime),
        finalUrl: item.getURLChain().at(-1) ?? item.getURL(),
        state: nextState,
        error: isInterrupted ? 'NETWORK_FAILED' : undefined,
        paused: nextPaused,
        canResume: item.canResume(),
        bytesReceived: nextBytes,
        totalBytes: item.getTotalBytes(),
      })
      if (!privateProfile) {
        const now = Date.now()
        const last = lastProgressPersist.get(id)
        const shouldPersist =
          newlyResumable ||
          savePath !== current.filename ||
          nextPaused !== current.paused ||
          nextState !== current.state ||
          (resumeMetadata.has(id) &&
            (!last || (now - last.at >= resumePersistIntervalMs && nextBytes !== last.bytes)))
        if (shouldPersist) {
          lastProgressPersist.set(id, { at: now, bytes: nextBytes })
          save()
        }
      }
    }
    const onDone = (_event: Electron.Event, state: 'completed' | 'cancelled' | 'interrupted') => {
      if (disposed) return
      const current = records.get(id)
      const finalPath = item.getSavePath()
      if (current && state === 'completed') {
        resumeMetadata.delete(id)
        scanIdentities.delete(id)
        try {
          const identity = downloadIdentity(finalPath)
          if (identity) fileIdentities.set(id, identity)
        } catch (error) {
          console.error('Could not verify the completed download file.', error)
        }
      } else if (state === 'cancelled') {
        resumeMetadata.delete(id)
      } else if (current && state === 'interrupted') {
        refreshLiveResumeMetadata(id, item)
      }
      if (current) {
        const { malwareScan: rawScan, ...withoutScan } = current
        const nextBase: BrowserDownload = {
          ...withoutScan,
          ...(state === 'completed' ? {} : rawScan ? { malwareScan: rawScan } : {}),
          filename: finalPath,
          danger: downloadDanger(finalPath, current.mime),
          endTime: new Date().toISOString(),
          state: state === 'completed' ? 'complete' : 'interrupted',
          error:
            state === 'completed'
              ? undefined
              : state === 'cancelled'
                ? 'USER_CANCELED'
                : 'NETWORK_FAILED',
          bytesReceived: item.getReceivedBytes(),
          fileSize: state === 'completed' ? item.getReceivedBytes() : -1,
          exists: existsSync(finalPath),
          paused: false,
          canResume: false,
        }
        let nextRecord = nextBase
        if (state === 'interrupted') {
          const check = verifyDurableResume(nextBase, resumeMetadata.get(id), {
            privateProfile,
            downloadsRoot: app.getPath('downloads'),
          })
          if (check.ok) {
            nextRecord = {
              ...nextBase,
              canResume: true,
              bytesReceived: check.metadata.offset,
              totalBytes: check.metadata.length,
              exists: true,
            }
          } else if (check.invalidate) {
            resumeMetadata.delete(id)
          }
        }
        change(id, nextRecord)
      }
      live.delete(id)
      confinedIds.delete(id)
      lastProgressPersist.delete(id)
      save()
    }
    item.on('updated', onUpdated)
    item.once('done', onDone)
    return () => {
      item.off('updated', onUpdated)
      item.off('done', onDone)
    }
  }
  const pruneAbandonedResumes = () => {
    const now = Date.now()
    for (let i = abandonedResumes.length - 1; i >= 0; i--) {
      if (abandonedResumes[i]!.expiresAt <= now) abandonedResumes.splice(i, 1)
    }
  }
  const findPendingResume = (item: Electron.DownloadItem) => {
    for (const pending of pendingResumes.values()) {
      if (matchesInterruptedDownloadItem(item, pending, destinationKey)) return pending
    }
    return undefined
  }
  const willDownload = (
    _event: Electron.Event,
    item: Electron.DownloadItem,
    contents: Electron.WebContents | null | undefined,
  ) => {
    const request = contents ? requests.get(contents) : undefined
    const options = request?.options
    const root = app.getPath('downloads')
    item.once('done', () => pendingDownloadPaths.delete(item))
    if (!request && !contents) {
      const pending = findPendingResume(item)
      if (pending) {
        clearTimeout(pending.timer)
        pendingResumes.delete(pending.id)
        pendingResumeDestinations.delete(pending.token)
        let detachItem: (() => void) | undefined
        const failResume = (
          message: string,
          errorCode: 'FILE_FAILED' | 'NETWORK_FAILED',
          cancelItem = true,
        ) => {
          pending.syncError = new Error(message)
          detachItem?.()
          detachItem = undefined
          if (cancelItem) {
            try {
              item.cancel()
            } catch (cause) {
              console.error('Could not cancel interrupted download resume.', cause)
            }
          }
          if (!item.getSavePath()) pendingDownloadPaths.delete(item)
          live.delete(pending.id)
          confinedIds.delete(pending.id)
          resumeMetadata.delete(pending.id)
          const latest = records.get(pending.id)
          if (latest && !disposed) {
            change(pending.id, {
              ...latest,
              state: 'interrupted',
              error: errorCode,
              endTime: new Date().toISOString(),
              paused: false,
              canResume: false,
              exists: existsSync(latest.filename),
            })
            save()
          }
        }
        if (disposed || !records.has(pending.id)) {
          try {
            item.cancel()
          } catch {
            // Best-effort cleanup for a disposed or erased download.
          }
          return
        }
        const current = records.get(pending.id)!
        // Re-verify the partial file on disk right before native resume (TOCTOU guard).
        const recheck = verifyDurableResume(
          { ...current, state: 'interrupted', error: pending.previousError },
          pending.metadata,
          { privateProfile, downloadsRoot: root },
        )
        if (!recheck.ok) {
          failResume(recheck.reason, 'FILE_FAILED')
          return
        }
        try {
          checkDownload(current, pending.metadata.urlChain)
          if (!item.getSavePath()) item.setSavePath(recheck.createOptions.path)
          const activePath = item.getSavePath() || recheck.createOptions.path
          pendingDownloadPaths.set(item, destinationKey(activePath))
          if (!item.canResume()) {
            failResume('Download cannot be resumed.', 'NETWORK_FAILED')
            return
          }
          detachItem = attachDownloadItem(pending.id, item, pending.metadata.confinedToDownloads)
          change(pending.id, {
            ...current,
            filename: activePath,
            finalUrl:
              item.getURLChain().at(-1) ?? pending.metadata.urlChain.at(-1) ?? current.finalUrl,
            danger: downloadDanger(activePath, current.mime),
            state: 'in_progress',
            error: undefined,
            endTime: undefined,
            paused: false,
            canResume: item.canResume(),
            bytesReceived: pending.metadata.offset,
            totalBytes: pending.metadata.length,
            exists: true,
          })
          save()
          item.resume()
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Download could not be resumed.'
          failResume(message, 'NETWORK_FAILED')
        }
        return
      }
      pruneAbandonedResumes()
      const abandonedIndex = abandonedResumes.findIndex((entry) =>
        matchesInterruptedDownloadItem(item, entry, destinationKey),
      )
      if (abandonedIndex >= 0) {
        abandonedResumes.splice(abandonedIndex, 1)
        try {
          item.cancel()
        } catch {
          // Best-effort cancellation of a timed-out or canceled durable resume.
        }
        return
      }
    }
    try {
      // Native save UI remains the default for ordinary website downloads.
      if (options) {
        let destination = downloadFilename(root, options.filename ?? basename(item.getFilename()))
        const conflict = options.conflictAction ?? 'uniquify'
        if (conflict === 'uniquify') {
          const extension = extname(destination),
            stem = destination.slice(0, destination.length - extension.length)
          for (
            let n = 1;
            existsSync(destination) || isDestinationReserved(destinationKey(destination));
            n++
          )
            destination = `${stem} (${n})${extension}`
        }
        if (options.saveAs || conflict === 'prompt')
          item.setSaveDialogOptions({ defaultPath: destination })
        else {
          pendingDownloadPaths.set(item, destinationKey(destination))
          item.setSavePath(destination)
        }
      }
      const filename = item.getSavePath() || options?.filename || item.getFilename()
      policy.assertDownloadAllowed({
        profileId,
        url: item.getURL(),
        urlChain: item.getURLChain(),
        filename,
        danger: downloadDanger(filename, item.getMimeType()),
      })
      const id = nextId++
      const record: BrowserDownload = {
        id,
        url: item.getURL(),
        finalUrl: item.getURLChain().at(-1) ?? item.getURL(),
        filename: item.getSavePath(),
        mime: item.getMimeType(),
        startTime: new Date(item.getStartTime() * 1000).toISOString(),
        state: 'in_progress',
        paused: item.isPaused(),
        canResume: item.canResume(),
        danger: downloadDanger(item.getSavePath() || item.getFilename(), item.getMimeType()),
        bytesReceived: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes(),
        fileSize: -1,
        exists: false,
        incognito: privateProfile,
        ...(request?.extension
          ? { byExtensionId: request.extension.id, byExtensionName: request.extension.name }
          : {}),
      }
      records.set(id, record)
      const confinedToDownloads = pendingDownloadPaths.has(item)
      attachDownloadItem(id, item, confinedToDownloads)
      refreshLiveResumeMetadata(id, item)
      save()
      emit('downloads.onCreated', record)
      if (request && contents) {
        requests.delete(contents)
        request.resolve(id)
        request.close()
      }
    } catch (error) {
      let failure = error instanceof Error ? error : new Error('Download could not start.')
      try {
        item.cancel()
      } catch (cause) {
        failure = new AggregateError([failure, cause], 'Download setup and cancellation failed.')
      }
      // Once native ownership exists, only done may release the destination.
      if (!item.getSavePath()) pendingDownloadPaths.delete(item)
      if (request && contents) {
        requests.delete(contents)
        request.reject(failure)
        request.close()
      } else console.error('Could not start browser download.', failure)
    }
  }
  session.on('will-download', willDownload)
  const search = (query: DownloadQuery) => {
    // Compare instants, not ISO strings: offsets and fractional seconds change string order.
    const instant = (value: string | undefined) => {
      if (value === undefined) return undefined
      const time = Date.parse(value)
      if (Number.isNaN(time)) throw new Error('Invalid query filter')
      return time
    }
    const startedAfter = instant(query.startedAfter),
      startedBefore = instant(query.startedBefore),
      endedAfter = instant(query.endedAfter),
      endedBefore = instant(query.endedBefore)
    const urlRegex = query.urlRegex === undefined ? undefined : new RegExp(query.urlRegex)
    const filenameRegex =
      query.filenameRegex === undefined ? undefined : new RegExp(query.filenameRegex)
    const match = query.id === undefined ? undefined : records.get(query.id)
    const candidates = query.id === undefined ? [...records.values()] : match ? [match] : []
    const projectRecord = (item: BrowserDownload): BrowserDownload => {
      const exists = existsSync(item.filename)
      if (!live.has(item.id) && !pendingResumes.has(item.id) && item.state === 'interrupted') {
        const check = verifyDurableResume(item, resumeMetadata.get(item.id), {
          privateProfile,
          downloadsRoot: app.getPath('downloads'),
        })
        return { ...item, exists: exists || check.ok, canResume: check.ok }
      }
      if (item.danger !== 'safe' && item.malwareScan?.status !== 'clean') {
        return { ...item, exists }
      }
      const scannedIdentity = scanIdentities.get(item.id)
      const currentIdentity = exists ? downloadIdentity(item.filename) : undefined
      if (scannedIdentity !== undefined && currentIdentity === scannedIdentity) {
        return { ...item, exists }
      }
      const { malwareScan: _stale, ...rest } = item
      return {
        ...rest,
        exists,
        danger: item.danger === 'safe' ? downloadDanger(item.filename, item.mime) : item.danger,
      }
    }
    let result = candidates.map(projectRecord).filter((item) => {
      for (const field of [
        'id',
        'url',
        'filename',
        'state',
        'paused',
        'danger',
        'exists',
        'mime',
        'totalBytes',
        'bytesReceived',
        'error',
      ] as const)
        if (query[field] !== undefined && query[field] !== item[field]) return false
      if (
        (query.totalBytesGreater !== undefined && item.totalBytes <= query.totalBytesGreater) ||
        (query.totalBytesLess !== undefined && item.totalBytes >= query.totalBytesLess)
      )
        return false
      const started = Date.parse(item.startTime),
        ended = item.endTime === undefined ? Number.NaN : Date.parse(item.endTime)
      if (
        (startedAfter !== undefined && !(started > startedAfter)) ||
        (startedBefore !== undefined && !(started < startedBefore)) ||
        (endedAfter !== undefined && !(ended > endedAfter)) ||
        (endedBefore !== undefined && !(ended < endedBefore))
      )
        return false
      if (
        (urlRegex && !urlRegex.test(item.url)) ||
        (filenameRegex && !filenameRegex.test(item.filename))
      )
        return false
      const text = `${item.url}\n${item.filename}`.toLowerCase()
      return (query.query ?? []).every((term) =>
        term.startsWith('-')
          ? !text.includes(term.slice(1).toLowerCase())
          : text.includes(term.toLowerCase()),
      )
    })
    const order = query.orderBy ?? ['-startTime']
    result.sort((a, b) => {
      for (const field of order) {
        const key = field.replace(/^-/, ''),
          av: unknown = Reflect.get(a, key),
          bv: unknown = Reflect.get(b, key)
        if (av === bv) continue
        const n =
          typeof av === 'number' && typeof bv === 'number'
            ? av - bv
            : String(av).localeCompare(String(bv))
        return field.startsWith('-') ? -n : n
      }
      return 0
    })
    if (query.limit !== 0) result = result.slice(0, query.limit ?? 1000)
    return result
  }
  return {
    search,
    download(options: DownloadOptions, extension?: { id: string; name: string }) {
      const url = new URL(options.url)
      if (
        !['http:', 'https:', 'data:', 'blob:'].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw new Error('Unsupported download URL.')
      if (options.filename) downloadFilename(app.getPath('downloads'), options.filename)
      policy.assertDownloadAllowed({
        profileId,
        url: options.url,
        filename: options.filename,
        danger: options.filename ? downloadDanger(options.filename, '') : undefined,
      })
      // A unique contents instance correlates concurrent requests without matching URLs.
      const window = new BrowserWindow({
        show: false,
        webPreferences: { session, sandbox: true, contextIsolation: true, nodeIntegration: false },
      })
      return new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => {
          requests.delete(window.webContents)
          window.destroy()
          reject(new Error('Download did not start.'))
        }, 30_000)
        const close = () => {
          clearTimeout(timer)
          setImmediate(() => {
            if (!window.isDestroyed()) window.destroy()
          })
        }
        requests.set(window.webContents, { options, extension, resolve, reject, close })
        try {
          window.webContents.downloadURL(options.url, {
            headers: Object.fromEntries(
              (options.headers ?? []).map((header) => [header.name, header.value]),
            ),
          })
        } catch (error) {
          requests.delete(window.webContents)
          close()
          reject(error)
        }
      })
    },
    pause(id: number) {
      active(id).pause()
    },
    resume(id: number) {
      if (disposed) throw new Error('Browser profile closed.')
      const record = get(id)
      const existingLive = live.get(id)
      checkDownload(record, existingLive?.getURLChain() ?? resumeMetadata.get(id)?.urlChain)
      if (existingLive) {
        if (!existingLive.canResume()) throw new Error('Download cannot be resumed.')
        existingLive.resume()
        return
      }
      if (pendingResumes.has(id)) throw new Error('Download is already resuming.')
      const check = verifyDurableResume(record, resumeMetadata.get(id), {
        privateProfile,
        downloadsRoot: app.getPath('downloads'),
      })
      if (!check.ok) {
        if (check.invalidate) {
          const hadMeta = resumeMetadata.delete(id)
          if (record.canResume) {
            change(id, {
              ...record,
              exists: existsSync(record.filename),
              canResume: false,
            })
          }
          if (hadMeta || record.canResume) save()
        }
        throw new Error(check.reason)
      }
      const destKey = destinationKey(check.createOptions.path)
      if (isDestinationReserved(destKey)) {
        throw new Error('Another download is currently using this file path.')
      }
      if (typeof session.createInterruptedDownload !== 'function') {
        throw new Error('Resuming interrupted downloads is unavailable in this session.')
      }
      const downloadsRoot = app.getPath('downloads')
      const confined = check.metadata.confinedToDownloads || Boolean(record.byExtensionId)
      let activeMetadata = check.metadata
      if (check.source === 'preserved') {
        try {
          activeMetadata = restorePreservedPartialDownload(check.metadata, {
            downloadsRoot,
            confined,
          })
          resumeMetadata.set(id, activeMetadata)
          save()
        } catch (error) {
          const hadMeta = resumeMetadata.delete(id)
          if (record.canResume) {
            change(id, {
              ...record,
              exists: existsSync(record.filename),
              canResume: false,
            })
          }
          if (hadMeta || record.canResume) save()
          throw error
        }
      } else if (check.metadata.preservedPath) {
        cleanupPreservedPartialFile(check.metadata, { downloadsRoot, confined })
        activeMetadata = stripPreservedMetadata(check.metadata)
        resumeMetadata.set(id, activeMetadata)
        save()
      }
      const token = {}
      const pending: PendingResume = {
        id,
        token,
        path: activeMetadata.path,
        canonicalPath: activeMetadata.canonicalPath,
        destinationKey: destKey,
        urlChain: activeMetadata.urlChain,
        metadata: activeMetadata,
        previousError: record.error,
        previousEndTime: record.endTime,
        timer: setTimeout(() => {
          if (!pendingResumes.delete(id)) return
          pendingResumeDestinations.delete(token)
          abandonedResumes.push({
            path: activeMetadata.path,
            canonicalPath: activeMetadata.canonicalPath,
            urlChain: activeMetadata.urlChain,
            expiresAt: Date.now() + ABANDONED_RESUME_TTL_MS,
          })
          resumeMetadata.delete(id)
          const latest = records.get(id)
          if (latest && !disposed) {
            change(id, {
              ...latest,
              state: 'interrupted',
              error: 'NETWORK_FAILED',
              endTime: new Date().toISOString(),
              paused: false,
              canResume: false,
              exists: existsSync(latest.filename),
            })
            save()
          }
        }, resumeTimeoutMs),
      }
      pending.timer.unref?.()
      pendingResumeDestinations.set(token, destKey)
      pendingResumes.set(id, pending)
      try {
        session.createInterruptedDownload(check.createOptions)
      } catch (error) {
        clearTimeout(pending.timer)
        pendingResumes.delete(id)
        pendingResumeDestinations.delete(token)
        throw error
      }
      if (pending.syncError) throw pending.syncError
      // If Electron delivers will-download asynchronously, reflect resuming immediately.
      if (pendingResumes.has(id)) {
        const latest = records.get(id)
        if (latest) {
          change(id, {
            ...latest,
            state: 'in_progress',
            paused: false,
            canResume: false,
            error: undefined,
            endTime: undefined,
          })
        }
      }
    },
    cancel(id: number) {
      get(id)
      const pending = pendingResumes.get(id)
      if (pending) {
        clearTimeout(pending.timer)
        pendingResumes.delete(id)
        pendingResumeDestinations.delete(pending.token)
        abandonedResumes.push({
          path: pending.path,
          canonicalPath: pending.canonicalPath,
          urlChain: pending.urlChain,
          expiresAt: Date.now() + ABANDONED_RESUME_TTL_MS,
        })
        resumeMetadata.delete(id)
        const latest = records.get(id)
        if (latest) {
          change(id, {
            ...latest,
            state: 'interrupted',
            error: 'USER_CANCELED',
            endTime: new Date().toISOString(),
            paused: false,
            canResume: false,
            exists: existsSync(latest.filename),
          })
          save()
        }
        return
      }
      active(id).cancel()
    },
    erase(query: DownloadQuery) {
      const ids = search({ ...query, limit: query.limit ?? 0 })
        .filter((item) => !live.has(item.id) && !pendingResumes.has(item.id))
        .map((item) => item.id)
      for (const id of ids) {
        records.delete(id)
        fileIdentities.delete(id)
        scanIdentities.delete(id)
        resumeMetadata.delete(id)
        confinedIds.delete(id)
        lastProgressPersist.delete(id)
        emit('downloads.onErased', id)
      }
      persist()
      return ids
    },
    removeFile(id: number) {
      const item = get(id)
      if (item.state !== 'complete') throw new Error('Download is not complete.')
      const identity = fileIdentities.get(id)
      if (!identity || downloadIdentity(item.filename) !== identity)
        throw new Error(
          'The original downloaded file could not be verified. Remove its history entry instead.',
        )
      unlinkSync(item.filename)
      fileIdentities.delete(id)
      scanIdentities.delete(id)
      const { malwareScan: rawScan, ...rest } = item
      change(id, {
        ...rest,
        ...(rawScan && rawScan.status !== 'clean' ? { malwareScan: rawScan } : {}),
        danger: item.danger === 'safe' ? downloadDanger(item.filename, item.mime) : item.danger,
        exists: false,
      })
      persist()
    },
    show(id: number) {
      const item = get(id)
      if (existsSync(item.filename)) {
        shell.showItemInFolder(item.filename)
        return
      }
      if (!live.has(id) && !pendingResumes.has(id) && item.state === 'interrupted') {
        const check = verifyDurableResume(item, resumeMetadata.get(id), {
          privateProfile,
          downloadsRoot: app.getPath('downloads'),
        })
        if (check.ok && check.source === 'preserved' && check.metadata.preservedCanonicalPath) {
          shell.showItemInFolder(check.metadata.preservedCanonicalPath)
          return
        }
      }
      throw new Error('Downloaded file does not exist.')
    },
    malwareScanSettings() {
      return readSettings()
    },
    setMalwareScanSettings(patch: Partial<DownloadMalwareScanSettings>) {
      if (patch.enabled === false && policy.isDownloadMalwareScanRequired())
        throw new Error('Local scanning is required by browser policy.')
      let current: DownloadMalwareScanSettings
      try {
        current = readSettings()
      } catch {
        // Allow explicit user updates to recover from a damaged settings file.
        current = { enabled: false, scanner: 'auto', timeoutMs: 60_000 }
      }
      return writeDownloadMalwareScanSettings(settingsPath, { ...current, ...patch })
    },
    detectMalwareScanners() {
      return scanner.detect()
    },
    async scan(
      id: number,
      scanOptions: {
        force?: boolean
        scanner?: MalwareScannerPreference
        timeoutMs?: number
      } = {},
    ) {
      const settings = readSettings()
      return performScan(
        id,
        scanOptions.scanner ?? settings.scanner,
        scanOptions.timeoutMs ?? settings.timeoutMs,
        scanOptions.force ?? true,
      )
    },
    async open(id: number) {
      if (disposed) throw new Error('Browser profile closed.')
      const item = get(id)
      if (item.state !== 'complete') throw new Error('Download is not complete.')
      checkDownload(item)
      if (item.danger === 'content' || item.malwareScan?.status === 'infected') {
        throw new Error(
          item.malwareScan?.threat
            ? `Local malware scan detected a threat (${item.malwareScan.threat}). Show it in its folder to review or remove it.`
            : 'Local malware scan detected a threat in this file. Show it in its folder to review or remove it.',
        )
      }
      if (
        downloadDanger(item.filename, item.mime) === 'file' ||
        (item.danger !== 'unverified' && item.danger !== 'safe')
      ) {
        throw new Error('This file may run code. Show it in its folder to review it first.')
      }
      const identity = verifyOriginalFile(id, item)
      const settings = readSettings()
      const pendingScan = inFlightScans.get(id)
      if (settings.enabled || pendingScan) {
        const result = await (pendingScan?.promise ??
          performScan(id, settings.scanner, settings.timeoutMs, false))
        if (disposed) throw new Error('Browser profile closed.')
        if (result.status === 'infected') {
          throw new Error(
            result.threat
              ? `Local malware scan detected a threat (${result.threat}) using ${scannerDisplayName(result.scanner)}. Direct open was blocked.`
              : `${result.message} Direct open was blocked.`,
          )
        }
        if (result.status === 'unavailable') {
          throw new Error(
            `${result.message} Show the file in its folder instead, or turn off local malware checks.`,
          )
        }
        if (result.status === 'timeout') {
          throw new Error(`${result.message} Show the file in its folder or retry the scan.`)
        }
        if (result.status === 'error') {
          if (result.fileChanged) {
            throw new Error(
              'The original downloaded file changed during scanning and could not be verified. Show it in its folder instead.',
            )
          }
          throw new Error(`${result.message} Show the file in its folder instead.`)
        }
      }
      if (disposed) throw new Error('Browser profile closed.')
      const current = get(id)
      if (downloadIdentity(current.filename) !== identity) {
        invalidateCleanScan(id, current)
        throw new Error(
          'The original downloaded file could not be verified. Show it in its folder instead.',
        )
      }
      checkDownload(current)
      const error = await shell.openPath(current.filename)
      if (error) throw new Error(error)
    },
    async icon(id: number, size: 'small' | 'normal' | 'large' = 'small') {
      return (await app.getFileIcon(get(id).filename, { size })).toDataURL()
    },
    async showFolder() {
      const error = await shell.openPath(app.getPath('downloads'))
      if (error) throw new Error(error)
    },
    dispose() {
      disposed = true
      session.off('will-download', willDownload)
      for (const controller of activeScanControllers) controller.abort()
      activeScanControllers.clear()
      inFlightScans.clear()
      for (const pending of pendingResumes.values()) {
        clearTimeout(pending.timer)
        pendingResumeDestinations.delete(pending.token)
        const current = records.get(pending.id)
        if (current) {
          records.set(pending.id, {
            ...current,
            state: 'interrupted',
            error: pending.previousError,
            endTime: pending.previousEndTime,
            paused: false,
            canResume: verifyDurableResume(
              { ...current, state: 'interrupted', error: pending.previousError },
              resumeMetadata.get(pending.id),
              { privateProfile, downloadsRoot: app.getPath('downloads') },
            ).ok,
          })
        }
      }
      pendingResumes.clear()
      abandonedResumes.length = 0
      for (const request of requests.values()) {
        request.reject(new Error('Browser profile closed.'))
        request.close()
      }
      requests.clear()
      // A private profile closes with its last tab, and its downloads would run on with no way to
      // pause or cancel them. Cancel them, as Chromium does when the last incognito window
      // closes. Each done event still releases its destination.
      if (privateProfile) {
        for (const item of live.values())
          try {
            item.cancel()
          } catch (error) {
            console.error('Could not cancel a private browser download.', error)
          }
      } else {
        const downloadsRoot = app.getPath('downloads')
        for (const [id, item] of live) {
          const current = records.get(id)
          if (!current) continue
          const itemState = typeof item.getState === 'function' ? item.getState() : 'progressing'
          if (itemState === 'progressing' && !item.isPaused()) {
            try {
              item.pause()
            } catch {
              // Best-effort pause before snapshotting partial bytes on shutdown.
            }
          }
          const savePath = item.getSavePath()
          refreshLiveResumeMetadata(id, item)
          let meta = resumeMetadata.get(id)
          if (itemState === 'progressing' && meta) {
            meta = preservePartialDownloadOnDispose(meta, { downloadsRoot })
            resumeMetadata.set(id, meta)
          }
          records.set(id, {
            ...current,
            filename: savePath || current.filename,
            finalUrl: item.getURLChain().at(-1) ?? item.getURL(),
            danger: downloadDanger(savePath || item.getFilename(), current.mime),
            paused: item.isPaused(),
            bytesReceived: Math.max(item.getReceivedBytes(), meta?.offset ?? 0),
            totalBytes: item.getTotalBytes(),
          })
        }
      }
      save()
    },
  }
}

// One authoritative tracker per session, shared by native chrome and extension APIs.
const trackers = new Map<
  Electron.Session,
  {
    downloads: ReturnType<typeof createBrowserDownloads>
    listeners: Set<(event: string, value: unknown) => void>
  }
>()
export function browserDownloads(session: Electron.Session, profileId: string) {
  let tracker = trackers.get(session)
  if (!tracker) {
    const listeners = new Set<(event: string, value: unknown) => void>()
    const downloads = createBrowserDownloads(session, profileId, (event, value) => {
      for (const listener of listeners) listener(event, value)
    })
    tracker = { downloads, listeners }
    trackers.set(session, tracker)
  }
  const { downloads, listeners } = tracker
  return {
    ...downloads,
    subscribe(listener: (event: string, value: unknown) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
export function disposeBrowserDownloads(session: Electron.Session) {
  trackers.get(session)?.downloads.dispose()
  trackers.delete(session)
}
