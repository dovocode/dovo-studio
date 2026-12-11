import { AppWindow } from 'lucide-react'
import { DataSource, useVisibleStudioSource } from '../dashboards/data-source'
import { TileHeaderActions } from '../dashboards/layout'
import { ExtensionSourceAccess } from './source-access'
import { lazy, Suspense, useState } from 'react'
import {
  isStudioDataSource,
  type ExtensionContribution,
  type StudioExtensionEntry,
} from '@dovo/protocol'
import {
  callStudioExtension,
  readExtensionDataSource,
  openStudioExtension,
  useStudioSourcePolicy,
  useStudioAutoLoad,
  useStudioHost,
  useWorkspace,
} from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'

const McpAppView = lazy(async () => ({ default: (await import('../chat/mcp-app')).McpAppView }))
const control = 'rounded-md border px-3 py-2 text-sm disabled:opacity-50'

export function ExtensionAction({
  entry,
  contribution,
  focused,
  surface = 'default',
}: {
  entry: StudioExtensionEntry
  contribution: Exclude<ExtensionContribution, { kind: 'view' }>
  focused?: boolean
  surface?: 'default' | 'dashboard'
}) {
  const { request, connected, snapshot } = useWorkspace()
  const host = useStudioHost()
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { host: sourceHost, visible, canRead } = useVisibleStudioSource()
  const policy = useStudioSourcePolicy(
    request,
    connected &&
      !!snapshot?.studioSourcePoliciesSupported &&
      (contribution.kind === 'app' || contribution.kind === 'tool'),
    ['extension', entry.id],
    entry.revision,
    contribution.id,
  )
  useStudioAutoLoad(connected && visible, !!policy.policy?.autoLoad, () => {
    if (canRead()) void activate(true)
  })
  async function activate(automatic = false) {
    if (open) {
      if (!automatic) setOpen(false)
      return
    }
    if (busy) return
    setBusy(true)
    setError('')
    setResult('')
    try {
      if (contribution.kind === 'tool') {
        setResult(
          JSON.stringify(
            (await callStudioExtension(request, entry, contribution.id, automatic)).data,
            null,
            2,
          ),
        )
      } else {
        const { contribution: opened } = await openStudioExtension(
          request,
          entry,
          contribution.id,
          automatic,
        )
        if (opened.kind === 'studio')
          host.navigate({
            viewId: opened.destination === 'terminal' ? 'terminals' : opened.destination,
          })
        else if (opened.kind === 'app') setOpen(true)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  if (isStudioDataSource(contribution))
    return (
      <div className={surface === 'dashboard' ? 'p-3.5' : 'space-y-2'}>
        {surface !== 'dashboard' && <p className="text-sm font-medium">{contribution.title}</p>}
        <DataSource
          owner={['extension', entry.id]}
          revision={entry.revision}
          source={contribution}
          read={(automatic) => readExtensionDataSource(request, entry, contribution.id, automatic)}
        />
      </div>
    )

  const policyTitle =
    contribution.kind === 'tool'
      ? `${entry.installed?.name ?? entry.id} · ${contribution.server} · ${contribution.tool}`
      : contribution.title
  const supportsPolicies =
    !!snapshot?.studioSourcePoliciesSupported &&
    (contribution.kind === 'tool' || contribution.kind === 'app')

  if (surface === 'dashboard') {
    const accessGranted = !supportsPolicies || (!!policy.policy && policy.policy.access !== 'off')
    const headerControls = (
      <TileHeaderActions>
        {supportsPolicies && (
          <ExtensionSourceAccess
            menu
            policy={policy}
            title={policyTitle}
            app={contribution.kind === 'app'}
          />
        )}
        {open && contribution.kind === 'app' && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-[11px] text-ink-secondary hover:text-ink-primary"
            disabled={!connected || busy}
            onClick={() => void activate()}
          >
            Close app
          </Button>
        )}
      </TileHeaderActions>
    )

    if (open && connected && contribution.kind === 'app') {
      return (
        <div ref={sourceHost} className="flex min-h-0 flex-1 flex-col">
          {headerControls}
          {(error || policy.error) && (
            <p
              role="alert"
              className="shrink-0 border-b border-status-error/25 bg-status-error/10 px-3 py-1.5 text-xs text-status-error"
            >
              {error || policy.error}
            </p>
          )}
          <Suspense fallback={<p className="p-3.5 text-xs text-ink-secondary">Loading app…</p>}>
            <McpAppView
              embedded
              extension={
                snapshot?.studioSourcePoliciesSupported
                  ? { id: entry.id, contributionId: contribution.id }
                  : undefined
              }
              reference={{
                id: contribution.appId,
                taskId: contribution.taskId,
                title: contribution.title,
              }}
            />
          </Suspense>
        </div>
      )
    }

    if (contribution.kind === 'app') {
      return (
        <div
          ref={sourceHost}
          className="flex min-h-48 flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
        >
          {accessGranted && headerControls}
          <span className="flex size-10 items-center justify-center rounded-xl border border-border-hairline bg-surface-l2 text-ink-accent">
            <AppWindow className="size-4" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <p className="text-sm font-medium text-ink-primary">{contribution.title}</p>
            <p className="max-w-sm text-xs text-ink-secondary">
              {!accessGranted
                ? 'Grant access to run this widget or enable auto-load when opening the dashboard.'
                : 'Open this widget or enable auto-load from the Access menu above.'}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            autoFocus={focused}
            disabled={!connected || busy}
            onClick={() => void activate()}
          >
            {busy ? 'Running…' : contribution.title}
          </Button>
          {supportsPolicies && !accessGranted && (
            <ExtensionSourceAccess policy={policy} title={policyTitle} app />
          )}
          {(error || policy.error) && (
            <p role="alert" className="text-xs text-destructive">
              {error || policy.error}
            </p>
          )}
        </div>
      )
    }

    return (
      <div ref={sourceHost} className="space-y-3 p-3.5">
        {accessGranted && headerControls}
        {supportsPolicies && !accessGranted && (
          <ExtensionSourceAccess policy={policy} title={policyTitle} />
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          autoFocus={focused}
          disabled={
            !connected ||
            busy ||
            (contribution.kind === 'tool' &&
              !!snapshot?.studioSourcePoliciesSupported &&
              (!policy.policy || policy.policy.access === 'off'))
          }
          onClick={() => void activate()}
        >
          {busy ? 'Running…' : contribution.title}
        </Button>
        {(error || policy.error) && (
          <p role="alert" className="text-xs text-destructive">
            {error || policy.error}
          </p>
        )}
        {result && (
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/60 p-2.5 text-xs">
            {result}
          </pre>
        )}
      </div>
    )
  }

  return (
    <div ref={sourceHost} className="space-y-2">
      {supportsPolicies && (
        <ExtensionSourceAccess
          policy={policy}
          title={policyTitle}
          app={contribution.kind === 'app'}
        />
      )}
      <button
        autoFocus={focused}
        className={control}
        disabled={
          !connected ||
          busy ||
          (contribution.kind === 'tool' &&
            !!snapshot?.studioSourcePoliciesSupported &&
            (!policy.policy || policy.policy.access === 'off'))
        }
        onClick={() => void activate()}
      >
        {open ? 'Close app' : busy ? 'Running…' : contribution.title}
      </button>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {result && (
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all text-xs">{result}</pre>
      )}
      {open && connected && contribution.kind === 'app' && (
        <Suspense fallback={<p>Loading app…</p>}>
          <McpAppView
            extension={
              snapshot?.studioSourcePoliciesSupported
                ? { id: entry.id, contributionId: contribution.id }
                : undefined
            }
            reference={{
              id: contribution.appId,
              taskId: contribution.taskId,
              title: contribution.title,
            }}
          />
        </Suspense>
      )}
    </div>
  )
}
