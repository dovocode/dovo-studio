import {
  constants as fsConstants,
  copyFileSync,
  linkSync,
  lstatSync,
  realpathSync,
  renameSync,
  unlinkSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, isAbsolute, sep } from 'node:path'
import { Schema } from 'effect'

export const MAX_RESUME_URL_CHAIN = 20

export const downloadResumeMetadataSchema = Schema.Struct({
  path: Schema.String,
  canonicalPath: Schema.String,
  preservedPath: Schema.optional(Schema.String),
  preservedCanonicalPath: Schema.optional(Schema.String),
  preservedFileIdentity: Schema.optional(Schema.String),
  urlChain: Schema.Array(Schema.String),
  mimeType: Schema.String,
  offset: Schema.Number,
  length: Schema.Number,
  eTag: Schema.optional(Schema.String),
  lastModified: Schema.optional(Schema.String),
  startTime: Schema.Number,
  partialFileIdentity: Schema.String,
  confinedToDownloads: Schema.Boolean,
})
export type DownloadResumeMetadata = Schema.Schema.Type<typeof downloadResumeMetadataSchema>

export type DurableResumeCheck =
  | {
      ok: true
      source: 'primary' | 'preserved'
      metadata: DownloadResumeMetadata
      createOptions: Electron.CreateInterruptedDownloadOptions
    }
  | {
      ok: false
      reason: string
      invalidate: boolean
    }

type StatIdentityInput = {
  dev: bigint
  ino: bigint
  birthtimeNs: bigint
  mtimeNs: bigint
  size: bigint
}

export function formatFileIdentity(info: StatIdentityInput): string {
  return [info.dev, info.ino, info.birthtimeNs, info.mtimeNs, info.size].join(':')
}

export function downloadFileIdentity(filePath: string): string | undefined {
  if (!filePath) return undefined
  const info = lstatSync(filePath, { bigint: true, throwIfNoEntry: false })
  return info?.isFile() ? formatFileIdentity(info) : undefined
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) < 32) return true
  }
  return false
}

function cleanHeaderValue(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return undefined
  return trimmed
}

export function isResumableUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
  } catch {
    return false
  }
}

export function isResumableUrlChain(urlChain: readonly string[]): boolean {
  return (
    urlChain.length > 0 && urlChain.length <= MAX_RESUME_URL_CHAIN && urlChain.every(isResumableUrl)
  )
}

