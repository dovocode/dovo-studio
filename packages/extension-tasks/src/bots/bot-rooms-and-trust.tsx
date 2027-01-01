import {
  connectorStatus,
  useLocalConnectors,
  localConnectorKinds,
} from '@dovo/studio-core/local-connectors'
import { RefreshCw, Trash2 } from 'lucide-react'
import { BOT_SECURITY_BOUNDARIES, type BotAccessRequest } from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { ExternalSecretReferenceEditor } from '@dovo/studio-ui/external-secret-picker'
import { Button, Input } from '@dovo/studio-ui'

export function BotSecurityTransparencyPanel({
  botId,
  accessRequests,
}: {
  botId: string
  accessRequests: readonly BotAccessRequest[]
}) {
  const uiText = useInterfaceText()
  const { connection, connected, snapshot, request } = useWorkspace()

  const localConnectorsSupported = snapshot?.localConnectorsSupported === true
  const pending = accessRequests.filter((r) => r.botId === botId && r.status === 'pending')

  const manager = useLocalConnectors(
    request,
    connection,
    botId,
    connected && localConnectorsSupported,
    snapshot?.connectorDeliveryReportSupported === true,
  )
  const {
    connectors,
    label,
    setLabel,
    target,
    setTarget,
    kind,
    setKind,
    busy: connectorBusy,
    note: connectorNote,
    refresh: refreshConnectors,
  } = manager

  return (
    <section aria-label={uiText('Security and boundaries')} className="flex flex-col gap-3 text-xs">
      {pending.length > 0 && (
        <div>
          <h3 className="flex items-baseline gap-1.5 font-medium">
            {uiText('Pending external access requests')}
            <span className="text-micro font-normal tabular-nums text-muted-foreground">
              {pending.length}
            </span>
          </h3>
          <p className="mt-0.5 text-muted-foreground">
            {uiText(
              'Future access applies to this Bot across all sources of this provider. Messages wait for review.',
            )}
          </p>
          <div className="divide-y divide-border-hairline">
            {pending.map((req) => (
              <div key={req.id} className="space-y-1.5 py-2.5">
                <div className="font-medium">
                  {req.senderName} · {req.connector} · {req.externalUserId}
                </div>
                <div className="break-words text-muted-foreground">{req.preview}</div>
                <div className="flex flex-wrap gap-1">
                  {manager.canReviewMessage(req.id) && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs"
                      disabled={!connected || connectorBusy}
                      onClick={() => void manager.decide(req.id, 'allow-once')}
                    >
                      {uiText('Review this message only')}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
                    disabled={!connected || connectorBusy}
                    onClick={() => void manager.decide(req.id, 'allow-sender')}
                  >
                    {uiText('Allow future messages for review')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                    disabled={!connected || connectorBusy}
                    onClick={() => void manager.decide(req.id, 'deny')}
                  >
                    {uiText('Deny')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {localConnectorsSupported && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-baseline gap-1.5 font-medium">
              {uiText('Local connectors')}
              <span className="text-micro font-normal tabular-nums text-muted-foreground">
                {connectors.length}
              </span>
            </h3>
            <Button
              size="icon"
              variant="ghost"
              className="size-7 text-muted-foreground hover:text-foreground"
              disabled={!connected || connectorBusy}
              aria-label={uiText('Refresh')}
              onClick={() => void refreshConnectors()}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
          <div className="flex flex-wrap gap-0.5">
            {localConnectorKinds(snapshot?.telegramConnectorSupported === true).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                data-active={kind === k || undefined}
                className="studio-pane-tab inline-flex h-7.5 items-center px-2.5 text-xs text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 data-[active]:text-foreground"
                disabled={connectorBusy}
                onClick={() => setKind(k)}
              >
                {k}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              disabled={connectorBusy}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              aria-label={uiText('Connector label')}
              placeholder={uiText('Connector label…')}
              className="h-7.5 min-w-36 flex-1 text-xs"
            />
            {kind !== 'slack-socket' && kind !== 'telegram-local' && (
              <Input
                disabled={connectorBusy}
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                aria-label={uiText('Address to poll')}
                placeholder={
                  kind === 'github-poll'
                    ? 'https://api.github.com/repos/owner/repo/issues'
                    : kind === 'linear-poll'
                      ? 'https://api.linear.app/graphql'
                      : 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
                }
                className="h-7.5 min-w-48 flex-1 text-xs"
              />
            )}
            <Button
              size="sm"
              variant="ghost"
              className="h-7.5 px-2 text-xs text-muted-foreground hover:text-foreground"
              disabled={connectorBusy}
              onClick={() =>
                manager.setSecretRef(
                  manager.secretRef
                    ? undefined
                    : { provider: 'keychain', service: '', account: '' },
                )
              }
            >
              {manager.secretRef
                ? uiText('Remove secret reference')
                : uiText('Use a secret reference')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7.5 px-2.5 text-xs"
              disabled={!manager.canAdd}
              onClick={() => void manager.add()}
            >
              {uiText('Add connector')}
            </Button>
          </div>
          {manager.secretRef && (
            <ExternalSecretReferenceEditor
              disabled={connectorBusy}
              value={manager.secretRef}
              onChange={manager.setSecretRef}
            />
          )}
          {connectorNote && <div className="text-muted-foreground">{connectorNote}</div>}
          <div className="divide-y divide-border-hairline empty:hidden">
            {snapshot?.connectorReviewSupported &&
              manager.senders.map((sender) => (
                <div
                  key={sender.connector + ':' + sender.externalUserId}
                  className="flex flex-wrap items-center justify-between gap-2 py-1.5"
                >
                  <span>
                    {sender.displayName} · {sender.connector} · {sender.externalUserId} ·{' '}
                    {sender.executionMode}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
                    disabled={!connected || connectorBusy}
                    onClick={() => void manager.revoke(sender)}
                  >
                    {uiText('Revoke access')}
                  </Button>
                </div>
              ))}
            {connectors.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <div className="min-w-0">
                  <div className="font-medium text-foreground">
                    {c.label} · {c.kind} · {connectorStatus(c)}
                  </div>
                  {c.lastError && <div className="text-destructive">{c.lastError}</div>}
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
                    disabled={!connected || connectorBusy || !c.enabled}
                    onClick={() => void manager.poll(c)}
                  >
                    {c.kind === 'slack-socket' ? uiText('Connect') : uiText('Poll now')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
                    disabled={!connected || connectorBusy}
                    onClick={() => void manager.toggle(c)}
                  >
                    {c.enabled ? uiText('Pause') : uiText('Resume')}
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 text-muted-foreground hover:text-foreground"
                    aria-label={uiText('Remove') + ' ' + c.label}
                    disabled={!connected || connectorBusy}
                    onClick={() => manager.setRemovingId(c.id)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
                {manager.removingId === c.id && (
                  <div className="flex w-full flex-wrap items-center gap-2">
                    <p className="w-full">
                      {uiText(
                        'Removing this connector deletes its local event history and checkpoint. Pause it to keep both.',
                      )}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => manager.setRemovingId('')}
                    >
                      {uiText('Cancel')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={!connected || connectorBusy}
                      onClick={() => void manager.confirmRemoval()}
                    >
                      {uiText('Remove connector')}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-x-6 gap-y-3 border-t border-border-hairline pt-3 md:grid-cols-2">
        {(
          [
            [
              'Enforced by Dovo runtime',
              'text-status-success',
              BOT_SECURITY_BOUNDARIES.enforcedByRuntime,
            ],
            [
              'Guidance to the model (not a hard boundary)',
              'text-status-warning',
              BOT_SECURITY_BOUNDARIES.guidanceToModel,
            ],
          ] as const
        ).map(([title, tone, lines]) => (
          <div key={title}>
            <h3 className={`font-medium ${tone}`}>{uiText(title)}</h3>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}
