import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import {
  canHotSwapSwarmModel,
  searchHtmlArtifactText,
  type AutomationRunSummary,
  type BotAskRecord,
  type DynamicWorkflowRun,
  type EditableApprovalField,
  type HtmlArtifactAnnotation,
  type SelectiveCompactionDirection,
  type SelectiveCompactionRecord,
  type SwarmSession,
  type WebMcpTool,
} from '@dovo/protocol'
import { Button, Checkbox, Input, Textarea } from '@dovo/studio-ui'

function StatusPill({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground${className ? ` ${className}` : ''}`}
    >
      {children}
    </span>
  )
}

/** #3: Floating mini-composer rendered while a diff, browser, or artifact panel is maximized. */
export function FloatingMiniComposer({
  visible,
  pendingQuestionsCount = 0,
  onSend,
  onVoiceToggle,
}: {
  visible: boolean
  pendingQuestionsCount?: number
  onSend: (text: string) => void | Promise<void>
  onVoiceToggle?: () => void
}) {
  const uiText = useInterfaceText()

  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  if (!visible) return null
  const submit = async () => {
    const trimmed = text.trim()
    if (!trimmed || sending) return
    setSending(true)
    setSendError('')
    try {
      await onSend(trimmed)
      setText('')
    } catch (cause) {
      setSendError(cause instanceof Error && cause.message ? cause.message : 'Could not send.')
    } finally {
      setSending(false)
    }
  }
  return (
    <div
      role="region"
      aria-label="Floating composer"
      className="fixed bottom-4 right-4 z-40 flex w-96 max-w-[92vw] flex-col gap-1.5 rounded-[var(--radius-overlay)] border border-border-hairline bg-surface-l4 p-2 text-ink-primary shadow-[var(--skin-shadow-elevation-2)]"
    >
      <div className="flex items-center gap-1.5">
        {pendingQuestionsCount > 0 && (
          <StatusPill className="shrink-0 text-micro">{pendingQuestionsCount} waiting</StatusPill>
        )}
        <Input
          aria-label="Floating composer message"
          value={text}
          disabled={sending}
          onChange={(e) => {
            setText(e.target.value)
            if (sendError) setSendError('')
          }}
          placeholder="Steer agent or add note…"
          className="h-8 text-xs"
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229 &&
              text.trim() &&
              !sending
            ) {
              e.preventDefault()
              void submit()
            }
          }}
        />
        {onVoiceToggle && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={sending}
            onClick={onVoiceToggle}
          >
            Mic
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          disabled={!text.trim() || sending}
          onClick={() => void submit()}
        >
          {sending ? uiText('Sending…') : uiText('Send')}
        </Button>
      </div>
      {sendError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 px-1 text-micro text-status-danger"
        >
          <span className="min-w-0 truncate">{sendError}</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 shrink-0 px-1.5 text-micro"
            disabled={!text.trim() || sending}
            onClick={() => void submit()}
          >
            {uiText('Retry')}
          </Button>
        </div>
      )}
    </div>
  )
}

/** #4: Editable/checked parameter rows inside a tool approval card. */
export function EditableApprovalArgsForm({
  fields,
  busy = false,
  error,
  onApproveWithEdits,
  onDeny,
}: {
  fields: readonly EditableApprovalField[]
  busy?: boolean
  error?: string
  onApproveWithEdits: (values: Record<string, string | boolean | number>) => void
  onDeny: () => void
}) {
  const [values, setValues] = useState<Record<string, string | boolean | number>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, f.value])),
  )
  return (
    <section
      aria-label="Editable approval arguments"
      className="space-y-2 rounded-lg border p-3 text-xs"
    >
      <div className="font-medium text-foreground">
        Review &amp; adjust parameters before allowing
      </div>
      <div className="space-y-1.5">
        {fields.map((field) => {
          const textValue = String(values[field.key] ?? '')
          const multiline =
            field.kind === 'string' && (field.key === 'command' || textValue.includes('\n'))
          return (
            <label key={field.key} className="flex flex-col gap-1">
              <span className="text-micro text-muted-foreground">{field.label}</span>
              {field.kind === 'boolean' ? (
                <Checkbox
                  checked={Boolean(values[field.key])}
                  disabled={busy}
                  onCheckedChange={(checked) =>
                    setValues((prev) => ({ ...prev, [field.key]: Boolean(checked) }))
                  }
                />
              ) : multiline ? (
                <Textarea
                  value={textValue}
                  disabled={busy}
                  rows={Math.min(6, Math.max(2, textValue.split('\n').length))}
                  onChange={(e) =>
                    setValues((prev) => ({
                      ...prev,
                      [field.key]: e.target.value,
                    }))
                  }
                  className="min-h-14 resize-y text-xs font-mono"
                />
              ) : (
                <Input
                  value={textValue}
                  disabled={busy}
                  onChange={(e) =>
                    setValues((prev) => ({
                      ...prev,
                      [field.key]:
                        field.kind === 'number' ? Number(e.target.value) : e.target.value,
                    }))
                  }
                  className="h-7 text-xs font-mono"
                />
              )}
            </label>
          )
        })}
      </div>
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2 pt-1">
        <Button type="button" size="sm" disabled={busy} onClick={() => onApproveWithEdits(values)}>
          {busy ? 'Saving…' : 'Allow with edits'}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onDeny}>
          Deny
        </Button>
      </div>
    </section>
  )
}

/** #6: Reversible selective rewind compaction banner ("Summarize up to/from here"). */
export function SelectiveCompactionBanner({
  supported,
  records,
  onSummarize,
  onRestore,
}: {
  supported: boolean
  records: readonly SelectiveCompactionRecord[]
  onSummarize?: (direction: SelectiveCompactionDirection, instructions: string) => void
  onRestore?: (compactionId: string) => void
}) {
  const [instructions, setInstructions] = useState('')
  if (!supported) return null
  return (
    <section
      aria-label="Selective compaction"
      className="space-y-2 rounded-lg border p-2.5 text-xs"
    >
      {onSummarize && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            aria-label="Compaction focus instructions"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Optional focus (e.g. keep API contracts)…"
            className="h-7 flex-1 text-xs"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onSummarize('up_to_here', instructions)}
          >
            Summarize up to here
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onSummarize('from_here', instructions)}
          >
            Summarize from here
          </Button>
        </div>
      )}
      {records.map((rec) => (
        <div
          key={rec.id}
          className="flex items-center justify-between gap-2 rounded border bg-muted/30 px-2 py-1"
        >
          <span className="truncate">
            {rec.direction === 'up_to_here' ? 'Summarized up to anchor' : 'Summarized from anchor'}{' '}
            ({rec.replacedMessageIds.length}{' '}
            {rec.replacedMessageIds.length === 1 ? 'message' : 'messages'})
            {rec.restored ? ' · Restored' : ''}
          </span>
          {!rec.restored && onRestore && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onRestore(rec.id)}>
              Restore original
            </Button>
          )}
        </div>
      ))}
    </section>
  )
}

/** #26: HTML artifact search (Cmd+F) + text-selection commenting bar. */
export function HtmlArtifactSearchAndCommentBar({
  artifactText,
  selectedText,
  annotations,
  onAddAnnotation,
}: {
  artifactText: string
  selectedText?: string
  annotations: readonly HtmlArtifactAnnotation[]
  onAddAnnotation: (comment: string) => void | Promise<void>
}) {
  const [query, setQuery] = useState('')
  const [comment, setComment] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const matches = searchHtmlArtifactText(artifactText, query)
  return (
    <div className="space-y-2 border-b bg-muted/20 p-2 text-xs">
      <div className="flex items-center gap-2">
        <Input
          aria-label="Find in HTML artifact"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find in artifact…"
          className="h-7 text-xs"
        />
        <span className="shrink-0 text-micro text-muted-foreground">
          {query.trim()
            ? `${matches.length} match${matches.length === 1 ? '' : 'es'}`
            : `${annotations.length} notes`}
        </span>
      </div>
      {selectedText && (
        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <Input
              aria-label="Comment on selected artifact text"
              value={comment}
              disabled={submitting}
              onChange={(e) => {
                setComment(e.target.value)
                if (submitError) setSubmitError('')
              }}
              placeholder={`Comment on "${selectedText.slice(0, 40)}"…`}
              className="h-7 flex-1 text-xs"
            />
            <Button
              type="button"
              size="sm"
              disabled={!comment.trim() || submitting}
              onClick={async () => {
                const trimmed = comment.trim()
                if (!trimmed || submitting) return
                setSubmitting(true)
                setSubmitError('')
                try {
                  await onAddAnnotation(trimmed)
                  setComment('')
                } catch (cause) {
                  setSubmitError(
                    cause instanceof Error ? cause.message : 'Could not save annotation.',
                  )
                } finally {
                  setSubmitting(false)
                }
              }}
            >
              {submitting ? 'Adding…' : 'Add to chat'}
            </Button>
          </div>
          {submitError && (
            <p role="alert" className="text-micro text-destructive">
              {submitError}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/** #29: Displays page-declared WebMCP tools with explicit untrusted origin tagging. */
export function WebMcpToolsBadge({
  supported,
  tools,
}: {
  supported: boolean
  tools: readonly (WebMcpTool & { requiresApproval: boolean; risk: string })[]
}) {
  if (!supported || tools.length === 0) return null
  return (
    <div
      role="region"
      aria-label="Page WebMCP tools"
      className="flex flex-wrap items-center gap-1.5 rounded-md border bg-muted/25 px-2 py-1 text-micro"
    >
      <span className="font-medium">WebMCP ({tools.length})</span>
      {tools.slice(0, 4).map((tool) => (
        <StatusPill key={`${tool.pageOrigin}:${tool.name}`} className="text-micro">
          {tool.name} · {tool.pageOrigin}
          {tool.requiresApproval ? ' (approval)' : ''}
        </StatusPill>
      ))}
    </div>
  )
}

/** #33: Scriptable Dynamic Workflow inline step card with approval & resume controls. */
export function DynamicWorkflowStepCard({
  supported,
  workflow,
  onApprove,
  onResume,
}: {
  supported: boolean
  workflow: DynamicWorkflowRun
  onApprove?: (id: string) => void
  onResume?: (id: string) => void
}) {
  if (!supported) return null
  const doneCount = workflow.agents.filter((a) => a.state === 'completed').length
  return (
    <section aria-label="Dynamic workflow" className="space-y-2 rounded-lg border p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">
          Workflow · {workflow.title} ({doneCount}/{workflow.agents.length} agents)
        </span>
        <StatusPill>{workflow.status}</StatusPill>
      </div>
      <div className="space-y-1">
        {workflow.phases.map((phase) => (
          <div key={phase.id} className="rounded border bg-muted/20 px-2 py-1">
            <span className="font-medium">{phase.title}</span> · {phase.mode} · {phase.status}
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        {workflow.status === 'awaiting_approval' && onApprove && (
          <Button type="button" size="sm" onClick={() => onApprove(workflow.id)}>
            Approve &amp; run script
          </Button>
        )}
        {(workflow.status === 'failed' || workflow.status === 'cancelled') && onResume && (
          <Button type="button" size="sm" variant="outline" onClick={() => onResume(workflow.id)}>
            Resume unfinished agents
          </Button>
        )}
      </div>
    </section>
  )
}

/** #34: Shared-Board Agent Swarm panel with @mention posting and live waiting-worker model swap. */
export function SwarmBoardPanel({
  supported,
  swarm,
  onPost,
  onSwapModel,
}: {
  supported: boolean
  swarm: SwarmSession
  onPost: (body: string) => void | boolean | Promise<void | boolean>
  onSwapModel?: (memberName: string, nextModel: string) => void
}) {
  const uiText = useInterfaceText()

  const [draft, setDraft] = useState('')
  const [posting, setPosting] = useState(false)
  const [swapMember, setSwapMember] = useState<string | null>(null)
  const [swapModelDraft, setSwapModelDraft] = useState('')
  if (!supported) return null
  return (
    <section aria-label="Swarm board" className="space-y-2 rounded-lg border p-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-medium">Swarm · {swarm.title}</span>
        <span className="text-muted-foreground">{swarm.members.length} members</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {swarm.members.map((m) => {
          const swappable = canHotSwapSwarmModel(m).allowed
          const editingThis = swapMember === m.name
          return (
            <span
              key={m.name}
              className="inline-flex items-center gap-1 rounded border px-2 py-0.5"
            >
              <span>@{m.name}</span>
              <span className="text-muted-foreground">
                ({m.state} · {m.model})
              </span>
              {swappable && onSwapModel && !editingThis && (
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    setSwapMember(m.name)
                    setSwapModelDraft(m.model)
                  }}
                >
                  Swap
                </button>
              )}
              {editingThis && onSwapModel && (
                <span className="inline-flex items-center gap-1">
                  <Input
                    aria-label={`New model for ${m.name}`}
                    value={swapModelDraft}
                    onChange={(e) => setSwapModelDraft(e.target.value)}
                    className="h-6 w-28 px-1.5 text-micro"
                  />
                  <button
                    type="button"
                    className="underline"
                    disabled={!swapModelDraft.trim() || swapModelDraft.trim() === m.model}
                    onClick={() => {
                      const next = swapModelDraft.trim()
                      if (next && next !== m.model) onSwapModel(m.name, next)
                      setSwapMember(null)
                    }}
                  >
                    Apply
                  </button>
                  <button type="button" className="underline" onClick={() => setSwapMember(null)}>
                    {uiText('Cancel')}
                  </button>
                </span>
              )}
            </span>
          )
        })}
      </div>
      <div className="max-h-[min(22rem,40dvh)] space-y-1 overflow-y-auto overscroll-contain">
        {swarm.posts.map((p) => (
          <div key={p.id} className="rounded bg-muted/25 px-2 py-1">
            <span className="font-medium">@{p.author}:</span> {p.body}
          </div>
        ))}
      </div>
      <div className="flex gap-1.5">
        <Input
          aria-label="Post to swarm board"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Post with @name or @all…"
          className="h-7 flex-1 text-xs"
        />
        <Button
          type="button"
          size="sm"
          disabled={!draft.trim() || posting}
          onClick={() => {
            const text = draft.trim()
            if (!text) return
            setPosting(true)
            void Promise.resolve(onPost(text))
              .then((res) => {
                if (res !== false) setDraft('')
              })
              .catch(() => {
                // Keep draft on failed post so user intent is not lost.
              })
              .finally(() => setPosting(false))
          }}
        >
          Post
        </Button>
      </div>
    </section>
  )
}

/** #38: Bot Asks Ledger showing waiting -> answered -> delivered state receipts. */
export function BotAsksLedgerPanel({
  supported,
  asks,
}: {
  supported: boolean
  asks: readonly BotAskRecord[]
}) {
  if (!supported) return null
  return (
    <section aria-label="Bot asks ledger" className="space-y-1.5 rounded-lg border p-3 text-xs">
      <div className="font-medium">Bot asks ({asks.length})</div>
      {asks.length === 0 ? (
        <p className="text-muted-foreground">No asks recorded.</p>
      ) : (
        <ul className="divide-y">
          {asks.map((ask) => (
            <li key={ask.id} className="flex items-center justify-between gap-2 py-1">
              <span className="truncate">{ask.prompt}</span>
              <StatusPill>{ask.state}</StatusPill>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** #39: Concise per-run automation mutation & message digest card. */
export function AutomationRunSummaryCard({ summary }: { summary?: AutomationRunSummary | null }) {
  if (!summary) return null
  return (
    <section
      aria-label="Automation run summary"
      className="space-y-1.5 rounded-lg border p-2.5 text-xs"
    >
      <div className="font-medium">{summary.headline}</div>
      <ul className="space-y-0.5 text-muted-foreground">
        {summary.actions.slice(0, 6).map((a, idx) => (
          <li key={`${a.at}-${idx}`}>
            [{a.kind}] {a.target} — {a.summary}
          </li>
        ))}
      </ul>
    </section>
  )
}
