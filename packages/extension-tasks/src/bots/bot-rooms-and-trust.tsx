import { useState } from 'react'
import { Schema } from 'effect'
import { ShieldCheck, ShieldQuestion, Users } from 'lucide-react'
import { BOT_SECURITY_BOUNDARIES, type BotAccessRequest, type BotRoom } from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Input } from '@dovo/studio-ui'

export function BotSecurityTransparencyPanel({
  botId,
  accessRequests,
}: {
  botId: string
  accessRequests: readonly BotAccessRequest[]
}) {
  const uiText = useInterfaceText()
  const { connected, request } = useWorkspace()
  const [busyId, setBusyId] = useState('')
  const pending = accessRequests.filter((r) => r.botId === botId && r.status === 'pending')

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
                {req.senderName} ({req.connector})
              </div>
              <div className="text-muted-foreground">{req.preview}</div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  disabled={!connected || busyId === req.id}
                  onClick={async () => {
                    setBusyId(req.id)
                    try {
                      await request(
                        '/api/bot-trust/access-requests/decide',
                        {
                          requestId: req.id,
                          decision: 'allow-sender',
                          executionMode: 'review-first',
                        },
                        Schema.Unknown,
                      )
                    } finally {
                      setBusyId('')
                    }
                  }}
                >
                  {uiText('Allow sender (review first)')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!connected || busyId === req.id}
                  onClick={async () => {
                    setBusyId(req.id)
                    try {
                      await request(
                        '/api/bot-trust/access-requests/decide',
                        {
                          requestId: req.id,
                          decision: 'deny',
                        },
                        Schema.Unknown,
                      )
                    } finally {
                      setBusyId('')
                    }
                  }}
                >
                  {uiText('Deny')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="size-4" />
            {uiText('Enforced by Dovo runtime')}
          </div>
          <ul className="space-y-1 text-muted-foreground">
            {BOT_SECURITY_BOUNDARIES.enforcedByRuntime.map((line, i) => (
              <li key={i}>• {line}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
          <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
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
