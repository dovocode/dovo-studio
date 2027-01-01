import { useMemo, useState } from 'react'
import { AppWindow, Download, GitCompare, LayoutGrid } from 'lucide-react'
import { planSovereignAppRollback, type SovereignApp } from '@dovo/protocol'
import {
  useConfirmation,
  useStudioHost,
  useWorkspace,
  type StudioViewProps,
} from '@dovo/studio-core'
import {
  launchSovereignApp,
  listAllSovereignApps,
  pinSovereignApp,
  querySovereignApp,
  rollbackSovereignAppToVersion,
  type FleetResult,
  type SovereignAppLaunchData,
  type SovereignAppQueryData,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import {
  Badge,
  Button,
  ChoicePicker,
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
  EmptyState,
  Input,
  PageHeader,
  Textarea,
  Toggle,
} from '@dovo/studio-ui'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@dovo/studio-ui/tabs'
import { ReadStatus } from '../review/tools/read-status'
import { useFleetAction } from '../review/tools/use-fleet-action'
import {
  filterAndSortSovereignApps,
  type SovereignAppSort,
} from '../workspace-surfaces-refinements'
import {
  a2uiSummary,
  buildSovereignVersionDiff,
  cellText,
  filterSovereignRows,
  rowColumns,
  serializeSovereignRowsCsv,
  serializeSovereignRowsJson,
  tableQuery,
} from './sovereign-app-model'

function downloadBlobText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const cardClass = 'grid gap-3 rounded-xl border border-border-hairline p-4'

export default function SovereignAppView({ entityId }: StudioViewProps) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const client = useFleetClient()
  const { snapshot, activeRuntimeId } = useWorkspace()
  const apps = useFleetRead('sovereign-apps', activeRuntimeId ?? 'local', listAllSovereignApps, {
    revision: JSON.stringify(snapshot?.pinnedSovereignApps),
  })
  const app = apps.data?.apps.find((entry) => entry.id === entityId)
  const pinInline = async (
    appId: string,
    patch: { pinnedDesktop?: boolean; pinnedMobile?: boolean },
  ) => {
    const result = await pinSovereignApp(client, undefined, appId, patch)
    if (result.status === 'ready') apps.reload()
  }
  return (
    <section
      aria-label={uiText('Local apps')}
      className="studio-page-pane studio-page-surface flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <PageHeader title={app?.name ?? uiText('Local apps')}>
        {entityId && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => host.navigate({ viewId: 'sovereign-app-runner' })}
          >
            <LayoutGrid aria-hidden="true" className="size-3.5" />
            {uiText('All apps')}
          </Button>
        )}
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-3 md:px-6">
        <div className="mx-auto grid w-full max-w-4xl gap-4">
          <ReadStatus state={apps}>
            {(data) =>
              app ? (
                <AppRunner key={app.id} app={app} onChanged={apps.reload} />
              ) : (
                <>
                  {entityId && (
                    <p role="status" className="text-xs text-muted-foreground">
                      {uiText('This app is not on the connected computer.')}
                    </p>
                  )}
                  <SovereignAppList
                    apps={data.apps}
                    canPin={client.connected}
                    onPin={(id, patch) => void pinInline(id, patch)}
                    onOpen={(id) => host.navigate({ viewId: 'sovereign-app-runner', entityId: id })}
                  />
                </>
              )
            }
          </ReadStatus>
        </div>
      </div>
    </section>
  )
}

