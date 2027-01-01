import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { BotMemoryLearning } from './bot-memory-learning'
import { botScope } from './bot-scope'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import {
  memoryEntrySchema,
  memoryListSchema,
  memoryVersionsSchema,
  mutableStruct,
  type MemoryEntry,
} from '@dovo/protocol'
import { responses, useConfirmation, useWorkspace } from '@dovo/studio-core'
import { Button, FormField, Input, Textarea } from '@dovo/studio-ui'
import {
  formatBotMemoryMarkdown,
  groupMemoryEntriesByPrefix,
  readBotMemoryDraft,
  writeBotMemoryDraft,
} from './bot-refinements'

type NoteDraft = { key: string; content: string; revision?: string; expiresAt?: string }
const drafts = new Map<string, NoteDraft>()
const blank: NoteDraft = { key: '', content: '' }

export function BotMemory({ taskId }: { taskId: string }) {
  const uiText = useInterfaceText()

  const { request, connected, snapshot, activeRuntimeId, connection, workspace } = useWorkspace()
  const scope = JSON.stringify([
    botScope(snapshot?.runtimeId ?? activeRuntimeId, connection),
    taskId,
  ])
  const storage = (() => {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : undefined
    } catch {
      return undefined
    }
  })()
  const [draft, setDraft] = useState<NoteDraft>(
    () => drafts.get(scope) ?? readBotMemoryDraft(storage, scope) ?? blank,
  )
  const [notes, setNotes] = useState<MemoryEntry[]>([])
  const [total, setTotal] = useState(0)
  const [query, setQuery] = useState('')
  const [groupByPrefix, setGroupByPrefix] = useState(false)
  const [versions, setVersions] = useState<MemoryEntry[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const lock = useRef(false)
  const generation = useRef(0)
  const confirm = useConfirmation()
  const supported = snapshot?.botsSupported === true
  const disabled = !connected || !supported || busy
  const botTitle = workspace.tasks.find((t) => t.id === taskId)?.title ?? 'Bot'
  const load = useCallback(
    async (offset = 0, searchQuery = query) => {
      const current = ++generation.current
      setLoading(true)
      try {
        const trimmedQuery = searchQuery.trim()
        const result = await request(
          '/api/memory/list',
          {
            scope: 'bot',
            botId: taskId,
            offset,
            ...(trimmedQuery ? { query: trimmedQuery } : {}),
          },
          memoryListSchema,
        )
        if (current !== generation.current) return
        setNotes((previous) => (offset ? [...previous, ...result.entries] : result.entries))
        setTotal(result.total)
        setError('')
      } catch (cause) {
        if (current === generation.current)
          setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        if (current === generation.current) setLoading(false)
      }
    },
    [request, taskId, query],
  )
  useEffect(() => {
    if (!connected || !supported) return
    const timer = setTimeout(
      () => {
        void load(0, query)
      },
      query ? 180 : 0,
    )
    return () => {
      clearTimeout(timer)
      generation.current++
    }
  }, [load, connected, supported, query])
  const change = (value: NoteDraft) => {
    drafts.set(scope, value)
    writeBotMemoryDraft(storage, scope, value)
    setDraft(value)
  }
  const clear = () => {
    drafts.delete(scope)
    writeBotMemoryDraft(storage, scope, null)
    setDraft(blank)
    setVersions([])
  }
  const hasPersistedDraft = drafts.has(scope) || Boolean(readBotMemoryDraft(storage, scope))
  const choose = async (note?: MemoryEntry) => {
    if (
      hasPersistedDraft &&
      !(await confirm({
        title: 'Replace memory draft?',
        description: 'Your unsaved memory note will be replaced.',
        confirmLabel: 'Replace draft',
        destructive: true,
      }))
    )
      return
    if (note) {
      drafts.delete(scope)
      writeBotMemoryDraft(storage, scope, null)
      setDraft({
        key: note.key,
        content: note.content,
        revision: note.revision,
        expiresAt: note.expiresAt,
      })
      setVersions([])
    } else clear()
  }
  const exportMarkdown = () => {
    if (!notes.length) return
    const md = formatBotMemoryMarkdown(botTitle, notes)
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    const slug = botTitle.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'bot'
    link.download = `${slug}-memory.md`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const visibleNotes = useMemo(() => {
    const trimmed = query.trim().toLowerCase()
    if (!trimmed) return notes
    return notes.filter(
      (note) =>
        note.key.toLowerCase().includes(trimmed) || note.content.toLowerCase().includes(trimmed),
    )
  }, [notes, query])
  const groupedNotes = useMemo(() => groupMemoryEntriesByPrefix(visibleNotes), [visibleNotes])
  const run = async (operation: () => Promise<void>) => {
    if (disabled || lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await operation()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <section className="grid gap-3" aria-label={uiText('Memory')}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{uiText('Memory')}</h2>
        <span className="text-xs text-muted-foreground">
          {total} {total === 1 ? 'note' : 'notes'}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        Dovo memory tools keep these notes separate from other threads and delegated agents. An
        agent with full file access on this computer can read saved files. Do not save secrets.
      </p>
      <details className="rounded-xl border p-3">
        <summary className="cursor-pointer text-sm font-medium">Background learning</summary>
        <div className="mt-3">
          <BotMemoryLearning key={scope} taskId={taskId} onChanged={() => void load()} />
        </div>
      </details>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || loading}
          onClick={() => void load(0, query)}
        >
          Refresh memory
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void choose()}>
          New note
        </Button>
        <Button
          size="sm"
          variant={groupByPrefix ? 'secondary' : 'ghost'}
          aria-pressed={groupByPrefix}
          onClick={() => setGroupByPrefix((prev) => !prev)}
        >
          Group by prefix
        </Button>
        <Button size="sm" variant="ghost" disabled={!notes.length} onClick={exportMarkdown}>
          <Download aria-hidden="true" className="mr-1 size-3.5" />
          Export Markdown
        </Button>
      </div>
      {loading && (
        <p role="status" className="text-xs">
          Loading memory…
        </p>
      )}
      {!loading && !visibleNotes.length && (
        <p className="text-xs text-muted-foreground">
          {query.trim() ? 'No notes match this search.' : 'No saved notes yet.'}
        </p>
      )}
      <Input
        aria-label="Search Bot memory notes"
        placeholder="Search all notes in this Bot’s memory…"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div aria-label="Saved memory notes" className="space-y-2">
        {(() => {
          const renderNoteCard = (note: MemoryEntry) => (
            <div
              key={note.key}
              className={`grid gap-2 rounded-xl border p-3 ${draft.revision && draft.key === note.key ? 'border-primary bg-primary/5' : 'bg-card'}`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-w-0 flex-1 justify-start truncate"
                  disabled={busy}
                  onClick={() => void choose(note)}
                >
                  {note.key}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  aria-label={`Delete memory ${note.key}`}
                  onClick={() =>
                    void run(async () => {
                      if (
                        !(await confirm({
                          title: 'Delete memory note?',
                          description: `Delete “${note.key}” from this Bot’s memory.`,
                          confirmLabel: 'Delete note',
                          destructive: true,
                        }))
                      )
                        return
                      await request(
                        '/api/memory/delete',
                        {
                          scope: 'bot',
                          botId: taskId,
                          key: note.key,
                          expectedRevision: note.revision,
                        },
                        responses.ok,
                      )
                      if (draft.key === note.key) clear()
                      await load(0, query)
                    })
                  }
                >
                  {uiText('Delete')}
                </Button>
              </div>
              <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-muted-foreground">
                {note.content}
              </p>
              <p className="text-xs text-muted-foreground">
                Updated {new Date(note.updatedAt).toLocaleDateString()}
              </p>
              {note.evidence && (
                <details className="text-xs text-muted-foreground">
                  <summary>Learned from your messages</summary>
                  {note.evidence.sources.map((source) => (
                    <blockquote key={source.messageId} className="my-2 border-l pl-2">
                      <p>{source.quote}</p>
                      <Button
                        size="sm"
                        variant="link"
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent('dovo:bot-memory-source', {
                              detail: {
                                scope: botScope(snapshot?.runtimeId ?? activeRuntimeId, connection),
                                taskId,
                                messageId: source.messageId,
                              },
                            }),
                          )
                        }
                      >
                        View source message
                      </Button>
                    </blockquote>
                  ))}
                </details>
              )}
            </div>
          )
          if (groupByPrefix) {
            return groupedNotes.map((group) => (
              <details
                key={group.prefix}
                open
                className="space-y-2 rounded-xl border border-border-hairline p-2"
              >
                <summary className="cursor-pointer text-xs font-medium text-foreground">
                  {group.prefix}{' '}
                  <span className="font-normal text-muted-foreground tabular-nums">
                    ({group.entries.length})
                  </span>
                </summary>
                <div className="mt-2 space-y-2">{group.entries.map(renderNoteCard)}</div>
              </details>
            ))
          }
          return visibleNotes.map(renderNoteCard)
        })()}
        {notes.length < total && (
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || loading}
            onClick={() => void load(notes.length, query)}
          >
            More notes
          </Button>
        )}
      </div>
      <form
        className="grid gap-3 rounded-xl border bg-card p-3"
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            await request(
              '/api/memory/write',
              {
                scope: 'bot',
                botId: taskId,
                key: draft.key.trim(),
                content: draft.content,
                expectedRevision: draft.revision,
                ...(snapshot?.botMemoryVersionsSupported
                  ? { expiresAt: draft.expiresAt?.trim() || null }
                  : {}),
              },
              mutableStruct({ memory: memoryEntrySchema }),
            )
            if (!drafts.has(scope) || drafts.get(scope) === draft) clear()
            await load()
          })
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">{draft.revision ? 'Edit note' : 'New note'}</h3>
          <span className="text-xs text-muted-foreground">
            {hasPersistedDraft ? 'Draft saved across reloads' : 'Ready to write'}
          </span>
        </div>
        <fieldset disabled={disabled} className="grid min-w-0 gap-3">
          <FormField label="Note name">
            <Input
              aria-label="Memory key"
              required
              maxLength={120}
              disabled={!!draft.revision}
              value={draft.key}
              onChange={(event) => change({ ...draft, key: event.target.value })}
            />
          </FormField>
          <FormField label="Note">
            <Textarea
              aria-label="Memory note"
              className="min-h-64 resize-y text-sm leading-6"
              required
              maxLength={16000}
              value={draft.content}
              onChange={(event) => change({ ...draft, content: event.target.value })}
            />
          </FormField>
          {snapshot?.botMemoryVersionsSupported && (
            <FormField label="Expires at (UTC, optional)">
              <Input
                aria-label="Memory expiry"
                placeholder="2026-12-01T12:00:00Z"
                value={draft.expiresAt ?? ''}
                onChange={(event) => change({ ...draft, expiresAt: event.target.value })}
              />
            </FormField>
          )}
          {snapshot?.botMemoryVersionsSupported && (
            <p className="text-xs text-muted-foreground">
              Expired notes stay available here. Agents cannot use them until you update the expiry.
            </p>
          )}
          {draft.revision && snapshot?.botMemoryVersionsSupported && (
            <Button
              size="sm"
              type="button"
              variant="outline"
              onClick={() =>
                void run(async () => {
                  const result = await request(
                    '/api/memory/versions',
                    { scope: 'bot', botId: taskId, key: draft.key },
                    memoryVersionsSchema,
                  )
                  setVersions(result.entries)
                })
              }
            >
              Read previous versions
            </Button>
          )}
          {versions.map((version) => (
            <details key={version.revision} className="rounded border p-2 text-xs">
              <summary>{new Date(version.updatedAt).toLocaleString()}</summary>
              <p className="my-2 whitespace-pre-wrap">{version.content}</p>
              <Button
                size="sm"
                type="button"
                variant="outline"
                onClick={() => change({ ...draft, content: version.content })}
              >
                Use this text in draft
              </Button>
            </details>
          ))}
          <p className="text-xs text-muted-foreground">
            {draft.content.length.toLocaleString()} / 16,000 characters
          </p>
          <Button size="sm" type="submit" disabled={!draft.key.trim() || !draft.content.trim()}>
            Save memory note
          </Button>
          <Button size="sm" type="button" variant="ghost" onClick={() => void choose()}>
            Cancel editing
          </Button>
        </fieldset>
      </form>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
