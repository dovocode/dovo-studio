import { Layers, Plus, RefreshCw } from 'lucide-react'
import {
  lowestMergeReadyStackMember,
  pullHeadBranch,
  pullStackLabel,
  pullStackMemberStatus,
  type PullDetail,
} from '@dovo/protocol'
import { Badge, Button, Tooltip, TooltipContent, TooltipTrigger } from '@dovo/studio-ui'

const pillTone: Record<'success' | 'danger' | 'warning' | 'neutral', string> = {
  success: 'border-status-success/35 bg-status-success/10 text-status-success',
  danger: 'border-status-danger/35 bg-status-danger-soft/60 text-status-danger',
  warning: 'border-status-warning/35 bg-status-warning/10 text-status-warning',
  neutral: 'border-border-hairline bg-surface-l2 text-ink-tertiary',
}

export function PullStack({
  detail,
  connected,
  stackMergeSupported = false,
  mergingStack = false,
  onSelect,
  onCreate,
  onUpdate,
  onMergeStack,
}: {
  detail: PullDetail
  connected: boolean
  stackMergeSupported?: boolean
  mergingStack?: boolean
  onSelect: (number: number) => void
  onCreate: () => void
  onUpdate: () => void
  onMergeStack?: () => void
}) {
  const stack = detail.stack
  if (!stack && detail.pull.state !== 'open') return null
  const nextMergeReadyNumber = stack ? lowestMergeReadyStackMember(stack, detail.pull) : null

  return (
    <section
      aria-label="Pull request stack"
      className={
        stack
          ? 'space-y-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-3.5 text-xs'
          : 'space-y-2 text-xs'
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <Layers className="size-3.5 text-ink-tertiary" aria-hidden />
        <span
          className={
            stack
              ? 'mr-auto font-medium text-ink-primary'
              : 'mr-auto text-xs font-medium text-ink-tertiary'
          }
        >
          {stack ? pullStackLabel(stack) : 'Build a stack'}
        </span>
        {stack && onMergeStack && detail.pull.state === 'open' && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!connected || !stackMergeSupported || mergingStack}
                  onClick={onMergeStack}
                >
                  {mergingStack ? 'Merging stack…' : 'Merge stack'}
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {stackMergeSupported
                ? 'Merge this pull request stack bottom-up in one call'
                : 'Update this computer to merge stacked PRs in one call'}
            </TooltipContent>
          </Tooltip>
        )}
        <Button
          size="sm"
          variant="outline"
          className="h-7 rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
          disabled={!connected || detail.pull.state !== 'open' || !pullHeadBranch(detail.pull)}
          onClick={onCreate}
        >
          <Plus className="size-3" />
          Stack a PR
        </Button>
        {stack && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
            disabled={!connected || detail.stale}
            onClick={onUpdate}
          >
            <RefreshCw className="size-3" />
            Ask agent to update stack
          </Button>
        )}
      </div>
      {stack ? (
        <>
          {!stack.complete && (
            <p className="text-ink-secondary">
              Partial stack: refresh to verify all dependencies before updating.
            </p>
          )}
          <ol className="space-y-1">
            {stack.members.map((pull) => {
              const isCurrent = pull.number === detail.pull.number
              const status = pullStackMemberStatus(pull, isCurrent ? detail.pull : undefined)
              const isNextReady = nextMergeReadyNumber === pull.number
              return (
                <li key={pull.number} style={{ paddingLeft: pull.depth * 12 }}>
                  <button
                    type="button"
                    aria-current={isCurrent ? 'true' : undefined}
                    disabled={isCurrent}
                    onClick={() => onSelect(pull.number)}
                    className={`flex w-full flex-wrap items-center gap-2 rounded-[var(--radius-control)] border px-2.5 py-1.5 text-left motion-safe:transition-colors hover:bg-control-hover ${
                      isCurrent
                        ? 'studio-selected-surface border-border-default'
                        : isNextReady
                          ? 'border-status-success/40 bg-status-success/5'
                          : 'border-transparent'
                    }`}
                  >
                    <span className="shrink-0 font-mono text-ink-tertiary">#{pull.number}</span>
                    <span className="min-w-0 flex-1 truncate font-medium text-ink-primary">
                      {pull.title}
                    </span>
                    <span className="flex shrink-0 flex-wrap items-center gap-1">
                      {isNextReady && (
                        <Badge
                          variant="outline"
                          className="h-5 border-status-success/40 bg-status-success/15 px-1.5 text-micro font-medium text-status-success"
                        >
                          Next to merge
                        </Badge>
                      )}
                      {status.checksTone !== 'neutral' && (
                        <Badge
                          variant="outline"
                          className={`h-5 px-1.5 text-micro font-normal ${pillTone[status.checksTone]}`}
                        >
                          {status.checksLabel}
                        </Badge>
                      )}
                      {status.reviewTone !== 'neutral' && (
                        <Badge
                          variant="outline"
                          className={`h-5 px-1.5 text-micro font-normal ${pillTone[status.reviewTone]}`}
                        >
                          {status.reviewLabel}
                        </Badge>
                      )}
                      {status.hasConflict && (
                        <Badge
                          variant="outline"
                          className={`h-5 px-1.5 text-micro font-medium ${pillTone.danger}`}
                        >
                          Conflict
                        </Badge>
                      )}
                      <span className="text-ink-tertiary">
                        {pull.parentNumber ? `on #${pull.parentNumber}` : 'Base PR'}
                        {pull.draft ? ' · Draft' : ''}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
          <p className="text-ink-tertiary">
            Review and merge parents before their dependent PRs. Update stack opens a draft for your
            agent.
          </p>
        </>
      ) : null}
    </section>
  )
}