export function hasStrongResumeValidator(
  eTag: string | undefined,
  lastModified: string | undefined,
): boolean {
  const cleanETag = cleanHeaderValue(eTag)
  const cleanLastModified = cleanHeaderValue(lastModified)
  const hasStrongETag = Boolean(cleanETag && !/^W\//i.test(cleanETag))
  return hasStrongETag || Boolean(cleanLastModified)
}

export function isDirectoryWithinDownloadsRoot(
  canonicalDirPath: string,
  downloadsRoot: string,
): boolean {
  if (!downloadsRoot) return false
  try {
    const realRoot = realpathSync(downloadsRoot)
    const normalizedRoot = process.platform === 'linux' ? realRoot : realRoot.toLowerCase()
    const normalizedDir =
      process.platform === 'linux' ? canonicalDirPath : canonicalDirPath.toLowerCase()
    const prefix = normalizedRoot.endsWith(sep) ? normalizedRoot : normalizedRoot + sep
    return normalizedDir === normalizedRoot || normalizedDir.startsWith(prefix)
  } catch {
    return false
  }
}

export function isPathWithinDownloadsRoot(
  canonicalFilePath: string,
  downloadsRoot: string,
): boolean {
  if (!downloadsRoot) return false
  try {
    const realRoot = realpathSync(downloadsRoot)
    const normalizedRoot = process.platform === 'linux' ? realRoot : realRoot.toLowerCase()
    const normalizedFile =
      process.platform === 'linux' ? canonicalFilePath : canonicalFilePath.toLowerCase()
    const prefix = normalizedRoot.endsWith(sep) ? normalizedRoot : normalizedRoot + sep
    return normalizedFile !== normalizedRoot && normalizedFile.startsWith(prefix)
  } catch {
    return false
  }
}

type DownloadItemResumeSnapshotSource = Pick<
  Electron.DownloadItem,
  | 'getSavePath'
  | 'getURL'
  | 'getURLChain'
  | 'getMimeType'
  | 'getStartTime'
  | 'getReceivedBytes'
  | 'getTotalBytes'
> & {
  getETag?: () => string
  getLastModifiedTime?: () => string
}

export function captureResumeMetadata(
  item: DownloadItemResumeSnapshotSource,
  options: {
    confinedToDownloads: boolean
    downloadsRoot: string
  },
): DownloadResumeMetadata | undefined {
  const savePath = item.getSavePath()
  if (!savePath || !isAbsolute(savePath) || hasControlChars(savePath)) return undefined

  const rawChain = item.getURLChain()
  const urlChain = rawChain.length > 0 ? [...rawChain] : item.getURL() ? [item.getURL()] : []
  if (!isResumableUrlChain(urlChain)) return undefined

  const eTag = cleanHeaderValue(typeof item.getETag === 'function' ? item.getETag() : undefined)
  const lastModified = cleanHeaderValue(
    typeof item.getLastModifiedTime === 'function' ? item.getLastModifiedTime() : undefined,
  )
  if (!hasStrongResumeValidator(eTag, lastModified)) return undefined

  const receivedBytes = item.getReceivedBytes()
  const totalBytes = item.getTotalBytes()
  const startTime = item.getStartTime()
  if (
    !Number.isSafeInteger(receivedBytes) ||
    receivedBytes <= 0 ||
    !Number.isSafeInteger(totalBytes) ||
    totalBytes <= 0 ||
    !Number.isFinite(startTime) ||
    startTime < 0
  ) {
    return undefined
  }

  const info = lstatSync(savePath, { bigint: true, throwIfNoEntry: false })
  if (!info?.isFile()) return undefined
  const diskSize = Number(info.size)
  // Chromium's DownloadFile thread flushes chunks to disk before UpdateProgress updates
  // item.getReceivedBytes() on the UI thread, so diskSize can legitimately lead receivedBytes.
  if (!Number.isSafeInteger(diskSize) || diskSize <= 0 || diskSize >= totalBytes) {
    return undefined
  }

  let canonicalPath: string
  try {
    canonicalPath = realpathSync(savePath)
  } catch {
    return undefined
  }
  if (
    options.confinedToDownloads &&
    !isPathWithinDownloadsRoot(canonicalPath, options.downloadsRoot)
  ) {
    return undefined
  }

  const rawMime = item.getMimeType()
  const mimeType = typeof rawMime === 'string' && !/[\r\n\0]/.test(rawMime) ? rawMime : ''

  return {
    path: savePath,
    canonicalPath,
    urlChain,
    mimeType,
    offset: diskSize,
    length: totalBytes,
    ...(eTag ? { eTag } : {}),
    ...(lastModified ? { lastModified } : {}),
    startTime,
    partialFileIdentity: formatFileIdentity(info),
    confinedToDownloads: options.confinedToDownloads,
  }
}

type DurableResumeRecord = {
  state: 'in_progress' | 'complete' | 'interrupted'
  error?: string
  filename: string
  url: string
  incognito: boolean
  danger: string
  malwareScan?: { status: string }
  byExtensionId?: string
}

function buildCreateOptions(
  canonicalPath: string,
  metadata: DownloadResumeMetadata,
): Electron.CreateInterruptedDownloadOptions {
  const cleanETag = cleanHeaderValue(metadata.eTag)
  const cleanLastModified = cleanHeaderValue(metadata.lastModified)
  return {
    path: canonicalPath,
    urlChain: [...metadata.urlChain],
    offset: metadata.offset,
    length: metadata.length,
    ...(metadata.mimeType && !/[\r\n\0]/.test(metadata.mimeType)
      ? { mimeType: metadata.mimeType }
      : {}),
    ...(cleanETag ? { eTag: cleanETag } : {}),
    ...(cleanLastModified ? { lastModified: cleanLastModified } : {}),
    ...(metadata.startTime > 0 ? { startTime: metadata.startTime } : {}),
  }
}

function isHardlinkFallbackError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const code = Reflect.get(error, 'code')
  return (
    code === 'EXDEV' ||
    code === 'EPERM' ||
    code === 'EACCES' ||
    code === 'ENOTSUP' ||
    code === 'ENOSYS' ||
    code === 'EMLINK'
  )
}

