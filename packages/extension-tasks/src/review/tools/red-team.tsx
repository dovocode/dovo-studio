import { useState } from 'react'
import type { RedTeamFinding } from '@dovo/protocol'
import { runRedTeamReview } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetRead } from '@dovo/studio-core/use-fleet'
import { Button, Disclosure } from '@dovo/studio-ui'
import { UnifiedBlockView, unifiedBlock } from '@dovo/studio-ui/unified-block'
import { ReadStatus } from './read-status'
import { redTeamPrompt } from './intent-model'

const categoryLabels = {
  bug: 'Bug',
  security: 'Security',
  invariant: 'Broken rule',
  contract: 'Broken contract',
  race: 'Race',
} as const satisfies Record<RedTeamFinding['category'], string>

/** Open while a recorded check failed. Otherwise one quiet button. */
export function RecordedFailures({
  count,
  ...review
}: { count: number } & Parameters<typeof RedTeamReview>[0]) {
  const uiText = useInterfaceText()
  const [toggled, setToggled] = useState<boolean>()
  const open = toggled ?? count > 0
  if (!open && !count)
    return (
      <Button
        size="sm"
        variant="ghost"
        className="justify-self-start text-muted-foreground"
        onClick={() => setToggled(true)}
      >
        {uiText('Check recorded failures')}
      </Button>
    )
  return (
    <Disclosure
      open={open}
      onToggle={(event) => {
        if (event.currentTarget.open !== open) setToggled(event.currentTarget.open)
      }}
      title={count ? uiText('Recorded failures ({count})', { count }) : uiText('Recorded failures')}
    >
      {open && (
        <div className="pt-2">
          <RedTeamReview {...review} />
        </div>
      )}
    </Disclosure>
  )
}

function RedTeamReview({
  taskId,
  revision,
  paths,
  onOpenFile,
  onReference,
}: {
  taskId: string
  revision: string
  paths: readonly string[]
  onOpenFile: (path: string) => void
  onReference?: (text: string) => void
}) {
  const uiText = useInterfaceText()
  const state = useFleetRead(
    'frontier-workflows',
    taskId,
    (client) => runRedTeamReview(client, { taskId }),
    { revision },
  )
  return (
    <div className="grid gap-3">
      <ReadStatus state={state}>
        {({ findings }) => <RedTeamFindings findings={findings} onOpenFile={onOpenFile} />}
      </ReadStatus>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={state.loading} onClick={state.reload}>
          {uiText('Run again')}
        </Button>
        {onReference && paths.length > 0 && (
          <Button size="sm" onClick={() => onReference(redTeamPrompt(paths))}>
            {uiText('Ask an agent for a full review')}
          </Button>
        )}
      </div>
    </div>
  )
}

export function RedTeamFindings({
  findings,
  onOpenFile,
}: {
  findings: readonly RedTeamFinding[]
  onOpenFile: (path: string) => void
}) {
  const uiText = useInterfaceText()
  return (
    <UnifiedBlockView
      onOpenFile={onOpenFile}
      empty={
        <p role="status" className="text-xs text-muted-foreground">
          {uiText('No recorded check failed on these files. This does not replace a full review.')}
        </p>
      }
      spec={unifiedBlock(
        'Finding',
        findings.map((finding) => ({
          severity: finding.severity,
          title: finding.title,
          file: finding.filePath,
          line: finding.line,
          rule: uiText(categoryLabels[finding.category]),
          detail: [
            finding.reproSummary,
            uiText('Reported by {value0}.', { value0: finding.reviewerModel }),
            uiText(
              finding.executableExploitVerified
                ? 'A test reproduces this.'
                : 'No test reproduces this yet.',
            ),
          ].join('\n\n'),
        })),
        { title: uiText('Recorded failures') },
      )}
    />
  )
}
