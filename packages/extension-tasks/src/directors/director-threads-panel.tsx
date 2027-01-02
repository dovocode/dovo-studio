import { useState, type ReactNode } from 'react'
import {
  DIRECTOR_MAX_ATTACHED,
  formatDirectorOfflineReason,
  isDirector,
  responses,
  taskFamilyRunToken,
  type DirectorCrewMember,
} from '@dovo/protocol'
import { useConfirmation, useStudioHost, type Task } from '@dovo/studio-core'
import {
  crewElapsed,
  crewListCounts,
  DIRECTOR_CREW_SEARCH_AT,
  directorCrewBucket,
  directorCrewRole,
  directorCountsText,
  groupDirectorCrew,
  previewDirectorCrew,
  sharedCrewModel,
  stoppableCrew,
  type DirectorCrewBucket,
  type DirectorCrewGroup,
} from '@dovo/studio-core/directors'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Input, cn } from '@dovo/studio-ui'
import {
  ChevronDown,
  ChevronRight,
  Compass,
  GitPullRequest,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react'
import { useNow } from '../bots/use-now'
import {
  openCaptainThread,
  releaseDirectorThread,
  updateCaptainCrew,
  wakeCaptain,
} from '../captains/captain-actions'
import { AddThread } from './add-thread'
import { focusDirectorRequest } from './request-focus'
import { directorRevision, useDirectorAction } from './use-director-action'
import { useDirectorCrew } from './use-director-crew'

const bucketLabels: Record<DirectorCrewBucket, string> = {
  'needs-you': 'Needs you',
  failed: 'Failed',
  working: 'Working',
  waiting: 'Waiting',
  done: 'Done',
  stopped: 'Stopped',
}

const bucketDots: Record<DirectorCrewBucket, string> = {
  'needs-you': 'bg-status-warning',
  failed: 'bg-status-error',
  working: 'bg-primary',
  waiting: 'bg-muted-foreground/65',
  done: 'bg-status-success',
  stopped: 'bg-muted-foreground/45',
}

const unfinished: ReadonlySet<DirectorCrewBucket> = new Set(['needs-you', 'working', 'waiting'])

export type DirectorThreadOpeners = {
  /** Opens a thread of this computer beside the Director. */
  onOpenThread?: (threadId: string) => void
  onOpenPull?: (url: string) => void
  /** Brings the Director's conversation into view on a narrow window. */
  onShowRequests?: () => void
}

/** Every thread the Director started, runs, or watches, grouped by what it needs from the user. */
export function DirectorThreadsPanel({
  task,
  onOpenThread,
  onOpenPull,
  onShowRequests,
}: { task: Task } & DirectorThreadOpeners) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const crew = useDirectorCrew(task)
  const action = useDirectorAction(crew)
  const confirm = useConfirmation(task.id)
  const [query, setQuery] = useState('')
  const [toggled, setToggled] = useState<Partial<Record<DirectorCrewBucket, boolean>>>({})
  const [expanded, setExpanded] = useState<ReadonlySet<DirectorCrewBucket>>(() => new Set())
  if (!isDirector(task)) return null
  const { roster, connected, snapshot } = crew
  const { busy, error, run } = action
  const members = [...roster.crew, ...roster.watching]
  const groups = groupDirectorCrew(members, { query, toggled })
  const shared = sharedCrewModel(members)
  const stoppable = stoppableCrew(members).filter((member) =>
    unfinished.has(directorCrewBucket(member)),
  )

  const open = (member: DirectorCrewMember) => {
    if (directorCrewBucket(member) === 'needs-you') {
      onShowRequests?.()
      focusDirectorRequest(task.id, { runtimeId: member.runtimeId, threadId: member.threadId })
      return
    }
    if (member.local && onOpenThread) return onOpenThread(member.threadId)
    openCaptainThread(host, member)
  }
  const review = (member?: DirectorCrewMember) =>
    void run(member ? `wake:${member.key}` : 'wake', (client) =>
      wakeCaptain(client, {
        taskId: task.id,
        ...(member ? { ref: { runtimeId: member.runtimeId, threadId: member.threadId } } : {}),
      }),
    )
  const remove = (member: DirectorCrewMember) => {
    const ref = { runtimeId: member.runtimeId, threadId: member.threadId }
    void run(`remove:${member.key}`, async (client) => {
      if (directorCrewRole(member) === 'managed') {
        const { released } = await releaseDirectorThread(client, {
          taskId: task.id,
          target: ref,
          claimId: member.claimId,
        })
        if (!released) throw new Error(uiText('Could not update thread'))
        return
      }
      await updateCaptainCrew(client, { ...directorRevision(task), action: 'remove', ref })
    })
  }
  const stopAll = () =>
    void run('stop', async (client) => {
      const confirmed = await confirm({
        title: uiText('Stop running crew?'),
        description: uiText(
          'This stops {value0} crew threads. Managed and watched threads keep running.',
          { value0: stoppable.length },
        ),
        confirmLabel: uiText('Stop crew'),
        destructive: true,
      })
      if (!confirmed) return
      await client.request(
        '/api/tasks/stop-agents',
        { id: task.id, runToken: taskFamilyRunToken(snapshot?.workspace.tasks ?? [], task.id) },
        responses.ok,
      )
    })

  return (
    <section
      aria-label={uiText('Threads')}
      data-director-threads=""
      className="space-y-3 px-4 py-3 text-xs"
    >
      <header className="space-y-2">
        <div className="flex items-center gap-2">
          <Compass className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-muted-foreground">
            <span className="font-medium text-foreground">
              {directorCountsText(crewListCounts(members), uiText) || uiText('No active crew')}
            </span>
            {shared && <span className="block truncate text-micro">{shared.model}</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <AddThread task={task} crew={crew} action={action} />
          {members.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2 text-micro"
              disabled={!connected || Boolean(busy)}
              onClick={() => review()}
            >
              <Sparkles className="size-3" aria-hidden="true" />
              {busy === 'wake' ? uiText('Asking…') : uiText('Ask Director to review')}
            </Button>
          )}
          {stoppable.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-micro text-muted-foreground hover:text-destructive"
              title={uiText('Managed and watched threads keep running.')}
              disabled={!connected || Boolean(busy)}
              onClick={stopAll}
            >
              {busy === 'stop' ? uiText('Stopping…') : uiText('Stop all crew')}
            </Button>
          )}
        </div>
      </header>
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      {members.length >= DIRECTOR_CREW_SEARCH_AT && (
        <Input
          type="search"
          aria-label={uiText('Search crew and watched threads')}
          placeholder={uiText('Search crew and watched threads')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-8 text-xs"
        />
      )}
      {!members.length && (
        <p className="py-4 text-center text-muted-foreground">
          {uiText(
            'Ask the Director to start work, or add existing threads for it to manage or watch.',
          )}
        </p>
      )}
      {members.length > 0 && !groups.length && (
        <p className="py-4 text-center text-muted-foreground">
          {uiText('No threads match your search.')}
        </p>
      )}
      {roster.watching.length >= DIRECTOR_MAX_ATTACHED && (
        <p className="text-muted-foreground">
          {uiText('A Director can watch at most {value0} threads.', {
            value0: DIRECTOR_MAX_ATTACHED,
          })}
        </p>
      )}
      {groups.map((group) => (
        <CrewGroup
          key={group.id}
          group={group}
          expanded={expanded.has(group.id)}
          onExpand={() => setExpanded((current) => new Set([...current, group.id]))}
          onToggle={() => setToggled((current) => ({ ...current, [group.id]: !group.folded }))}
        >
          {(member) => (
            <CrewRow
              key={member.key}
              member={member}
              showModel={!shared}
              busy={busy}
              disabled={!connected || Boolean(busy)}
              onOpen={() => open(member)}
              onOpenPull={
                onOpenPull ??
                ((url) => {
                  if (!host.openPullLink?.(url)) host.openLink?.(url)
                })
              }
              onReview={() => review(member)}
              onRemove={() => remove(member)}
            />
          )}
        </CrewGroup>
      ))}
    </section>
  )
}