/**
 * Chromium's DownloadManagerImpl::Shutdown cancels active IN_PROGRESS (including paused)
 * downloads and unlinks their savePath on clean exit. Preserve a sibling .crdownload entry in
 * the same verified directory so explicit resume can restore it after restart.
 */
export function preservePartialDownloadOnDispose(
  metadata: DownloadResumeMetadata,
  options: { downloadsRoot: string },
): DownloadResumeMetadata {
  const info = lstatSync(metadata.path, { bigint: true, throwIfNoEntry: false })
  if (
    !info?.isFile() ||
    Number(info.size) !== metadata.offset ||
    formatFileIdentity(info) !== metadata.partialFileIdentity
  ) {
    return metadata
  }
  let canonicalPath: string
  try {
    canonicalPath = realpathSync(metadata.path)
  } catch {
    return metadata
  }
  if (canonicalPath !== metadata.canonicalPath) return metadata
  if (
    metadata.confinedToDownloads &&
    !isPathWithinDownloadsRoot(canonicalPath, options.downloadsRoot)
  ) {
    return metadata
  }

  const candidates = [
    `${canonicalPath}.crdownload`,
    `${canonicalPath}.${randomUUID().slice(0, 8)}.crdownload`,
    `${canonicalPath}.${randomUUID().slice(0, 8)}.crdownload`,
    `${canonicalPath}.${randomUUID().slice(0, 8)}.crdownload`,
  ]
  for (const candidate of candidates) {
    try {
      linkSync(canonicalPath, candidate)
      const preservedCanonicalPath = realpathSync(candidate)
      if (
        dirname(preservedCanonicalPath) !== dirname(canonicalPath) ||
        (metadata.confinedToDownloads &&
          !isPathWithinDownloadsRoot(preservedCanonicalPath, options.downloadsRoot))
      ) {
        try {
          unlinkSync(candidate)
        } catch {
          // Best-effort cleanup if the directory changed concurrently.
        }
        return metadata
      }
      return {
        ...metadata,
        preservedPath: candidate,
        preservedCanonicalPath,
        preservedFileIdentity: metadata.partialFileIdentity,
      }
    } catch (error) {
      if (error && typeof error === 'object' && Reflect.get(error, 'code') === 'EEXIST') {
        continue
      }
      if (!isHardlinkFallbackError(error)) return metadata
      try {
        copyFileSync(canonicalPath, candidate, fsConstants.COPYFILE_EXCL)
        const copiedInfo = lstatSync(candidate, { bigint: true, throwIfNoEntry: false })
        const preservedCanonicalPath = realpathSync(candidate)
        if (
          !copiedInfo?.isFile() ||
          Number(copiedInfo.size) !== metadata.offset ||
          dirname(preservedCanonicalPath) !== dirname(canonicalPath) ||
          (metadata.confinedToDownloads &&
            !isPathWithinDownloadsRoot(preservedCanonicalPath, options.downloadsRoot))
        ) {
          try {
            unlinkSync(candidate)
          } catch {
            // Best-effort cleanup if the copied file does not match expectations.
          }
          return metadata
        }
        return {
          ...metadata,
          preservedPath: candidate,
          preservedCanonicalPath,
          preservedFileIdentity: formatFileIdentity(copiedInfo),
        }
      } catch (copyError) {
        if (
          copyError &&
          typeof copyError === 'object' &&
          Reflect.get(copyError, 'code') === 'EEXIST'
        ) {
          continue
        }
        return metadata
      }
    }
  }
  return metadata
}

export function stripPreservedMetadata(metadata: DownloadResumeMetadata): DownloadResumeMetadata {
  const {
    preservedPath: _preservedPath,
    preservedCanonicalPath: _preservedCanonicalPath,
    preservedFileIdentity: _preservedFileIdentity,
    ...rest
  } = metadata
  return rest
}

/**
 * Safely remove a verified preserved .crdownload file only when it still matches the recorded
 * regular-file identity and canonical path.
 */
