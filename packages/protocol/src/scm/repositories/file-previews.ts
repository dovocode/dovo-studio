import { createTwoFilesPatch, diffLines, FILE_HEADERS_ONLY } from 'diff'
import { Schema } from 'effect'
import { mutableStruct } from '../../shared/schema.js'
import type { ChangedFile, Task, TaskTurn } from '../../workspace.js'

/** Files up to this per-side size load syntax-highlighted diffs automatically on open. */
export const AUTO_HIGHLIGHT_DIFF_LIMIT = 2 * 1024 * 1024

/** Expanded text is loaded only on request, never embedded in workspace snapshots. */
export const FULL_FILE_DIFF_LIMIT = 8 * 1024 * 1024

/** Automatic Changes opens at this file count without needing inline line counts. */
export const automaticChangesFileCount = 3

export const stagingFilePreviewQuerySchema = mutableStruct({
  path: Schema.String.pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.check(Schema.isMaxLength(4096)),
  ),
  comparison: Schema.Literals(['staged', 'unstaged']),
  full: Schema.optional(Schema.Boolean),
  patchOnly: Schema.optional(Schema.Boolean),
})

const savedFileSchema = mutableStruct({
  hash: Schema.String,
  size: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  mode: Schema.String,
})
export const filePreviewMetadataSchema = mutableStruct({
  kind: Schema.Literals(['image', 'binary', 'large', 'deferred', 'symlink', 'submodule']),
  before: Schema.optional(savedFileSchema),
  after: Schema.optional(savedFileSchema),
  savedCheckpoint: Schema.optional(
    mutableStruct({
      fingerprint: Schema.String,
      additions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      deletions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      whitespaceOnly: Schema.Boolean,
    }),
  ),
})
const previewSideSchema = mutableStruct({
  kind: Schema.Literals(['text', 'image', 'binary', 'submodule']),
  size: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  text: Schema.optional(Schema.String),
  image: Schema.optional(Schema.String),
  truncated: Schema.Boolean,
  notice: Schema.optional(Schema.String),
})
export const filePreviewSchema = mutableStruct({
  before: Schema.optional(previewSideSchema),
  after: Schema.optional(previewSideSchema),
  patch: Schema.optional(Schema.String),
})
export type FilePreview = Schema.Schema.Type<typeof filePreviewSchema>
export type FilePreviewMetadata = Schema.Schema.Type<typeof filePreviewMetadataSchema>

export function savedCheckpointTextPreview({
  before,
  after,
}: Pick<ChangedFile, 'before' | 'after'>): FilePreview {
  const encoder = new TextEncoder()
  const side = (text: string) => ({
    kind: 'text' as const,
    size: encoder.encode(text).byteLength,
    text,
    truncated: false,
  })
  return { before: side(before), after: side(after) }
}

export function whitespaceOnlyTextChange(before: string, after: string) {
  return before !== after && before.replace(/\s/g, '') === after.replace(/\s/g, '')
}

/** Older checkpoints listed preview-limited paths separately. Keep them selectable too. */
export function checkpointFiles(
  checkpoint: Pick<NonNullable<TaskTurn['checkpoint']>, 'files' | 'omitted'>,
): ChangedFile[] {
  const paths = new Set(checkpoint.files.map((file) => file.path))
  return [
    ...checkpoint.files,
    ...checkpoint.omitted
      .filter((path) => !paths.has(path))
      .map((path): ChangedFile => ({
        path,
        before: '',
        after: '',
        viewed: false,
        preview: { kind: 'deferred' },
      })),
  ]
}
export function filePreviewMaxSideSize(
  preview?: Pick<FilePreviewMetadata, 'before' | 'after'> | Pick<FilePreview, 'before' | 'after'>,
) {
  return Math.max(preview?.before?.size ?? 0, preview?.after?.size ?? 0)
}

export function canAutoHighlightPreview(
  metadata?: Pick<FilePreviewMetadata, 'kind' | 'before' | 'after'>,
) {
  if (!metadata) return false
  if (metadata.kind === 'image' || metadata.kind === 'binary' || metadata.kind === 'submodule')
    return false
  return filePreviewMaxSideSize(metadata) <= AUTO_HIGHLIGHT_DIFF_LIMIT
}

export function filePreviewLabel(file: ChangedFile | undefined) {
  switch (file?.preview?.kind) {
    case 'image':
      return 'Image preview'
    case 'binary':
      return 'Binary file'
    case 'large':
      return canAutoHighlightPreview(file.preview)
        ? 'Diff loads when opened'
        : 'Large file · compact preview'
    case 'deferred':
      return 'Preview loads when opened'
    case 'symlink':
      return 'Symbolic link'
    case 'submodule':
      return 'Submodule'
    default:
      return ''
  }
}
export function fileSizeLabel(size: number) {
  return size < 1024
    ? `${size} B`
    : size < 1024 * 1024
      ? `${(size / 1024).toFixed(1)} KB`
      : `${(size / (1024 * 1024)).toFixed(1)} MB`
}

