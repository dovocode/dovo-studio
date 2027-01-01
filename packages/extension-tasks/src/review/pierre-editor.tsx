import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useMemo, useRef, type ComponentProps } from 'react'
import { createPortal } from 'react-dom'
import {
  parseDiffFromFile,
  getFiletypeFromFileName,
  VirtualizedFileDiff,
  DEFAULT_VIRTUAL_FILE_METRICS,
} from '@pierre/diffs'
import { preloadStudioHighlighter, useDiffOptions } from '@dovo/studio-ui/code-themes'
import { Editor, EditStateManager } from '@pierre/diffs/edit'
import {
  EditProvider,
  FileDiff,
  Virtualizer,
  type EditorFactory,
  type FileDiffOptions,
} from '@pierre/diffs/react'
import { Button, LineCommentForm, MessageResponse } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { decode, mutableStruct, type CodeFinding } from '@dovo/protocol'
import {
  shortcutMac,
  useAppPreferences,
  useStudioHost,
  type ChangedFile,
  type Task,
} from '@dovo/studio-core'
import { useRepositoryOpen } from '@dovo/studio-core/repository-open'
import { commentPosition } from './comment-position'
import { formatCodeReference } from '../detail/code-reference'
import { useReviewDraftText } from './review-drafts'
import { Schema } from 'effect'
const createEditor: EditorFactory<undefined, undefined> = (type, options, key) =>
  new Editor(type, options, key)
