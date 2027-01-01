import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import {
  buildPluginConnectRequest,
  formatAccountSwitchNotice,
  formatToolElapsedMs,
  promptCancelReasonLabel,
  resolveElicitationRequester,
  type HarnessLockReason,
  type PinnedChatPlan,
  type PluginCatalogEntry,
  type PluginConnectRequest,
  type PromptCancelReason,
  type RecordedCallAudit,
  type TurnMetadataToolCard,
  type VerifiedElicitationRequester,
} from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

/** #4: Server-verified elicitation requester badge (anti-spoofing). */
export function VerifiedElicitationBadge({
  supported,
  requester,
  fallbackInput,
}: {
  supported: boolean
  requester?: VerifiedElicitationRequester
  fallbackInput?: Parameters<typeof resolveElicitationRequester>[0]
}) {
  if (!supported) return null
  const resolved = requester ?? resolveElicitationRequester(fallbackInput ?? {})
  return (
    <span
      data-verified={resolved.verified ? 'true' : 'false'}
      className={
        resolved.verified
          ? 'inline-flex items-center gap-1 rounded-full border border-status-success/40 bg-status-success/10 px-2 py-0.5 text-micro font-medium text-status-success'
          : 'inline-flex items-center gap-1 rounded-full border border-status-warning/40 bg-status-warning/10 px-2 py-0.5 text-micro font-medium text-status-warning'
      }
    >
      <span>{resolved.verified ? 'Requested by' : 'Unverified requester:'}</span>
      <span className="font-semibold">{resolved.displayName}</span>
    </span>
  )
}

/** #22: Explicit prompt-card cancellation reason banner. */
export function PromptCancellationBanner({ reason }: { reason: PromptCancelReason }) {
  return (
    <div
      role="status"
      className="rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-micro text-muted-foreground"
    >
      {promptCancelReasonLabel(reason)}
    </div>
  )
}

/** #10: In-chat plugin / MCP one-click install, enable, or OAuth connect card. */
export function PluginConnectCard({
  supported,
  entry,
  busy = false,
  onConnect,
}: {
  supported: boolean
  entry: PluginCatalogEntry
  busy?: boolean
  onConnect: (request: PluginConnectRequest) => void
}) {
  const uiText = useInterfaceText()

  if (!supported) return null
  const request = buildPluginConnectRequest(entry)
  if (!request) return null

  return (
    <section
      aria-label={`Connect ${entry.name}`}
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2.5 text-xs"
    >
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2 wrap-anywhere">
          <span className="font-medium text-foreground">{entry.name}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-micro first-letter:uppercase text-muted-foreground">
            {entry.kind === 'mcp' ? 'MCP' : entry.kind}
          </span>
          {entry.marketplace && (
            <span className="text-micro text-muted-foreground">from {entry.marketplace}</span>
          )}
        </div>
        <p className="text-micro text-muted-foreground">{entry.description}</p>
      </div>
      <Button size="sm" disabled={busy} onClick={() => onConnect(request)}>
        {busy ? uiText('Connecting…') : request.ctaLabel}
      </Button>
    </section>
  )
}