export function cleanupPreservedPartialFile(
  metadata: DownloadResumeMetadata,
  options: { downloadsRoot: string; confined: boolean },
): void {
  const { preservedPath, preservedCanonicalPath, preservedFileIdentity } = metadata
  if (!preservedPath || !preservedCanonicalPath || !preservedFileIdentity) return
  if (
    !isAbsolute(preservedPath) ||
    hasControlChars(preservedPath) ||
    !isAbsolute(preservedCanonicalPath) ||
    hasControlChars(preservedCanonicalPath)
  ) {
    return
  }
  if (preservedCanonicalPath === metadata.canonicalPath) return
  const info = lstatSync(preservedPath, { bigint: true, throwIfNoEntry: false })
  if (
    !info?.isFile() ||
    Number(info.size) !== metadata.offset ||
    formatFileIdentity(info) !== preservedFileIdentity
  ) {
    return
  }
  let actualCanonical: string
  try {
    actualCanonical = realpathSync(preservedPath)
  } catch {
    return
  }
  if (actualCanonical !== preservedCanonicalPath) return
  if (options.confined && !isPathWithinDownloadsRoot(actualCanonical, options.downloadsRoot)) {
    return
  }
  try {
    unlinkSync(actualCanonical)
  } catch {
    // Best-effort cleanup of redundant preserved partial file.
  }
}

/**
 * Atomically restore a verified shutdown-preserved .crdownload file back to its savePath right
 * before calling Electron's createInterruptedDownload, without ever overwriting an existing file.
 */
export function restorePreservedPartialDownload(
  metadata: DownloadResumeMetadata,
  options: { downloadsRoot: string; confined: boolean },
): DownloadResumeMetadata {
  const { preservedPath, preservedCanonicalPath, preservedFileIdentity } = metadata
  if (!preservedPath || !preservedCanonicalPath || !preservedFileIdentity) {
    throw new Error('The partial downloaded file is missing. Retry to download it again.')
  }
  let parentReal: string
  try {
    parentReal = realpathSync(dirname(metadata.path))
  } catch {
    throw new Error('The partial download destination could not be verified.')
  }
  if (parentReal !== dirname(metadata.canonicalPath)) {
    throw new Error(
      'The partial download destination changed on disk and cannot be safely resumed.',
    )
  }
  if (options.confined && !isDirectoryWithinDownloadsRoot(parentReal, options.downloadsRoot)) {
    throw new Error('The partial download escapes the Downloads folder and cannot be resumed.')
  }
  const preservedInfo = lstatSync(preservedPath, { bigint: true, throwIfNoEntry: false })
  if (
    !preservedInfo?.isFile() ||
    Number(preservedInfo.size) !== metadata.offset ||
    formatFileIdentity(preservedInfo) !== preservedFileIdentity
  ) {
    throw new Error(
      'The partial downloaded file changed on disk and cannot be safely resumed. Retry to download it again.',
    )
  }
  let actualPreservedCanonical: string
  try {
    actualPreservedCanonical = realpathSync(preservedPath)
  } catch {
    throw new Error('The partial download destination could not be verified.')
  }
  if (
    actualPreservedCanonical !== preservedCanonicalPath ||
    dirname(actualPreservedCanonical) !== parentReal
  ) {
    throw new Error(
      'The partial download destination changed on disk and cannot be safely resumed.',
    )
  }
  if (
    options.confined &&
    !isPathWithinDownloadsRoot(actualPreservedCanonical, options.downloadsRoot)
  ) {
    throw new Error('The partial download escapes the Downloads folder and cannot be resumed.')
  }

  let linked = false
  try {
    linkSync(actualPreservedCanonical, metadata.canonicalPath)
    linked = true
  } catch (error) {
    if (error && typeof error === 'object' && Reflect.get(error, 'code') === 'EEXIST') {
      throw new Error(
        'Another file already exists at the download destination. Retry to download it again.',
      )
    }
    if (!isHardlinkFallbackError(error)) {
      throw new Error('The partial downloaded file could not be restored for resume.', {
        cause: error,
      })
    }
    if (lstatSync(metadata.canonicalPath, { throwIfNoEntry: false })) {
      throw new Error(
        'Another file already exists at the download destination. Retry to download it again.',
      )
    }
    renameSync(actualPreservedCanonical, metadata.canonicalPath)
  }

  const restoredInfo = lstatSync(metadata.canonicalPath, { bigint: true, throwIfNoEntry: false })
  if (
    !restoredInfo?.isFile() ||
    Number(restoredInfo.size) !== metadata.offset ||
    formatFileIdentity(restoredInfo) !== preservedFileIdentity
  ) {
    throw new Error(
      'The partial downloaded file changed on disk and cannot be safely resumed. Retry to download it again.',
    )
  }
  if (realpathSync(metadata.canonicalPath) !== metadata.canonicalPath) {
    throw new Error(
      'The partial download destination changed on disk and cannot be safely resumed.',
    )
  }
  if (linked) {
    try {
      unlinkSync(actualPreservedCanonical)
    } catch {
      // Best-effort cleanup of the preserved hardlink after restoring savePath.
    }
  }
  return {
    ...stripPreservedMetadata(metadata),
    partialFileIdentity: preservedFileIdentity,
  }
}

