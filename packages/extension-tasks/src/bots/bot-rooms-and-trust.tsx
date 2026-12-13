import {
  connectorStatus,
  useLocalConnectors,
  localConnectorKinds,
} from '@dovo/studio-core/local-connectors'
import { useState } from 'react'
import { Schema } from 'effect'
import { Plug, RefreshCw, ShieldCheck, ShieldQuestion, Trash2, Users } from 'lucide-react'
import { BOT_SECURITY_BOUNDARIES, type BotAccessRequest, type BotRoom } from '@dovo/protocol'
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
        <div className="flex flex-col gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
          <div className="font-semibold text-foreground">
            {uiText('Pending external access requests')} ({pending.length})
          </div>
          {pending.map((req) => (
            <div
              key={req.id}
              className="flex flex-col gap-1.5 rounded-md border border-border bg-card p-2.5"
            >
              <div className="font-medium">
                {req.senderName} · {req.connector} · {req.externalUserId}
              </div>
              <div>
                {uiText(
                  'Future access applies to this Bot across all sources of this provider. Messages wait for review.',
                )}
              </div>
              <div className="text-muted-foreground">{req.preview}</div>
              <div className="flex flex-wrap gap-1.5">
                {manager.canReviewMessage(req.id) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!connected || connectorBusy}
                    onClick={() => void manager.decide(req.id, 'allow-once')}
                  >
                    {uiText('Review this message only')}
                  </Button>
                )}
                <Button
                  size="sm"
                  disabled={!connected || connectorBusy}
                  onClick={() => void manager.decide(req.id, 'allow-sender')}
                >
                  {uiText('Allow future messages for review')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!connected || connectorBusy}
                  onClick={() => void manager.decide(req.id, 'deny')}
                >
                  {uiText('Deny')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {localConnectorsSupported && (
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
              <Plug className="size-4 text-primary" />
              {uiText('Local connectors')} ({connectors.length})
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={!connected || connectorBusy}
              aria-label={uiText('Refresh')}
              onClick={() => void refreshConnectors()}
            >
              <RefreshCw className="size-3.5" />
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {localConnectorKinds(snapshot?.telegramConnectorSupported === true).map((k) => (
              <Button
                key={k}
                size="sm"
                variant={kind === k ? 'default' : 'outline'}
                disabled={connectorBusy}
                onClick={() => setKind(k)}
              >
                {k}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              disabled={connectorBusy}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={uiText('Connector label…')}
              className="h-7 min-w-36 flex-1 text-xs"
            />
            {kind !== 'slack-socket' && kind !== 'telegram-local' && (
              <Input
                disabled={connectorBusy}
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder={
                  kind === 'github-poll'
                    ? 'https://api.github.com/repos/owner/repo/issues'
                    : kind === 'linear-poll'
                      ? 'https://api.linear.app/graphql'
                      : 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
                }
                className="h-7 min-w-48 flex-1 text-xs"
              />
            )}
            <Button
              size="sm"
              variant="outline"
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
            <Button size="sm" disabled={!manager.canAdd} onClick={() => void manager.add()}>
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
          {snapshot?.connectorReviewSupported &&
            manager.senders.map((sender) => (
              <div
                key={sender.connector + ':' + sender.externalUserId}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  {sender.displayName} · {sender.connector} · {sender.externalUserId} ·{' '}
                  {sender.executionMode}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!connected || connectorBusy}
                  onClick={() => void manager.revoke(sender)}
                >
                  {uiText('Revoke access')}
                </Button>
              </div>
            ))}
          {connectors.map((c) => (
            <div
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 px-2.5 py-1.5"
            >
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
                  disabled={!connected || connectorBusy || !c.enabled}
                  onClick={() => void manager.poll(c)}
                >
                  {c.kind === 'slack-socket' ? uiText('Connect') : uiText('Poll now')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!connected || connectorBusy}
                  onClick={() => void manager.toggle(c)}
                >
                  {c.enabled ? uiText('Pause') : uiText('Resume')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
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
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-[var(--radius-control)] border border-status-success-border bg-status-success-soft p-3">
          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-status-success">
            <ShieldCheck className="size-4" />
            {uiText('Enforced by Dovo runtime')}
          </div>
          <ul className="space-y-1 text-muted-foreground">
            {BOT_SECURITY_BOUNDARIES.enforcedByRuntime.map((line, i) => (
              <li key={i}>• {line}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-[var(--radius-control)] border border-status-warning-border bg-status-warning-soft p-3">
          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-status-warning">
            <ShieldQuestion className="size-4" />
            {uiText('Guidance to the model (not a hard boundary)')}
          </div>
          <ul className="space-y-1 text-muted-foreground">
            {BOT_SECURITY_BOUNDARIES.guidanceToModel.map((line, i) => (
              <li key={i}>• {line}</li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

export function BotRoomsPanel({ rooms }: { rooms: readonly BotRoom[] }) {
  const uiText = useInterfaceText()
  const { workspace, snapshot, connected, request } = useWorkspace()
  const [title, setTitle] = useState('')
  const [selectedRoomId, setSelectedRoomId] = useState(rooms[0]?.id ?? '')
  const [messageText, setMessageText] = useState('')
  const [busy, setBusy] = useState(false)

  const localBots = workspace.tasks.filter((t) => t.bot && !t.archivedAt && !t.replica)
  const activeRoom = rooms.find((r) => r.id === selectedRoomId) ?? rooms[0]

  const createRoom = async () => {
    if (!title.trim() || !connected) return
    setBusy(true)
    try {
      const res = (await request(
        '/api/bot-rooms/create',
        {
          title: title.trim(),
          members: localBots.slice(0, 4).map((b) => ({
            runtimeId: snapshot?.runtimeId ?? 'local',
            botId: b.id,
            displayName: b.title,
          })),
        },
        Schema.Unknown,
      )) as { room: BotRoom }
      setSelectedRoomId(res.room.id)
      setTitle('')
    } finally {
      setBusy(false)
    }
  }

  const postToRoom = async () => {
    if (!activeRoom || !messageText.trim() || !connected) return
    setBusy(true)
    try {
      await request(
        '/api/bot-rooms/post',
        {
          roomId: activeRoom.id,
          text: messageText.trim(),
          mentionedBotIds: activeRoom.members.map((m) => m.botId),
        },
        Schema.Unknown,
      )
      setMessageText('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      aria-label={uiText('Bot Rooms')}
      className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold">
          <Users className="size-4 text-primary" />
          {uiText('Bot Rooms')} ({rooms.length})
        </div>
        <div className="flex items-center gap-1.5">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={uiText('New Bot Room name…')}
            className="h-7 w-44 text-xs"
            disabled={!connected || busy}
          />
          <Button
            size="sm"
            disabled={!connected || busy || !title.trim()}
            onClick={() => void createRoom()}
          >
            {uiText('Create room')}
          </Button>
        </div>
      </div>

      {activeRoom && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {activeRoom.members.map((m) => (
              <span
                key={`${m.runtimeId}:${m.botId}`}
                className="rounded-full bg-muted px-2 py-0.5 text-[11px]"
              >
                @{m.displayName}
              </span>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder={uiText('Post to room and mention Bots…')}
              className="h-8 flex-1 text-xs"
              disabled={!connected || busy}
            />
            <Button
              size="sm"
              disabled={!connected || busy || !messageText.trim()}
              onClick={() => void postToRoom()}
            >
              {uiText('Send')}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
