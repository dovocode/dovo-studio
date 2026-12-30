import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { createRuntimeClient, runtimeComputerName } from '@dovo/protocol'
import { formatUsageCost, formatUsageTokens, type WorkspaceContextValue } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { useEffect, useMemo, useState } from 'react'
import {
  mergeWrapped,
  wrappedCsv,
  wrappedMarkdown,
  wrappedSchema,
  type Wrapped,
  type WrappedGroup,
  type WrappedResult,
} from '../usage-wrapped'
import { useSelectedWorkspace } from '../workspace-selector'
import { Segmented, SettingsGroup } from './layout'
import { SettingsSelect } from './settings-select'

const periods = { month: 30, quarter: 90, year: 365 } as const
type Period = keyof typeof periods
type Answer = { status: 'ready'; result: WrappedResult } | { status: 'failed'; error: string }

/** The first read of a year of transcripts can take longer than an ordinary request. */
const timeoutMs = 300_000

/** Reads the recap of each computer once per period. Every total stays on this device. */
function useWrapped(entries: WorkspaceContextValue['runtimes'], days: number) {
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [revision, setRevision] = useState(0)
  const scope = JSON.stringify([
    days,
    revision,
    entries.map(({ profile }) => [profile.id, profile.connection]),
  ])
  useEffect(() => {
    let active = true
    setAnswers({})
    for (const { profile } of entries)
      void createRuntimeClient(profile.connection)
        .request('/api/usage/wrapped', { days }, wrappedSchema, { timeoutMs })
        .then(
          (result): Answer => ({ status: 'ready', result }),
          (cause: unknown): Answer => ({
            status: 'failed',
            error: cause instanceof Error ? cause.message : String(cause),
          }),
        )
        .then((answer) => {
          if (active) setAnswers((previous) => ({ ...previous, [profile.id]: answer }))
        })
    return () => {
      active = false
    }
    // `scope` covers every input. The entries themselves change with each thread update.
  }, [scope])
  return { answers, reload: () => setRevision((value) => value + 1) }
}

