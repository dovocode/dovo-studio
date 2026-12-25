import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import {
  usageHubsSchema,
  runtimeComputerName,
  type UsageHub,
  type RuntimeProfile,
} from '@dovo/protocol'
import { Button, Checkbox, ChoicePicker, Input } from '@dovo/studio-ui'
import { useSelectedWorkspace, useSelectedWorkspaceExact } from '../workspace-selector'
export function UsageHubs({ computer, onSaved }: { computer: string; onSaved: () => void }) {
  const uiText = useInterfaceText()

  const hosts = useSelectedWorkspace(
    (store) =>
      store.runtimes
        .filter((entry) => computer === 'all' || computer === entry.profile.id)
        .map((entry) => ({
          profile: entry.profile,
          connected: entry.connected,
          name: runtimeComputerName(entry),
        })),
    (a, b) =>
      a.length === b.length &&
      a.every(
        (item, index) =>
          item.profile === b[index]!.profile &&
          item.connected === b[index]!.connected &&
          item.name === b[index]!.name,
      ),
  )
  const [selected, setSelected] = useState('')
  const host = hosts.find((entry) => entry.profile.id === selected) ?? hosts[0]
  const [open, setOpen] = useState(false)
  return (
    <section className="rounded-lg border bg-card p-4 space-y-3">
      <Button variant="outline" onClick={() => setOpen(!open)} aria-expanded={open}>
        {uiText('Manage usage hubs')}
      </Button>
      {open && (
        <>
          <p className="text-xs text-muted-foreground">
            {uiText(
              'Connect CLIProxyAPI to include its Codex and Claude accounts. The management key stays on the selected computer. This does not change agent routing.',
            )}
          </p>
          {hosts.length > 1 && (
            <ChoicePicker
              aria-label={uiText('Hub computer')}
              value={host?.profile.id ?? ''}
              onValueChange={setSelected}
            >
              {hosts.map((entry) => (
                <option key={entry.profile.id} value={entry.profile.id}>
                  {entry.name}
                  {entry.connected ? '' : uiText(' · Offline')}
                </option>
              ))}
            </ChoicePicker>
          )}
          {host?.connected ? (
            <HubForm
              key={JSON.stringify([host.profile.id, host.profile.connection])}
              profile={host.profile}
              onSaved={onSaved}
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              {uiText('Connect this computer to manage its hubs.')}
            </p>
          )}
        </>
      )}
    </section>
  )
}
function HubForm({ profile, onSaved }: { profile: RuntimeProfile; onSaved: () => void }) {
  const uiText = useInterfaceText()

  const readRuntime = useSelectedWorkspaceExact((store) => store.readRuntime)
  const [hubs, setHubs] = useState<UsageHub[]>([])
  const [draft, setDraft] = useState({
    id: '',
    label: '',
    url: '',
    managementKey: '',
    enabled: true,
  })
  const [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [confirm, setConfirm] = useState('')
  useEffect(() => {
    let active = true
    void readRuntime(profile, '/api/usage/hubs/read', {}, usageHubsSchema, 'POST')
      .then((value) => {
        if (active) setHubs(value)
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [profile, readRuntime])
  const write = async (remove?: string) => {
    setBusy(true)
    setError('')
    try {
      const input = remove
        ? { id: remove }
        : {
            ...draft,
            id: draft.id || undefined,
            label: draft.label.trim(),
            url: draft.url.trim(),
            managementKey: draft.managementKey || undefined,
          }
      setHubs(
        await readRuntime(
          profile,
          remove ? '/api/usage/hubs/remove' : '/api/usage/hubs/write',
          input,
          usageHubsSchema,
          'POST',
        ),
      )
      if (!remove || draft.id === remove)
        setDraft({ id: '', label: '', url: '', managementKey: '', enabled: true })
      setConfirm('')
      onSaved()
    } catch {
      setError(
        'Could not save hubs. Check the name, URL and key, and that the runtime supports usage hubs.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {hubs.map((hub) => (
        <div key={hub.id} className="rounded border p-3 space-y-2 text-xs">
          <p className="font-medium break-words">
            {hub.label}
            {hub.enabled ? '' : uiText(' · Disabled')}
          </p>
          <p className="break-all text-muted-foreground">{hub.url}</p>
          {hub.error && <p role="status">{hub.error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setDraft({
                  id: hub.id,
                  label: hub.label,
                  url: hub.url,
                  managementKey: '',
                  enabled: hub.enabled,
                })
                setConfirm('')
              }}
            >
              {uiText('Edit')} {hub.label}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(hub.id)}>
              {uiText('Remove')} {hub.label}
            </Button>
          </div>
          {confirm === hub.id && (
            <div role="group" aria-label={`Remove ${hub.label}?`} className="space-y-2">
              <p>
                {uiText(
                  'Remove this hub from the dashboard? Its accounts and agent routing stay unchanged.',
                )}
              </p>
              <Button variant="destructive" disabled={busy} onClick={() => void write(hub.id)}>
                {uiText('Confirm removal')}
              </Button>{' '}
              <Button variant="outline" onClick={() => setConfirm('')}>
                {uiText('Cancel')}
              </Button>
            </div>
          )}
        </div>
      ))}
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault()
          void write()
        }}
      >
        <h3 className="text-sm font-medium">
          {draft.id ? uiText('Edit hub') : uiText('Add a hub')}
        </h3>
        <label className="block text-xs">
          {uiText('Hub name')}
          <Input
            disabled={busy}
            required
            maxLength={100}
            value={draft.label}
            onChange={(event) => setDraft({ ...draft, label: event.target.value })}
          />
        </label>
        <label className="block text-xs">
          {uiText('Hub URL')}
          <Input
            disabled={busy}
            required
            type="url"
            placeholder="http://hub:8317"
            value={draft.url}
            onChange={(event) => setDraft({ ...draft, url: event.target.value })}
          />
        </label>
        <label className="block text-xs">
          {uiText('Management key')}
          <Input
            disabled={busy}
            type="password"
            autoComplete="off"
            required={!draft.id}
            value={draft.managementKey}
            onChange={(event) => setDraft({ ...draft, managementKey: event.target.value })}
          />
        </label>
        {draft.id && (
          <p className="text-xs text-muted-foreground">
            {uiText('Leave the key blank to keep it. A changed URL requires its own key.')}
          </p>
        )}
        <label className="flex items-center gap-2 text-xs">
          <Checkbox
            disabled={busy}
            checked={draft.enabled}
            onCheckedChange={(checked) => setDraft({ ...draft, enabled: checked === true })}
          />
          {uiText('Include in dashboard')}
        </label>
        <Button type="submit" disabled={busy || !draft.label.trim() || !draft.url.trim()}>
          {busy ? uiText('Saving…') : uiText('Save hub')}
        </Button>
        {draft.id && (
          <Button
            type="button"
            disabled={busy}
            variant="outline"
            onClick={() =>
              setDraft({ id: '', label: '', url: '', managementKey: '', enabled: true })
            }
          >
            {uiText('Cancel edit')}
          </Button>
        )}
      </form>
    </div>
  )
}
