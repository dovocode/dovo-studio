import { useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { planSovereignAppRollback, type SovereignApp } from '@dovo/protocol'
import { useConfirmation, useStudioHost } from '@dovo/studio-core'
import { fleetFeatureAccess } from '@dovo/studio-core/fleet-capabilities'
import {
  launchSovereignApp,
  listAllSovereignApps,
  pinSovereignApp,
  querySovereignApp,
  rollbackSovereignAppToVersion,
  type SovereignAppLaunchData,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient, useFleetRead } from '@dovo/studio-core/use-fleet'
import { Button, DropdownMenu, Input, MenuContent, MenuItem, MenuSeparator } from '@dovo/studio-ui'
import { SettingsSelect } from '../settings-select'
import { ToolError, ToolRead, ToolSection, useToolAction } from './section'

export function LocalAppsSection() {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const apps = useFleetRead('sovereign-apps', 'all', listAllSovereignApps, {
    revision: JSON.stringify(client.snapshot?.pinnedSovereignApps),
  })
  return (
    <ToolSection
      id="governance-local-apps"
      label={uiText('Local apps')}
      count={apps.data?.apps.length}
    >
      {apps.data?.apps.map((app) => (
        <LocalApp key={app.id} app={app} onChanged={apps.reload} />
      ))}
      {!apps.data?.apps.length && (
        <div>
          <ToolRead read={apps}>
            {() => (
              <p className="text-xs text-muted-foreground">
                {uiText('No local apps on this computer yet.')}
              </p>
            )}
          </ToolRead>
        </div>
      )}
    </ToolSection>
  )
}

function LocalApp({ app, onChanged }: { app: SovereignApp; onChanged: () => void }) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const client = useFleetClient()
  const confirm = useConfirmation(app.id)
  const { busy, error, run } = useToolAction()
  const [previewing, setPreviewing] = useState(false)
  const canRun = fleetFeatureAccess(client.snapshot, 'sovereign-app-runner', uiText).available
  const plan = planSovereignAppRollback(app)
  const disabled = busy || !client.connected
  const pin = (pins: { pinnedDesktop?: boolean; pinnedMobile?: boolean }) =>
    void run(() => pinSovereignApp(client, undefined, app.id, pins), onChanged)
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
    await run(() => rollbackSovereignAppToVersion(client, app.id, plan.targetVersion))
    onChanged()
  }
  return (
    <div className="grid gap-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-40">
          <p className="break-words font-medium">{app.name}</p>
          <p className="text-muted-foreground">
            v{app.activeVersion} · {app.status}
          </p>
        </div>
        {canRun && (
          <Button
            size="sm"
            variant="outline"
            aria-expanded={host.settingsWindow ? previewing : undefined}
            onClick={() =>
              // The separate settings window only shows settings, so it previews the app here.
              host.settingsWindow
                ? setPreviewing((current) => !current)
                : host.navigate({ viewId: 'sovereign-app-runner', entityId: app.id })
            }
          >
            {uiText(previewing ? 'Close' : 'Open')}
          </Button>
        )}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button variant="ghost" size="icon-sm" disabled={disabled} aria-label={uiText('More')}>
              <MoreHorizontal className="size-3.5" aria-hidden="true" />
            </Button>
          </DropdownMenu.Trigger>
          <MenuContent align="end" keepMounted>
            <MenuItem
              disabled={disabled}
              onSelect={() => pin({ pinnedDesktop: !app.pinnedDesktop })}
            >
              {uiText(app.pinnedDesktop ? 'Unpin desktop' : 'Pin desktop')}
            </MenuItem>
            <MenuItem disabled={disabled} onSelect={() => pin({ pinnedMobile: !app.pinnedMobile })}>
              {uiText(app.pinnedMobile ? 'Unpin mobile' : 'Pin mobile')}
            </MenuItem>
            {plan.ok && (
              <>
                <MenuSeparator />
                <MenuItem tone="destructive" disabled={disabled} onSelect={() => void rollBack()}>
                  {uiText('Roll back to v{version}', { version: plan.targetVersion })}
                </MenuItem>
              </>
            )}
          </MenuContent>
        </DropdownMenu.Root>
      </div>
      <ToolError message={error} />
      {previewing && <AppPreview key={app.activeVersion} app={app} />}
    </div>
  )
}

function AppPreview({ app }: { app: SovereignApp }) {
  const uiText = useInterfaceText()
  const live = useFleetRead('sovereign-app-runner', app.id, (client) =>
    launchSovereignApp(client, app.id),
  )
  const [picked, setPicked] = useState('')
  return (
    <ToolRead read={live}>
      {(data) => {
        const table = data.tables.includes(picked) ? picked : data.tables[0]
        if (!table)
          return <p className="text-muted-foreground">{uiText('This app has no tables.')}</p>
        return (
          <>
            <SettingsSelect
              label={uiText('Tables')}
              className="sm:w-56"
              value={table}
              options={data.tables.map((name) => [name, name])}
              onChange={setPicked}
            />
            <TablePreview key={table} data={data} table={table} />
          </>
        )
      }}
    </ToolRead>
  )
}

/** The key is the table, so a query answer never stays below another table. */
function TablePreview({ data, table }: { data: SovereignAppLaunchData; table: string }) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const { busy, error, run } = useToolAction()
  const [sql, setSql] = useState(`SELECT * FROM "${table.replaceAll('"', '""')}" LIMIT 25`)
  const [answer, setAnswer] = useState<readonly Record<string, unknown>[]>()
  const rows = answer ?? data.previewRows[table] ?? []
  return (
    <>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          setAnswer(undefined)
          void run(
            () => querySovereignApp(client, data.app.id, sql.trim()),
            (result) => setAnswer(result.rows),
          )
        }}
      >
        <Input
          aria-label={uiText('SELECT query')}
          className="font-mono"
          spellCheck={false}
          value={sql}
          onChange={(event) => setSql(event.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={busy || !client.connected || !sql.trim()}
        >
          {uiText('Run SELECT')}
        </Button>
      </form>
      <ToolError message={error} />
      {!error && <QueryJsonPreview rows={rows} />}
    </>
  )
}

function QueryJsonPreview({ rows }: { rows: unknown }) {
  const uiText = useInterfaceText()
  const [expanded, setExpanded] = useState(false)
  const formatted = JSON.stringify(rows, null, 2)
  const lines = formatted.split('\n')
  const truncated = lines.length > 20
  const visible = truncated && !expanded ? lines.slice(0, 20).join('\n') : formatted
  return (
    <div className="space-y-1">
      <pre className="overflow-x-auto rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-2 font-mono text-micro">
        {visible}
      </pre>
      {truncated && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-micro"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? uiText('Show less')
            : uiText('Show all {count} lines', { count: lines.length })}
        </Button>
      )}
    </div>
  )
}
