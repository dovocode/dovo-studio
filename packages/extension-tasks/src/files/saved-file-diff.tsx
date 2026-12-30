import { useEffect, useMemo, type ReactNode } from 'react'
import {
  DEFAULT_VIRTUAL_FILE_METRICS,
  getFiletypeFromFileName,
  parseDiffFromFile,
  parsePatchFiles,
  type FileDiffContentsLoader,
  type FileDiffMetadata,
} from '@pierre/diffs'
import {
  File as PierreFile,
  FileDiff,
  Virtualizer,
  type FileDiffOptions,
} from '@pierre/diffs/react'
import { useApplicationState } from '@dovo/studio-core/state'
import { fileSizeLabel, type ChangedFile } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'
import { preloadStudioHighlighter, useDiffOptions } from '@dovo/studio-ui/code-themes'
import { DiffAmounts } from './presentation'
import { parseSavedFileDiff } from './saved-file-diff-job'

// Match .studio-code so virtualized unrendered rows match measured row heights.
const diffMetrics = { ...DEFAULT_VIRTUAL_FILE_METRICS, lineHeight: 22 }
const VIRTUALIZE_DIFF_LINES = 1000
const VIRTUALIZE_DIFF_CHARS = 64 * 1024
const WORKER_DIFF_CHARS = 24 * 1024
const INLINE_PARSE_DIFF_CHARS = 16 * 1024
const preloadedHighlighterLangs = new Set<string>()

function fastFingerprint(text: string): string {
  let hash = 2166136261
  const step = text.length > 8192 ? Math.floor(text.length / 2048) : 1
  for (let i = 0; i < text.length; i += step) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `${text.length}:${(hash >>> 0).toString(36)}`
}

function sizeSummary(beforeSize?: number, afterSize?: number): string {
  const max = Math.max(beforeSize ?? 0, afterSize ?? 0)
  if (max <= 64 * 1024) return ''
  if (beforeSize !== undefined && afterSize !== undefined) {
    return `${fileSizeLabel(beforeSize)} → ${fileSizeLabel(afterSize)}`
  }
  return fileSizeLabel(afterSize ?? beforeSize ?? 0)
}

export function HighlightedCodeExcerpt({
  path,
  contents,
  label,
}: {
  path: string
  contents: string
  label: string
}) {
  const diffs = useDiffOptions()
  const language = getFiletypeFromFileName(path)
  const [ready, setReady] = useApplicationState(() => preloadedHighlighterLangs.has(language))
  const [error, setError] = useApplicationState('')
  const file = useMemo(
    () => ({
      name: path,
      contents: contents || '(empty file)',
      cacheKey: `excerpt:${path}:${fastFingerprint(contents)}`,
    }),
    [path, contents],
  )
  const options = useMemo(
    () => ({
      ...diffs.options,
      overflow: 'scroll' as const,
      disableFileHeader: true,
    }),
    [diffs.options],
  )
  useEffect(() => {
    let active = true
    if (!preloadedHighlighterLangs.has(language)) setReady(false)
    setError('')
    void preloadStudioHighlighter(language)
      .then(() => {
        preloadedHighlighterLangs.add(language)
        if (active) setReady(true)
      })
      .catch((cause: unknown) => {
        if (active) setError(String(cause))
      })
    return () => {
      active = false
    }
  }, [language])
  if (error || !ready) {
    return (
      <pre
        aria-label={label}
        className="max-h-96 overflow-auto whitespace-pre p-3 font-mono text-xs leading-[1.45]"
      >
        {contents || '(empty file)'}
      </pre>
    )
  }
  return (
    <div aria-label={label} className="studio-code max-h-96 min-w-0 overflow-auto">
      <PierreFile file={file} options={options} />
    </div>
  )
}

