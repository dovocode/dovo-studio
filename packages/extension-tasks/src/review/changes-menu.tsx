import { ChevronDown } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  DropdownMenu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSubContent,
  MenuSubTrigger,
} from '@dovo/studio-ui'

export type DiffSource =
  | { kind: 'working' | 'branch' | 'latest' }
  | { kind: 'turn' | 'review'; id: string }
  | { kind: 'commit'; id: string; subject: string }

/** One place to choose which changes the diff shows. An absent handler hides its item. */
export function ChangesMenu({
  source,
  label,
  base,
  turns,
  connected,
  disabled,
  onChoose,
  onOpenCommits,
  onCompareWorktrees,
  onSinceReview,
  onReload,
}: {
  source: DiffSource
  label: string
  /** The branch that a branch diff starts from. */
  base: string
  turns: readonly { id: string; startedAt: string; finishedAt?: string }[]
  connected: boolean
  disabled: boolean
  onChoose: (source: DiffSource) => void
  onOpenCommits?: () => void
  onCompareWorktrees?: () => void
  onSinceReview?: () => void
  onReload?: () => void
}) {
  const uiText = useInterfaceText()
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 px-2.5 text-xs font-medium text-ink-primary hover:border-border-default hover:bg-control-hover"
          disabled={disabled}
          aria-label={
            base
              ? uiText('Changes: {scope} since {base}', { scope: label, base })
              : uiText('Changes: {scope}', { scope: label })
          }
        >
          {label}
          {base && (
            <span className="max-w-40 truncate text-ink-tertiary">
              {uiText('since {base}', { base })}
            </span>
          )}
          <ChevronDown aria-hidden="true" className="size-3.5 text-ink-tertiary" />
        </Button>
      </DropdownMenu.Trigger>
      <MenuContent align="start" className="min-w-52">
        <MenuCheckboxItem
          checked={source.kind === 'working'}
          onCheckedChange={() => onChoose({ kind: 'working' })}
        >
          {uiText('Working changes')}
        </MenuCheckboxItem>
        <MenuCheckboxItem
          checked={source.kind === 'branch'}
          disabled={!connected}
          title={uiText('All changes since the base branch, with local edits')}
          onCheckedChange={() => onChoose({ kind: 'branch' })}
        >
          {uiText('Branch diff')}
        </MenuCheckboxItem>
        {turns.length > 0 && (
          <>
            <MenuCheckboxItem
              checked={source.kind === 'latest'}
              onCheckedChange={() => onChoose({ kind: 'latest' })}
            >
              {uiText('Latest turn')}
            </MenuCheckboxItem>
            <DropdownMenu.Sub>
              <MenuSubTrigger className="pl-7">{uiText('Turn checkpoints')}</MenuSubTrigger>
              <MenuSubContent className="max-h-[min(18rem,var(--available-height))] overflow-y-auto overscroll-contain">
                {turns
                  .map((turn, index) => ({ turn, number: index + 1 }))
                  .reverse()
                  .map(({ turn, number }) => (
                    <MenuCheckboxItem
                      key={turn.id}
                      checked={source.kind === 'turn' && source.id === turn.id}
                      onCheckedChange={() => onChoose({ kind: 'turn', id: turn.id })}
                    >
                      {uiText('Turn {number}', { number })}
                      <span className="ml-auto pl-3 text-ink-tertiary">
                        {new Date(turn.finishedAt ?? turn.startedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </MenuCheckboxItem>
                  ))}
              </MenuSubContent>
            </DropdownMenu.Sub>
          </>
        )}
        {onOpenCommits && (
          <MenuCheckboxItem
            checked={source.kind === 'commit'}
            disabled={!connected}
            onCheckedChange={onOpenCommits}
          >
            {uiText('Local commits…')}
          </MenuCheckboxItem>
        )}
        {onSinceReview && (
          <MenuCheckboxItem
            checked={source.kind === 'review'}
            disabled={!connected}
            onCheckedChange={onSinceReview}
          >
            {uiText('Since last review')}
          </MenuCheckboxItem>
        )}
        {(onCompareWorktrees || onReload) && <MenuSeparator />}
        {onCompareWorktrees && (
          <MenuItem className="pl-7" onSelect={onCompareWorktrees}>
            {uiText('Compare worktrees')}
          </MenuItem>
        )}
        {onReload && (
          <MenuItem className="pl-7" disabled={!connected} onSelect={onReload}>
            {uiText('Reload changes')}
          </MenuItem>
        )}
      </MenuContent>
    </DropdownMenu.Root>
  )
}
