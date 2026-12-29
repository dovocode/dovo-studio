import { BadgeCheck, CircleDashed, CircleX } from 'lucide-react'
import { useState } from 'react'
import type { IntentDiffGroup } from '@dovo/protocol'
import { readIntentDiff } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetRead } from '@dovo/studio-core/use-fleet'
import { Badge, Button, Tooltip, TooltipContent, TooltipTrigger, cn } from '@dovo/studio-ui'
import { blastRadiusShade, intentSections } from './intent-model'

const categoryLabels = {
  contract: 'Contracts',
  runtime: 'Runtime',
  ui: 'Interface',
  tests: 'Tests',
  config: 'Configuration',
  cleanup: 'Cleanup',
} as const satisfies Record<IntentDiffGroup['category'], string>
const proofs = {
  verified: { label: 'Checks passed', variant: 'success', icon: BadgeCheck },
  failed: { label: 'Checks failed', variant: 'danger', icon: CircleX },
  unverified: { label: 'Not checked', variant: 'outline', icon: CircleDashed },
} as const satisfies Record<IntentDiffGroup['proofStatus'], unknown>

export function IntentDiffPanel({
  taskId,
  revision,
  paths,
  selected,
  onOpenFile,
}: {
  taskId: string
  /** Changes when the working tree changes, so the groups stay current. */
  revision: string
  paths: readonly string[]
  selected: string
  onOpenFile: (path: string) => void
}) {
  const uiText = useInterfaceText()
  const state = useFleetRead(
    'frontier-workflows',
    taskId,
    (client) => readIntentDiff(client, { taskId }),
    { revision },
  )
  const message = state.unavailable || state.error
  return (
    <section
      aria-label={uiText('Changes by intent')}
      className="grid max-h-[45%] shrink-0 gap-2 overflow-y-auto border-b border-border-hairline p-3"
    >
      {message ? (
        <p role={state.error ? 'alert' : 'status'} className="text-xs text-muted-foreground">
          {message}{' '}
          {state.error && (
            <Button size="sm" variant="ghost" onClick={state.reload}>
              {uiText('Try again')}
            </Button>
          )}
        </p>
      ) : state.data ? (
        <IntentDiffGroups
          groups={state.data.groups}
          paths={paths}
          selected={selected}
          onOpenFile={onOpenFile}
        />
      ) : (
        <p role="status" className="text-xs text-muted-foreground">
          {uiText('Loading…')}
        </p>
      )}
    </section>
  )
}

export function IntentDiffGroups({
  groups,
  paths,
  selected,
  onOpenFile,
}: {
  groups: readonly IntentDiffGroup[]
  paths: readonly string[]
  selected: string
  onOpenFile: (path: string) => void
}) {
  const uiText = useInterfaceText()
  const { sections, ungrouped } = intentSections(groups, paths)
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  if (!sections.length)
    return (
      <p className="text-xs text-muted-foreground">
        {uiText('No groups for this diff. Open the working tree to group its files.')}
      </p>
    )
  const title = (group: IntentDiffGroup) =>
    group.title === group.category ? uiText(categoryLabels[group.category]) : group.title
  const file = (path: string) => (
    <li key={path}>
      <button
        type="button"
        aria-current={path === selected || undefined}
        onClick={() => onOpenFile(path)}
        className={cn(
          'w-full truncate rounded px-2 py-1 text-left font-mono text-micro hover:bg-control-hover focus-visible:outline-2 focus-visible:outline-ring',
          path === selected && 'bg-surface-selection',
        )}
      >
        {path}
      </button>
    </li>
  )
  return (
    <>
      <div
        role="group"
        aria-label={uiText('Blast radius by group')}
        className="flex h-5 gap-0.5 overflow-hidden rounded"
      >
        {sections.map((section) => (
          <Tooltip key={section.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={uiText('{value0}: blast radius {value1} of 100', {
                  value0: title(section),
                  value1: Math.round(section.blastRadiusScore),
                })}
                onClick={() => onOpenFile(section.shown[0]!)}
                className="min-w-6 rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                style={{
                  flexGrow: section.shown.length,
                  background: blastRadiusShade(section.blastRadiusScore),
                }}
              />
            </TooltipTrigger>
            <TooltipContent>
              {uiText('{value0}: blast radius {value1} of 100', {
                value0: title(section),
                value1: Math.round(section.blastRadiusScore),
              })}
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
      <ol className="grid gap-1">
        {sections.map((section) => {
          const proof = proofs[section.proofStatus]
          const Icon = proof.icon
          const open = toggled[section.id] ?? !section.foldedByDefault
          return (
            <li key={section.id}>
              <details
                open={open}
                onToggle={(event) => {
                  const next = event.currentTarget.open
                  if (next !== open) setToggled((current) => ({ ...current, [section.id]: next }))
                }}
              >
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 rounded px-1 py-1 text-xs focus-visible:outline-2 focus-visible:outline-ring">
                  <span
                    aria-hidden="true"
                    className="size-3 shrink-0 rounded-sm"
                    style={{ background: blastRadiusShade(section.blastRadiusScore) }}
                  />
                  <span className="font-semibold">{title(section)}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {uiText('Blast radius {value0}', {
                      value0: Math.round(section.blastRadiusScore),
                    })}
                    {section.callerCount > 0 &&
                      ` · ${uiText('{value0} callers', { value0: section.callerCount })}`}
                  </span>
                  <Badge
                    variant={proof.variant}
                    data-proof={section.proofStatus}
                    className="ml-auto"
                  >
                    <Icon aria-hidden="true" className="size-3" />
                    {uiText(proof.label)}
                  </Badge>
                </summary>
                <div className="grid gap-1 pb-2 pl-5">
                  <p className="text-xs text-muted-foreground">{section.summary}</p>
                  <ul>{section.shown.map(file)}</ul>
                </div>
              </details>
            </li>
          )
        })}
      </ol>
      {ungrouped.length > 0 && (
        <details>
          <summary className="cursor-pointer px-1 text-xs text-muted-foreground">
            {uiText('Other files')} ({ungrouped.length})
          </summary>
          <ul className="pl-5">{ungrouped.map(file)}</ul>
        </details>
      )}
    </>
  )
}