export function CheckpointDiff({
  file,
  patch,
  beforeSize,
  afterSize,
  loadFullFiles,
  headerActions,
  split: ownerSplit,
}: {
  file: ChangedFile
  /** Precomputed unified patch (fast path — avoids shipping and diffing multi-MB files). */
  patch?: string
  beforeSize?: number
  afterSize?: number
  /** Lazily loads complete before/after text when a user expands collapsed hunks. */
  loadFullFiles?: () => Promise<{ before: string; after: string }>
  headerActions?: ReactNode
  /** A surrounding view that has its own Split option controls the layout. */
  split?: boolean
}) {
  const language = getFiletypeFromFileName(file.path)
  const [ready, setReady] = useApplicationState(() => preloadedHighlighterLangs.has(language))
  const [error, setError] = useApplicationState('')
  const [attempt, setAttempt] = useApplicationState(0)
  const diffs = useDiffOptions()
  const [ownSplit, setOwnSplit] = useApplicationState(diffs.defaultSplit)
  const split = ownerSplit ?? ownSplit
  const [overflow, setOverflow] = useApplicationState(diffs.options.overflow)
  const [parsed, setParsed] = useApplicationState<{
    path: string
    before: string
    after: string
    diff: FileDiffMetadata | null
    error: boolean
  } | null>(null)

  const patchMode = patch !== undefined
  const patchResult = useMemo<{ diff: FileDiffMetadata | null; error: string } | null>(() => {
    if (!patchMode) return null
    if (!patch.trim()) return { diff: null, error: '' }
    try {
      const parsedFile = parsePatchFiles(patch, { throwOnError: true })[0]?.files[0]
      if (!parsedFile) return { diff: null, error: '' }
      const prevName = parsedFile.type === 'new' ? undefined : file.path
      return {
        diff: {
          ...parsedFile,
          name: file.path,
          prevName,
          cacheKey: `checkpoint-patch:${file.path}:${beforeSize ?? 0}:${afterSize ?? 0}:${fastFingerprint(patch)}`,
        },
        error: '',
      }
    } catch (cause) {
      return { diff: null, error: cause instanceof Error ? cause.message : String(cause) }
    }
  }, [patchMode, patch, file.path, beforeSize, afterSize])

  const inlineParseEligible =
    !patchMode &&
    file.before !== file.after &&
    file.before.length + file.after.length <= INLINE_PARSE_DIFF_CHARS
  const inlineFullDiff = useMemo<FileDiffMetadata | null>(() => {
    if (!inlineParseEligible) return null
    try {
      const parsedInline = parseDiffFromFile(
        { name: file.path, contents: file.before },
        { name: file.path, contents: file.after },
      )
      return {
        ...parsedInline,
        cacheKey: `checkpoint-full:${file.path}:${fastFingerprint(file.before)}:${fastFingerprint(file.after)}`,
      }
    } catch {
      return null
    }
  }, [inlineParseEligible, file.path, file.before, file.after])

  const current =
    !patchMode &&
    !inlineParseEligible &&
    parsed?.path === file.path &&
    parsed.before === file.before &&
    parsed.after === file.after
      ? parsed
      : null

  const fullDiff = useMemo<FileDiffMetadata | null>(() => {
    if (inlineParseEligible) return inlineFullDiff
    if (!current?.diff) return null
    return {
      ...current.diff,
      cacheKey:
        current.diff.cacheKey ??
        `checkpoint-full:${file.path}:${fastFingerprint(file.before)}:${fastFingerprint(file.after)}`,
    }
  }, [inlineParseEligible, inlineFullDiff, current?.diff, file.path, file.before, file.after])

  const diff = patchMode ? (patchResult?.diff ?? null) : fullDiff
  const parseError = patchMode
    ? Boolean(patchResult?.error)
    : inlineParseEligible
      ? !inlineFullDiff
      : Boolean(current?.error)
  const noTextChanges = patchMode ? patch.trim().length === 0 : file.before === file.after
  const diffChars = patchMode ? patch.length : file.before.length + file.after.length
  const diffLines = useMemo(
    () =>
      diff ? diff.hunks.reduce((sum, hunk) => sum + hunk.additionCount + hunk.deletionCount, 0) : 0,
    [diff],
  )
  const virtualize = diffLines > VIRTUALIZE_DIFF_LINES || diffChars > VIRTUALIZE_DIFF_CHARS
  const offThread = diffChars > WORKER_DIFF_CHARS

  const separator = file.path.lastIndexOf('/')
  const name = file.path.slice(separator + 1)
  const folder = separator > 0 ? file.path.slice(0, separator) : ''
  const sizes = sizeSummary(beforeSize, afterSize)

  useEffect(() => {
    if (patchMode || inlineParseEligible || file.before === file.after) return
    const input = { path: file.path, before: file.before, after: file.after }
    return parseSavedFileDiff(input, (result) =>
      setParsed({ ...input, diff: result, error: !result }),
    )
  }, [patchMode, inlineParseEligible, file.path, file.before, file.after])

  const stats = useMemo(
    () =>
      diff
        ? {
            path: file.path,
            additions: diff.hunks.reduce((sum, hunk) => sum + hunk.additionLines, 0),
            deletions: diff.hunks.reduce((sum, hunk) => sum + hunk.deletionLines, 0),
          }
        : undefined,
    [diff, file.path],
  )

  useEffect(() => {
    let active = true
    if (!preloadedHighlighterLangs.has(language)) setReady(false)
    setError('')
    void preloadStudioHighlighter(language, { offThread })
      .then(() => {
        preloadedHighlighterLangs.add(language)
        if (active) setReady(true)
      })
      .catch((cause: unknown) => {
        if (active) setError(String(cause))
      })
    return () => {
      active = false
    }
  }, [file.path, language, attempt, offThread])

  const loadDiffFiles = useMemo<FileDiffContentsLoader | undefined>(() => {
    if (!loadFullFiles) return undefined
    return async (fileDiff) => {
      const loaded = await loadFullFiles()
      return {
        oldFile: { name: fileDiff.prevName ?? fileDiff.name, contents: loaded.before },
        newFile: { name: fileDiff.name, contents: loaded.after },
      }
    }
  }, [loadFullFiles])

  const diffOptions = useMemo<FileDiffOptions<undefined, undefined>>(
    () => ({
      ...diffs.options,
      overflow,
      diffStyle: split ? 'split' : 'unified',
      disableFileHeader: true,
      ...(loadDiffFiles ? { loadDiffFiles } : {}),
    }),
    [diffs.options, overflow, split, loadDiffFiles],
  )

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-muted/20 px-3 py-2">
        {/* Lead with the file name. The folder shrinks first; a long name then truncates too.
            The title and the text keep the full path. */}
        <span
          className="flex min-w-0 flex-1 items-baseline gap-1.5 font-mono text-xs"
          title={file.path}
        >
          <span className="min-w-0 truncate">{name}</span>
          {folder && (
            <span className="min-w-0 shrink-[1000] truncate text-muted-foreground">{folder}</span>
          )}
        </span>
        {sizes && (
          <span className="shrink-0 text-micro tabular-nums text-muted-foreground">{sizes}</span>
        )}
        <DiffAmounts stats={stats} />
        {headerActions}
        {/* Fixed labels stay inside the accessible names. Pressed toggles use the IconButton style. */}
        {ownerSplit === undefined && (
          <Button
            size="sm"
            variant={split ? 'secondary' : 'ghost'}
            className="h-6 px-2 text-micro"
            aria-label="Split diff"
            aria-pressed={split}
            onClick={() => setOwnSplit((value) => !value)}
          >
            Split
          </Button>
        )}
        <Button
          size="sm"
          variant={overflow === 'wrap' ? 'secondary' : 'ghost'}
          className="h-6 px-2 text-micro"
          aria-label="Wrap diff lines"
          aria-pressed={overflow === 'wrap'}
          onClick={() => setOverflow((value) => (value === 'wrap' ? 'scroll' : 'wrap'))}
        >
          Wrap
        </Button>
      </div>
      <div
        role="region"
        aria-label="Saved file diff"
        className={
          ready && diff && virtualize
            ? 'flex min-h-0 min-w-0 flex-1 flex-col'
            : 'studio-code min-h-0 min-w-0 flex-1 overflow-auto'
        }
      >
        {error || parseError ? (
          <div className="space-y-3 p-3 text-xs">
            <p role="alert" className="break-words text-destructive">
              {error
                ? `Highlighting unavailable. ${error}`
                : patchResult?.error
                  ? `This diff could not be parsed. ${patchResult.error}`
                  : 'This diff could not be computed within the viewer limit. Complete contents are shown below.'}
            </p>
            {error && (
              <Button size="sm" variant="outline" onClick={() => setAttempt((value) => value + 1)}>
                Retry highlighting
              </Button>
            )}
            {patchMode && patch ? (
              <pre className="overflow-auto whitespace-pre rounded-md border p-3 font-mono">
                {patch}
              </pre>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {(['before', 'after'] as const).map((side) => (
                  <section key={side} className="min-w-0 rounded-md border">
                    <h3 className="border-b px-3 py-2 font-medium">
                      {side === 'before' ? 'Before' : 'After'}
                    </h3>
                    <pre className="overflow-auto whitespace-pre p-3 font-mono">
                      {file[side] || '(empty file)'}
                    </pre>
                  </section>
                ))}
              </div>
            )}
          </div>
        ) : noTextChanges ? (
          <p className="p-4 text-xs text-muted-foreground">
            No text changes. This file was added, removed, or its file mode changed.
          </p>
        ) : ready && diff ? (
          virtualize ? (
            <Virtualizer className="studio-code min-h-0 min-w-0 flex-1 overflow-auto [overflow-anchor:none]">
              <FileDiff fileDiff={diff} metrics={diffMetrics} options={diffOptions} />
            </Virtualizer>
          ) : (
            <FileDiff fileDiff={diff} options={diffOptions} />
          )
        ) : (
          <p role="status" className="p-4 text-xs text-muted-foreground">
            Loading diff…
          </p>
        )}
      </div>
    </div>
  )
}