// Match .studio-code so unrendered rows have the same height as measured rows.
const diffMetrics = { ...DEFAULT_VIRTUAL_FILE_METRICS, lineHeight: 22 }
export function PierreEditor({
  file,
  task,
  readOnly = false,
  onSave,
  comments,
  onComment,
  onReference,
  onEditingChange,
  findings = [],
  focusedLine,
  onFixFinding,
  headerActionsTarget,
  split,
}: {
  file: ChangedFile
  findings?: CodeFinding[]
  focusedLine?: number
  onFixFinding?: (finding: CodeFinding) => void
  onEditingChange?: (editing: boolean) => void
  task: Task
  readOnly?: boolean
  headerActionsTarget?: HTMLElement | null
  split: boolean
  comments: Task['messages']
  onComment: (
    body: string,
    range: {
      start: number
      end: number
      side: 'additions' | 'deletions'
    },
  ) => Promise<void>
  onSave: (contents: string) => void
  onReference?: (text: string) => void
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const openRepository = useRepositoryOpen()
  const { preferredRepositoryOpenTarget } = useAppPreferences()
  const [copiedLocation, setCopiedLocation] = useApplicationState(false)
  const [openError, setOpenError] = useApplicationState('')
  const modKey = shortcutMac() ? '⌘' : 'Ctrl+'

  const taskId = task.id
  const [ready, setReady] = useApplicationState(false)
  const [loadError, setLoadError] = useApplicationState<Error | null>(null)
  const offThread = file.before.length + file.after.length > 24 * 1024
  useEffect(() => {
    let cancelled = false
    // Prepare syntax resources before mounting the imperative diff renderer.
    preloadStudioHighlighter(getFiletypeFromFileName(file.path), { offThread })
      .then(() => {
        if (!cancelled) setReady(true)
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error : new Error(String(error)))
      })
    return () => {
      cancelled = true
    }
  }, [file.path, offThread])
  const [selection, setSelection] = useApplicationState<{
    start: number
    end: number
    side: 'additions' | 'deletions'
  } | null>(null)
  const [editing, setEditing] = useApplicationState(false)
  const editStateKey = `${taskId}:${file.path}`
  const cancelEdit = useRef(false)
  const scrolledTarget = useRef('')
  const positionedTarget = useRef('')
  const navigationFrame = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (navigationFrame.current !== null) cancelAnimationFrame(navigationFrame.current)
    },
    [],
  )
  const diffs = useDiffOptions()
  const [dirty, setDirty] = useApplicationState(false)
  useEffect(() => {
    onEditingChange?.(
      editing || dirty || (file.diskContents !== undefined && file.diskContents !== file.after),
    )
    return () => onEditingChange?.(false)
  }, [editing, dirty, file.diskContents, file.after, onEditingChange])
  const saveRef = useRef(onSave)
  saveRef.current = onSave
  const diff = useMemo(() => {
    const parsed = parseDiffFromFile(
      {
        name: file.path,
        contents: file.before,
      },
      {
        name: file.path,
        contents: file.after,
      },
    )
    let hash = 2166136261
    const sample = (text: string) => {
      const step = text.length > 8192 ? Math.floor(text.length / 2048) : 1
      for (let i = 0; i < text.length; i += step) {
        hash ^= text.charCodeAt(i)
        hash = Math.imul(hash, 16777619)
      }
      hash ^= text.length
      hash = Math.imul(hash, 16777619)
    }
    sample(file.before)
    sample(file.after)
    return {
      ...parsed,
      cacheKey: `review:${file.path}:${file.before.length}:${file.after.length}:${(hash >>> 0).toString(36)}`,
    }
  }, [file.path, file.before, file.after])
  const options = useMemo<FileDiffOptions<undefined, undefined>>(
    () => ({
      ...diffs.options,
      diffStyle: split ? 'split' : 'unified',
      disableFileHeader: true,
      enableLineSelection: !editing,
      enableGutterUtility: !editing,
      onPostRender: (node, instance, phase) => {
        if (navigationFrame.current !== null) cancelAnimationFrame(navigationFrame.current)
        navigationFrame.current = null
        if (phase === 'unmount') return
        if (!focusedLine) {
          scrolledTarget.current = ''
          positionedTarget.current = ''
          return
        }
        const target = `${file.path}:${focusedLine}`
        if (scrolledTarget.current === target) return
        // Selection and virtual row measurements finish after the render callback. Navigating
        // inside it can re-enter layout with stale rows; coalesce navigation into the next frame.
        navigationFrame.current = requestAnimationFrame(() => {
          navigationFrame.current = null
          if (!node.isConnected) return
          if (instance.isLineInCollapsedContext(focusedLine)) {
            instance.revealLine(focusedLine)
            return
          }
          const line = (node.shadowRoot ?? node).querySelector('[data-line][data-selected-line]')
          if (line) {
            scrolledTarget.current = target
            line.scrollIntoView({ block: 'center' })
          } else if (
            instance instanceof VirtualizedFileDiff &&
            positionedTarget.current !== target
          ) {
            // Mount a distant finding using its logical position, then align its measured row.
            const position = instance.getLinePosition(focusedLine, 'additions')
            const viewport = instance.getEditorViewport()
            if (position && viewport instanceof HTMLElement) {
              positionedTarget.current = target
              viewport.scrollTop = Math.max(
                0,
                (instance.top ?? 0) + position.top - viewport.clientHeight / 2,
              )
            }
          }
        })
      },
      onLineSelectionEnd: (range) => {
        if (range && (!range.endSide || range.endSide === range.side))
          setSelection({
            start: Math.min(range.start, range.end),
            end: Math.max(range.start, range.end),
            side: range.side ?? 'additions',
          })
      },
      onGutterUtilityClick: (range) => {
        if (!range.endSide || range.endSide === range.side)
          setSelection({
            start: Math.min(range.start, range.end),
            end: Math.max(range.start, range.end),
            side: range.side ?? 'additions',
          })
      },
    }),
    [split, editing, diffs.options, focusedLine, file.path],
  )
  const [savedEdit, setSavedEdit] = useApplicationState<{
    key: string
    origins: Map<string, string>
    after: string
  } | null>(null)
  const anchored = comments.flatMap((m) => {
    const c = m.diffComment
    if (!c || m.file !== file.path) return []
    const next = c.side === 'additions' ? file.after : file.before
    const previous =
      c.side === 'additions' && savedEdit?.key === editStateKey && savedEdit.after === next
        ? (savedEdit.origins.get(m.id) ?? next)
        : next
    const position = commentPosition(c, previous, next)
    return position ? [{ ...m, diffComment: position }] : []
  })
  const anchors = [
    ...new Map(
      anchored.flatMap((m) =>
        m.diffComment
          ? [
              [
                `${m.diffComment.side}:${m.diffComment.end}`,
                {
                  lineNumber: m.diffComment.end,
                  side: m.diffComment.side,
                },
              ] as const,
            ]
          : [],
      ),
    ).values(),
  ]
  if (
    selection &&
    !readOnly &&
    !anchors.some((a) => a.side === selection.side && a.lineNumber === selection.end)
  )
    anchors.push({
      lineNumber: selection.end,
      side: selection.side,
    })
  for (const finding of findings.filter((finding) => finding.path === file.path)) {
    if (
      !anchors.some((anchor) => anchor.side === 'additions' && anchor.lineNumber === finding.line)
    )
      anchors.push({ side: 'additions', lineNumber: finding.line })
  }
  if (loadError) throw loadError
  const locationLabel = selection
    ? selection.start === selection.end
      ? `${file.path}:${selection.start}`
      : `${file.path}:${selection.start}-${selection.end}`
    : focusedLine
      ? `${file.path}:${focusedLine}`
      : file.path
  const copyLocation = () => {
    void copyTextToClipboard(locationLabel)
      .then(() => {
        setCopiedLocation(true)
        setTimeout(() => setCopiedLocation(false), 1800)
      })
      .catch(() => {})
  }
  const openInEditor = () => {
    setOpenError('')
    void openRepository(
      { taskId: task.id, path: file.path },
      preferredRepositoryOpenTarget ?? 'vscode',
    ).catch((cause: unknown) =>
      setOpenError(cause instanceof Error ? cause.message : String(cause)),
    )
  }
  const editorActions = (
    <>
      {headerActionsTarget && dirty && (
        <span
          aria-label={uiText('Unsaved changes')}
          title="Unsaved draft"
          className="size-1.5 shrink-0 rounded-full bg-status-warning"
        />
      )}
      <Button
        size="sm"
        variant="ghost"
        className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
        title={`Copy ${locationLabel}`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={copyLocation}
      >
        {copiedLocation ? 'Copied' : selection ? `Copy :${selection.start}` : 'Copy path'}
      </Button>
      {host.repositoryOpener && !task.example && (
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
          title={`Open ${file.path} in editor`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={openInEditor}
        >
          Open in editor
        </Button>
      )}
      {selection && onReference && (
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            onReference(
              formatCodeReference(
                file.path,
                selection.start,
                selection.end,
                selection.side === 'additions' ? file.after : file.before,
                selection.side === 'additions' ? 'new' : 'old',
              ),
            )
            setSelection(null)
          }}
        >
          Add reference to composer
        </Button>
      )}
      {!readOnly && editing && (
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
          onClick={() => {
            cancelEdit.current = true
            setEditing(false)
            setDirty(false)
          }}
        >
          {uiText('Cancel')}
        </Button>
      )}
      {!readOnly && (
        <Button
          size="sm"
          disabled={!!selection}
          variant={editing ? 'default' : 'outline'}
          className="h-7 px-2.5 text-xs"
          onClick={() => setEditing((v) => !v)}
        >
          {editing ? 'Save draft' : uiText('Edit')}
        </Button>
      )}
    </>
  )
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {headerActionsTarget ? (
        createPortal(editorActions, headerActionsTarget)
      ) : (
        <div className="flex flex-wrap items-center gap-2 border-b border-border-hairline bg-surface-l2/40 px-3 py-1.5">
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-secondary">
            {file.path}
            {dirty ? ' •' : ''}
          </span>
          {editorActions}
        </div>
      )}
      <Virtualizer className="studio-code min-h-0 min-w-0 flex-1 overflow-auto [overflow-anchor:none]">
        <EditProvider createEditor={createEditor}>
          {ready ? (
            <FileDiff
              fileDiff={diff}
              metrics={diffMetrics}
              lineAnnotations={anchors}
              selectedLines={
                focusedLine
                  ? { start: focusedLine, end: focusedLine, side: 'additions' }
                  : undefined
              }
              renderAnnotation={(annotation) => (
                <div className="space-y-2 p-2">
                  {findings
                    .filter(
                      (finding) =>
                        finding.path === file.path &&
                        annotation.side === 'additions' &&
                        annotation.lineNumber === finding.line,
                    )
                    .map((finding) => (
                      <article
                        key={finding.id}
                        className="space-y-1 rounded border bg-background p-3 text-xs"
                      >
                        <strong>
                          {finding.severity.toUpperCase()} · {finding.title}
                        </strong>
                        <p>Trigger: {finding.trigger}</p>
                        <p>Impact: {finding.impact}</p>
                        <p>Suggested fix: {finding.suggestion}</p>
                        {onFixFinding && (
                          <Button size="sm" onClick={() => onFixFinding(finding)}>
                            Ask author to fix
                          </Button>
                        )}
                      </article>
                    ))}

                  {anchored
                    .filter(
                      (m) =>
                        m.diffComment?.side === annotation.side &&
                        m.diffComment.end === annotation.lineNumber,
                    )
                    .map((m) => (
                      <div key={m.id} className="rounded border bg-background p-2 text-xs">
                        <strong>Agent steering</strong>
                        <MessageResponse>{m.diffComment?.body ?? ''}</MessageResponse>
                      </div>
                    ))}
                  {selection &&
                    !readOnly &&
                    selection.side === annotation.side &&
                    selection.end === annotation.lineNumber && (
                      <ReviewLineComment
                        task={task}
                        field={JSON.stringify([
                          'line',
                          file.path,
                          selection.side,
                          selection.start,
                          selection.end,
                        ])}
                        key={`${selection.side}:${selection.start}:${selection.end}`}
                        selectedCode={
                          selection.side === 'additions'
                            ? file.after
                                .split('\n')
                                .slice(selection.start - 1, selection.end)
                                .join('\n')
                            : undefined
                        }
                        label={`${file.path}:${selection.start}–${selection.end} (${selection.side === 'additions' ? 'new' : 'old'})`}
                        submitLabel="Add steering to chat"
                        onCancel={() => setSelection(null)}
                        onSubmit={async (body) => {
                          await onComment(body, selection)
                          setSelection(null)
                        }}
                      />
                    )}
                </div>
              )}
              options={options}
              edit={editing && !readOnly}
              editStateKey={editStateKey}
              onEditChange={() => setDirty(true)}
              onEditComplete={(event) => {
                if (cancelEdit.current) {
                  cancelEdit.current = false
                  // Reject restores the external diff; discard the library's dormant draft too.
                  EditStateManager.clear('file-diff', editStateKey)
                  return 'reject'
                }
                const after = event.newFile?.contents ?? ''
                const previous =
                  savedEdit?.key === editStateKey && savedEdit.after === file.after
                    ? savedEdit.origins
                    : undefined
                const origins = new Map(
                  comments
                    .filter((m) => m.file === file.path && m.diffComment?.side === 'additions')
                    .map((m) => [m.id, previous?.get(m.id) ?? file.after]),
                )
                setSavedEdit({ key: editStateKey, origins, after })
                saveRef.current(after)
                setDirty(false)
                return 'accept'
              }}
            />
          ) : (
            <p className="p-4 text-xs text-muted-foreground">Loading diff…</p>
          )}
        </EditProvider>
      </Virtualizer>
      {comments
        .filter(
          (m) =>
            m.file === file.path && m.diffComment && !anchored.some((item) => item.id === m.id),
        )
        .map((m) => (
          <p key={m.id} className="border-t px-3 py-2 text-xs">
            <strong>
              Earlier snapshot · Line {m.diffComment?.start} (
              {m.diffComment?.side === 'additions' ? 'new' : 'old'})
            </strong>{' '}
            · {m.diffComment?.body}
          </p>
        ))}
      {openError && (
        <p role="alert" className="border-t px-3 py-1 text-micro text-destructive">
          {openError}
        </p>
      )}
      <div className="border-t px-3 py-1 text-micro text-muted-foreground">
        {readOnly
          ? 'Historical diff · Select lines to reference in the composer'
          : editing
            ? `Editing draft · ${modKey}Z undo · ${modKey}F find · Save draft or cancel to continue`
            : 'Drag line numbers or Shift-click for a range · Click + for one line · Edit changes file contents'}
      </div>
    </div>
  )
}

const lineDraftSchema = mutableStruct({
  body: Schema.String,
  replacement: Schema.String,
  suggesting: Schema.Boolean,
})
function ReviewLineComment({
  task,
  field,
  ...props
}: ComponentProps<typeof LineCommentForm> & { task: Task; field: string }) {
  const initial = JSON.stringify({
    body: '',
    replacement: props.selectedCode ?? '',
    suggesting: false,
  })
  const [saved, setDraft, readDraft] = useReviewDraftText(task, field, initial)
  const draft = decode(lineDraftSchema, JSON.parse(saved))
  return (
    <LineCommentForm
      {...props}
      draft={draft}
      onDraft={(draft) => setDraft(JSON.stringify(draft))}
      onSubmit={async (text) => {
        const submitted = readDraft()
        await props.onSubmit(text)
        setDraft((current) => (readDraft() === submitted ? initial : current))
      }}
    />
  )
}
