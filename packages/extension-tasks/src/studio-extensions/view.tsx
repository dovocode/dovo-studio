import {
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Disclosure,
  Input,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@dovo/studio-ui'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { ExtensionMarketplace } from './marketplace'
import { AgentPlugins } from './agent-plugins'
import { ExtensionComponents, ExtensionSettingsConflicts } from './components'
import { useState } from 'react'
import { ExtensionAction } from './action'
import {
  decode,
  extensionViewHasApp,
  isStudioDataSource,
  runtimeComputerName,
  runtimeReachability,
  studioExtensionManifestSchema,
  type StudioExtensionEntry,
} from '@dovo/protocol'
import {
  clientScopeKey,
  useConfirmation,
  useStudioExtensions,
  useSettingsDraft,
  useConfirmSettingsNavigation,
  useExtensionSettingsDraft,
  extensionComponentVersion,
  studioExtensionPageTarget,
  useStudioHost,
  useWorkspace,
  WorkspaceScope,
  type StudioViewProps,
  type SaveExtensionSettings,
} from '@dovo/studio-core'

export default function ExtensionsView({ entityId }: StudioViewProps) {
  const uiText = useInterfaceText()
  const { activeRuntimeId, runtimes } = useWorkspace()
  const [owner, setOwner] = useState(activeRuntimeId ?? '')
  const confirmNavigation = useConfirmSettingsNavigation()
  // Keep the selected computer while it connects. Its settings must not show another computer's.
  const source =
    runtimes.find((entry) => entry.profile.id === owner) ??
    runtimes.find((entry) => entry.profile.id === activeRuntimeId) ??
    runtimes[0]
  return (
    <section className="flex h-full min-h-0 flex-col">
      <PageHeader title={uiText('Studio extensions')} />
      <div className="min-h-0 flex-1 overflow-auto p-5">
        {source ? (
          <>
            <div className="mb-4 flex items-center gap-2 text-sm">
              <span>{uiText('Computer')}</span>
              <Select
                value={source.profile.id}
                onValueChange={async (id) => {
                  if (await confirmNavigation()) setOwner(id)
                }}
              >
                <SelectTrigger aria-label={uiText('Computer')} className="w-60">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {runtimes.map((entry) => (
                    <SelectItem key={entry.profile.id} value={entry.profile.id}>
                      {runtimeComputerName(entry)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {!source.snapshot ? (
              <p role="status" className="text-sm text-muted-foreground">
                {runtimeReachability(source) === 'offline'
                  ? uiText('{value0} is offline. Reconnect it to manage its Studio extensions.', {
                      value0: runtimeComputerName(source),
                    })
                  : uiText('Connecting…')}
              </p>
            ) : !source.snapshot.studioExtensionsSupported ? (
              <p role="status" className="text-sm text-muted-foreground">
                {uiText('Update Dovo on {value0} to manage Studio extensions.', {
                  value0: runtimeComputerName(source),
                })}
              </p>
            ) : (
              <WorkspaceScope
                key={clientScopeKey(source.profile.connection)}
                profile={source.profile}
              >
                <ExtensionList focus={entityId} />
                {source.snapshot.harnessPluginsSupported ? (
                  <div className="mt-4 max-w-4xl">
                    <AgentPlugins focus={entityId} />
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-muted-foreground">
                    {uiText(
                      'Update the runtime on this computer to install Claude Code and Codex plugins.',
                    )}
                  </p>
                )}
              </WorkspaceScope>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{uiText('Connect a computer')}</p>
        )}
      </div>
    </section>
  )
}

function ExtensionList({ focus }: { focus?: string }) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation('studio-extensions')
  const { request, connected, snapshot, activeRuntimeId } = useWorkspace()
  const host = useStudioHost()
  const state = useStudioExtensions(
    request,
    connected,
    null,
    snapshot?.studioExtensionsRevision,
    extensionComponentVersion(snapshot),
  )
  const [marketplace, setMarketplace] = useState({ focus, open: focus === 'marketplace' })
  if (focus !== marketplace.focus) setMarketplace({ focus, open: focus === 'marketplace' })
  const [source, setSource] = useState('')
  useSettingsDraft(!!source.trim(), !!source.trim() && state.busy)
  const [error, setError] = useState('')
  const [review, setReview] = useState<StudioExtensionEntry>()
  const reviewChanged =
    review && state.entries.find((entry) => entry.id === review.id)?.revision !== review.revision
  async function stage() {
    try {
      const manifest = decode(studioExtensionManifestSchema, JSON.parse(source))
      if (
        !snapshot?.studioExtensionAppViewsSupported &&
        manifest.contributions.some(
          (item) => item.kind === 'view' && extensionViewHasApp(item.view),
        )
      )
        throw new Error('Update the paired computer to embed MCP Apps in extension views.')
      if (!snapshot?.studioDataSourcesSupported && manifest.contributions.some(isStudioDataSource))
        throw new Error('Update the paired computer to use extension data sources.')
      if (
        !snapshot?.studioExtensionPinnedPages &&
        manifest.contributions.some(
          (contribution) => contribution.kind === 'view' && contribution.placement === 'page',
        )
      )
        throw new Error('Update the paired computer to use extension pages.')
      const current = state.entries.find((entry) => entry.id === manifest.id)
      setError('')
      if (
        await state.change({ action: 'stage', manifest, expectedRevision: current?.revision ?? 0 })
      )
        setSource('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return (
    <div className="max-w-4xl space-y-4">
      {!connected && <p role="status">Computer offline.</p>}
      {(error || state.error) && (
        <p role="alert" className="text-destructive">
          {error || state.error}
        </p>
      )}
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={state.allowAgentInstall}
          disabled={!connected || !state.loaded || state.busy}
          onCheckedChange={(checked) =>
            void state.change({ action: 'agent-install-policy', enabled: checked === true })
          }
        />
        {uiText('Allow agents to install their own extensions on this computer')}
      </label>
      {snapshot?.studioExtensionMarketplaceSupported && (
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setMarketplace({ focus, open: !marketplace.open })}
          >
            {marketplace.open
              ? uiText('Close marketplace')
              : uiText('Browse extension marketplace')}
          </Button>
          {marketplace.open && (
            <ExtensionMarketplace
              entries={state.entries}
              busy={state.busy || !state.loaded}
              stage={state.change}
              review={setReview}
            />
          )}
        </>
      )}
      <Card className="p-4">
        <Disclosure title={uiText('Add extension manifest')}>
          <div className="mt-3 space-y-3">
            <Textarea
              aria-label={uiText('Extension manifest JSON')}
              className="min-h-36 w-full font-mono"
              value={source}
              onChange={(event) => setSource(event.target.value)}
            />
            <Button
              size="sm"
              disabled={!connected || state.busy || !source.trim()}
              onClick={() => void stage()}
            >
              {uiText('Stage manifest')}
            </Button>
          </div>
        </Disclosure>
      </Card>
      <Button
        variant="outline"
        size="sm"
        disabled={!connected || state.busy}
        onClick={() => void state.load()}
      >
        {uiText('Reload extensions')}
      </Button>
      {state.entries.map((entry) => {
        const save: SaveExtensionSettings = (settings) => state.saveSettings(entry, settings)
        return (
          <Card
            key={entry.id}
            className="space-y-3 p-4"
            aria-current={focus?.split('/')[0] === entry.id ? 'true' : undefined}
          >
            <div>
              <h2 className="font-semibold">
                {entry.installed?.name ?? entry.draft?.name ?? entry.id}
              </h2>
              <p className="text-sm text-muted-foreground">
                {entry.id} ·{' '}
                {entry.enabled
                  ? uiText('Enabled')
                  : entry.installed
                    ? uiText('Disabled')
                    : uiText('Draft')}
              </p>
              {entry.error && <p role="alert">{entry.error}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {entry.draft && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!connected || state.busy}
                    onClick={() => setReview(entry)}
                  >
                    {uiText('Review draft')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!connected || state.busy}
                    onClick={() =>
                      void state.change({
                        action: 'discard',
                        id: entry.id,
                        expectedRevision: entry.revision,
                      })
                    }
                  >
                    {uiText('Discard draft')}
                  </Button>
                </>
              )}
              {entry.installed && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!connected || state.busy}
                  onClick={() =>
                    void state.change({
                      action: entry.enabled ? 'disable' : 'enable',
                      id: entry.id,
                      expectedRevision: entry.revision,
                    })
                  }
                >
                  {entry.enabled ? uiText('Disable extension') : uiText('Enable extension')}
                </Button>
              )}
              {entry.canRollback && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!connected || state.busy}
                  onClick={() =>
                    void state.change({
                      action: 'rollback',
                      id: entry.id,
                      expectedRevision: entry.revision,
                    })
                  }
                >
                  {uiText('Restore previous version')}
                </Button>
              )}
              <Button
                size="sm"
                variant="destructive"
                disabled={!connected || state.busy}
                onClick={async () => {
                  if (
                    await confirm({
                      title: uiText('Remove extension?'),
                      description: uiText('Remove {id} from this computer?', { id: entry.id }),
                      confirmLabel: uiText('Remove extension'),
                      destructive: true,
                    })
                  )
                    void state.change({
                      action: 'remove',
                      id: entry.id,
                      expectedRevision: entry.revision,
                    })
                }}
              >
                {uiText('Remove extension')}
              </Button>
            </div>
            <ExtensionSettings entry={entry} disabled={!connected || state.busy} save={save} />
            {entry.enabled &&
              entry.installed?.contributions.map((contribution) =>
                contribution.kind === 'view' && contribution.placement === 'page' ? (
                  <Button
                    key={contribution.id}
                    size="sm"
                    variant="outline"
                    disabled={!activeRuntimeId}
                    onClick={() => {
                      if (activeRuntimeId)
                        host.navigate(
                          studioExtensionPageTarget(activeRuntimeId, entry.id, contribution.id),
                        )
                    }}
                  >
                    {contribution.title}
                  </Button>
                ) : contribution.kind === 'view' ? (
                  <Disclosure
                    key={contribution.id}
                    title={contribution.title}
                    open={
                      contribution.placement === 'settings' ||
                      focus === `${entry.id}/${contribution.id}` ||
                      undefined
                    }
                  >
                    <ExtensionComponents entry={entry} contribution={contribution} save={save} />
                  </Disclosure>
                ) : (
                  <ExtensionAction
                    key={JSON.stringify(contribution)}
                    entry={entry}
                    contribution={contribution}
                    focused={focus === `${entry.id}/${contribution.id}`}
                  />
                ),
              )}
          </Card>
        )
      })}
      {review && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !state.busy) setReview(undefined)
          }}
        >
          <DialogContent className="flex flex-col overflow-hidden">
            <DialogTitle>Review proposed manifest</DialogTitle>
            <DialogDescription>{review.draft?.name}</DialogDescription>
            {reviewChanged && (
              <p role="alert">This draft changed. Close this review and open the new draft.</p>
            )}
            {state.error && (
              <p role="alert" className="text-destructive">
                {state.error}
              </p>
            )}
            <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-all text-xs">
              {JSON.stringify(review.draft, null, 2)}
            </pre>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                disabled={state.busy}
                data-autofocus
                onClick={() => setReview(undefined)}
              >
                {uiText('Cancel')}
              </Button>
              <Button
                disabled={!connected || state.busy || reviewChanged}
                onClick={async () => {
                  if (
                    await state.change({
                      action: 'install',
                      id: review.id,
                      expectedRevision: review.revision,
                    })
                  )
                    setReview((current) => (current === review ? undefined : current))
                }}
              >
                Install draft
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

function ExtensionSettings({
  entry,
  disabled,
  save,
}: {
  entry: StudioExtensionEntry
  disabled: boolean
  save: SaveExtensionSettings
}) {
  const uiText = useInterfaceText()
  const {
    values: settings,
    dirty,
    conflicts,
    resolveConflicts,
    edit,
    commit,
    saving,
    error,
  } = useExtensionSettingsDraft(entry, save)
  useSettingsDraft(dirty, saving)
  const fields = entry.installed?.settings
  if (!fields?.length) return null
  return (
    <Disclosure title={`${entry.installed?.name} settings`} className="rounded-md border p-3">
      <div className="mt-2 space-y-2">
        {fields.map((field) => (
          <label key={field.id} className="flex items-center gap-2 text-sm">
            {field.title}
            {typeof field.default === 'boolean' ? (
              <Checkbox
                disabled={disabled || saving}
                checked={settings[field.id] === true}
                onCheckedChange={(checked) => edit(field.id, checked === true)}
              />
            ) : (
              <Input
                maxLength={4096}
                disabled={disabled || saving}
                value={String(settings[field.id] ?? field.default)}
                onChange={(event) => edit(field.id, event.target.value)}
              />
            )}
          </label>
        ))}
        <ExtensionSettingsConflicts
          conflicts={conflicts}
          resolveConflicts={resolveConflicts}
          busy={saving}
        />
        <Button
          size="sm"
          disabled={disabled || saving || !dirty || conflicts.length > 0}
          onClick={() => void commit()}
        >
          {uiText('Save extension settings')}
        </Button>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
      </div>
    </Disclosure>
  )
}

export function ExtensionTile({ id, contributionId }: { id: string; contributionId: string }) {
  const uiText = useInterfaceText()
  const { request, connected, snapshot } = useWorkspace()
  const state = useStudioExtensions(
    request,
    connected && snapshot?.studioExtensionsSupported === true,
    null,
    snapshot?.studioExtensionsRevision,
    extensionComponentVersion(snapshot),
  )
  const entry = state.entries.find((entry) => entry.id === id && entry.enabled)
  const contribution =
    entry && entry.installed?.contributions.find((item) => item.id === contributionId)
  if (contribution?.kind === 'view' && entry)
    return (
      <div className="space-y-2 p-3">
        {!connected && <p role="status">{uiText('Computer offline.')}</p>}
        <ExtensionComponents
          key={`${entry.id}/${contribution.id}`}
          entry={entry}
          contribution={contribution}
          save={(settings) => state.saveSettings(entry, settings)}
        />
      </div>
    )
  if (
    !entry ||
    !contribution ||
    contribution.kind === 'view' ||
    (!connected && !isStudioDataSource(contribution))
  )
    return (
      <div className="space-y-2 p-3 text-sm">
        <p role="status">{state.error || uiText('This extension contribution is unavailable.')}</p>
        <Button size="sm" variant="outline" disabled={!connected} onClick={() => void state.load()}>
          {uiText('Reload extension')}
        </Button>
      </div>
    )
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ExtensionAction
        key={JSON.stringify([entry.id, contribution])}
        entry={entry}
        contribution={contribution}
        surface="dashboard"
      />
    </div>
  )
}
