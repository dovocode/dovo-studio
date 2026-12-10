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
