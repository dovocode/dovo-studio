import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Copy,
  Download,
  Eye,
  FileText,
  MessageSquarePlus,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { Badge, Button, Checkbox, Input, Kbd, MessageResponse, Textarea } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { randomUUID } from '@dovo/protocol'
import { LAUNCHER_FOOTER_BAR, LAUNCHER_HEADER_BAR } from './launcher-thread-style'
import {
  NOTE_STARTER_TEMPLATES,
  parseNotesBackup,
  serializeNotesBackupJson,
  sortLauncherNotes,
} from './launcher-refinements'

type NoteItem = {
  id: string
  title: string
  text: string
  updatedAt: number
  pinned?: boolean
}

const LEGACY_KEY = 'dovo:launcher:scratchpad'
const STORAGE_KEY = 'dovo:launcher:notes-v2'

function loadNotes(): NoteItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed) && parsed.length) {
        return parsed.filter(
          (item): item is NoteItem =>
            !!item &&
            typeof item === 'object' &&
            typeof (item as NoteItem).id === 'string' &&
            typeof (item as NoteItem).text === 'string',
        )
      }
    }
    const legacy = localStorage.getItem(LEGACY_KEY) ?? ''
    return [{ id: 'default', title: 'Scratchpad', text: legacy, updatedAt: Date.now() }]
  } catch {
    return [{ id: 'default', title: 'Scratchpad', text: '', updatedAt: Date.now() }]
  }
}

export function appendToFloatingNote(text: string) {
  const notes = loadNotes()
  const first = notes[0] ?? {
    id: 'default',
    title: 'Scratchpad',
    text: '',
    updatedAt: Date.now(),
  }
  const updated: NoteItem = {
    ...first,
    text: [first.text, text].filter(Boolean).join('\n\n'),
    updatedAt: Date.now(),
  }
  const next = [updated, ...notes.slice(1)]
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // ignore storage errors
  }
}

function slugifyNoteTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'floating-note'
}

export function toggleChecklistLine(markdown: string, lineIndex: number): string {
  const lines = markdown.split(/\r?\n/)
  const line = lines[lineIndex]
  if (line === undefined) return markdown
  const match = line.match(/^(\s*[-*+]\s+\[)([ xX])(\]\s*.*)$/)
  if (!match) return markdown
  const nextMark = match[2] === ' ' ? 'x' : ' '
  lines[lineIndex] = `${match[1]}${nextMark}${match[3]}`
  return lines.join('\n')
}

export function filterLauncherNotes(notes: readonly NoteItem[], query: string): NoteItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...notes]
  return notes.filter(
    (note) => note.title.toLowerCase().includes(q) || note.text.toLowerCase().includes(q),
  )
}

