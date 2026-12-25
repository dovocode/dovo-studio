import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Copy, MessageSquarePlus, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { Badge, Button, Kbd } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { randomUUID } from '@dovo/protocol'
import { LAUNCHER_FOOTER_BAR, LAUNCHER_HEADER_BAR } from './launcher-thread-style'

type NoteItem = {
  id: string
  title: string
  text: string
  updatedAt: number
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
  const [copied, setCopied] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const current = notes.find((n) => n.id === activeId) ?? notes[0]!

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

  const createNote = () => {
    const id = randomUUID()
    const next: NoteItem = {
      id,
      title: `Note ${notes.length + 1}`,
      text: '',
      updatedAt: Date.now(),
    }
    setNotes((prev) => [...prev, next])
    setActiveId(id)
    setConfirmClear(false)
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
          variant="outline"
          className="h-7 gap-1 px-2 text-micro"
          onClick={createNote}
        >
          <Plus size={12} /> New Note
        </Button>
        <Badge variant="secondary" className="px-1.5 py-0 text-micro font-normal">
          Auto-saved
        </Badge>
      </header>
      <div className="flex items-center gap-1 overflow-x-auto border-b border-border-hairline bg-surface-l1/60 px-3 py-1.5">
        {notes.map((note) => {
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
                className="max-w-28 truncate"
                onClick={() => {
                  setActiveId(note.id)
                  setConfirmClear(false)
                }}
              >
                {note.title || 'Untitled'}
              </button>
              {notes.length > 1 && (
                <button
                  type="button"
                  aria-label={`Delete ${note.title}`}
                  className="opacity-60 hover:opacity-100"
                  onClick={() => deleteNote(note.id)}
                >
                  <X size={11} />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        <input
          aria-label="Note title"
          className="border-none bg-transparent px-1 text-sm font-semibold text-ink-primary placeholder:text-ink-tertiary focus:outline-none"
          placeholder="Note title…"
          value={current.title}
          onChange={(e) => updateCurrent({ title: e.target.value })}
        />
        <textarea
          ref={textareaRef}
          aria-label="Scratchpad notes"
          placeholder="Jot down quick notes, snippets, or meeting thoughts…"
          className="min-h-0 flex-1 resize-none rounded-[var(--radius-card)] border border-border-hairline bg-surface-l1 p-3.5 text-sm leading-relaxed text-ink-primary placeholder:text-ink-tertiary focus-visible:border-border-focus focus-visible:outline-none"
          value={current.text}
          onChange={(e) => {
            updateCurrent({ text: e.target.value })
            setCopied(false)
            setConfirmClear(false)
          }}
        />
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
            Quick AI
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
