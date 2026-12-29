import { useMemo, useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Input } from '@dovo/studio-ui'
import type { TaskSource } from '../../list/task-collection'
import { followCandidates, groupCandidates, workerStateLabels, type FollowGroup } from './workers'

const groupLabels = {
  waiting: 'Waiting for you',
  running: 'Running now',
  recent: 'Recent',
} satisfies Record<FollowGroup, string>

export function FollowPicker({
  sources,
  botRuntimeId,
  followed,
  otherComputers,
  disabled,
  onFollow,
}: {
  sources: readonly TaskSource[]
  botRuntimeId: string | null
  followed: readonly string[]
  otherComputers: boolean
  disabled: boolean
  onFollow: (id: string) => void
}) {
  const uiText = useInterfaceText()
  const [query, setQuery] = useState('')
  const candidates = useMemo(
    () => followCandidates({ sources, botRuntimeId, followed, query, otherComputers }),
    [sources, botRuntimeId, followed, query, otherComputers],
  )
  return (
    <section aria-label={uiText('Follow a thread')} className="space-y-1.5">
      <Input
        type="search"
        placeholder={
          otherComputers
            ? uiText('Find a thread on any computer')
            : uiText('Find a thread on this computer')
        }
        aria-label={uiText('Find a thread to follow')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {groupCandidates(candidates).map((group) => (
        <div key={group.id} className="space-y-0.5">
          <h4 className="px-1 text-micro font-medium text-muted-foreground">
            {uiText(groupLabels[group.id])}
          </h4>
          <ul>
            {group.candidates.map((candidate) => (
              <li key={candidate.id} className="flex min-w-0 items-center gap-2 px-1 py-0.5">
                <span className="min-w-0 flex-1 truncate" title={candidate.task.title}>
                  {candidate.task.title}
                </span>
                <span className="shrink-0 text-micro text-muted-foreground">
                  {[
                    candidate.remote && candidate.source.name,
                    uiText(workerStateLabels[candidate.state]),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  aria-label={uiText('Follow · {value0}', { value0: candidate.task.title })}
                  onClick={() => onFollow(candidate.id)}
                >
                  {uiText('Follow')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {!candidates.length && (
        <p role="status" className="px-1 text-muted-foreground">
          {query.trim() ? uiText('No thread matches.') : uiText('No thread to follow yet.')}
        </p>
      )}
    </section>
  )
}
