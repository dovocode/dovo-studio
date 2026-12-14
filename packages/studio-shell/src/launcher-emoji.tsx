import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Search } from 'lucide-react'
import { Badge, Button, Input, Kbd } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'

type SymbolEntry = {
  char: string
  name: string
  category: 'Smileys' | 'Objects' | 'Dev' | 'Arrows' | 'Symbols'
  keywords: string
}

const CATALOG: readonly SymbolEntry[] = [
  // Smileys & Reactions
  { char: '😀', name: 'Grinning Face', category: 'Smileys', keywords: 'happy smile joy' },
  { char: '😄', name: 'Smiling Face', category: 'Smileys', keywords: 'happy grin laugh' },
  { char: '😅', name: 'Sweat Smile', category: 'Smileys', keywords: 'relief nervous' },
  { char: '🤔', name: 'Thinking Face', category: 'Smileys', keywords: 'hmm ponder question' },
  { char: '😎', name: 'Cool Sunglasses', category: 'Smileys', keywords: 'cool awesome' },
  { char: '🥳', name: 'Partying Face', category: 'Smileys', keywords: 'celebrate party' },
  { char: '🤯', name: 'Exploding Head', category: 'Smileys', keywords: 'mind blown shock' },
  { char: '👍', name: 'Thumbs Up', category: 'Smileys', keywords: 'approve ok yes lgtm' },
  { char: '👎', name: 'Thumbs Down', category: 'Smileys', keywords: 'no disapprove' },
  { char: '👏', name: 'Clapping Hands', category: 'Smileys', keywords: 'bravo congrats' },
  { char: '🙌', name: 'Raising Hands', category: 'Smileys', keywords: 'hooray celebrate' },
  { char: '🙏', name: 'Folded Hands', category: 'Smileys', keywords: 'please thanks' },
  { char: '👀', name: 'Eyes', category: 'Smileys', keywords: 'look review watching' },
  { char: '🔥', name: 'Fire', category: 'Smileys', keywords: 'hot lit flame' },
  { char: '✨', name: 'Sparkles', category: 'Smileys', keywords: 'magic ai shiny new' },
  { char: '🎉', name: 'Party Popper', category: 'Smileys', keywords: 'ship launch tada' },
  { char: '💯', name: 'Hundred Points', category: 'Smileys', keywords: '100 perfect' },
  { char: '❤️', name: 'Red Heart', category: 'Smileys', keywords: 'love like' },
  // Dev & Work
  { char: '🚀', name: 'Rocket', category: 'Dev', keywords: 'ship deploy launch fast' },
  { char: '🐛', name: 'Bug', category: 'Dev', keywords: 'issue defect fix' },
  { char: '🧪', name: 'Test Tube', category: 'Dev', keywords: 'test experiment spec' },
  { char: '🔧', name: 'Wrench', category: 'Dev', keywords: 'fix tool config' },
  { char: '⚙️', name: 'Gear', category: 'Dev', keywords: 'settings config engine' },
  { char: '📦', name: 'Package', category: 'Dev', keywords: 'build release bundle npm' },
  { char: '🔒', name: 'Locked', category: 'Dev', keywords: 'security auth private' },
  { char: '🔑', name: 'Key', category: 'Dev', keywords: 'token secret auth' },
  { char: '⚡', name: 'High Voltage', category: 'Dev', keywords: 'fast perf speed' },
  { char: '🧹', name: 'Broom', category: 'Dev', keywords: 'cleanup refactor tidy' },
  { char: '📝', name: 'Memo', category: 'Dev', keywords: 'docs note write' },
  { char: '📌', name: 'Pushpin', category: 'Dev', keywords: 'pin important' },
  { char: '🔍', name: 'Magnifying Glass', category: 'Dev', keywords: 'search find inspect' },
  { char: '✅', name: 'Check Mark Button', category: 'Dev', keywords: 'done pass green' },
  { char: '❌', name: 'Cross Mark', category: 'Dev', keywords: 'fail error red' },
  { char: '⚠️', name: 'Warning', category: 'Dev', keywords: 'alert caution' },
  { char: '💡', name: 'Light Bulb', category: 'Dev', keywords: 'idea tip' },
  { char: '🧠', name: 'Brain', category: 'Dev', keywords: 'ai smart think' },
  // Objects
  { char: '💻', name: 'Laptop', category: 'Objects', keywords: 'computer code mac' },
  { char: '🖥️', name: 'Desktop Computer', category: 'Objects', keywords: 'monitor screen' },
  { char: '📱', name: 'Mobile Phone', category: 'Objects', keywords: 'ios android' },
  { char: '📁', name: 'File Folder', category: 'Objects', keywords: 'directory project' },
  { char: '🔗', name: 'Link', category: 'Objects', keywords: 'url chain' },
  { char: '📋', name: 'Clipboard', category: 'Objects', keywords: 'copy paste' },
  { char: '⏱️', name: 'Stopwatch', category: 'Objects', keywords: 'timer benchmark' },
  { char: '📅', name: 'Calendar', category: 'Objects', keywords: 'date schedule' },
  // Arrows
  { char: '→', name: 'Right Arrow', category: 'Arrows', keywords: 'arrow right next to' },
  { char: '←', name: 'Left Arrow', category: 'Arrows', keywords: 'arrow left back' },
  { char: '↑', name: 'Up Arrow', category: 'Arrows', keywords: 'arrow up' },
  { char: '↓', name: 'Down Arrow', category: 'Arrows', keywords: 'arrow down' },
  { char: '↔', name: 'Left Right Arrow', category: 'Arrows', keywords: 'arrow both swap' },
  { char: '↵', name: 'Return Symbol', category: 'Arrows', keywords: 'enter return key' },
  { char: '↗', name: 'North East Arrow', category: 'Arrows', keywords: 'external link open' },
  { char: '⇒', name: 'Double Right Arrow', category: 'Arrows', keywords: 'implies fat arrow' },
  // Symbols & Keyboard
  { char: '⌘', name: 'Command Key', category: 'Symbols', keywords: 'cmd mac meta key' },
  { char: '⌥', name: 'Option Key', category: 'Symbols', keywords: 'alt opt mac key' },
  { char: '⇧', name: 'Shift Key', category: 'Symbols', keywords: 'shift mac key' },
  { char: '⌃', name: 'Control Key', category: 'Symbols', keywords: 'ctrl control key' },
  { char: '⎋', name: 'Escape Key', category: 'Symbols', keywords: 'esc key' },
  { char: '⌫', name: 'Backspace Key', category: 'Symbols', keywords: 'delete backspace key' },
  { char: '✓', name: 'Check Mark', category: 'Symbols', keywords: 'check tick yes' },
  { char: '✗', name: 'Ballot X', category: 'Symbols', keywords: 'cross x no' },
  { char: '•', name: 'Bullet', category: 'Symbols', keywords: 'dot list item' },
  { char: '·', name: 'Middle Dot', category: 'Symbols', keywords: 'separator interpunct' },
  { char: '—', name: 'Em Dash', category: 'Symbols', keywords: 'dash long typography' },
  { char: '…', name: 'Horizontal Ellipsis', category: 'Symbols', keywords: 'dots more' },
  { char: '×', name: 'Multiplication Sign', category: 'Symbols', keywords: 'times multiply' },
  { char: '÷', name: 'Division Sign', category: 'Symbols', keywords: 'divide' },
  { char: '±', name: 'Plus-Minus Sign', category: 'Symbols', keywords: 'plus minus approx' },
  { char: '≠', name: 'Not Equal', category: 'Symbols', keywords: 'neq math' },
  { char: '≤', name: 'Less Than or Equal', category: 'Symbols', keywords: 'lte math' },
  { char: '≥', name: 'Greater Than or Equal', category: 'Symbols', keywords: 'gte math' },
  { char: '∞', name: 'Infinity', category: 'Symbols', keywords: 'forever loop math' },
  { char: '©', name: 'Copyright', category: 'Symbols', keywords: 'legal symbol' },
  { char: '™', name: 'Trade Mark', category: 'Symbols', keywords: 'tm brand' },
  { char: '€', name: 'Euro Sign', category: 'Symbols', keywords: 'eur currency money' },
  { char: '£', name: 'Pound Sign', category: 'Symbols', keywords: 'gbp currency money' },
]