function saveFile(name: string, type: string, text: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function Breakdown({ wrapped, group }: { wrapped: Wrapped; group: WrappedGroup }) {
  const uiText = useInterfaceText()
  const rows = wrapped[group]
  if (!rows.length)
    return (
      <p className="p-4 text-xs text-muted-foreground">
        {group === 'bots'
          ? uiText('No Bot ran in this period.')
          : uiText('No usage in this period.')}
      </p>
    )
  return (
    <div className="overflow-x-auto p-4">
      <table className="w-full min-w-[26rem] text-xs">
        <caption className="sr-only">{uiText('Turns, tokens and estimated cost')}</caption>
        <thead className="text-left text-muted-foreground">
          <tr>
            <th scope="col" className="py-1.5 font-normal">
              {uiText('Name')}
            </th>
            <th scope="col" className="py-1.5 text-right font-normal">
              {uiText('Turns')}
            </th>
            <th scope="col" className="py-1.5 text-right font-normal">
              {uiText('Tokens')}
            </th>
            <th scope="col" className="py-1.5 text-right font-normal">
              {uiText('Est. cost')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-t border-border-hairline">
              <th scope="row" className="max-w-64 py-1.5 pr-2 text-left font-normal">
                <span className="block truncate" title={row.name}>
                  {row.name}
                </span>
                {wrapped.computers.length > 1 && (
                  <span className="block truncate text-muted-foreground">
                    {row.computers.join(', ')}
                  </span>
                )}
              </th>
              <td className="py-1.5 text-right tabular-nums">{row.turns}</td>
              <td className="py-1.5 text-right tabular-nums">{formatUsageTokens(row.tokens)}</td>
              <td className="py-1.5 text-right tabular-nums">{formatUsageCost(row.costUsd)}</td>
            </tr>
          ))}
        </tbody>
        {group !== 'bots' && (
          <tfoot>
            <tr className="border-t border-border-hairline font-medium">
              <th scope="row" className="py-1.5 text-left font-medium">
                {uiText('Total')}
              </th>
              <td className="py-1.5 text-right tabular-nums">{wrapped.turns}</td>
              <td className="py-1.5 text-right tabular-nums">
                {formatUsageTokens(wrapped.tokens)}
              </td>
              <td className="py-1.5 text-right tabular-nums">{formatUsageCost(wrapped.costUsd)}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}

/** A recap of recorded usage by project, Bot and model. */
export function UsageWrapped({ computer }: { computer: string }) {
  const uiText = useInterfaceText()
  const runtimes = useSelectedWorkspace((store) => store.runtimes)
  const [period, setPeriod] = useState<Period>('month')
  const [group, setGroup] = useState<WrappedGroup>('projects')
  const shown = runtimes.filter((entry) => computer === 'all' || entry.profile.id === computer)
  const ready = shown.filter((entry) => entry.connected && entry.snapshot?.usageWrappedSupported)
  const { answers, reload } = useWrapped(ready, periods[period])
  const wrapped = useMemo(
    () =>
      mergeWrapped(
        ready.flatMap((entry) => {
          const answer = answers[entry.profile.id]
          if (answer?.status !== 'ready') return []
          return [
            {
              id: entry.profile.id,
              computer: runtimeComputerName(entry),
              projectIdentities: new Map(
                (entry.snapshot?.workspace.repositories ?? []).flatMap((repository) =>
                  repository.gitIdentity ? [[repository.id, repository.gitIdentity] as const] : [],
                ),
              ),
              result: answer.result,
            },
          ]
        }),
      ),
    [answers, runtimes, computer],
  )
  const waiting = ready.filter((entry) => !answers[entry.profile.id])
  const missing = shown.flatMap((entry) => {
    const name = runtimeComputerName(entry)
    const answer = answers[entry.profile.id]
    if (!entry.connected) return [uiText('{value0} is offline and not included.', { value0: name })]
    if (!entry.snapshot?.usageWrappedSupported)
      return [uiText('Update Dovo Studio on {value0} to include it.', { value0: name })]
    return answer?.status === 'failed' ? [`${name}: ${answer.error}`] : []
  })
  const failed = ready.some((entry) => answers[entry.profile.id]?.status === 'failed')
  const topModel = wrapped?.models[0]
  const manyComputers = (wrapped?.computers.length ?? 0) > 1
  const fileName = `dovo-usage-${periods[period]}-days`
  return (
    <section aria-label={uiText('Usage Wrapped')} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">{uiText('Usage Wrapped')}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {uiText('Counted on your own computers. Nothing is sent to another service.')}
          </p>
        </div>
        <SettingsSelect
          label={uiText('Wrapped period')}
          value={period}
          className="sm:w-48"
          options={[
            ['month', uiText('Last 30 days')],
            ['quarter', uiText('Last 90 days')],
            ['year', uiText('Last 365 days')],
          ]}
          onChange={setPeriod}
        />
      </div>
      {waiting.length > 0 && (
        <p role="status" className="text-xs text-muted-foreground">
          {uiText('Counting usage on {value0}…', {
            value0: waiting.map(runtimeComputerName).join(', '),
          })}
        </p>
      )}
      {missing.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <ul role="status" className="min-w-0 flex-1 space-y-1">
            {missing.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {failed && (
            <Button size="sm" variant="outline" onClick={reload}>
              {uiText('Retry')}
            </Button>
          )}
        </div>
      )}
      {wrapped && (
        <>
          <dl className="grid grid-cols-1 overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 [&>*]:border-border-hairline [&>*+*]:border-t min-[360px]:grid-cols-2 min-[360px]:[&>*:nth-child(2)]:border-t-0 min-[360px]:[&>*:nth-child(even)]:border-l sm:grid-cols-3 sm:[&>*:nth-child(3)]:border-t-0 sm:[&>*:nth-child(even)]:border-l-0 sm:[&>*:not(:nth-child(3n+1))]:border-l">
            {[
              { label: uiText('Turns'), value: wrapped.turns.toLocaleString() },
              { label: uiText('Tokens'), value: formatUsageTokens(wrapped.tokens) },
              {
                label: uiText('API-equivalent cost'),
                value: formatUsageCost(wrapped.costUsd),
              },
              {
                label: uiText('Top model'),
                value: topModel?.name ?? uiText('None'),
                detail: topModel && formatUsageCost(topModel.costUsd),
              },
              {
                label: uiText('Busiest day'),
                value: wrapped.busiest
                  ? new Date(`${wrapped.busiest.day}T12:00`).toLocaleDateString(undefined, {
                      dateStyle: 'medium',
                    })
                  : uiText('None'),
                detail: manyComputers ? wrapped.busiest?.computer : undefined,
              },
              {
                label: uiText('Longest streak'),
                value:
                  wrapped.streak?.days === 1
                    ? uiText('1 day')
                    : uiText('{value0} days', { value0: wrapped.streak?.days ?? 0 }),
                detail: manyComputers ? wrapped.streak?.computer : undefined,
              },
            ].map(({ label, value, detail }) => (
              <div key={label} className="min-w-0 px-3.5 py-2.5 break-words">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-base font-semibold tracking-tight tabular-nums">
                  {value}
                </dd>
                {detail && (
                  <dd className="mt-0.5 text-micro leading-4 text-muted-foreground">{detail}</dd>
                )}
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              label={uiText('Group Wrapped by')}
              value={group}
              options={[
                ['projects', uiText('Projects')],
                ['bots', uiText('Bots')],
                ['models', uiText('Models')],
              ]}
              onChange={setGroup}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => saveFile(`${fileName}.csv`, 'text/csv', wrappedCsv(wrapped))}
              >
                {uiText('Export CSV')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  saveFile(`${fileName}.md`, 'text/markdown', wrappedMarkdown(wrapped))
                }
              >
                {uiText('Export Markdown')}
              </Button>
            </div>
          </div>
          <SettingsGroup
            title={
              group === 'projects'
                ? uiText('Spend by project')
                : group === 'bots'
                  ? uiText('Spend by Bot')
                  : uiText('Spend by model')
            }
          >
            <Breakdown wrapped={wrapped} group={group} />
          </SettingsGroup>
        </>
      )}
    </section>
  )
}