/** Counts all repositories without flattening or copying their file bodies. */
export function checkpointFileCount(checkpoint: TaskTurn['checkpoint']) {
  if (!checkpoint) return 0
  return (
    checkpoint.files.length +
    checkpoint.omitted.length +
    (checkpoint.linked?.reduce((sum, item) => sum + item.files.length + item.omitted.length, 0) ??
      0)
  )
}

export function hasUndoBackup(checkpoint: TaskTurn['checkpoint']) {
  return (
    !!checkpoint &&
    !checkpoint.undoBackupReviewed &&
    !!(
      checkpoint.restorePending ||
      checkpoint.undone ||
      checkpoint.linked?.some((link) => link.undone)
    )
  )
}

export function undoBackupTurn(turns: readonly TaskTurn[]) {
  return (
    turns.find((turn) => turn.checkpoint?.restorePending) ??
    turns.find((turn) => hasUndoBackup(turn.checkpoint))
  )
}

export function taskUndoBackupId(task: Pick<Task, 'turns' | 'historyTotals'>) {
  return (
    task.historyTotals?.pendingUndoTurnId ??
    undoBackupTurn(task.turns ?? [])?.id ??
    task.historyTotals?.undoBackupTurnId
  )
}

export const sharedCheckoutCheckpointNotice =
  'This diff can include changes from other threads. Automatic restore is unavailable.'

export function checkpointRestoreNotice(turns: readonly TaskTurn[], turnId: string) {
  const index = turns.findIndex((turn) => turn.id === turnId)
  if (index < 0) return undefined
  if (turns[index]?.checkpoint?.sharedCheckout) return sharedCheckoutCheckpointNotice
  if (turns.slice(index + 1).some((turn) => turn.checkpoint?.sharedCheckout))
    return 'Restoring this turn could overwrite changes from other threads.'
}

function countTextLines(text: string): number {
  if (!text.length) return 0
  let lines = 1
  const end = text.length - 1
  for (let i = 0; i < end; i++) {
    if (text.charCodeAt(i) === 10) lines++
  }
  return lines
}

function trimSharedLineEdges(before: string, after: string, contextLines: number) {
  const minLen = Math.min(before.length, after.length)
  let firstDiff = 0
  while (firstDiff < minLen && before.charCodeAt(firstDiff) === after.charCodeAt(firstDiff)) {
    firstDiff++
  }
  const prefixEnd = firstDiff > 0 ? before.lastIndexOf('\n', firstDiff - 1) + 1 : 0
  let sliceStart = prefixEnd
  let keptPrefix = 0
  while (sliceStart > 0 && keptPrefix < contextLines) {
    const prevNl = before.lastIndexOf('\n', sliceStart - 2)
    sliceStart = prevNl >= 0 ? prevNl + 1 : 0
    keptPrefix++
  }
  let lineOffset = 0
  if (sliceStart > 0) {
    for (let idx = 0; idx < sliceStart; idx++) {
      if (before.charCodeAt(idx) === 10) lineOffset++
    }
  }
  let beforeEnd = before.length
  let afterEnd = after.length
  while (
    beforeEnd > prefixEnd &&
    afterEnd > prefixEnd &&
    before.charCodeAt(beforeEnd - 1) === after.charCodeAt(afterEnd - 1)
  ) {
    beforeEnd--
    afterEnd--
  }
  let suffixStartBefore = before.length
  let suffixStartAfter = after.length
  if (beforeEnd < before.length) {
    const startsOnLineBoundary =
      (beforeEnd === prefixEnd || before.charCodeAt(beforeEnd - 1) === 10) &&
      (afterEnd === prefixEnd || after.charCodeAt(afterEnd - 1) === 10)
    if (startsOnLineBoundary) {
      suffixStartBefore = beforeEnd
      suffixStartAfter = afterEnd
    } else {
      const nextNl = before.indexOf('\n', beforeEnd)
      if (nextNl >= 0) {
        const advance = nextNl + 1 - beforeEnd
        suffixStartBefore = beforeEnd + advance
        suffixStartAfter = afterEnd + advance
      }
    }
  }
  let sliceEndBefore = before.length
  let sliceEndAfter = after.length
  if (suffixStartBefore < before.length) {
    if (contextLines === 0) {
      sliceEndBefore = suffixStartBefore
      sliceEndAfter = suffixStartAfter
    } else {
      let cursor = suffixStartBefore
      let keptSuffix = 0
      while (cursor < before.length && keptSuffix < contextLines) {
        const nl = before.indexOf('\n', cursor)
        if (nl < 0) {
          cursor = before.length
          break
        }
        cursor = nl + 1
        keptSuffix++
      }
      if (keptSuffix === contextLines && cursor < before.length) {
        const delta = cursor - suffixStartBefore
        sliceEndBefore = suffixStartBefore + delta
        sliceEndAfter = suffixStartAfter + delta
      }
    }
  }
  return {
    before:
      sliceStart === 0 && sliceEndBefore === before.length
        ? before
        : before.slice(sliceStart, sliceEndBefore),
    after:
      sliceStart === 0 && sliceEndAfter === after.length
        ? after
        : after.slice(sliceStart, sliceEndAfter),
    lineOffset,
  }
}

