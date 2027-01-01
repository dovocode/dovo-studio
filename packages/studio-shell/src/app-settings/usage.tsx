import { UsageStorage } from './usage-storage'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { hubPlanLimitSources, limitPace, mutableArray, mutableStruct } from '@dovo/protocol'
import { Schema } from 'effect'
import { UsageHubs } from './usage-hubs'
import { UsagePool } from './usage-pool'
import { runtimeComputerName } from '@dovo/protocol'
import { UsagePrices } from './usage-prices'
import { UsageSpendLimit } from './usage-spend-limit'
import { UsageWrapped } from './usage-wrapped'
import { useStartableProviders } from './use-startable-providers'
import { useUsageData } from './use-usage-data'
import { providerDisabled, usageRowProvider } from '../usage-providers'
import { ResetCredits } from './reset-credits'
import { useMemo, useState, useEffect, memo } from 'react'
import {
  accountPlanLimits,
  quotaReadingState,
  accountLimitGroups,
  formatQuotaReset,
  formatUsageDuration,
  formatUsageCost,
  formatUsageTokens,
  createUsageSummary,
  usageChartDays,
  usageChartHours,
  type UsageRow,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Badge,
  Button,
  ChoicePicker,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dovo/studio-ui'
import { SettingsSelect } from './settings-select'
import { SettingsGroup, SettingsPage, Segmented } from './layout'
import {
  evaluatePaceBurnAlert,
  loadPaceAlertThreshold,
  PACE_ALERT_THRESHOLDS,
  savePaceAlertThreshold,
  sortScorecardRows,
  sortUsageRows,
  usageRowsToCsv,
  usageRowsToJson,
  type PaceAlertThreshold,
  type ScorecardSortKey,
  type SortDirection,
  type UsageSortKey,
} from './settings-refinements'

function downloadUsageExport(filename: string, content: string, mimeType: string) {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

const modelScorecardSchema = mutableStruct({
  scorecard: mutableArray(
    mutableStruct({
      provider: Schema.String,
      model: Schema.String,
      runs: Schema.Number,
      totalCostUsd: Schema.Number,
      avgTokens: Schema.optional(Schema.Number),
    }),
  ),
})

function LocalModelScorecard() {
  const uiText = useInterfaceText()

  const { connected, request } = useSelectedWorkspace((store) => ({
    connected: store.connected,
    request: store.request,
  }))
  const [rows, setRows] = useState<Schema.Schema.Type<typeof modelScorecardSchema>['scorecard']>([])
  const [sortKey, setSortKey] = useState<ScorecardSortKey>('runs')
  const [sortDir, setSortDir] = useState<SortDirection>('desc')
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const sortedRows = useMemo(
    () => sortScorecardRows(rows, sortKey, sortDir),
    [rows, sortKey, sortDir],
  )
  const toggleSort = (key: ScorecardSortKey) => {
    if (sortKey === key) setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir(key === 'model' ? 'asc' : 'desc')
    }
  }
  const sortArrow = (key: ScorecardSortKey) =>
    sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''
  useEffect(() => {
    if (!connected) return
    let active = true
    setLoading(true)
    setFailed(false)
    void request('/api/analytics/model-scorecard', undefined, modelScorecardSchema, 'GET')
      .then((res) => {
        if (active) setRows(res.scorecard)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [connected, request, attempt])
  if (!connected || (!rows.length && !loading && !failed)) return null
  return (
    <SettingsGroup title={uiText('Local model scorecard')}>
      {failed ? (
        <div className="flex items-center justify-between gap-2 p-4 text-xs">
          <p role="alert">Couldn’t load model usage from this computer.</p>
          <Button size="sm" variant="outline" onClick={() => setAttempt((value) => value + 1)}>
            {uiText('Retry')}
          </Button>
        </div>
      ) : loading && !rows.length ? (
        <p className="p-4 text-xs text-muted-foreground">Loading scorecard…</p>
      ) : (
        <div className="overflow-x-auto p-4">
          <table className="w-full min-w-[28rem] text-xs">
            <caption className="sr-only">
              Local model runs, average tokens per run and total cost
            </caption>
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-normal">
                  <button
                    type="button"
                    onClick={() => toggleSort('model')}
                    className="hover:text-foreground"
                  >
                    {uiText('Model')}
                    {sortArrow('model')}
                  </button>
                </th>
                <th scope="col" className="py-1.5 text-right font-normal">
                  <button
                    type="button"
                    onClick={() => toggleSort('runs')}
                    className="hover:text-foreground"
                  >
                    {uiText('Runs')}
                    {sortArrow('runs')}
                  </button>
                </th>
                <th scope="col" className="py-1.5 text-right font-normal">
                  <button
                    type="button"
                    onClick={() => toggleSort('avgTokens')}
                    className="hover:text-foreground"
                  >
                    {uiText('Avg tokens')}
                    {sortArrow('avgTokens')}
                  </button>
                </th>
                <th scope="col" className="py-1.5 text-right font-normal">
                  <button
                    type="button"
                    onClick={() => toggleSort('totalCostUsd')}
                    className="hover:text-foreground"
                  >
                    Total cost{sortArrow('totalCostUsd')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((row) => (
                <tr
                  key={`${row.provider}:${row.model}`}
                  className="border-t border-border-hairline"
                >
                  <td className="py-1.5 pr-2 font-mono text-micro">
                    {row.provider} / {row.model}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{row.runs}</td>
                  <td className="py-1.5 text-right tabular-nums">
                    {formatUsageTokens(Math.round(row.avgTokens ?? 0))}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {formatUsageCost(row.totalCostUsd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SettingsGroup>
  )
}

const periods = { day: 1, week: 7, month: 30, quarter: 90 } as const

const Rows = memo(function Rows({
  rows,
  disabled,
}: {
  rows: UsageRow[]
  /** The keys of rows from providers that cannot start now. */
  disabled: ReadonlySet<string>
}) {
  const uiText = useInterfaceText()
  const [sortKey, setSortKey] = useState<UsageSortKey>('durationMs')
  const [sortDir, setSortDir] = useState<SortDirection>('desc')
  const sortedRows = useMemo(() => sortUsageRows(rows, sortKey, sortDir), [rows, sortKey, sortDir])
  const toggleSort = (key: UsageSortKey) => {
    if (sortKey === key) setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir(key === 'label' ? 'asc' : 'desc')
    }
  }
  const sortArrow = (key: UsageSortKey) =>
    sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''

  if (!rows.length)
    return (
      <p className="p-4 text-xs text-muted-foreground">
        No turns in this period. Try the last 30 days or start a new thread.
      </p>
    )
  return (
    <div className="overflow-x-auto p-4">
      <table className="w-full min-w-[32rem] text-xs">
        <caption className="sr-only">
          Usage by name, requests, agent time, tokens and estimated cost
        </caption>
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="py-1.5 font-normal">
              <button
                type="button"
                onClick={() => toggleSort('label')}
                className="hover:text-foreground"
              >
                {uiText('Name')}
                {sortArrow('label')}
              </button>
            </th>
            <th scope="col" className="py-1.5 text-right font-normal">
              <button
                type="button"
                onClick={() => toggleSort('turns')}
                className="hover:text-foreground"
              >
                Turns / requests{sortArrow('turns')}
              </button>
            </th>
            <th scope="col" className="py-1.5 text-right font-normal">
              <button
                type="button"
                onClick={() => toggleSort('durationMs')}
                className="hover:text-foreground"
              >
                {uiText('Agent time')}
                {sortArrow('durationMs')}
              </button>
            </th>
            <th scope="col" className="py-1.5 text-right font-normal">
              <button
                type="button"
                onClick={() => toggleSort('tokens')}
                className="hover:text-foreground"
              >
                {uiText('Tokens')}
                {sortArrow('tokens')}
              </button>
            </th>
            <th scope="col" className="py-1.5 text-right font-normal">
              <button
                type="button"
                onClick={() => toggleSort('estimatedCostUsd')}
                className="hover:text-foreground"
              >
                Est. cost{sortArrow('estimatedCostUsd')}
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((row) => (
            <tr key={row.key} className="border-t border-border-hairline">
              <td className="max-w-64 py-1.5 pr-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="truncate">{row.label}</span>
                    </TooltipTrigger>
                    <TooltipContent>{row.label}</TooltipContent>
                  </Tooltip>
                  {disabled.has(row.key) && (
                    <Badge variant="secondary" className="shrink-0">
                      {uiText('Disabled')}
                    </Badge>
                  )}
                </div>
                {row.detail && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="block truncate text-xs text-muted-foreground">
                        {row.detail}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{row.detail}</TooltipContent>
                  </Tooltip>
                )}
              </td>
              <td className="py-1.5 text-right tabular-nums">
                {row.turns}
                {row.failed ? (
                  <span className="text-muted-foreground"> · {row.failed} failed</span>
                ) : null}
              </td>
              <td className="py-1.5 text-right tabular-nums">
                {formatUsageDuration(row.durationMs)}
              </td>
              <td className="py-1.5 text-right tabular-nums">
                {row.tokenTurns < row.turns ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div>
                        {row.tokenTurns ? formatUsageTokens(row.tokens) : uiText('None')}
                        <span className="block text-micro text-muted-foreground">
                          {row.tokenTurns}/{row.turns} reported
                        </span>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent>
                      {row.turns - row.tokenTurns} turns did not report tokens
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <>{row.tokenTurns ? formatUsageTokens(row.tokens) : uiText('None')}</>
                )}
              </td>
              <td className="py-1.5 text-right tabular-nums">
                {row.pricedTurns < row.turns ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div>
                        {row.pricedTurns ? formatUsageCost(row.estimatedCostUsd) : uiText('None')}
                        <span className="block text-micro text-muted-foreground">
                          {row.pricedTurns}/{row.turns} priced
                        </span>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent>
                      {row.turns - row.pricedTurns} turns could not be priced
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <>{row.pricedTurns ? formatUsageCost(row.estimatedCostUsd) : uiText('None')}</>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
})

/** Settings > Usage: agent time, turns and tokens across every connected computer. */
export default function UsageSettings() {
  const uiText = useInterfaceText()
  const runtimeOptions = useSelectedWorkspace(
    (store) =>
      store.runtimes.map((entry) => ({
        id: entry.profile.id,
        name: runtimeComputerName(entry),
        connected: entry.connected,
      })),
    (a, b) =>
      a.length === b.length &&
      a.every(
        (item, index) =>
          item.id === b[index]!.id &&
          item.name === b[index]!.name &&
          item.connected === b[index]!.connected,
      ),
  )
  const [computer, setComputer] = useState('all')
  const [view, setView] = useState<'costs' | 'tokens' | 'limits' | 'wrapped'>('costs')
  const selectedComputer = runtimeOptions.length === 1 ? 'all' : computer
  const { hosts, histories, hubs, notices, busy, refresh } = useUsageData(
    selectedComputer,
    view === 'limits' ? 'limits' : 'history',
  )
  const showTotals = (view === 'costs' || view === 'tokens') && hosts.length > 0
  const [period, setPeriod] = useState<keyof typeof periods>('week')
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])
  const projectUsage = useMemo(() => createUsageSummary(), [])
  const summary = useMemo(
    () =>
      projectUsage(
        view === 'limits'
          ? []
          : hosts.flatMap((entry) =>
              entry.snapshot
                ? [
                    {
                      id: entry.profile.id,
                      sourceId: histories[entry.profile.id]?.sourceId,
                      records: histories[entry.profile.id]?.records,
                      computer: runtimeComputerName(entry),
                      tasks: entry.snapshot.workspace.tasks,
                    },
                  ]
                : [],
            ),
        now - periods[period] * 86_400_000,
        now,
      ),
    [hosts, histories, period, now, projectUsage, view],
  )
  const [breakdown, setBreakdown] = useState<'accounts' | 'models' | 'tasks'>('accounts')
  const [paceAlertThreshold, setPaceAlertThreshold] = useState<PaceAlertThreshold>(() =>
    loadPaceAlertThreshold(),
  )
  const updatePaceAlertThreshold = (next: PaceAlertThreshold) => {
    setPaceAlertThreshold(next)
    savePaceAlertThreshold(next)
  }
  const { providers: startable, refresh: refreshProviders } = useStartableProviders(
    hosts,
    showTotals,
  )
  const disabledRows = useMemo(
    () =>
      new Set(
        breakdown === 'tasks'
          ? []
          : summary[breakdown].flatMap(({ key }) => {
              const provider = usageRowProvider(breakdown, key)
              return provider && providerDisabled(provider, startable) ? [key] : []
            }),
      ),
    [breakdown, summary, startable],
  )
  const total = summary.total
  const chartDays =
    period === 'day'
      ? usageChartHours(summary.hours, now - 86400000, now)
      : usageChartDays(summary.days, now - periods[period] * 86400000, now)
  const chartMaximum = Math.max(
    1e-9,
    ...chartDays.map((row) => (view === 'tokens' ? row.tokens : row.estimatedCostUsd)),
  )
  const chartHasData = chartDays.some((row) =>
    view === 'tokens' ? row.tokens > 0 : row.estimatedCostUsd > 0,
  )
  const chartEmptyMessage = !total.turns
    ? 'No usage in this period.'
    : view === 'tokens'
      ? total.tokenTurns
        ? 'Reported token usage is zero in this period.'
        : 'No tokens reported in this period.'
      : total.pricedTurns
        ? 'Reported cost is $0.00 in this period.'
        : 'No priced usage in this period.'
  const limits = accountPlanLimits(
    hosts.flatMap((entry) => [
      {
        computer: runtimeComputerName(entry),
        sourceId: entry.profile.id,
        connected: entry.connected,
        limits: entry.snapshot?.workspace.planLimits ?? [],
      },
      ...(hubs[entry.profile.id] ?? [])
        .filter((hub) => hub.enabled)
        .flatMap((hub) =>
          hubPlanLimitSources(hub, {
            computer: `${runtimeComputerName(entry)} · ${hub.label}`,
            sourceId: `${entry.profile.id}:hub:${hub.id}`,
            connected: entry.connected,
          }),
        ),
    ]),
    now,
  )
  return (
    <SettingsPage
      title={uiText('Usage & limits')}
      description="Usage across your computers. API-equivalent cost is an estimate, separate from subscription limits."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label={uiText('Usage view')}
          value={view}
          options={[
            ['costs', 'Costs'],
            ['tokens', 'Tokens'],
            ['limits', 'Limits'],
            ['wrapped', uiText('Wrapped')],
          ]}
          onChange={setView}
        />
        <div className="flex w-full items-center gap-2 sm:w-auto">
          {runtimeOptions.length > 1 && (
            <ChoicePicker
              aria-label={uiText('Computer')}
              value={computer}
              onValueChange={setComputer}
              className="sm:w-48"
            >
              <option value="all">{uiText('All computers')}</option>
              {runtimeOptions.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                  {entry.connected ? '' : uiText(' · Offline')}
                </option>
              ))}
            </ChoicePicker>
          )}
          <Button
            variant="outline"
            disabled={busy || !hosts.some((entry) => entry.connected)}
            onClick={() => {
              refresh()
              if (showTotals) refreshProviders()
            }}
          >
            {busy ? uiText('Refreshing…') : uiText('Refresh')}
          </Button>
        </div>
      </div>
      {!hosts.length && (
        <p
          role="status"
          className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 p-4 text-sm text-muted-foreground"
        >
          {uiText('Connect a computer to see recorded usage and account limits.')}
        </p>
      )}
      {busy && (
        <p role="status" className="text-xs text-muted-foreground">
          Refreshing usage and account limits…
        </p>
      )}
      {hosts.map(
        (entry) =>
          notices[entry.profile.id] && (
            <p
              key={entry.profile.id}
              role="status"
              className="rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 px-3 py-2 text-xs leading-relaxed text-muted-foreground"
            >
              {runtimeComputerName(entry)}: {notices[entry.profile.id]}
            </p>
          ),
      )}
      {showTotals && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-medium">Activity overview</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {hosts.filter((entry) => entry.snapshot).length}{' '}
                {hosts.filter((entry) => entry.snapshot).length === 1 ? 'computer' : 'computers'}{' '}
                with usage data · Includes running turns and CLI requests
              </p>
            </div>
            <SettingsSelect
              label={uiText('Period')}
              value={period}
              className="sm:w-48"
              options={[
                ['day', 'Last 24 hours'],
                ['week', 'Last 7 days'],
                ['month', 'Last 30 days'],
                ['quarter', 'Last 90 days'],
              ]}
              onChange={setPeriod}
            />
          </div>
          <dl className="grid grid-cols-1 overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 [&>*]:border-border-hairline [&>*+*]:border-t min-[360px]:grid-cols-2 min-[360px]:[&>*:nth-child(2)]:border-t-0 min-[360px]:[&>*:nth-child(even)]:border-l sm:grid-cols-4 sm:[&>*:nth-child(n+3)]:border-t-0 sm:[&>*+*]:border-l">
            {[
              {
                label: 'Usage records',
                value: String(total.turns),
                detail: total.failed ? `${total.failed} failed` : 'No failed turns',
              },
              {
                label: 'Agent time',
                value: formatUsageDuration(total.durationMs),
                detail: 'Combined across computers',
              },
              {
                label: 'Reported tokens',
                value: total.tokenTurns ? formatUsageTokens(total.tokens) : uiText('None'),
                detail: `${total.tokenTurns} of ${total.turns} turns reported`,
              },
              {
                label: 'API-equivalent cost',
                value: total.pricedTurns ? formatUsageCost(total.estimatedCostUsd) : uiText('None'),
                detail: `${total.pricedTurns} of ${total.turns} turns priced`,
              },
            ].map((metric) => (
              <div key={metric.label} className="min-w-0 px-3.5 py-2.5 break-words">
                <dt className="text-xs text-muted-foreground">{metric.label}</dt>
                <dd className="mt-1 text-base font-semibold tracking-tight tabular-nums">
                  {metric.value}
                </dd>
                <dd className="mt-0.5 text-micro leading-4 text-muted-foreground">
                  {metric.detail}
                </dd>
              </div>
            ))}
          </dl>
          <section
            className="space-y-3"
            aria-label={`${period === 'day' ? 'Hourly' : 'Daily'} usage`}
          >
            <h2 className="text-sm font-medium">
              {period === 'day' ? 'Hourly' : 'Daily'}{' '}
              {view === 'tokens' ? 'tokens' : 'API-equivalent cost'}
            </h2>
            <div
              className="flex items-end rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 p-3"
              style={{ height: 128, gap: chartDays.length > 31 ? 1 : 4 }}
            >
              {chartHasData &&
                chartDays.map((day) => {
                  const value = view === 'tokens' ? day.tokens : day.estimatedCostUsd
                  const maximum = chartMaximum
                  const label = `${day.label}: ${view === 'tokens' ? (day.tokenTurns ? formatUsageTokens(value) + ' tokens' : day.turns ? 'Tokens not reported' : 'No usage') : day.pricedTurns ? formatUsageCost(value) : day.turns ? 'Unpriced' : 'No usage'}`
                  return (
                    <Tooltip key={day.key}>
                      <TooltipTrigger asChild>
                        <div
                          role="img"
                          aria-label={label}
                          className="flex h-full min-w-0 flex-1 items-end"
                        >
                          <div
                            className="w-full rounded-t bg-primary"
                            style={{
                              height: `${Math.max(value ? 2 : 0, (value / maximum) * 100)}%`,
                            }}
                          />
                        </div>
                      </TooltipTrigger>
                      <TooltipContent>{label}</TooltipContent>
                    </Tooltip>
                  )
                })}
              {!chartHasData && (
                <p
                  role="status"
                  className="w-full text-center text-xs text-muted-foreground self-center"
                >
                  {chartEmptyMessage}
                </p>
              )}
            </div>
            {view === 'tokens' && (
              <p className="text-xs text-muted-foreground">
                Input {formatUsageTokens(total.input)} · Output {formatUsageTokens(total.output)} ·
                Cache read {formatUsageTokens(total.cacheRead)} · Cache write{' '}
                {formatUsageTokens(total.cacheWrite)}. Older turns may report totals only.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {chartDays[0]?.label} to {chartDays.at(-1)?.label} · Recorded usage remains available
              after deleting a thread.
            </p>
          </section>
        </>
      )}
      {view === 'wrapped' && hosts.length > 0 && <UsageWrapped computer={selectedComputer} />}
      {view === 'limits' && (
        <section className="space-y-4">
          <UsageHubs computer={selectedComputer} onSaved={refresh} />
          {hosts.flatMap((entry) =>
            (hubs[entry.profile.id] ?? [])
              .filter((hub) => hub.enabled)
              .map((hub) => (
                <p
                  key={`${entry.profile.id}:${hub.id}`}
                  role="status"
                  className="text-xs text-muted-foreground"
                >
                  {runtimeComputerName(entry)} · {hub.label}:{' '}
                  {hub.error ??
                    (hub.limits.length
                      ? `Updated ${hub.checkedAt ? new Date(hub.checkedAt).toLocaleString() : 'unknown'}`
                      : uiText('No supported account limits reported.'))}
                </p>
              )),
          )}
          <UsagePool
            limits={limits}
            now={now}
            accounts={hosts.flatMap((entry) =>
              (hubs[entry.profile.id] ?? [])
                .filter((hub) => hub.enabled)
                .flatMap((hub) => hub.accounts ?? []),
            )}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-medium">{uiText('Account limits')}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Subscription windows and OpenCode budgets reported by connected agents.
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">Burn alert:</span>
              <div
                role="group"
                aria-label="Quota pace burn-rate alert threshold"
                className="inline-flex items-center gap-1"
              >
                {PACE_ALERT_THRESHOLDS.map((threshold) => (
                  <Button
                    key={threshold}
                    type="button"
                    size="sm"
                    variant={paceAlertThreshold === threshold ? 'secondary' : 'outline'}
                    className="h-6 px-2 text-micro"
                    aria-pressed={paceAlertThreshold === threshold}
                    onClick={() => updatePaceAlertThreshold(threshold)}
                  >
                    {threshold === 0 ? 'Off' : `+${threshold}%`}
                  </Button>
                ))}
              </div>
            </div>
          </div>
          {!limits.length && (
            <p
              role="status"
              className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 p-4 text-xs leading-relaxed text-muted-foreground"
            >
              {uiText(
                'No account limits reported. Refresh to check connected computers. API-key accounts may not have subscription limits.',
              )}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {accountLimitGroups(limits).map((group) => {
              const { provider, windows } = group
              return (
                <div
                  key={group.key}
                  className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">
                      {provider === 'codex'
                        ? 'Codex'
                        : provider === 'opencode'
                          ? 'OpenCode'
                          : 'Claude'}{' '}
                      · {group.label}
                    </h3>
                    <span className="text-xs text-muted-foreground">
                      {windows.length
                        ? `${windows.length} ${windows.length === 1 ? 'window' : 'windows'}`
                        : 'No reading'}
                    </span>
                  </div>
                  {group.windows[0] && <ResetCredits window={group.windows[0]} />}
                  {windows.length ? (
                    <div className="mt-4 space-y-4">
                      {windows.map((limit) => {
                        const state = quotaReadingState(limit, limit.connected, now)
                        const expired = state === 'awaiting'
                        const remaining = Math.max(0, Math.min(100, 100 - limit.usedPercent))
                        const pace = limitPace(limit, now)
                        const burnAlert =
                          !expired && pace
                            ? evaluatePaceBurnAlert(
                                limit.usedPercent,
                                pace.elapsedPercent,
                                paceAlertThreshold,
                              )
                            : null
                        const paceLabel =
                          pace &&
                          uiText('Even pace: {value0}% of window elapsed', {
                            value0: Math.round(pace.elapsedPercent),
                          })
                        return (
                          <div key={limit.key} className="text-xs">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <span className="flex items-center gap-1.5 font-medium">
                                <span>{limit.window}</span>
                                {burnAlert?.isHot && (
                                  <Badge
                                    variant="outline"
                                    className="border-status-warning/50 bg-status-warning/15 text-micro text-status-warning"
                                  >
                                    +{burnAlert.aheadPercent}% ahead of pace
                                  </Badge>
                                )}
                              </span>
                              <span className="font-semibold tabular-nums">
                                {expired
                                  ? uiText('Awaiting reading')
                                  : `${Math.round(remaining)}% left${state === 'fresh' ? '' : ` · ${state}`}`}
                              </span>
                            </div>
                            {!expired && (
                              <div
                                role="progressbar"
                                aria-label={`${provider} ${limit.window} remaining for ${limit.accountLabel}`}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={Math.round(remaining)}
                                aria-valuetext={`${uiText('{value0}% left', { value0: Math.round(remaining) })}${paceLabel ? `. ${paceLabel}` : ''}`}
                                className="relative mt-2 h-2 overflow-hidden rounded-full bg-muted"
                              >
                                <div
                                  className={`h-full w-full origin-left rounded-full transition-transform duration-150 motion-reduce:transition-none ${remaining <= 10 ? 'bg-destructive' : remaining <= 25 ? 'bg-status-warning' : 'bg-primary'}`}
                                  style={{ transform: `scaleX(${remaining / 100})` }}
                                />
                                {pace && (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <span
                                        data-pace-mark=""
                                        aria-hidden
                                        className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground"
                                        style={{ left: `${pace.markPercent}%` }}
                                      />
                                    </TooltipTrigger>
                                    <TooltipContent>{paceLabel}</TooltipContent>
                                  </Tooltip>
                                )}
                              </div>
                            )}
                            <div className="mt-1.5 flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground">
                              <span>
                                Reported by {limit.computers.join(', ')} · Updated{' '}
                                {new Date(limit.updatedAt).toLocaleString()}
                              </span>
                              <span>
                                {formatQuotaReset(limit.resetsAt, now)}
                                {paceLabel && !expired ? ` · ${paceLabel}` : ''}
                              </span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="mt-4 text-xs leading-5 text-muted-foreground">
                      No subscription windows reported. Refresh checks the signed-in host account
                      without starting a turn. API-key usage may not have subscription windows.
                    </p>
                  )}
                </div>
              )
            })}
          </div>
          <UsageSpendLimit computer={selectedComputer} />
          <UsageStorage computer={selectedComputer} />
        </section>
      )}
      {showTotals && (
        <UsagePrices
          rows={summary.models}
          computer={selectedComputer}
          histories={histories}
          onSaved={refresh}
        />
      )}
      {showTotals && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-medium">{uiText('Usage breakdown')}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <Segmented
                label={uiText('Group usage by')}
                value={breakdown}
                options={[
                  ['accounts', 'Accounts'],
                  ['models', 'Models'],
                  ['tasks', 'Threads'],
                ]}
                onChange={setBreakdown}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!summary[breakdown].length}
                onClick={() =>
                  downloadUsageExport(
                    `dovo-usage-${breakdown}-${period}.csv`,
                    usageRowsToCsv(summary[breakdown]),
                    'text/csv;charset=utf-8',
                  )
                }
              >
                Export CSV
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!summary[breakdown].length}
                onClick={() =>
                  downloadUsageExport(
                    `dovo-usage-${breakdown}-${period}.json`,
                    usageRowsToJson(summary[breakdown]),
                    'application/json;charset=utf-8',
                  )
                }
              >
                Export JSON
              </Button>
            </div>
          </div>
          <SettingsGroup
            title={
              breakdown === 'tasks'
                ? uiText('10 busiest threads by agent time')
                : breakdown === 'models'
                  ? uiText('Models by agent time')
                  : uiText('Accounts and subscriptions')
            }
          >
            <Rows rows={summary[breakdown]} disabled={disabledRows} />
          </SettingsGroup>
          {disabledRows.size > 0 && (
            <p className="text-xs text-muted-foreground">
              {uiText(
                'Disabled means that no computer shown here can start this agent now. Its recorded usage stays in every total.',
              )}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Cost uses reported tokens and cached API rates. Unreported usage is excluded, so actual
            usage may be higher.
          </p>
          <LocalModelScorecard />
        </section>
      )}
    </SettingsPage>
  )
}