/** #12: Inline rate-limit account-switch shimmer divider. */
export function AccountSwitchShimmerDivider({
  phase,
  agentLabel,
  fromAccountLabel,
  toAccountLabel,
}: {
  phase: 'switching' | 'moved' | 'skipped-signed-out'
  agentLabel: string
  fromAccountLabel?: string
  toAccountLabel?: string
}) {
  const notice = formatAccountSwitchNotice({
    phase,
    agentLabel,
    fromAccountLabel,
    toAccountLabel,
  })
  return (
    <div
      role="status"
      aria-live="polite"
      className="my-2 flex items-center gap-3 text-micro text-muted-foreground"
    >
      <span className="h-px flex-1 bg-border" />
      <span
        className={
          phase === 'switching'
            ? 'rounded-full border border-border/80 bg-muted/60 px-2.5 py-0.5 font-medium text-foreground motion-safe:animate-pulse'
            : 'rounded-full border border-border/60 bg-muted/30 px-2.5 py-0.5'
        }
      >
        {notice.text}
      </span>
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

/** #14: Live ticking per-tool elapsed duration badge (freezes once finishedAtMs is set). */
export function LiveToolElapsedBadge({
  startedAtMs,
  finishedAtMs,
}: {
  startedAtMs: number
  finishedAtMs?: number
}) {
  const [nowMs, setNowMs] = useState(() => finishedAtMs ?? Date.now())

  useEffect(() => {
    if (finishedAtMs !== undefined) {
      setNowMs(finishedAtMs)
      return
    }
    const timer = setInterval(() => setNowMs(Date.now()), 250)
    return () => clearInterval(timer)
  }, [finishedAtMs, startedAtMs])

  const label = formatToolElapsedMs(startedAtMs, finishedAtMs, nowMs)
  return (
    <span
      aria-label={`Tool elapsed ${label}`}
      className="rounded bg-muted px-1.5 py-0.5 font-mono text-micro tabular-nums text-muted-foreground"
    >
      {label}
    </span>
  )
}

/** #20: Compact turn metadata tool cards strip + optional Guardian transcript audit badge. */
export function TurnMetadataToolCardsStrip({
  cards,
  audits = [],
}: {
  cards: readonly TurnMetadataToolCard[]
  audits?: readonly RecordedCallAudit[]
}) {
  if (cards.length === 0 && audits.length === 0) return null
  const blockedCount = audits.filter((a) => a.verdict === 'block').length
  const reviewCount = audits.filter((a) => a.verdict === 'review').length

  return (
    <div aria-label="Turn tool cards" className="flex flex-wrap items-center gap-1.5 text-micro">
      {cards.map((card) => (
        <span
          key={card.id}
          className="inline-flex max-w-full flex-wrap items-center gap-1.5 wrap-anywhere rounded-md border border-border-hairline bg-muted/30 px-2 py-0.5 text-foreground"
        >
          <span className="rounded bg-muted px-1 py-0.25 font-mono text-micro first-letter:uppercase text-muted-foreground">
            {card.kind === 'mcp' ? 'MCP' : card.kind}
          </span>
          <span className="font-medium">{card.title}</span>
          {card.subtitle && <span className="text-muted-foreground">{card.subtitle}</span>}
        </span>
      ))}
      {audits.length > 0 && (
        <span
          className={
            blockedCount > 0
              ? 'inline-flex items-center rounded-md border border-destructive/40 bg-destructive/10 px-2 py-0.5 font-medium text-destructive'
              : reviewCount > 0
                ? 'inline-flex items-center rounded-md border border-status-warning/40 bg-status-warning/10 px-2 py-0.5 font-medium text-status-warning'
                : 'inline-flex items-center rounded-md border border-status-success/40 bg-status-success/10 px-2 py-0.5 font-medium text-status-success'
          }
        >
          Guardian:{' '}
          {blockedCount > 0
            ? `${blockedCount} blocked`
            : reviewCount > 0
              ? `${reviewCount} review`
              : `${audits.length} allowed`}
        </span>
      )}
    </div>
  )
}

/** #26: Persistent pinned plan-in-chat card with reversible pin/unpin toggle. */
export function PinnedChatPlanCard({
  plan,
  onTogglePin,
  onPromoteToBrief,
}: {
  plan: PinnedChatPlan
  onTogglePin?: (pinned: boolean) => void
  onPromoteToBrief?: () => void
}) {
  const uiText = useInterfaceText()

  const [expanded, setExpanded] = useState(true)
  const completedCount = plan.steps.filter((s) => s.done).length

  return (
    <section
      aria-label="Pinned plan"
      className="space-y-2 rounded-lg border border-border bg-card p-3 text-xs shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 items-center gap-2 text-left"
        >
          <span className="font-semibold text-foreground">{plan.title}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-micro text-muted-foreground">
            {completedCount}/{plan.steps.length}
          </span>
        </button>
        <div className="flex items-center gap-1">
          {onPromoteToBrief && (
            <Button size="sm" variant="outline" onClick={onPromoteToBrief}>
              Promote to Brief
            </Button>
          )}
          {onTogglePin && (
            <Button size="sm" variant="ghost" onClick={() => onTogglePin(!plan.pinned)}>
              {plan.pinned ? uiText('Unpin') : 'Pin plan'}
            </Button>
          )}
        </div>
      </div>
      {plan.summary && <p className="text-micro text-muted-foreground">{plan.summary}</p>}
      {expanded && plan.steps.length > 0 && (
        <ol className="space-y-1 pl-1">
          {plan.steps.map((step, index) => (
            <li key={`${step.label}-${index}`} className="flex items-center gap-2 text-micro">
              <span
                className={
                  step.done
                    ? 'inline-flex size-3.5 items-center justify-center rounded-full bg-status-success/20 text-glyph text-status-success'
                    : 'inline-flex size-3.5 items-center justify-center rounded-full border border-border text-glyph text-muted-foreground'
                }
              >
                {step.done ? '✓' : index + 1}
              </span>
              <span
                className={step.done ? 'text-muted-foreground line-through' : 'text-foreground'}
              >
                {step.label}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

/** #7: Unified one-tap voice dictation pill with live waveform bar (preserves draft text). */
export function UnifiedVoiceDictationPill({
  mode,
  level,
  onTap,
  onCancel,
  advancedContent,
}: {
  mode: 'idle' | 'recording' | 'transcribing'
  level: number
  onTap: () => void
  onCancel?: () => void
  advancedContent?: React.ReactNode
}) {
  const uiText = useInterfaceText()

  const [showAdvanced, setShowAdvanced] = useState(false)
  const clampedLevel = Math.max(0, Math.min(1, level))
  const bars = [0.35, 0.7, 1, 0.65, 0.4]

  return (
    <div className="space-y-1.5">
      <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1 text-xs">
        <button
          type="button"
          onClick={onTap}
          className="inline-flex items-center gap-1.5 font-medium text-foreground"
        >
          <span
            className={
              mode === 'recording'
                ? 'size-2 rounded-full bg-status-error motion-safe:animate-pulse'
                : mode === 'transcribing'
                  ? 'size-2 rounded-full bg-status-warning motion-safe:animate-pulse'
                  : 'size-2 rounded-full bg-muted-foreground/50'
            }
          />
          <span>
            {mode === 'recording'
              ? 'Stop & insert'
              : mode === 'transcribing'
                ? 'Transcribing…'
                : 'Voice'}
          </span>
        </button>

        {mode === 'recording' && (
          <div aria-label="Voice input level" className="flex h-3 items-end gap-0.5">
            {bars.map((weight, idx) => (
              <span
                key={idx}
                className="h-full w-0.5 origin-bottom bg-status-error transition-transform motion-reduce:transition-none"
                style={{ transform: `scaleY(${Math.max(0.2, clampedLevel * weight)})` }}
              />
            ))}
          </div>
        )}

        {mode === 'recording' && onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="text-micro text-muted-foreground hover:text-foreground"
          >
            {uiText('Cancel')}
          </button>
        )}

        {advancedContent && (
          <button
            type="button"
            onClick={() => setShowAdvanced((prev) => !prev)}
            className="text-micro text-muted-foreground hover:text-foreground"
          >
            {showAdvanced ? uiText('Hide') : uiText('Advanced')}
          </button>
        )}
      </div>

      {showAdvanced && advancedContent && (
        <div className="rounded-md border border-border bg-muted/30 p-2 text-micro">
          {advancedContent}
        </div>
      )}
    </div>
  )
}

/** #18: Shared-prefix Fork Conversation action button. */
export function ForkConversationButton({
  supported,
  busy = false,
  onFork,
}: {
  supported: boolean
  busy?: boolean
  onFork: () => void
}) {
  if (!supported) return null
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={onFork}>
      {busy ? 'Forking…' : 'Fork thread'}
    </Button>
  )
}

/** #28: Inline lock-reason footer inside the harness switcher. */
export function HarnessLockReasonFooter({
  lock,
  onUnlock,
}: {
  lock?: HarnessLockReason
  onUnlock?: () => void
}) {
  if (!lock?.locked) return null
  return (
    <div className="flex items-center justify-between gap-2 border-t border-border bg-muted/30 px-2.5 py-1.5 text-micro text-muted-foreground">
      <span>{lock.reason}</span>
      {lock.canUnlock && onUnlock && (
        <Button size="sm" variant="ghost" onClick={onUnlock}>
          Unlock
        </Button>
      )}
    </div>
  )
}
