import { useState } from 'react'
import type { VerificationCommand } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { formatPastFixPrompt, formatTacticCapsuleLabel } from '@dovo/studio-core/review-readiness'
import { useFleetClient } from '@dovo/studio-core/use-fleet'
import { Button } from '@dovo/studio-ui'
import { findPastFixes, type PastFix } from './past-fixes-model'

/** Reads nothing until someone asks, because most failed checks are fixed without it. */
export function PastFixes({
  repositoryId,
  command,
  onReference,
}: {
  repositoryId: string
  command: VerificationCommand
  onReference?: (text: string) => void
}) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const [busy, setBusy] = useState(false)
  const [found, setFound] = useState<Awaited<ReturnType<typeof findPastFixes>>>()
  const search = async () => {
    setBusy(true)
    setFound(await findPastFixes(client, repositoryId, command))
    setBusy(false)
  }
  return (
    <div className="mt-2 grid gap-2">
      <Button
        size="sm"
        variant="ghost"
        className="h-7 justify-self-start px-2 text-xs text-ink-secondary hover:text-ink-primary"
        disabled={busy || !client.connected}
        onClick={() => void search()}
      >
        {uiText(busy ? 'Searching…' : 'Search past fixes')}
      </Button>
      {found?.error && (
        <p role="alert" className="break-words text-status-danger">
          {found.error}
        </p>
      )}
      {found && (found.fixes.length > 0 || !found.error) && (
        <PastFixList fixes={found.fixes} command={command} onReference={onReference} />
      )}
    </div>
  )
}

export function PastFixList({
  fixes,
  command,
  onReference,
}: {
  fixes: readonly PastFix[]
  command: Pick<VerificationCommand, 'command'>
  onReference?: (text: string) => void
}) {
  const uiText = useInterfaceText()
  if (!fixes.length)
    return (
      <p role="status" className="text-ink-tertiary">
        {uiText('No past fix matches this failure.')}
      </p>
    )
  return (
    <ul aria-label={uiText('Past fixes')} className="grid gap-1.5">
      {fixes.map((fix, index) => {
        const { title, source, text } = describePastFix(fix)
        return (
          // Two passages of one note share its document ID.
          <li
            key={index}
            className="flex flex-wrap items-start gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3/50 p-2"
          >
            <div className="min-w-0 flex-1 basis-48">
              <p className="break-words font-medium text-ink-primary">
                {title}{' '}
                <span className="font-normal text-ink-tertiary">
                  · {uiText(source)}
                  {fix.kind === 'knowledge' && fix.hit.stale && ` · ${uiText('Out of date')}`}
                </span>
              </p>
              <p className="line-clamp-3 break-words text-ink-secondary">{text}</p>
            </div>
            {onReference && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 border-border-hairline px-2.5 text-xs"
                onClick={() => onReference(formatPastFixPrompt(command, fix))}
              >
                {uiText('Add to message')}
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function describePastFix(fix: PastFix) {
  return fix.kind === 'tactic'
    ? {
        title: formatTacticCapsuleLabel(fix.capsule),
        source: 'Shared fix',
        text: fix.capsule.astRewrite,
      }
    : {
        title: fix.hit.title,
        source: 'Project note',
        text: fix.hit.snippet,
      }
}