function CrewGroup({
  group,
  expanded,
  onExpand,
  onToggle,
  children,
}: {
  group: DirectorCrewGroup
  expanded: boolean
  onExpand: () => void
  onToggle: () => void
  children: (member: DirectorCrewMember) => ReactNode
}) {
  const uiText = useInterfaceText()
  const { visible, hidden } = previewDirectorCrew(group, expanded)
  const Chevron = group.folded ? ChevronRight : ChevronDown
  return (
    <div data-director-group={group.id} className="space-y-1">
      <button
        type="button"
        aria-expanded={!group.folded}
        className="flex w-full items-center gap-1.5 text-left font-medium text-foreground hover:text-primary"
        onClick={onToggle}
      >
        <Chevron className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        {uiText(bucketLabels[group.id])}
        <span className="tabular-nums text-muted-foreground">{group.members.length}</span>
      </button>
      {!group.folded && (
        <>
          <ul className="space-y-1">{visible.map(children)}</ul>
          {hidden > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-micro text-muted-foreground"
              onClick={onExpand}
            >
              {uiText('Show {value0} more', { value0: hidden })}
            </Button>
          )}
        </>
      )}
    </div>
  )
}

function CrewRow({
  member,
  showModel,
  busy,
  disabled,
  onOpen,
  onOpenPull,
  onReview,
  onRemove,
}: {
  member: DirectorCrewMember
  showModel: boolean
  busy: string
  disabled: boolean
  onOpen: () => void
  onOpenPull: (url: string) => void
  onReview: () => void
  onRemove: () => void
}) {
  const uiText = useInterfaceText()
  const role = directorCrewRole(member)
  const bucket = directorCrewBucket(member)
  const pull = member.pull
  const facts = [
    !member.local && member.computerName,
    showModel && member.model,
    member.branch,
    member.activity,
  ].filter(Boolean)
  return (
    <li
      data-director-member={member.threadId}
      data-director-role={role}
      className="rounded-lg border border-border-hairline bg-card/65 px-2.5 py-2"
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className={cn('size-2 shrink-0 rounded-full', bucketDots[bucket])}
        />
        <button
          type="button"
          className="min-w-0 flex-1 truncate text-left font-medium text-foreground hover:underline"
          onClick={onOpen}
        >
          {member.title}
        </button>
        {role !== 'crew' && (
          <span className="shrink-0 rounded-full border border-border-hairline px-1.5 text-micro text-muted-foreground">
            {role === 'managed' ? uiText('Managed') : uiText('Watching')}
          </span>
        )}
        {pull?.url && (
          <button
            type="button"
            aria-label={uiText('Open pull request #{value0}', { value0: pull.number })}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-control-bg/75 px-1.5 py-0.5 text-micro tabular-nums hover:bg-control-hover"
            onClick={() => onOpenPull(pull.url!)}
          >
            <GitPullRequest className="size-3" aria-hidden="true" />#{pull.number}
          </button>
        )}
        {bucket === 'working' || bucket === 'needs-you' ? (
          <LiveElapsed member={member} />
        ) : (
          <Elapsed text={crewElapsed(member, 0)} />
        )}
      </div>
      {(facts.length > 0 || role !== 'crew') && (
        <div className="mt-1 flex items-center gap-2 pl-4 text-micro text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{facts.join(' · ')}</span>
          {member.pausedByUser && (
            <span className="shrink-0 text-status-warning">{uiText('Paused by you')}</span>
          )}
          {role !== 'crew' && (
            <span className="flex shrink-0 items-center">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-micro"
                disabled={disabled}
                onClick={onReview}
              >
                {busy === `wake:${member.key}` ? uiText('Asking…') : uiText('Review')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-micro hover:text-destructive"
                aria-label={
                  role === 'managed'
                    ? uiText('Give back {value0}', { value0: member.title })
                    : uiText('Stop watching {value0}', { value0: member.title })
                }
                disabled={disabled}
                onClick={onRemove}
              >
                {role === 'managed' ? (
                  uiText('Give back')
                ) : (
                  <X className="size-3" aria-hidden="true" />
                )}
              </Button>
            </span>
          )}
        </div>
      )}
      {member.offline && (
        <p className="mt-1 inline-flex items-center gap-1 pl-4 text-micro text-status-warning">
          <WifiOff className="size-3 shrink-0" aria-hidden="true" />
          {uiText(formatDirectorOfflineReason(member.offlineReason) ?? 'Computer is offline')}
        </p>
      )}
    </li>
  )
}

function Elapsed({ text }: { text: string | undefined }) {
  return text ? (
    <span className="shrink-0 text-micro tabular-nums text-muted-foreground">{text}</span>
  ) : null
}

/** Only running rows follow the clock. */
function LiveElapsed({ member }: { member: DirectorCrewMember }) {
  return <Elapsed text={crewElapsed(member, useNow(1000))} />
}
