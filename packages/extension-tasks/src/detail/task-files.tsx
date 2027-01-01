import { createPortal } from 'react-dom'
import type { RightPaneFile } from './right-pane-tabs'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFilePages } from '@dovo/studio-core/file-pages'
import { ProjectSpreadsheet } from './project-spreadsheet'
import { isSpreadsheet, notebookMarkdown, type RtfSpan } from '@dovo/protocol'
import { createRuntimeClient, taskFileShareSchema, markdownMediaKind } from '@dovo/protocol'
import { ProjectImagePreview } from './project-image-preview'
import { ProjectFileBrowser } from './project-file-browser'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { getFiletypeFromFileName } from '@pierre/diffs'
import { preloadStudioHighlighter, useDiffOptions } from '@dovo/studio-ui/code-themes'
import { Editor } from '@pierre/diffs/edit'
import {
  EditProvider,
  File as PierreFile,
  type EditorFactory,
  type FileOptions,
} from '@pierre/diffs/react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  FolderOpen,
  Hash,
  ListTree,
  Maximize2,
  Minimize2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { responses, useStudioHost, type Task } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  ContextMenu,
  IconButton,
  Input,
  MenuContent,
  MenuItem,
  MessageResponse,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { ResizableSidebar } from './resizable-sidebar'
import { useLiveRefresh } from './live-refresh'
import { formatCodeReference } from './code-reference'
import { fileDrafts as drafts, draftPressureMessage, type FileDraft } from './file-drafts'
const createEditor: EditorFactory<undefined, undefined> = (type, options, key) =>
  new Editor(type, options, key)
let nextEditorOwner = 0

export function findMatchesInFileContent(
  contents: string,
  query: string,
  matchCase = false,
): Array<{ line: number; column: number; text: string }> {
  if (!query) return []
  const needle = matchCase ? query : query.toLowerCase()
  const lines = contents.split(/\r?\n/)
  const matches: Array<{ line: number; column: number; text: string }> = []
  const maxMatches = 5000
  for (let i = 0; i < lines.length && matches.length < maxMatches; i++) {
    const raw = lines[i]!
    const haystack = matchCase ? raw : raw.toLowerCase()
    let offset = 0
    while (offset <= haystack.length && matches.length < maxMatches) {
      const idx = haystack.indexOf(needle, offset)
      if (idx === -1) break
      matches.push({ line: i + 1, column: idx + 1, text: raw })
      offset = idx + Math.max(1, needle.length)
    }
  }
  return matches
}

const setDraft = drafts.set.bind(drafts)
const lineSelectionHint = 'Drag line numbers or Shift-click for a range · Click + for one line'
const formattedFileViews = new Map<string, { scrollTop?: number; formatted?: boolean }>()
function rememberFormattedFile(scope: string, view: { scrollTop?: number; formatted?: boolean }) {
  const next = { ...formattedFileViews.get(scope), ...view }
  formattedFileViews.delete(scope)
  formattedFileViews.set(scope, next)
  if (formattedFileViews.size > 64) {
    const oldest = formattedFileViews.keys().next().value
    if (oldest !== undefined) formattedFileViews.delete(oldest)
  }
}

function FormattedFile({
  scope,
  path,
  text,
  onReference,
}: {
  scope: string
  path: string
  text: string
  onReference?: (text: string) => void
}) {
  const node = useRef<HTMLDivElement>(null)
  const [selectedQuote, setSelectedQuote] = useState('')
  useLayoutEffect(() => {
    if (node.current) node.current.scrollTop = formattedFileViews.get(scope)?.scrollTop ?? 0
    setSelectedQuote('')
  }, [scope])
  const updateSelection = () => {
    if (!onReference || !node.current) return
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      setSelectedQuote('')
      return
    }
    const range = sel.getRangeAt(0)
    if (!node.current.contains(range.commonAncestorContainer)) {
      setSelectedQuote('')
      return
    }
    setSelectedQuote(sel.toString().trim().slice(0, 1500))
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {selectedQuote && onReference && (
        <div className="flex items-center justify-between gap-2 border-b bg-surface-l2/70 px-3 py-1 text-xs">
          <span className="truncate text-muted-foreground">
            Selected excerpt from <span className="font-mono text-foreground">{path}</span>
          </span>
          <Button
            size="sm"
            variant="secondary"
            className="h-6 shrink-0 px-2 text-micro"
            onClick={() => {
              const quoted = selectedQuote
                .split(/\r?\n/)
                .map((line) => `> ${line}`)
                .join('\n')
              onReference(`From \`${path}\`:\n${quoted}`)
              setSelectedQuote('')
              window.getSelection()?.removeAllRanges()
            }}
          >
            Quote selection
          </Button>
        </div>
      )}
      <div
        ref={node}
        data-formatted-file
        className="min-h-0 flex-1 overflow-auto px-4 py-3"
        onMouseUp={updateSelection}
        onKeyUp={updateSelection}
        onScroll={(event) =>
          rememberFormattedFile(scope, { scrollTop: event.currentTarget.scrollTop })
        }
      >
        <MessageResponse>{text}</MessageResponse>
      </div>
    </div>
  )
}

/** Discarding a draft cannot be undone, so it takes a second, separately named click. */
function ConfirmDiscardDraft({
  path,
  onDiscard,
  onKeep,
}: {
  path: string
  onDiscard: () => void
  onKeep: () => void
}) {
  return (
    <span role="group" aria-label={`Discard draft of ${path}`} className="flex items-center gap-2">
      <span className="text-destructive">Discard these unsaved edits? You cannot undo this.</span>
      <Button size="sm" variant="destructive" className="h-6 px-2 text-micro" onClick={onDiscard}>
        Discard permanently
      </Button>
      <Button size="sm" variant="ghost" className="h-6 px-2 text-micro" onClick={onKeep}>
        Keep draft
      </Button>
    </span>
  )
}

