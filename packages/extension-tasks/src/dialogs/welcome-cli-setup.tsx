import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import type { AgentFeedbackPreview } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

export interface WelcomeCliCheckItem {
  provider: string
  label: string
  installed: boolean
  signedIn: boolean
  installCommand?: string
}

/** One-click Welcome onboarding checklist for detecting, installing, and signing in to agent CLIs. */
export function WelcomeCliSetupChecklist({
  items,
  onInstall,
  onSignIn,
}: {
  items: readonly WelcomeCliCheckItem[]
  onInstall: (provider: string) => void
  onSignIn: (provider: string) => void
}) {
  const uiText = useInterfaceText()

  return (
    <section
      aria-label="Agent CLI setup"
      className="space-y-2 rounded-lg border border-border p-3 text-xs"
    >
      <div className="font-medium text-foreground">Agent CLIs</div>
      <ul className="space-y-1.5">
        {items.map((item) => (
          <li
            key={item.provider}
            className="flex items-center justify-between gap-2 rounded border border-border px-2.5 py-1.5"
          >
            <div>
              <div className="font-medium text-foreground">{item.label}</div>
              <div className="text-micro text-muted-foreground">
                {item.installed
                  ? item.signedIn
                    ? 'Installed & ready'
                    : 'Installed · sign in required'
                  : 'Not installed'}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {!item.installed && (
                <Button type="button" size="sm" onClick={() => onInstall(item.provider)}>
                  {uiText('Install')}
                </Button>
              )}
              {item.installed && !item.signedIn && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onSignIn(item.provider)}
                >
                  {uiText('Sign in')}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Password prompt for opening encrypted PDF documents inside the viewer. */
export function PdfPasswordPrompt({
  fileName,
  error,
  onSubmit,
}: {
  fileName: string
  error?: string
  onSubmit: (password: string) => void
}) {
  const [password, setPassword] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (password) onSubmit(password)
      }}
      className="space-y-2 rounded-lg border border-border p-3 text-xs"
    >
      <div className="font-medium text-foreground">Unlock {fileName}</div>
      <p className="text-micro text-muted-foreground">
        This PDF is password-protected. Enter the password to view it locally.
      </p>
      <div className="flex items-center gap-2">
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="PDF password"
          className="h-8 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground"
        />
        <Button type="submit" size="sm" disabled={!password}>
          Unlock
        </Button>
      </div>
      {error && <p className="text-micro text-destructive">{error}</p>}
    </form>
  )
}

/** Agent-initiated scrubbed feedback approval card (human reviews redacted trace before Send or Decline). */
export function AgentFeedbackApprovalCard({
  card,
  onDecide,
}: {
  card: AgentFeedbackPreview
  onDecide: (id: string, decision: 'sent' | 'declined') => void
}) {
  return (
    <section
      aria-label="Agent feedback approval"
      className="space-y-2 rounded-lg border border-border p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 wrap-anywhere">
        <span className="font-medium text-foreground">{card.title}</span>
        <span className="rounded border border-border px-1.5 py-0.5 text-micro first-letter:uppercase text-muted-foreground">
          {card.kind.replace('_', ' ')}
        </span>
      </div>
      <p className="text-foreground">{card.description}</p>
      <div className="text-micro text-muted-foreground">
        Scrubbed trace: {card.scrubbedTrace.length} entries · {card.redactionsApplied} redactions
        applied
      </div>
      {card.status === 'pending_approval' ? (
        <div className="flex items-center gap-2 pt-1">
          <Button type="button" size="sm" onClick={() => onDecide(card.id, 'sent')}>
            Send feedback
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onDecide(card.id, 'declined')}
          >
            Decline
          </Button>
        </div>
      ) : (
        <div className="text-micro font-medium text-muted-foreground">Status: {card.status}</div>
      )}
    </section>
  )
}
