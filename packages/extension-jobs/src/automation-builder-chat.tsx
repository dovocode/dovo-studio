import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Schema } from 'effect'
import { Button } from '@dovo/studio-ui'

export interface BuilderDraftPreview {
  name: string
  summary: string
  triggerKind: 'schedule' | 'webhook' | 'github' | 'manual'
  cron?: string
  nodes: Array<{
    id: string
    kind: 'trigger' | 'task' | 'review'
    label: string
    position: { x: number; y: number }
    data: Record<string, unknown>
  }>
  edges: Array<{ id: string; source: string; target: string }>
}

/** Inline natural-language workflow builder chat for drafting automation graphs on the canvas. */
export function AutomationBuilderChat({
  supported,
  request,
  onApplyDraft,
}: {
  supported?: boolean
  request: <A, I>(path: string, body: unknown, schema: Schema.Decoder<A, I>) => Promise<A>
  onApplyDraft: (draft: BuilderDraftPreview) => void
}) {
  const uiText = useInterfaceText()

  const [prompt, setPrompt] = useState('')
  const [draft, setDraft] = useState<BuilderDraftPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!supported) return null

  const generate = async () => {
    const trimmed = prompt.trim()
    if (!trimmed) return
    setBusy(true)
    setError('')
    try {
      const res = (await request(
        '/api/jobs/draft-from-prompt',
        { prompt: trimmed },
        Schema.Unknown,
      )) as { draft?: BuilderDraftPreview }
      if (res.draft) setDraft(res.draft)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      aria-label="Workflow builder chat"
      className="space-y-2 rounded-lg border border-border bg-card p-3 text-xs"
    >
      <div className="font-medium text-foreground">Draft workflow from prompt</div>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void generate()
            }
          }}
          placeholder="e.g. Every weekday at 8am check open PRs and ask approval before posting"
          className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 text-xs text-foreground"
        />
        <Button type="button" size="sm" disabled={busy || !prompt.trim()} onClick={generate}>
          Draft
        </Button>
      </div>
      {error && <p className="text-destructive">{error}</p>}
      {draft && (
        <div className="space-y-2 rounded-md border border-border/70 bg-muted/40 p-2.5">
          <div className="font-medium text-foreground">{draft.name}</div>
          <p className="text-muted-foreground">{draft.summary}</p>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onApplyDraft(draft)
                setDraft(null)
                setPrompt('')
              }}
            >
              Apply to canvas
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>
              {uiText('Discard')}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