const STORAGE_KEY = 'dovo:launcher:recent-symbols'
const CATEGORIES = ['All', 'Smileys', 'Dev', 'Objects', 'Arrows', 'Symbols'] as const

function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

export function LauncherEmoji({ back, dismiss }: { back: () => void; dismiss: () => void }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All')
  const [recent, setRecent] = useState<string[]>(loadRecent)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [copied, setCopied] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const items = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = CATALOG.filter((item) => {
      if (category !== 'All' && item.category !== category) return false
      if (!q) return true
      return (
        item.char === q ||
        item.name.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      )
    })
    if (!q && category === 'All' && recent.length) {
      const rank = new Map(recent.map((c, idx) => [c, idx]))
      return [...list].sort((a, b) => {
        const ra = rank.get(a.char)
        const rb = rank.get(b.char)
        if (ra !== undefined && rb !== undefined) return ra - rb
        if (ra !== undefined) return -1
        if (rb !== undefined) return 1
        return 0
      })
    }
    return list
  }, [query, category, recent])

  const active = items[Math.min(selectedIndex, Math.max(0, items.length - 1))]

  const pick = (entry: SymbolEntry) => {
    const next = [entry.char, ...recent.filter((c) => c !== entry.char)].slice(0, 12)
    setRecent(next)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // ignore storage quota errors
    }
    setCopied(entry.char)
    void copyTextToClipboard(entry.char)
      .then(() => dismiss())
      .catch(() => {})
  }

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
      <header className="input-preview-drag flex items-center gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2.5">
        <Button size="icon-sm" variant="ghost" aria-label="Back" onClick={back}>
          <ArrowLeft size={15} />
        </Button>
        <Search size={15} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
        <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px]">
          Emoji & Symbols
        </Badge>
        <Input
          ref={inputRef}
          aria-label="Search emoji and symbols"
          placeholder="Search emoji, arrows, keyboard symbols…"
          className="h-8 flex-1 border-none bg-transparent px-0 text-sm text-ink-primary placeholder:text-ink-tertiary shadow-none focus-visible:ring-0"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setSelectedIndex(0)
          }}
          onKeyDown={(e) => {
            if (!items.length) return
            const cols = 6
            if (e.key === 'ArrowRight') {
              e.preventDefault()
              setSelectedIndex((i) => (i + 1) % items.length)
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault()
              setSelectedIndex((i) => (i - 1 + items.length) % items.length)
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              setSelectedIndex((i) => Math.min(items.length - 1, i + cols))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setSelectedIndex((i) => Math.max(0, i - cols))
            } else if (e.key === 'Enter' && active) {
              e.preventDefault()
              pick(active)
            }
          }}
        />
      </header>
      <div className="flex items-center gap-1 border-b border-border-hairline bg-surface-l1/60 px-3.5 py-1.5">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            className={
              'rounded-[var(--radius-inner)] px-2 py-1 text-[11px] font-medium transition-colors ' +
              (category === cat
                ? 'bg-surface-l3 text-ink-primary ring-1 ring-inset ring-border-default'
                : 'text-ink-tertiary hover:bg-control-hover hover:text-ink-primary')
            }
            onClick={() => {
              setCategory(cat)
              setSelectedIndex(0)
            }}
          >
            {cat}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {!items.length ? (
          <p className="py-10 text-center text-xs text-ink-tertiary">No matching symbols</p>
        ) : (
          <div className="grid grid-cols-6 gap-1.5">
            {items.map((entry, i) => {
              const isSelected = active?.char === entry.char
              return (
                <button
                  key={entry.char + entry.name}
                  type="button"
                  title={entry.name}
                  className={
                    'flex h-14 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-inner)] border transition-colors ' +
                    (isSelected
                      ? 'border-border-focus bg-[var(--studio-selected-fill)] text-ink-primary [background-image:var(--studio-selected-gradient)] [box-shadow:var(--studio-glow)]'
                      : 'border-border-hairline/60 bg-surface-l2/40 text-ink-primary hover:bg-control-hover')
                  }
                  onMouseMove={() => setSelectedIndex(i)}
                  onClick={() => pick(entry)}
                >
                  <span className="text-xl leading-none">{entry.char}</span>
                  <span className="max-w-full truncate px-1 text-[9px] text-ink-tertiary">
                    {entry.name}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>
      <footer className="flex items-center justify-between border-t border-border-hairline bg-surface-l2/60 px-3.5 py-2 text-[11px] text-ink-tertiary">
        <span className="truncate text-ink-secondary">
          {copied
            ? `Copied ${copied}`
            : active
              ? `${active.char} ${active.name}`
              : 'Select a symbol'}
        </span>
        <span className="flex shrink-0 items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <Kbd>↵</Kbd> Copy
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd>Esc</Kbd> Back
          </span>
        </span>
      </footer>
    </section>
  )
}
