import type { RedTeamFinding } from '@dovo/protocol'
import { runRedTeamReview } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetRead } from '@dovo/studio-core/use-fleet'
import { Button } from '@dovo/studio-ui'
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

export function RedTeamReview({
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
        { title: uiText('Red-team findings') },
      )}
    />
  )
}