export function verifyDurableResume(
  record: DurableResumeRecord,
  metadata: DownloadResumeMetadata | undefined,
  options: {
    privateProfile: boolean
    downloadsRoot: string
  },
): DurableResumeCheck {
  if (options.privateProfile || record.incognito) {
    return {
      ok: false,
      reason: 'Private profile downloads cannot be resumed after restart.',
      invalidate: true,
    }
  }
  if (record.state !== 'interrupted') {
    return {
      ok: false,
      reason: 'Download is no longer active.',
      invalidate: false,
    }
  }
  if (record.error === 'USER_CANCELED') {
    return {
      ok: false,
      reason: 'Canceled downloads cannot be resumed.',
      invalidate: true,
    }
  }
  if (record.danger === 'content' || record.malwareScan?.status === 'infected') {
    return {
      ok: false,
      reason: 'Blocked downloads cannot be resumed.',
      invalidate: true,
    }
  }
  if (!metadata) {
    return {
      ok: false,
      reason: 'Download cannot be resumed.',
      invalidate: false,
    }
  }
  if (
    !record.filename ||
    !metadata.path ||
    metadata.path !== record.filename ||
    !isAbsolute(metadata.path) ||
    hasControlChars(metadata.path) ||
    !isAbsolute(metadata.canonicalPath) ||
    hasControlChars(metadata.canonicalPath)
  ) {
    return {
      ok: false,
      reason: 'The saved download destination could not be verified.',
      invalidate: true,
    }
  }
  if (!isResumableUrlChain(metadata.urlChain) || !metadata.urlChain.includes(record.url)) {
    return {
      ok: false,
      reason: 'The download URL is not eligible for resume.',
      invalidate: true,
    }
  }
  if (!hasStrongResumeValidator(metadata.eTag, metadata.lastModified)) {
    return {
      ok: false,
      reason: 'The server did not provide resumable validators for this download.',
      invalidate: true,
    }
  }
  if (
    !Number.isSafeInteger(metadata.offset) ||
    metadata.offset <= 0 ||
    !Number.isSafeInteger(metadata.length) ||
    metadata.length <= metadata.offset ||
    !Number.isFinite(metadata.startTime) ||
    metadata.startTime < 0
  ) {
    return {
      ok: false,
      reason: 'Saved download progress is invalid and cannot be resumed.',
      invalidate: true,
    }
  }

  const mustConfine = metadata.confinedToDownloads || Boolean(record.byExtensionId)
  const info = lstatSync(metadata.path, { bigint: true, throwIfNoEntry: false })
  if (info) {
    if (!info.isFile()) {
      return {
        ok: false,
        reason: 'The partial downloaded file is not a regular file and cannot be resumed.',
        invalidate: true,
      }
    }
    if (
      Number(info.size) !== metadata.offset ||
      formatFileIdentity(info) !== metadata.partialFileIdentity
    ) {
      return {
        ok: false,
        reason:
          'The partial downloaded file changed on disk and cannot be safely resumed. Retry to download it again.',
        invalidate: true,
      }
    }

    let canonicalPath: string
    try {
      canonicalPath = realpathSync(metadata.path)
    } catch {
      return {
        ok: false,
        reason: 'The partial download destination could not be verified.',
        invalidate: true,
      }
    }
    if (canonicalPath !== metadata.canonicalPath) {
      return {
        ok: false,
        reason: 'The partial download destination changed on disk and cannot be safely resumed.',
        invalidate: true,
      }
    }
    if (mustConfine && !isPathWithinDownloadsRoot(canonicalPath, options.downloadsRoot)) {
      return {
        ok: false,
        reason: 'The partial download escapes the Downloads folder and cannot be resumed.',
        invalidate: true,
      }
    }
    return {
      ok: true,
      source: 'primary',
      metadata,
      createOptions: buildCreateOptions(canonicalPath, metadata),
    }
  }

  if (
    metadata.preservedPath &&
    metadata.preservedCanonicalPath &&
    metadata.preservedFileIdentity &&
    isAbsolute(metadata.preservedPath) &&
    !hasControlChars(metadata.preservedPath) &&
    isAbsolute(metadata.preservedCanonicalPath) &&
    !hasControlChars(metadata.preservedCanonicalPath)
  ) {
    let parentReal: string
    try {
      parentReal = realpathSync(dirname(metadata.path))
    } catch {
      return {
        ok: false,
        reason: 'The partial download destination could not be verified.',
        invalidate: true,
      }
    }
    if (parentReal !== dirname(metadata.canonicalPath)) {
      return {
        ok: false,
        reason: 'The partial download destination changed on disk and cannot be safely resumed.',
        invalidate: true,
      }
    }
    if (mustConfine && !isDirectoryWithinDownloadsRoot(parentReal, options.downloadsRoot)) {
      return {
        ok: false,
        reason: 'The partial download escapes the Downloads folder and cannot be resumed.',
        invalidate: true,
      }
    }

    const preservedInfo = lstatSync(metadata.preservedPath, {
      bigint: true,
      throwIfNoEntry: false,
    })
    if (!preservedInfo) {
      return {
        ok: false,
        reason: 'The partial downloaded file is missing. Retry to download it again.',
        invalidate: true,
      }
    }
    if (!preservedInfo.isFile()) {
      return {
        ok: false,
        reason: 'The partial downloaded file is not a regular file and cannot be resumed.',
        invalidate: true,
      }
    }
    if (
      Number(preservedInfo.size) !== metadata.offset ||
      formatFileIdentity(preservedInfo) !== metadata.preservedFileIdentity
    ) {
      return {
        ok: false,
        reason:
          'The partial downloaded file changed on disk and cannot be safely resumed. Retry to download it again.',
        invalidate: true,
      }
    }
    let preservedCanonical: string
    try {
      preservedCanonical = realpathSync(metadata.preservedPath)
    } catch {
      return {
        ok: false,
        reason: 'The partial download destination could not be verified.',
        invalidate: true,
      }
    }
    if (
      preservedCanonical !== metadata.preservedCanonicalPath ||
      dirname(preservedCanonical) !== parentReal
    ) {
      return {
        ok: false,
        reason: 'The partial download destination changed on disk and cannot be safely resumed.',
        invalidate: true,
      }
    }
    if (mustConfine && !isPathWithinDownloadsRoot(preservedCanonical, options.downloadsRoot)) {
      return {
        ok: false,
        reason: 'The partial download escapes the Downloads folder and cannot be resumed.',
        invalidate: true,
      }
    }
    return {
      ok: true,
      source: 'preserved',
      metadata,
      createOptions: buildCreateOptions(metadata.canonicalPath, metadata),
    }
  }

  return {
    ok: false,
    reason: 'The partial downloaded file is missing. Retry to download it again.',
    invalidate: true,
  }
}

export function matchesInterruptedDownloadItem(
  item: Pick<Electron.DownloadItem, 'getSavePath' | 'getURL' | 'getURLChain'> & {
    getState?: () => string
  },
  pending: {
    path: string
    canonicalPath: string
    urlChain: readonly string[]
  },
  normalizeDestinationKey: (filePath: string) => string,
): boolean {
  if (typeof item.getState === 'function') {
    const state = item.getState()
    if (state && state !== 'interrupted') return false
  }
  const itemPath = item.getSavePath()
  if (itemPath) {
    const itemKey = normalizeDestinationKey(itemPath)
    if (
      itemKey !== normalizeDestinationKey(pending.canonicalPath) &&
      itemKey !== normalizeDestinationKey(pending.path)
    ) {
      return false
    }
  }
  const chain = item.getURLChain()
  if (chain.length > 0) {
    return (
      chain.length === pending.urlChain.length &&
      chain.every((url, index) => url === pending.urlChain[index])
    )
  }
  const url = item.getURL()
  return url === pending.urlChain.at(-1) || url === pending.urlChain[0]
}