export function LauncherNotes({
  back,
  ask,
  prompt,
}: {
  back: () => void
  ask: (context: string) => void
  prompt: (text: string) => void
}) {
  const uiText = useInterfaceText()

  const [notes, setNotes] = useState<NoteItem[]>(loadNotes)
  const [activeId, setActiveId] = useState<string>(() => loadNotes()[0]?.id ?? 'default')
  const [searchQuery, setSearchQuery] = useState('')
  const [previewMode, setPreviewMode] = useState(false)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [backupNotice, setBackupNotice] = useState('')
  const importInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const filteredNotes = sortLauncherNotes(filterLauncherNotes(notes, searchQuery))
  const current =
    filteredNotes.find((n) => n.id === activeId) ??
    notes.find((n) => n.id === activeId) ??
    filteredNotes[0] ??
    notes[0]!

  useEffect(() => {
    textareaRef.current?.focus()
  }, [activeId])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(notes))
    } catch {
      // ignore storage errors
    }
  }, [notes])

  const updateCurrent = (patch: Partial<NoteItem>) => {
    setNotes((prev) =>
      prev.map((item) =>
        item.id === current.id ? { ...item, ...patch, updatedAt: Date.now() } : item,
      ),
    )
  }

  const createNote = (template?: { title: string; text: string }) => {
    const id = randomUUID()
    const next: NoteItem = {
      id,
      title: template?.title ?? `Note ${notes.length + 1}`,
      text: template?.text ?? '',
      updatedAt: Date.now(),
    }
    setNotes((prev) => [...prev, next])
    setActiveId(id)
    setTemplatesOpen(false)
    setConfirmClear(false)
  }

  const exportAllNotes = () => {
    const payload = serializeNotesBackupJson(notes)
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `dovo-notes-backup-${new Date().toISOString().slice(0, 10)}.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setBackupNotice(`Exported ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}.`)
  }

  const importNotesFile = async (file: File) => {
    try {
      const raw = await file.text()
      const imported = parseNotesBackup(raw, randomUUID, file.name.replace(/\.[^.]+$/, ''))
      if (!imported.length) {
        setBackupNotice('No notes found in file.')
        return
      }
      setNotes((prev) => {
        const existingIds = new Set(prev.map((item) => item.id))
        const deduped = imported.map((item) =>
          existingIds.has(item.id) ? { ...item, id: randomUUID() } : item,
        )
        return [...prev, ...deduped]
      })
      setActiveId(imported[0]!.id)
      setBackupNotice(`Imported ${imported.length} ${imported.length === 1 ? 'note' : 'notes'}.`)
    } catch {
      setBackupNotice('Could not read backup file.')
    }
  }

  const deleteNote = (id: string) => {
    if (notes.length <= 1) return
    const remaining = notes.filter((n) => n.id !== id)
    setNotes(remaining)
    if (activeId === id) setActiveId(remaining[0]!.id)
  }

  const trimmed = current.text.trim()
  const words = trimmed ? trimmed.split(/\s+/).length : 0
  const chars = current.text.length

  return (
    <section
      className="flex h-full flex-col"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          back()
        }
      }}
    >
      <header className={LAUNCHER_HEADER_BAR}>
        <Button size="icon-sm" variant="ghost" aria-label={uiText('Back')} onClick={back}>
          <ArrowLeft size={15} />
        </Button>
        <h2 className="flex-1 text-xs font-semibold tracking-tight text-ink-primary">
          Floating Notes
        </h2>
        <Button
          size="sm"
          variant={current.pinned ? 'secondary' : 'outline'}
          className="h-7 gap-1 px-2 text-micro"
          aria-pressed={Boolean(current.pinned)}
          onClick={() => updateCurrent({ pinned: !current.pinned })}
        >
          {current.pinned ? <PinOff size={12} /> : <Pin size={12} />}
          {current.pinned ? 'Unpin' : 'Pin'}
        </Button>
        <Button
          size="sm"
          variant={templatesOpen ? 'secondary' : 'outline'}
          className="h-7 gap-1 px-2 text-micro"
          aria-expanded={templatesOpen}
          onClick={() => setTemplatesOpen((v) => !v)}
        >
          <FileText size={12} /> {uiText('Templates')}
        </Button>
        <Button
          size="sm"
          variant={previewMode ? 'secondary' : 'outline'}
          className="h-7 gap-1 px-2 text-micro"
          aria-pressed={previewMode}
          onClick={() => setPreviewMode((value) => !value)}
        >
          {previewMode ? <Pencil size={12} /> : <Eye size={12} />}
          {previewMode ? uiText('Edit') : uiText('Preview')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-7 gap-1 px-2 text-micro"
          onClick={() => createNote()}
        >
          <Plus size={12} /> New Note
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1 px-2 text-micro"
          title="Export all notes as JSON backup"
          onClick={exportAllNotes}
        >
          <Download size={12} /> Export all
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 gap-1 px-2 text-micro"
          title="Import notes from JSON or Markdown"
          onClick={() => importInputRef.current?.click()}
        >
          <Upload size={12} /> Import
        </Button>
        <input
          ref={importInputRef}
          type="file"
          accept=".json,.md,.markdown,text/markdown,application/json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void importNotesFile(file)
          }}
        />
        <Badge variant="secondary" className="px-1.5 py-0 text-micro font-normal">
          Auto-saved
        </Badge>
      </header>
      {templatesOpen && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border-hairline bg-surface-l2/50 px-3 py-1.5 text-micro">
          <span className="text-ink-tertiary">New from template:</span>
          {NOTE_STARTER_TEMPLATES.map((tpl) => (
            <Button
              key={tpl.id}
              type="button"
              size="sm"
              variant="outline"
              className="h-6 px-2 text-micro"
              onClick={() => createNote({ title: tpl.title, text: tpl.text })}
            >
              {tpl.label}
            </Button>
          ))}
        </div>
      )}
      {backupNotice && (
        <p
          role="status"
          className="border-b border-border-hairline bg-surface-l1/60 px-3 py-1 text-micro text-ink-secondary"
        >
          {backupNotice}
        </p>
      )}
      <div className="flex items-center gap-2 border-b border-border-hairline bg-surface-l1/60 px-3 py-1.5">
        <div className="relative w-40 shrink-0">
          <Search
            size={12}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-ink-tertiary"
          />
          <Input
            type="search"
            aria-label="Search notes"
            placeholder="Search notes…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-7 pl-6 pr-2 text-micro"
          />
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {filteredNotes.map((note) => {
            const active = note.id === current.id
            return (
              <div
                key={note.id}
                className={
                  'inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-inner)] px-2 py-1 text-micro font-medium transition-colors ' +
                  (active
                    ? 'bg-surface-l3 text-ink-primary ring-1 ring-inset ring-border-default'
                    : 'text-ink-tertiary hover:bg-control-hover hover:text-ink-primary')
                }
              >
                <button
                  type="button"
                  className="inline-flex max-w-28 items-center gap-1 truncate"
                  onClick={() => {
                    setActiveId(note.id)
                    setConfirmClear(false)
                  }}
                >
                  {note.pinned && (
                    <Pin size={10} className="shrink-0 text-ink-accent" aria-hidden="true" />
                  )}
                  <span className="truncate">{note.title || 'Untitled'}</span>
                </button>
                {notes.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Delete ${note.title}`}
                    className="opacity-60 hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => deleteNote(note.id)}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            )
          })}
          {filteredNotes.length === 0 && (
            <span className="text-micro text-ink-tertiary">No matching notes</span>
          )}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        <input
          aria-label="Note title"
          className="border-none bg-transparent px-1 text-sm font-semibold text-ink-primary placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-border-focus"
          placeholder="Note title…"
          value={current.title}
          onChange={(e) => updateCurrent({ title: e.target.value })}
        />
        {previewMode ? (
          <div className="min-h-0 flex-1 overflow-y-auto rounded-[var(--radius-card)] border border-border-hairline bg-surface-l1/40 p-3.5 text-sm leading-relaxed">
            {current.text.split(/\r?\n/).some((line) => /^\s*[-*+]\s+\[[ xX]\]\s*/.test(line)) ? (
              <div className="space-y-1.5">
                {current.text.split(/\r?\n/).map((line, lineIndex) => {
                  const taskMatch = line.match(/^(\s*[-*+]\s+\[)([ xX])(\]\s*)(.*)$/)
                  if (taskMatch) {
                    const checked = taskMatch[2] !== ' '
                    return (
                      <label
                        key={lineIndex}
                        className="flex cursor-pointer items-start gap-2 text-sm text-ink-primary"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() =>
                            updateCurrent({ text: toggleChecklistLine(current.text, lineIndex) })
                          }
                          className="mt-1"
                        />
                        <span className={checked ? 'line-through opacity-60' : undefined}>
                          {taskMatch[4]}
                        </span>
                      </label>
                    )
                  }
                  return line.trim() ? (
                    <MessageResponse key={lineIndex}>{line}</MessageResponse>
                  ) : (
                    <div key={lineIndex} className="h-2" />
                  )
                })}
              </div>
            ) : trimmed ? (
              <MessageResponse>{current.text}</MessageResponse>
            ) : (
              <p className="text-xs text-ink-tertiary">Nothing to preview yet.</p>
            )}
          </div>
        ) : (
          <Textarea
            ref={textareaRef}
            aria-label="Scratchpad notes"
            placeholder="Jot down quick notes, snippets, or meeting thoughts…"
            className="min-h-0 flex-1 resize-none p-3.5 text-sm leading-relaxed"
            value={current.text}
            onChange={(e) => {
              updateCurrent({ text: e.target.value })
              setCopied(false)
              setConfirmClear(false)
            }}
          />
        )}
      </div>
      <footer className={LAUNCHER_FOOTER_BAR}>
        <span>
          {words} {words === 1 ? 'word' : 'words'} · {chars} chars
        </span>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            disabled={!trimmed}
            onClick={() => {
              const md = `# ${current.title || 'Untitled'}\n\n${current.text}\n`
              const url = URL.createObjectURL(
                new Blob([md], { type: 'text/markdown;charset=utf-8' }),
              )
              const link = document.createElement('a')
              link.href = url
              link.download = `${slugifyNoteTitle(current.title)}.md`
              link.click()
              setTimeout(() => URL.revokeObjectURL(url), 1000)
            }}
          >
            <Download size={13} />
            .md
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!trimmed}
            onClick={() =>
              void copyTextToClipboard(current.text).then(
                () => setCopied(true),
                () => {},
              )
            }
          >
            <Copy size={13} />
            {copied ? uiText('Copied') : uiText('Copy')}
          </Button>
          <Button size="sm" variant="outline" disabled={!trimmed} onClick={() => ask(current.text)}>
            <Sparkles size={13} />
            {uiText('Quick AI')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!trimmed}
            onClick={() => prompt(current.text)}
          >
            <MessageSquarePlus size={13} />
            {uiText('Thread')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!current.text}
            onClick={() => {
              if (!confirmClear) {
                setConfirmClear(true)
                return
              }
              updateCurrent({ text: '' })
              setConfirmClear(false)
            }}
          >
            <Trash2 size={13} />
            {confirmClear ? uiText('Confirm') : uiText('Clear')}
          </Button>
          <span className="ml-1 inline-flex items-center gap-1">
            <Kbd>Esc</Kbd>
          </span>
        </div>
      </footer>
    </section>
  )
}