/** Fast added/deleted line counts without building full diff/hunk AST structures. */
export function countLineChanges(
  before: string,
  after: string,
): {
  additions: number
  deletions: number
} {
  if (before === after) return { additions: 0, deletions: 0 }
  if (!before.length) return { additions: countTextLines(after), deletions: 0 }
  if (!after.length) return { additions: 0, deletions: countTextLines(before) }
  const trimmed =
    before.length + after.length > 16384
      ? trimSharedLineEdges(before, after, 0)
      : { before, after, lineOffset: 0 }
  if (!trimmed.before.length) return { additions: countTextLines(trimmed.after), deletions: 0 }
  if (!trimmed.after.length) return { additions: 0, deletions: countTextLines(trimmed.before) }
  let additions = 0
  let deletions = 0
  for (const change of diffLines(trimmed.before, trimmed.after)) {
    if (change.added) additions += change.count
    else if (change.removed) deletions += change.count
  }
  return { additions, deletions }
}

/** Generate a unified patch while skipping unchanged leading and trailing lines. */
export function createTrimmedUnifiedPatch(
  path: string,
  before: string,
  after: string,
  options?: { context?: number; timeout?: number },
): string {
  const context = options?.context ?? 4
  if (before === after) {
    return createTwoFilesPatch(path, path, '', '', undefined, undefined, {
      context,
      headerOptions: FILE_HEADERS_ONLY,
    })
  }
  const trimmed =
    before.length + after.length > 4096
      ? trimSharedLineEdges(before, after, context)
      : { before, after, lineOffset: 0 }
  const patch = createTwoFilesPatch(
    path,
    path,
    trimmed.before,
    trimmed.after,
    undefined,
    undefined,
    {
      context,
      headerOptions: FILE_HEADERS_ONLY,
      ...(options?.timeout !== undefined ? { timeout: options.timeout } : {}),
    },
  )
  if (trimmed.lineOffset === 0) return patch
  return patch.replace(
    /^@@ -(\d+)(,\d+)? \+(\d+)(,\d+)? @@/gm,
    (
      _match,
      oldStart: string,
      oldCount: string | undefined,
      newStart: string,
      newCount: string | undefined,
    ) =>
      `@@ -${Number(oldStart) + trimmed.lineOffset}${oldCount ?? ''} +${Number(newStart) + trimmed.lineOffset}${newCount ?? ''} @@`,
  )
}

export interface MemoryFilePreviewCache {
  get(key: string): FilePreview | undefined
  set(key: string, preview: FilePreview): void
  clear(): void
}

function estimateClientPreviewBytes(preview: FilePreview): number {
  return (
    (preview.before?.text?.length ?? 0) +
    (preview.before?.image?.length ?? 0) +
    (preview.after?.text?.length ?? 0) +
    (preview.after?.image?.length ?? 0) +
    (preview.patch?.length ?? 0) +
    256
  )
}

export function canCacheFilePreview(preview: FilePreview, full: boolean): boolean {
  if (full && (preview.before?.truncated || preview.after?.truncated)) return false
  return true
}

/** Bounded in-memory LRU cache for immutable/revision-keyed file previews on clients. */
export function createMemoryFilePreviewCache(
  maxEntries = 48,
  maxBytes = 8 * 1024 * 1024,
  maxEntryBytes = 2 * 1024 * 1024,
): MemoryFilePreviewCache {
  const entries = new Map<string, { preview: FilePreview; bytes: number }>()
  let totalBytes = 0
  return {
    get(key: string) {
      const hit = entries.get(key)
      if (!hit) return undefined
      entries.delete(key)
      entries.set(key, hit)
      return hit.preview
    },
    set(key: string, preview: FilePreview) {
      const bytes = estimateClientPreviewBytes(preview)
      if (bytes > maxEntryBytes) return
      const existing = entries.get(key)
      if (existing) {
        totalBytes -= existing.bytes
        entries.delete(key)
      }
      entries.set(key, { preview, bytes })
      totalBytes += bytes
      while (entries.size > maxEntries || totalBytes > maxBytes) {
        const oldest = entries.entries().next().value
        if (!oldest) break
        entries.delete(oldest[0])
        totalBytes -= oldest[1].bytes
      }
    },
    clear() {
      entries.clear()
      totalBytes = 0
    },
  }
}