function HighlightedFile({
  draftKey,
  path,
  contents,
  onReference,
  onSave,
  onSavedElsewhere,
  onEditingChange,
  readOnly,
  focusedLine,
  focusRevision,
  actionsTarget,
}: {
  /** Pane header slot. When set, the file actions join the pane header instead of a second row. */
  actionsTarget?: HTMLElement | null
  focusedLine?: number
  focusRevision: number
  readOnly: boolean
  draftKey: string
  path: string
  contents: string
  onReference?: (text: string) => void
  onEditingChange?: (path: string, editing: boolean) => void
  onSave: (contents: string, expectedContents: string) => Promise<void>
  onSavedElsewhere: () => void
}) {
  const uiText = useInterfaceText()

  const [ready, setReady] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [selection, setSelection] = useApplicationState<{ start: number; end: number } | null>(null)
  const [editing, setEditing] = useApplicationState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findMatchCase, setFindMatchCase] = useState(false)
  const [findIndex, setFindIndex] = useState(0)
  const [gotoOpen, setGotoOpen] = useState(false)
  const [gotoValue, setGotoValue] = useState('')
  const [activeJumpLine, setActiveJumpLine] = useState<number | undefined>(undefined)
  const codeContainerRef = useRef<HTMLDivElement>(null)
  const findInputRef = useRef<HTMLInputElement>(null)
  const gotoInputRef = useRef<HTMLInputElement>(null)
  useSyncExternalStore(drafts.subscribe, drafts.snapshot, drafts.snapshot)
  const draft = drafts.get(draftKey)
  const canEdit = drafts.canBegin(draftKey, contents)
  /** The draft awaiting confirmation. A later edit or save makes a new draft and cancels it. */
  const [discarding, setDiscarding] = useState<FileDraft>()
  const draftBeforeEditing = useRef<FileDraft | null>(null)
  const editorRelease = useRef<(() => void) | null>(null)
  const releaseEditor = useCallback(() => {
    const release = editorRelease.current
    editorRelease.current = null
    release?.()
  }, [])
  const startEditing = () => {
    if (editorRelease.current || !drafts.begin(draftKey, contents)) return
    draftBeforeEditing.current = drafts.get(draftKey) ?? null
    // Record ownership before batching the state update. The component can
    // unmount in this same event without ever committing editing=true.
    editorRelease.current = () => drafts.end(draftKey)
    setEditing(true)
  }
  const stopEditing = () => {
    releaseEditor()
    setEditing(false)
  }
  useEffect(() => releaseEditor, [draftKey, releaseEditor])
  const [editRevision, setEditRevision] = useApplicationState(0)
  const [editorOwner] = useApplicationState(() => ++nextEditorOwner)
  const wasSaving = useRef(false)
  useEffect(() => {
    if (wasSaving.current && !draft) onSavedElsewhere()
    wasSaving.current = !!draft?.saving
  }, [draft, onSavedElsewhere])
  useEffect(() => {
    onEditingChange?.(path, editing)
    return () => onEditingChange?.(path, false)
  }, [editing, onEditingChange, path])
  const diffs = useDiffOptions()
  useEffect(() => {
    let active = true
    void preloadStudioHighlighter(getFiletypeFromFileName(path)).then(
      () => {
        if (active) setReady(true)
      },
      (cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause))
      },
    )
    return () => {
      active = false
    }
  }, [path])
  const revealedLine = useRef('')
  const revealFrame = useRef<number | undefined>(undefined)
  useEffect(
    () => () => {
      if (revealFrame.current !== undefined) cancelAnimationFrame(revealFrame.current)
    },
    [],
  )
  const options = useMemo<FileOptions<undefined, undefined>>(
    () => ({
      ...diffs.options,
      disableFileHeader: true,
      onPostRender: (node, _file, phase) => {
        if (revealFrame.current !== undefined) {
          cancelAnimationFrame(revealFrame.current)
          revealFrame.current = undefined
        }
        if (phase === 'unmount' || !focusedLine || editing) return
        const target = `${path}:${focusedLine}:${focusRevision}`
        if (revealedLine.current === target) return
        // Pierre applies controlled selection after rendering. Wait for layout, and
        // locate the source line directly rather than depending on selection timing.
        revealFrame.current = requestAnimationFrame(() => {
          revealFrame.current = undefined
          const line = (node.shadowRoot ?? node).querySelector(`[data-line="${focusedLine}"]`)
          if (!line?.isConnected) return
          revealedLine.current = target
          line.scrollIntoView({ block: 'center' })
        })
      },
      enableLineSelection: !editing,
      enableGutterUtility: !editing,
      onLineSelectionEnd: (range) =>
        setSelection(
          range
            ? { start: Math.min(range.start, range.end), end: Math.max(range.start, range.end) }
            : null,
        ),
      onGutterUtilityClick: (range) =>
        setSelection({
          start: Math.min(range.start, range.end),
          end: Math.max(range.start, range.end),
        }),
    }),
    [diffs.options, editing, focusedLine, focusRevision, path],
  )
  const displayedContents = draft?.contents ?? contents
  const totalLines = useMemo(() => displayedContents.split(/\r?\n/).length, [displayedContents])
  const findMatches = useMemo(
    () =>
      findOpen && findQuery
        ? findMatchesInFileContent(displayedContents, findQuery, findMatchCase)
        : [],
    [displayedContents, findMatchCase, findOpen, findQuery],
  )
  const clampedFindIndex = findMatches.length > 0 ? Math.min(findIndex, findMatches.length - 1) : 0
  const scrollToLine = useCallback((lineNumber: number) => {
    setActiveJumpLine(lineNumber)
    requestAnimationFrame(() => {
      const root = codeContainerRef.current
      if (!root) return
      let target = root.querySelector(`[data-line="${lineNumber}"]`)
      if (!target) {
        const descendants = root.querySelectorAll('*')
        for (const el of descendants) {
          if (el.shadowRoot) {
            target = el.shadowRoot.querySelector(`[data-line="${lineNumber}"]`)
            if (target) break
          }
        }
      }
      target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
  }, [])
  useEffect(() => {
    if (!findOpen || findMatches.length === 0) return
    const match = findMatches[clampedFindIndex]
    if (match) scrollToLine(match.line)
  }, [clampedFindIndex, findMatches, findOpen, scrollToLine])
  useEffect(() => {
    setActiveJumpLine(undefined)
  }, [path])
  const stepFind = (delta: number) => {
    if (!findMatches.length) return
    setFindIndex((current) => (current + delta + findMatches.length) % findMatches.length)
  }
  const jumpToGotoLine = () => {
    const parsed = Number.parseInt(gotoValue.trim(), 10)
    if (!Number.isFinite(parsed) || parsed < 1) return
    const clamped = Math.min(totalLines, Math.max(1, parsed))
    scrollToLine(clamped)
    setGotoOpen(false)
  }
  const file = useRef({ name: path, contents: displayedContents })
  if (!editing && (file.current.name !== path || file.current.contents !== displayedContents))
    file.current = { name: path, contents: displayedContents }
  const persist = async () => {
    const current = drafts.get(draftKey)
    if (!current || current.saving) return
    const saving = { ...current, saving: true, error: '' }
    setDraft(draftKey, saving)
    try {
      await onSave(saving.contents, saving.expectedContents)
      if (drafts.get(draftKey) === saving) setDraft(draftKey, null)
    } catch (cause) {
      if (drafts.get(draftKey) === saving)
        setDraft(draftKey, {
          ...saving,
          saving: false,
          error: cause instanceof Error ? cause.message : String(cause),
        })
    }
  }
  const fileActions = (
    <>
      {!editing && (
        <>
          <IconButton
            label="Find in file"
            aria-pressed={findOpen}
            className="size-6 text-muted-foreground hover:text-foreground"
            onClick={() => {
              setFindOpen((open) => {
                const next = !open
                if (next) requestAnimationFrame(() => findInputRef.current?.focus())
                return next
              })
            }}
          >
            <Search size={12} />
          </IconButton>
          <IconButton
            label="Go to line"
            aria-pressed={gotoOpen}
            className="size-6 text-muted-foreground hover:text-foreground"
            onClick={() => {
              setGotoOpen((open) => {
                const next = !open
                if (next) requestAnimationFrame(() => gotoInputRef.current?.focus())
                return next
              })
            }}
          >
            <Hash size={12} />
          </IconButton>
        </>
      )}
      {selection && onReference && (
        <Button
          size="sm"
          variant="outline"
          className="h-6 px-2 text-micro"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            onReference(
              formatCodeReference(path, selection.start, selection.end, displayedContents),
            )
            setSelection(null)
          }}
        >
          Add reference to composer
        </Button>
      )}
      {!editing && draft && discarding === draft ? (
        <ConfirmDiscardDraft
          path={path}
          onDiscard={() => {
            setDiscarding(undefined)
            setDraft(draftKey, null)
            setEditRevision((value) => value + 1)
          }}
          onKeep={() => setDiscarding(undefined)}
        />
      ) : !editing && draft ? (
        <>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-micro"
            disabled={draft.saving}
            onClick={() => setDiscarding(draft)}
          >
            {uiText('Discard')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-micro"
            disabled={draft.saving}
            onClick={() => void persist()}
          >
            {draft.saving ? uiText('Saving…') : draft.error ? 'Retry save' : 'Save draft'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-micro"
            disabled={draft.saving || readOnly}
            onClick={startEditing}
          >
            Resume editing
          </Button>
        </>
      ) : editing ? (
        <>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-micro"
            onClick={() => {
              setDraft(draftKey, draftBeforeEditing.current)
              stopEditing()
              setEditRevision((value) => value + 1)
            }}
          >
            {uiText('Cancel')}
          </Button>
          <Button
            size="sm"
            variant="default"
            className="h-6 px-2 text-micro"
            onClick={() => {
              stopEditing()
              void persist()
              setEditRevision((value) => value + 1)
            }}
          >
            {uiText('Save')}
          </Button>
        </>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="h-6 px-2 text-micro"
          disabled={readOnly || !!selection || !canEdit}
          title={actionsTarget ? lineSelectionHint : undefined}
          onClick={startEditing}
        >
          {uiText('Edit')}
        </Button>
      )}
    </>
  )
  return (
    <>
      {actionsTarget ? (
        createPortal(
          <>
            {draft && (
              <span className="px-1 text-xs text-muted-foreground" title="Unsaved draft">
                •<span className="sr-only">Unsaved draft</span>
              </span>
            )}
            {fileActions}
          </>,
          actionsTarget,
        )
      ) : (
        <div className="flex min-h-9 shrink-0 items-center gap-2 border-b bg-background px-4 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate font-mono">
            {path}
            {draft ? ' •' : ''}
          </span>
          {fileActions}
        </div>
      )}
      {(drafts.pressure || (!editing && !canEdit)) && (
        <p role="alert" className="border-b px-4 py-2 text-xs text-destructive">
          {draftPressureMessage}
        </p>
      )}
      {draft?.error && (
        <p role="alert" className="border-b px-4 py-2 text-xs text-destructive">
          {draft.error}
        </p>
      )}
      {findOpen && !editing && (
        <div
          role="search"
          aria-label="Find in file"
          className="flex flex-wrap items-center gap-1.5 border-b bg-surface-l2/60 px-3 py-1.5 text-xs"
        >
          <Input
            ref={findInputRef}
            aria-label="Find in file query"
            placeholder="Find in file…"
            value={findQuery}
            onChange={(event) => {
              setFindQuery(event.target.value)
              setFindIndex(0)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                stepFind(event.shiftKey ? -1 : 1)
              } else if (event.key === 'Escape') {
                event.preventDefault()
                setFindOpen(false)
              }
            }}
            className="h-6.5 min-w-36 flex-1 text-xs"
          />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label="Match case in file"
            aria-pressed={findMatchCase}
            className={`h-6.5 rounded border px-1.5 font-mono text-micro ${
              findMatchCase
                ? 'studio-selected-surface font-medium'
                : 'border-transparent text-muted-foreground'
            }`}
            onClick={() => {
              setFindMatchCase((value) => !value)
              setFindIndex(0)
            }}
          >
            Aa
          </Button>
          <span className="min-w-12 text-center font-mono text-micro tabular-nums text-muted-foreground">
            {findQuery
              ? findMatches.length > 0
                ? `${clampedFindIndex + 1} / ${findMatches.length}`
                : '0 / 0'
              : ''}
          </span>
          <IconButton
            label="Previous match"
            className="size-6"
            disabled={findMatches.length === 0}
            onClick={() => stepFind(-1)}
          >
            <ChevronUp size={13} />
          </IconButton>
          <IconButton
            label="Next match"
            className="size-6"
            disabled={findMatches.length === 0}
            onClick={() => stepFind(1)}
          >
            <ChevronDown size={13} />
          </IconButton>
          <IconButton label="Close find bar" className="size-6" onClick={() => setFindOpen(false)}>
            <X size={13} />
          </IconButton>
        </div>
      )}
      {gotoOpen && !editing && (
        <form
          aria-label="Go to line"
          className="flex items-center gap-1.5 border-b bg-surface-l2/60 px-3 py-1.5 text-xs"
          onSubmit={(event) => {
            event.preventDefault()
            jumpToGotoLine()
          }}
        >
          <label htmlFor={`goto-line-${editorOwner}`} className="text-micro text-muted-foreground">
            Go to line (1 to {totalLines})
          </label>
          <Input
            id={`goto-line-${editorOwner}`}
            ref={gotoInputRef}
            type="number"
            min={1}
            max={totalLines}
            value={gotoValue}
            placeholder="Line #"
            onChange={(event) => setGotoValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                setGotoOpen(false)
              }
            }}
            className="h-6.5 w-24 font-mono text-xs"
          />
          <Button type="submit" size="sm" variant="outline" className="h-6.5 px-2 text-micro">
            Jump
          </Button>
          <IconButton
            label="Close go to line"
            className="size-6"
            onClick={() => setGotoOpen(false)}
          >
            <X size={13} />
          </IconButton>
        </form>
      )}
      <div
        ref={codeContainerRef}
        tabIndex={-1}
        className="studio-code min-h-0 flex-1 overflow-auto focus:outline-none"
        onKeyDown={(event) => {
          if (editing) return
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
            event.preventDefault()
            setFindOpen(true)
            requestAnimationFrame(() => {
              findInputRef.current?.focus()
              findInputRef.current?.select()
            })
          } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'g') {
            event.preventDefault()
            setGotoOpen(true)
            requestAnimationFrame(() => {
              gotoInputRef.current?.focus()
              gotoInputRef.current?.select()
            })
          }
        }}
      >
        {error ? (
          <p role="alert" className="p-4 text-xs text-destructive">
            {error}
          </p>
        ) : ready ? (
          <EditProvider createEditor={createEditor}>
            <PierreFile
              key={editRevision}
              file={file.current}
              options={options}
              selectedLines={
                (activeJumpLine ?? focusedLine)
                  ? {
                      start: (activeJumpLine ?? focusedLine)!,
                      end: (activeJumpLine ?? focusedLine)!,
                    }
                  : undefined
              }
              edit={editing}
              editStateKey={`project-file:${editorOwner}:${editRevision}`}
              onEditChange={(event) => {
                const current = drafts.get(draftKey)
                const expectedContents = current?.expectedContents ?? contents
                setDraft(
                  draftKey,
                  event.file.contents === expectedContents
                    ? null
                    : {
                        contents: event.file.contents,
                        expectedContents,
                        saving: false,
                        error: '',
                      },
                )
              }}
              onEditComplete={() => 'reject'}
            />
          </EditProvider>
        ) : (
          <p className="p-4 text-xs text-muted-foreground">Loading file…</p>
        )}
      </div>
      {/* In a pane header the idle hint moves to the Edit button tooltip; status lines stay. */}
      {(editing || readOnly || !actionsTarget) && (
        <div className="border-t px-3 py-1 text-micro text-muted-foreground">
          {editing
            ? `Editing file · ${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'}Z undo · ${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'}F find`
            : readOnly
              ? 'Read-only preview · Files over 1 MB must be edited externally'
              : lineSelectionHint}
        </div>
      )}
    </>
  )
}