export function SovereignAppList({
  apps,
  canPin = false,
  onPin,
  onOpen,
}: {
  apps: readonly SovereignApp[]
  canPin?: boolean
  onPin?: (id: string, patch: { pinnedDesktop?: boolean; pinnedMobile?: boolean }) => void
  onOpen: (id: string) => void
}) {
  const uiText = useInterfaceText()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SovereignAppSort>('pinned')
  const visibleApps = useMemo(
    () => filterAndSortSovereignApps(apps, query, sort),
    [apps, query, sort],
  )
  if (!apps.length)
    return (
      <EmptyState
        icon={<AppWindow aria-hidden="true" />}
        title={uiText('No apps on this computer')}
        description={uiText('Ask an agent in a project thread to build a local app.')}
      />
    )
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label={uiText('Search local apps')}
          placeholder={uiText('Search local apps…')}
          className="h-8 min-w-44 flex-1 text-xs"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ChoicePicker
          aria-label={uiText('Sort local apps')}
          className="h-8 w-auto text-xs"
          value={sort}
          onValueChange={(value) =>
            setSort(value === 'name' ? 'name' : value === 'updated' ? 'updated' : 'pinned')
          }
        >
          <option value="pinned">{uiText('Pinned first')}</option>
          <option value="updated">{uiText('Recently updated')}</option>
          <option value="name">{uiText('Name A to Z')}</option>
        </ChoicePicker>
      </div>
      {!visibleApps.length ? (
        <p className="text-xs text-muted-foreground">
          {uiText('No local apps match this search.')}
        </p>
      ) : (
        <ul className="grid gap-2">
          {visibleApps.map((app) => (
            <li
              key={app.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-border-hairline p-3"
            >
              <div className="min-w-0 flex-1 basis-52">
                <p className="break-words text-sm font-medium">{app.name}</p>
                {app.description && (
                  <p className="line-clamp-2 break-words text-xs text-muted-foreground">
                    {app.description}
                  </p>
                )}
              </div>
              {onPin && (
                <div className="flex flex-wrap items-center gap-2 text-micro text-muted-foreground">
                  <Button
                    type="button"
                    size="xs"
                    variant={app.pinnedDesktop ? 'secondary' : 'ghost'}
                    aria-pressed={app.pinnedDesktop}
                    disabled={!canPin}
                    onClick={() => onPin(app.id, { pinnedDesktop: !app.pinnedDesktop })}
                  >
                    {app.pinnedDesktop ? uiText('Desktop pinned') : uiText('Pin Desktop')}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={app.pinnedMobile ? 'secondary' : 'ghost'}
                    aria-pressed={app.pinnedMobile}
                    disabled={!canPin}
                    onClick={() => onPin(app.id, { pinnedMobile: !app.pinnedMobile })}
                  >
                    {app.pinnedMobile ? uiText('Mobile pinned') : uiText('Pin Mobile')}
                  </Button>
                </div>
              )}
              <Badge variant="outline">v{app.activeVersion}</Badge>
              <Button size="sm" variant="outline" onClick={() => onOpen(app.id)}>
                {uiText('Open')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function AppRunner({ app, onChanged }: { app: SovereignApp; onChanged: () => void }) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const confirm = useConfirmation(app.id)
  const { busy, error, run } = useFleetAction()
  const live = useFleetRead(
    'sovereign-app-runner',
    app.id,
    (current) => launchSovereignApp(current, app.id),
    { revision: app.updatedAt },
  )
  const change = (request: () => Promise<FleetResult<unknown>>) => run(request, onChanged)
  const plan = planSovereignAppRollback(app)
  const rollBack = async () => {
    if (!plan.ok) return
    const accepted = await confirm({
      title: uiText('Roll back to version {version}?', { version: plan.targetVersion }),
      description: plan.downMigrations.length
        ? uiText(
            'This runs {count} down migrations on the app database and can remove data. To return to version {version}, an agent must publish it again.',
            { count: plan.downMigrations.length, version: app.activeVersion },
          )
        : uiText(
            'The app database does not change. To return to version {version}, an agent must publish it again.',
            { version: app.activeVersion },
          ),
      confirmLabel: uiText('Roll back'),
      destructive: true,
    })
    if (!accepted) return
    // A refused rollback means that an agent published another version. Show that version.
    if (!(await change(() => rollbackSovereignAppToVersion(client, app.id, plan.targetVersion))))
      onChanged()
  }
  return (
    <>
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <Badge variant="outline">v{app.activeVersion}</Badge>
        {app.description && (
          <p className="min-w-0 flex-1 basis-64 break-words text-muted-foreground">
            {app.description}
          </p>
        )}
        <PinToggle
          label={uiText('Pin to Desktop')}
          checked={app.pinnedDesktop}
          disabled={busy || !client.connected}
          onChange={(pinnedDesktop) =>
            void change(() => pinSovereignApp(client, undefined, app.id, { pinnedDesktop }))
          }
        />
        <PinToggle
          label={uiText('Pin to Mobile')}
          checked={app.pinnedMobile}
          disabled={busy || !client.connected}
          onChange={(pinnedMobile) =>
            void change(() => pinSovereignApp(client, undefined, app.id, { pinnedMobile }))
          }
        />
      </div>
      <ReadStatus state={live}>
        {(data) => <LiveData key={data.app.activeVersion} data={data} />}
      </ReadStatus>
      <section className={cardClass}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium">{uiText('Version history')}</h2>
          {plan.ok && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !client.connected}
              onClick={() => void rollBack()}
            >
              {uiText('Roll back to v{version}', { version: plan.targetVersion })}
            </Button>
          )}
        </div>
        <SovereignAppVersions app={app} />
        {!plan.ok && app.versions.length > 1 && (
          <p className="text-xs text-muted-foreground">{plan.reason}</p>
        )}
      </section>
    </>
  )
}

function PinToggle(props: {
  label: string
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden="true">{props.label}</span>
      <Toggle {...props} />
    </span>
  )
}

export function SovereignAppVersions({ app }: { app: SovereignApp }) {
  const uiText = useInterfaceText()
  const sortedVersions = useMemo(
    () => [...app.versions].sort((left, right) => right.version - left.version),
    [app.versions],
  )
  const [diffOpen, setDiffOpen] = useState(false)
  const [sourceOpen, setSourceOpen] = useState(false)
  const [fromVer, setFromVer] = useState<number>(
    () => app.previousVersion ?? sortedVersions[1]?.version ?? app.activeVersion,
  )
  const [toVer, setToVer] = useState<number>(() => app.activeVersion)
  const diff = useMemo(
    () => (diffOpen ? buildSovereignVersionDiff(app, fromVer, toVer) : undefined),
    [app, diffOpen, fromVer, toVer],
  )

  return (
    <div className="grid gap-3">
      <ol className="grid gap-2 text-xs">
        {sortedVersions.map((version) => (
          <li key={version.version} className="flex flex-wrap items-center gap-2">
            <span className="font-medium tabular-nums">v{version.version}</span>
            {version.version === app.activeVersion && <Badge>{uiText('Active')}</Badge>}
            <span className="min-w-0 flex-1 break-words text-muted-foreground">
              {version.summary}
            </span>
            {!version.smokeTestPassed && (
              <span className="text-destructive">{uiText('Smoke test failed')}</span>
            )}
            <time dateTime={version.createdAt} className="text-muted-foreground">
              {new Date(version.createdAt).toLocaleString()}
            </time>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        {sortedVersions.length > 1 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={diffOpen}
            onClick={() => setDiffOpen((prev) => !prev)}
          >
            <GitCompare aria-hidden="true" className="mr-1.5 size-3.5" />
            {diffOpen ? uiText('Hide version diff') : uiText('Compare versions')}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={sourceOpen}
          onClick={() => setSourceOpen((prev) => !prev)}
        >
          {sourceOpen ? uiText('Hide active UI source') : uiText('Inspect active UI source')}
        </Button>
      </div>
      {diffOpen && sortedVersions.length > 1 && (
        <div
          aria-label={uiText('Version diff drawer')}
          className="grid gap-2.5 rounded-lg border border-border bg-muted/20 p-3 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5">
              <span className="text-muted-foreground">{uiText('From')}</span>
              <ChoicePicker
                aria-label={uiText('From version')}
                value={String(fromVer)}
                onValueChange={(value) => setFromVer(Number(value))}
                className="h-7 rounded border border-border bg-background px-2 text-xs tabular-nums"
              >
                {sortedVersions.map((v) => (
                  <option key={v.version} value={String(v.version)}>
                    v{v.version}
                  </option>
                ))}
              </ChoicePicker>
            </label>
            <span className="text-muted-foreground">to</span>
            <label className="inline-flex items-center gap-1.5">
              <span className="text-muted-foreground">{uiText('To')}</span>
              <ChoicePicker
                aria-label={uiText('To version')}
                value={String(toVer)}
                onValueChange={(value) => setToVer(Number(value))}
                className="h-7 rounded border border-border bg-background px-2 text-xs tabular-nums"
              >
                {sortedVersions.map((v) => (
                  <option key={v.version} value={String(v.version)}>
                    v{v.version}
                  </option>
                ))}
              </ChoicePicker>
            </label>
          </div>
          {diff && (
            <div className="grid gap-2">
              <div className="grid gap-2 md:grid-cols-2">
                <div className="rounded border border-border bg-background p-2">
                  <div className="font-medium">
                    v{diff.from.version} ·{' '}
                    <code className="text-micro text-muted-foreground">
                      {diff.from.bundleHash.slice(0, 12)}
                    </code>
                  </div>
                  <p className="mt-1 text-muted-foreground">{diff.from.summary}</p>
                </div>
                <div className="rounded border border-border bg-background p-2">
                  <div className="font-medium">
                    v{diff.to.version} ·{' '}
                    <code className="text-micro text-muted-foreground">
                      {diff.to.bundleHash.slice(0, 12)}
                    </code>
                  </div>
                  <p className="mt-1 text-muted-foreground">{diff.to.summary}</p>
                </div>
              </div>
              <p className="text-micro text-muted-foreground">
                {diff.bundleChanged
                  ? uiText('Bundle hash changed between v{from} and v{to}.', {
                      from: diff.from.version,
                      to: diff.to.version,
                    })
                  : uiText('Bundle hash is identical.')}
              </p>
              {diff.migrationsBetween.length > 0 ? (
                <div className="grid gap-1.5">
                  <span className="font-medium">
                    {uiText('Schema migrations ({count})', {
                      count: diff.migrationsBetween.length,
                    })}
                  </span>
                  {diff.migrationsBetween.map((migration) => (
                    <div
                      key={migration.version}
                      className="rounded border border-border bg-background p-2"
                    >
                      <div className="font-medium">
                        v{migration.version}: {migration.name}
                      </div>
                      <pre className="mt-1 overflow-x-auto font-mono text-micro text-status-success whitespace-pre-wrap">
                        {`+ ${migration.upSql.split('\n').join('\n+ ')}`}
                      </pre>
                      {migration.downSql && (
                        <pre className="mt-1 overflow-x-auto font-mono text-micro text-status-error whitespace-pre-wrap">
                          {`- ${migration.downSql.split('\n').join('\n- ')}`}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground">
                  {uiText('No database migrations between these versions.')}
                </p>
              )}
            </div>
          )}
        </div>
      )}
      {sourceOpen && (
        <div className="grid gap-1 rounded-lg border border-border bg-muted/20 p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium">
              v{app.activeVersion} UI source ({app.uiEntryKind})
            </span>
            <span className="text-micro text-muted-foreground tabular-nums">
              {app.uiSource.length} chars
            </span>
          </div>
          <pre className="overflow-x-auto rounded border border-border bg-background p-2 font-mono text-micro whitespace-pre-wrap break-words">
            {app.uiSource}
          </pre>
        </div>
      )}
    </div>
  )
}

export function LiveData({ data }: { data: SovereignAppLaunchData }) {
  const uiText = useInterfaceText()
  const [picked, setPicked] = useState('')
  const [edited, setEdited] = useState<string>()
  const table = data.tables.includes(picked) ? picked : data.tables[0]
  const summary = a2uiSummary(data.a2uiSurface, uiText)
  return (
    <>
      <section className={cardClass}>
        <h2 className="text-sm font-medium">{uiText('App interface')}</h2>
        {summary.length ? (
          <dl className="grid gap-1 text-xs">
            {summary.map(({ label, value }) => (
              <div key={label} className="flex gap-2">
                <dt className="shrink-0 font-medium">{label}</dt>
                <dd className="min-w-0 break-words text-muted-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-xs text-muted-foreground">
            {uiText('This app has no A2UI summary. You can read its data here.')}
          </p>
        )}
      </section>
      <section className={cardClass}>
        <h2 className="text-sm font-medium">{uiText('Tables')}</h2>
        {table ? (
          <Tabs value={table} onValueChange={(value) => setPicked(String(value))}>
            <TabsList
              aria-label={uiText('Tables')}
              className="flex max-w-full items-center gap-1 overflow-x-auto"
            >
              {data.tables.map((name) => (
                <TabsTab
                  key={name}
                  value={name}
                  className="shrink-0 cursor-pointer rounded-md px-2.5 py-1 font-mono text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[active]:bg-accent data-[active]:text-foreground"
                >
                  {name}
                </TabsTab>
              ))}
            </TabsList>
            <TabsPanel value={table} className="mt-3 min-w-0">
              {data.previewRows[table] ? (
                <RowsTable
                  rows={data.previewRows[table]}
                  exportName={`${data.app.slug}-${table}`}
                />
              ) : (
                <p className="text-xs text-muted-foreground">
                  {uiText('No preview for this table. Use a query to read it.')}
                </p>
              )}
            </TabsPanel>
          </Tabs>
        ) : (
          <p className="text-xs text-muted-foreground">{uiText('This app has no tables.')}</p>
        )}
      </section>
      <ReadOnlyQuery
        key={table}
        appId={data.app.id}
        sql={edited ?? tableQuery(table)}
        onSqlChange={setEdited}
      />
    </>
  )
}

/** The key is the table, so an answer never stays below another table. */
function ReadOnlyQuery({
  appId,
  sql,
  onSqlChange,
}: {
  appId: string
  sql: string
  onSqlChange: (sql: string) => void
}) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const [answer, setAnswer] = useState<SovereignAppQueryData>()
  const { busy, error, run } = useFleetAction()
  return (
    <section className={cardClass}>
      <h2 className="text-sm font-medium">{uiText('Read-only query')}</h2>
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          setAnswer(undefined)
          void run(() => querySovereignApp(client, appId, sql.trim()), setAnswer)
        }}
      >
        <Textarea
          aria-label={uiText('SELECT query')}
          className="font-mono text-xs"
          rows={3}
          spellCheck={false}
          value={sql}
          onChange={(event) => onSqlChange(event.target.value)}
        />
        <div className="flex justify-end">
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={busy || !client.connected || !sql.trim()}
          >
            {uiText('Run SELECT')}
          </Button>
        </div>
      </form>
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
      {answer && (
        <>
          <RowsTable rows={answer.rows} columns={answer.columns} />
          <p role="status" className="text-xs text-muted-foreground">
            {answer.truncated
              ? uiText('Showing the first {count} rows.', { count: answer.rows.length })
              : uiText('{count} rows', { count: answer.rowCount })}
          </p>
        </>
      )}
    </section>
  )
}

export function RowsTable({
  rows,
  columns = rowColumns(rows),
  exportName = 'table-rows',
}: {
  rows: readonly Record<string, unknown>[]
  columns?: readonly string[]
  exportName?: string
}) {
  const uiText = useInterfaceText()
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => filterSovereignRows(rows, columns, query), [rows, columns, query])
  if (!rows.length) return <p className="text-xs text-muted-foreground">{uiText('No rows')}</p>
  const slug =
    exportName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'table-rows'
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label={uiText('Search rows')}
          placeholder={uiText('Search rows…')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-7.5 max-w-xs flex-1 text-xs"
        />
        <span className="text-micro tabular-nums text-muted-foreground">
          {filtered.length} of {rows.length} rows
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() =>
              downloadBlobText(
                `${slug}.csv`,
                serializeSovereignRowsCsv(filtered, columns),
                'text/csv;charset=utf-8',
              )
            }
          >
            <Download aria-hidden="true" className="size-3" />
            CSV
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() =>
              downloadBlobText(
                `${slug}.json`,
                serializeSovereignRowsJson(filtered, columns),
                'application/json;charset=utf-8',
              )
            }
          >
            <Download aria-hidden="true" className="size-3" />
            JSON
          </Button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <DataTable>
          <DataTableHeader>
            <DataTableRow>
              {columns.map((column) => (
                <DataTableHead key={column}>{column}</DataTableHead>
              ))}
            </DataTableRow>
          </DataTableHeader>
          <DataTableBody>
            {filtered.map((row, index) => (
              <DataTableRow key={index}>
                {columns.map((column) => (
                  <DataTableCell key={column} className="max-w-64 break-words">
                    {cellText(row[column])}
                  </DataTableCell>
                ))}
              </DataTableRow>
            ))}
          </DataTableBody>
        </DataTable>
        {!filtered.length && (
          <p className="py-3 text-center text-xs text-muted-foreground">
            {uiText('No rows match this search.')}
          </p>
        )}
      </div>
    </div>
  )
}