export function TaskFiles({
  task,
  reveal,
  initialFile,
  headerActionsTarget,
  onFileSelected,
  onReference,
  onEditingChange,
  onClose,
  onExpand,
  expanded = false,
}: {
  task: Task
  reveal?: { path: string; line: number; checkoutId?: string; requestId: string }
  initialFile?: RightPaneFile
  headerActionsTarget?: HTMLElement | null
  onFileSelected?: (file: RightPaneFile | null) => void
  onEditingChange?: (editing: boolean) => void
  onReference?: (text: string) => void
  onClose?: () => void
  onExpand?: () => void
  expanded?: boolean
}) {
  const uiText = useInterfaceText()
  const { request, connected, connection, projectRtfPreviewSupported, projectFilePagingSupported } =
    useSelectedWorkspace((store) => ({
      request: store.request,
      connected: store.connected,
      connection: store.connection,
      projectRtfPreviewSupported: store.snapshot?.projectRtfPreviewSupported === true,
      projectFilePagingSupported: store.snapshot?.projectFilePagingSupported === true,
    }))
  const { openExternalLink } = useStudioHost()
  const [readError, setReadError] = useApplicationState('')
  const [focusedLine, setFocusedLine] = useApplicationState<number | undefined>(initialFile?.line)
  const [focusRevision, setFocusRevision] = useApplicationState(0)
  const [selected, setSelected] = useApplicationState(initialFile?.path ?? '')
  const [openTabs, setOpenTabs] = useState<Array<{ path: string; pinned: boolean }>>(() =>
    initialFile?.path ? [{ path: initialFile.path, pinned: false }] : [],
  )
  const [folder, setFolder] = useApplicationState('')
  const [showTree, setShowTree] = useApplicationState(false)
  const treeVisible = !headerActionsTarget || !selected || showTree
  const [checkoutId, setCheckoutId] = useApplicationState<string | undefined>(
    initialFile?.checkoutId,
  )
  const [preview, setPreview] = useApplicationState<{
    key: string
    size?: number
    complete: boolean
    legacyEncoding?: boolean
    startLine: number
    hasMore: boolean
    cursor?: string
    nextCursor?: string
  } | null>(null)
  const [fullRead, setFullRead] = useApplicationState(false)
  const openFileTab = useCallback(
    (path: string, pinned: boolean, line?: number) => {
      setOpenTabs((current) => {
        const existing = current.find((tab) => tab.path === path)
        if (existing) {
          return pinned && !existing.pinned
            ? current.map((tab) => (tab.path === path ? { ...tab, pinned: true } : tab))
            : current
        }
        if (pinned) return [...current, { path, pinned: true }]
        const previewIdx = current.findIndex((tab) => !tab.pinned)
        if (previewIdx >= 0) {
          const next = [...current]
          next[previewIdx] = { path, pinned: false }
          return next
        }
        return [...current, { path, pinned: false }]
      })
      setSelected(path)
      setFullRead(false)
      setFocusedLine(line)
      setFocusRevision((value) => value + 1)
      onFileSelected?.({ path, line, checkoutId })
    },
    [checkoutId, onFileSelected, setFullRead, setFocusedLine, setFocusRevision, setSelected],
  )
  const closeFileTab = useCallback(
    (path: string) => {
      setOpenTabs((current) => {
        const next = current.filter((tab) => tab.path !== path)
        if (selected === path) {
          const fallback = next.at(-1)?.path ?? ''
          setSelected(fallback)
          onFileSelected?.(fallback ? { path: fallback, checkoutId } : null)
        }
        return next
      })
    },
    [checkoutId, onFileSelected, selected, setSelected],
  )
  const closeOtherFileTabs = useCallback(
    (keepPath: string) => {
      setOpenTabs((current) => current.filter((tab) => tab.path === keepPath))
      if (selected !== keepPath) {
        setSelected(keepPath)
        onFileSelected?.({ path: keepPath, checkoutId })
      }
    },
    [checkoutId, onFileSelected, selected, setSelected],
  )
  const [copiedPath, setCopiedPath] = useState(false)
  const [tablePreviewKey, setTablePreviewKey] = useApplicationState('')
  const [rtfSourceKey, setRtfSourceKey] = useApplicationState('')
  const [rtfPages, setRtfPages] = useApplicationState<readonly (readonly RtfSpan[])[] | undefined>(
    undefined,
  )
  const [documentPage, setDocumentPage] = useApplicationState(0)
  const [textPreview, setTextPreview] = useApplicationState<
    { key: string; enabled: boolean } | undefined
  >(undefined)
  useEffect(() => {
    if (!reveal) return
    setCheckoutId(reveal.checkoutId)
    setFolder('')
    setSelected(reveal.path)
    setFocusedLine(reveal.line)
    setFocusRevision((value) => value + 1)
    setFullRead(false)
    onFileSelected?.({ path: reveal.path, line: reveal.line, checkoutId: reveal.checkoutId })
  }, [reveal?.requestId])
  const previewFolder = (path: string) => {
    setFolder(path)
    setSelected('')
    setFullRead(false)
    setFocusedLine(undefined)
    setShowTree(!!path)
    onFileSelected?.(null)
  }
  const draftScope = JSON.stringify([
    connection?.runtimeId,
    connection?.address,
    connection?.token,
    task.id,
    checkoutId,
    task.repositoryId,
    task.execution,
    task.checkoutBranch,
    task.existingWorktreePath,
    task.delegation?.checkoutId,
  ])
  const draftKey = JSON.stringify([draftScope, selected])
  const fileViewKey = JSON.stringify([
    connection?.runtimeId ?? connection?.address,
    task.id,
    task.repositoryId,
    checkoutId,
    selected,
  ])
  const delimitedText = /\.(csv|tsv)$/i.test(selected)
  const sheetPreview = isSpreadsheet(selected) && (!delimitedText || tablePreviewKey === draftKey)
  useSyncExternalStore(drafts.subscribe, drafts.snapshot, drafts.snapshot)
  const imageFile = markdownMediaKind(selected) === 'image'
  const rtfFile = projectRtfPreviewSupported && /\.rtf$/i.test(selected)
  const rtfPreview = rtfFile && rtfSourceKey !== draftKey && !drafts.get(draftKey)
  const visibleDocumentPage = Math.min(documentPage, (rtfPages?.length ?? 1) - 1)
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const sourceRef = useRef({ request, taskId: task.id, draftScope })
  sourceRef.current = { request, taskId: task.id, draftScope }
  const reads = useRef(0)
  useEffect(
    () => () => {
      reads.current++
    },
    [],
  )
  const [contents, setContents] = useApplicationState('')
  const isNotebook = /\.ipynb$/i.test(selected)
  const formattedText = useMemo(() => {
    if (preview?.key !== draftKey || !preview.complete || focusedLine || drafts.get(draftKey))
      return undefined
    if (isNotebook) return notebookMarkdown(contents)
    return /\.(?:md|markdown)$/i.test(selected) ? contents : undefined
  }, [contents, draftKey, focusedLine, isNotebook, preview, selected])
  const formatted =
    formattedText !== undefined &&
    (textPreview?.key === fileViewKey
      ? textPreview.enabled
      : (formattedFileViews.get(fileViewKey)?.formatted ?? isNotebook))
  const linked = task.linkedCheckouts?.find((link) => link.id === checkoutId)
  const readOnly =
    !preview?.complete || (checkoutId !== undefined && linked?.access !== 'edit') || !!task.example
  const [loading, setLoading] = useApplicationState(false)
  const [revision, setRevision] = useApplicationState(0)
  const pages = useFilePages(
    JSON.stringify([draftKey, focusedLine, focusRevision, fullRead, revision, rtfPreview]),
  )
  const cursor = projectFilePagingSupported ? pages.cursor : undefined
  const editing = useRef(false)
  const editingPath = useRef('')
  const editingScope = useRef('')
  const editGeneration = useRef(0)
  if (
    editingPath.current &&
    (editingPath.current !== selected || editingScope.current !== draftScope)
  ) {
    editing.current = false
    editingPath.current = ''
    editGeneration.current += 1
  }
  const changedEditing = useCallback(
    (path: string, value: boolean) => {
      if (value && path !== selectedRef.current) return
      if (!value && path !== editingPath.current) return
      if (
        path === selectedRef.current &&
        (editing.current !== value || (value && editingPath.current !== path))
      )
        editGeneration.current += 1
      editing.current = value
      editingPath.current = value ? path : ''
      editingScope.current = value ? draftScope : ''
      onEditingChange?.(value)
    },
    [onEditingChange, draftScope],
  )
  const refreshAfterSave = useCallback(() => setRevision((value) => value + 1), [])
  useEffect(() => {
    setContents('')
    setPreview(null)
    setRtfPages(undefined)
    setDocumentPage(0)
    setReadError('')
    setLoading(!!selected)
  }, [selected, draftScope, cursor, fullRead, rtfPreview])
  useEffect(() => {
    onEditingChange?.(false)
  }, [selected, draftScope, onEditingChange])
  const refresh = useCallback(async () => {
    const attempt = ++reads.current
    if (!selected || (editing.current && editingPath.current === selected)) return
    const generation = editGeneration.current
    const current = () =>
      attempt === reads.current &&
      selectedRef.current === selected &&
      sourceRef.current.request === request &&
      sourceRef.current.taskId === task.id &&
      sourceRef.current.draftScope === draftScope
    try {
      if (imageFile || (sheetPreview && !drafts.get(draftKey))) {
        setReadError('')
        return
      }
      const result = await request(
        '/api/tasks/files/read',
        {
          id: task.id,
          path: selected,
          checkoutId,
          preview: rtfPreview
            ? { format: 'rtf' }
            : {
                ...(cursor ? { cursor } : { startLine: fullRead ? 1 : (focusedLine ?? 1) }),
                maxBytes: fullRead ? 1024 * 1024 : 256 * 1024,
              },
        },
        responses.projectFile,
      )
      if (
        current() &&
        !(editing.current && editingPath.current === selected) &&
        generation === editGeneration.current
      ) {
        const complete =
          result.complete === true &&
          result.truncated === false &&
          result.encoding === undefined &&
          result.startLine === 1 &&
          result.size !== undefined &&
          result.size <= 1024 * 1024
        setContents(
          result.complete === undefined ? result.contents.slice(0, 200000) : result.contents,
        )
        setRtfPages(result.document)
        setPreview({
          key: draftKey,
          size: result.size,
          complete,
          legacyEncoding: result.encoding !== undefined,
          startLine: result.startLine ?? 1,
          hasMore: result.hasMore === true,
          cursor: projectFilePagingSupported ? result.cursor : undefined,
          nextCursor: projectFilePagingSupported ? result.nextCursor : undefined,
        })
        setReadError('')
      }
    } catch (cause: unknown) {
      if (
        current() &&
        !(editing.current && editingPath.current === selected) &&
        generation === editGeneration.current
      )
        setReadError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (current()) setLoading(false)
    }
  }, [
    request,
    task.id,
    selected,
    revision,
    imageFile,
    sheetPreview,
    draftScope,
    checkoutId,
    focusedLine,
    focusRevision,
    fullRead,
    cursor,
    rtfPreview,
    projectFilePagingSupported,
  ])
  useLiveRefresh(connected, refresh)
  const openOriginal = () => {
    const preview = openExternalLink ? null : window.open('about:blank', '_blank')
    if (preview) preview.opener = null
    void request('/api/tasks/files/share', { taskId: task.id, path: selected }, taskFileShareSchema)
      .then(async ({ url }) => {
        if (!connection) throw new Error('Reconnect to open this file.')
        const address = createRuntimeClient(connection).url(url)
        if (openExternalLink) await openExternalLink(address)
        else if (preview) preview.location.href = address
        else throw new Error('Allow popups to open this file.')
      })
      .catch((cause: unknown) => {
        preview?.close()
        if (selectedRef.current === selected)
          setReadError(cause instanceof Error ? cause.message : String(cause))
      })
  }
  const [fileActionsSlot, setFileActionsSlot] = useState<HTMLDivElement | null>(null)
  const [discarding, setDiscarding] = useState<FileDraft>()
  const headerActions = (
    <div className="ml-auto flex shrink-0 items-center gap-1">
      {headerActionsTarget && (
        <div ref={setFileActionsSlot} className="flex shrink-0 items-center gap-1" />
      )}
      {selected && (
        <IconButton
          label={copiedPath ? 'Path copied' : 'Copy relative path'}
          className="size-7"
          onClick={() => {
            void copyTextToClipboard(selected).then(() => {
              setCopiedPath(true)
              setTimeout(() => setCopiedPath(false), 1500)
            })
          }}
        >
          {copiedPath ? <Check size={14} /> : <Copy size={14} />}
        </IconButton>
      )}
      {headerActionsTarget && selected && (
        <IconButton
          label={showTree ? 'Hide file tree' : 'Show file tree'}
          aria-pressed={showTree}
          className="size-7"
          onClick={() => setShowTree(!showTree)}
        >
          <ListTree size={14} />
        </IconButton>
      )}
      {checkoutId && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setCheckoutId(undefined)
            setFolder('')
            setSelected('')
            onFileSelected?.(null)
            setFocusedLine(undefined)
            setFullRead(false)
          }}
        >
          <span className={headerActionsTarget ? 'sr-only' : undefined}>Show primary checkout</span>
          {headerActionsTarget && <FolderOpen size={14} aria-hidden />}
        </Button>
      )}
      <IconButton
        label="Refresh files"
        className="size-7"
        disabled={!connected || loading}
        onClick={() => setRevision((value) => value + 1)}
      >
        <RefreshCw size={14} />
      </IconButton>
      {onExpand && (
        <IconButton
          label={expanded ? 'Restore side panel' : 'Expand viewer'}
          aria-pressed={expanded}
          className="size-7"
          onClick={onExpand}
        >
          {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </IconButton>
      )}
    </div>
  )
  return (
    <section
      className={
        headerActionsTarget
          ? 'flex h-full min-w-0 flex-col'
          : 'flex h-full min-w-0 flex-col bg-background'
      }
      aria-label="Project files"
    >
      {headerActionsTarget ? (
        createPortal(headerActions, headerActionsTarget)
      ) : (
        <header className="studio-thread-tools-header flex h-12 shrink-0 items-center gap-2 border-b px-3 text-xs font-medium">
          <FolderOpen size={16} className="text-muted-foreground" aria-hidden />
          <h2 className="min-w-0 flex-1 truncate">Project files</h2>
          {headerActions}
          {onClose && (
            <IconButton label="Close viewer" className="size-7" onClick={onClose}>
              <X size={14} />
            </IconButton>
          )}
        </header>
      )}
      {delimitedText && !drafts.get(draftKey) && (
        <div className="border-b px-3 py-1">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setTablePreviewKey(sheetPreview ? '' : draftKey)
            }}
          >
            {sheetPreview ? 'Text view' : 'Table preview'}
          </Button>
        </div>
      )}
      {drafts.entries().length > 0 && (
        <div
          className="flex max-h-[min(12rem,30dvh)] shrink-0 flex-wrap gap-2 overflow-auto overscroll-contain border-b px-3 py-2 text-xs"
          aria-label="Unsaved file drafts"
        >
          <span>Unsaved drafts stay in this window. Save or download before closing.</span>
          {drafts.entries().map(({ key, scope, path, draft }) => (
            <div key={key} className="flex w-full flex-wrap items-center gap-2">
              {scope === draftScope ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (folder && !path.startsWith(`${folder}/`)) setFolder('')
                    setSelected(path)
                    setFullRead(true)
                    onFileSelected?.({ path, checkoutId })
                  }}
                >
                  Recover draft: {path}
                </Button>
              ) : (
                <span>Draft from another thread or checkout: {path}</span>
              )}
              {draft.saving && <span>{uiText('Saving…')}</span>}
              {draft.error && <span role="alert">{draft.error}</span>}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const url = URL.createObjectURL(
                    new Blob([draft.contents], { type: 'text/plain;charset=utf-8' }),
                  )
                  const link = document.createElement('a')
                  link.href = url
                  link.download = path.split('/').pop() || 'draft.txt'
                  link.click()
                  setTimeout(() => URL.revokeObjectURL(url), 1000)
                }}
              >
                Download draft: {path}
              </Button>
              {discarding === draft ? (
                <ConfirmDiscardDraft
                  path={path}
                  onDiscard={() => {
                    setDiscarding(undefined)
                    drafts.discard(key)
                  }}
                  onKeep={() => setDiscarding(undefined)}
                />
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={draft.saving || drafts.isEditing(key)}
                  onClick={() => setDiscarding(draft)}
                >
                  Discard draft: {path}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          role="region"
          aria-label={uiText('File preview')}
          className={selected ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}
        >
          {openTabs.length > 1 && (
            <div
              role="tablist"
              aria-label="Open project files"
              className="flex shrink-0 items-center gap-1 overflow-x-auto border-b bg-surface-l2/50 px-2 py-1"
            >
              {openTabs.map((tab) => {
                const isActive = tab.path === selected
                const name = tab.path.split('/').at(-1) || tab.path
                return (
                  <ContextMenu.Root key={tab.path}>
                    <ContextMenu.Trigger asChild>
                      <div
                        className={`group flex max-w-44 shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-xs ${
                          isActive
                            ? 'border-border-default bg-background font-medium text-foreground'
                            : 'border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                        }`}
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={isActive}
                          title={
                            tab.pinned
                              ? tab.path
                              : `${tab.path} (Preview. Double-click to keep open.)`
                          }
                          className={`min-w-0 truncate text-left ${tab.pinned ? '' : 'italic'}`}
                          onClick={() => openFileTab(tab.path, tab.pinned)}
                          onDoubleClick={() => openFileTab(tab.path, true)}
                        >
                          {name}
                        </button>
                        <button
                          type="button"
                          aria-label={`Close ${name}`}
                          className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          onClick={() => closeFileTab(tab.path)}
                        >
                          <X size={11} aria-hidden="true" />
                        </button>
                      </div>
                    </ContextMenu.Trigger>
                    <MenuContent>
                      <MenuItem onSelect={() => void copyTextToClipboard(tab.path)}>
                        Copy relative path
                      </MenuItem>
                      <MenuItem onSelect={() => closeFileTab(tab.path)}>Close</MenuItem>
                      {openTabs.length > 1 && (
                        <MenuItem onSelect={() => closeOtherFileTabs(tab.path)}>
                          Close others
                        </MenuItem>
                      )}
                    </MenuContent>
                  </ContextMenu.Root>
                )
              })}
            </div>
          )}
          {selected ? (
            <>
              {rtfFile && !drafts.get(draftKey) && (
                <div className="flex border-b p-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setRtfSourceKey(rtfPreview ? draftKey : '')
                      setFullRead(false)
                    }}
                  >
                    {rtfPreview ? 'Show RTF source' : 'Show formatted preview'}
                  </Button>
                </div>
              )}
              {formattedText !== undefined && !drafts.get(draftKey) && (
                <div className="flex border-b p-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      rememberFormattedFile(fileViewKey, { formatted: !formatted })
                      setTextPreview({ key: fileViewKey, enabled: !formatted })
                    }}
                  >
                    {formatted ? uiText('Show source') : uiText('Show formatted preview')}
                  </Button>
                </div>
              )}
              {readError && !drafts.get(draftKey) ? (
                <div role="alert" className="space-y-3 p-4 text-sm">
                  <p>{readError}</p>
                  <div className="flex gap-2">
                    <Button
                      disabled={!connected || loading}
                      onClick={() => setRevision((value) => value + 1)}
                    >
                      Retry file
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!connected || !!checkoutId}
                      onClick={openOriginal}
                    >
                      Open in browser
                    </Button>
                  </div>
                </div>
              ) : loading && !drafts.get(draftKey) ? (
                <p className="p-4 text-xs text-muted-foreground">Loading file…</p>
              ) : sheetPreview && !drafts.get(draftKey) ? (
                <ProjectSpreadsheet
                  key={JSON.stringify([draftScope, selected])}
                  taskId={task.id}
                  checkoutId={checkoutId}
                  path={selected}
                  revision={revision}
                />
              ) : imageFile ? (
                <ProjectImagePreview
                  taskId={task.id}
                  checkoutId={checkoutId}
                  path={selected}
                  onOpenOriginal={openOriginal}
                  refreshRevision={revision}
                />
              ) : formatted && !drafts.get(draftKey) ? (
                <FormattedFile
                  scope={fileViewKey}
                  path={selected}
                  text={formattedText ?? ''}
                  onReference={onReference}
                />
              ) : rtfPreview && rtfPages ? (
                <div
                  className="min-h-0 flex-1 overflow-auto px-4 py-3"
                  role="region"
                  aria-label="Formatted RTF preview"
                >
                  {rtfPages.length > 1 && (
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={visibleDocumentPage === 0}
                        onClick={() => setDocumentPage(visibleDocumentPage - 1)}
                      >
                        Previous page
                      </Button>
                      <span>
                        {visibleDocumentPage + 1} / {rtfPages.length}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={visibleDocumentPage + 1 === rtfPages.length}
                        onClick={() => setDocumentPage(visibleDocumentPage + 1)}
                      >
                        Next page
                      </Button>
                    </div>
                  )}
                  <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                    {rtfPages[visibleDocumentPage]?.map((span, index) => (
                      <span
                        key={index}
                        style={{
                          fontWeight: span.bold ? 'bold' : undefined,
                          fontStyle: span.italic ? 'italic' : undefined,
                          textDecoration: span.underline ? 'underline' : undefined,
                        }}
                      >
                        {span.text}
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {preview && (!preview.complete || pages.hasPrevious) && (
                    <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs text-muted-foreground">
                      <span>
                        Read-only preview starting at line {preview.startLine}.{' '}
                        {preview.size === undefined
                          ? 'Update the runtime for bounded file reads.'
                          : `${preview.size} bytes total.`}
                        {!preview.cursor &&
                          preview.hasMore &&
                          !contents.includes('\n') &&
                          ' Update the runtime to page through this file.'}
                      </span>
                      {!preview.legacyEncoding &&
                        preview.size !== undefined &&
                        preview.size <= 1024 * 1024 && (
                          <Button size="sm" variant="outline" onClick={() => setFullRead(true)}>
                            Load complete file to edit
                          </Button>
                        )}
                      {pages.hasPrevious && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!connected}
                          onClick={pages.previous}
                        >
                          Previous page
                        </Button>
                      )}
                      {preview.cursor && preview.nextCursor && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!connected}
                          onClick={() => pages.next(preview.cursor!, preview.nextCursor!)}
                        >
                          Next page
                        </Button>
                      )}
                      {!preview.cursor && preview.hasMore && contents.includes('\n') && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setFocusedLine(preview.startLine + (contents.match(/\n/g)?.length ?? 0))
                            setFocusRevision((value) => value + 1)
                            setFullRead(false)
                          }}
                        >
                          Next lines
                        </Button>
                      )}
                    </div>
                  )}
                  <HighlightedFile
                    key={draftKey}
                    actionsTarget={headerActionsTarget ? fileActionsSlot : undefined}
                    draftKey={draftKey}
                    onEditingChange={changedEditing}
                    onSavedElsewhere={refreshAfterSave}
                    path={selected}
                    contents={contents}
                    focusedLine={
                      focusedLine && preview && !cursor
                        ? focusedLine - preview.startLine + 1
                        : undefined
                    }
                    focusRevision={focusRevision}
                    readOnly={readOnly}
                    onReference={preview?.startLine === 1 && !cursor ? onReference : undefined}
                    onSave={async (next, expectedContents) => {
                      const source = { request, taskId: task.id, draftScope }
                      const readGeneration = reads.current
                      await source.request(
                        '/api/tasks/files/write',
                        {
                          id: source.taskId,
                          checkoutId,
                          path: selected,
                          contents: next,
                          expectedContents,
                        },
                        responses.projectFile,
                      )
                      if (
                        selectedRef.current === selected &&
                        sourceRef.current.draftScope === source.draftScope &&
                        sourceRef.current.taskId === source.taskId &&
                        sourceRef.current.request === source.request &&
                        reads.current === readGeneration
                      )
                        setContents(next)
                    }}
                  />
                </>
              )}
            </>
          ) : (
            <div className="studio-panel-empty my-auto">
              <FileText className="studio-panel-empty-icon" aria-hidden="true" />
              <h3 className="text-sm font-medium">No file selected</h3>
              <p className="text-xs text-muted-foreground">
                Pick a file from the tree to preview it.
              </p>
            </div>
          )}
        </div>
        <ResizableSidebar
          preference="projectFilesSidebarWidth"
          resizable={treeVisible && !!selected}
          side="left"
          label="project file tree"
          maxFraction={0.4}
          maxWidth={640}
          aria-label="Project file tree"
          className={
            !treeVisible
              ? 'hidden'
              : selected
                ? 'order-first flex min-h-0 flex-col border-r border-border-hairline'
                : 'order-first flex min-h-0 flex-1 flex-col'
          }
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
            <ProjectFileBrowser
              key={JSON.stringify([draftScope, folder])}
              taskId={task.id}
              checkoutId={checkoutId}
              revision={revision}
              folder={folder}
              onPreviewFolder={previewFolder}
              selected={selected}
              changedFiles={checkoutId ? [] : task.files}
              onSelect={(path, line) => openFileTab(path, false, line)}
              onOpenInNewTab={(path) => openFileTab(path, true)}
            />
          </div>
        </ResizableSidebar>
      </div>
    </section>
  )
}
