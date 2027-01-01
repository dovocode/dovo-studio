import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Schema } from 'effect'
import {
  botRoomDispatchSchema,
  botRoomMessageSchema,
  botRoomSchema,
  randomUUID,
  type BotRoom,
  type BotRoomDispatch,
  type BotRoomMessage,
} from '@dovo/protocol'
import { useStudioHost } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Input } from '@dovo/studio-ui'
import { frameAge } from '../live-view-model'
import { openWorkerThread } from '../orchestrator/orchestrator-panel'
import { useFleetSources } from '../orchestrator/use-orchestrator'
import { useNow } from '../use-now'
import { useSelectedWorkspace } from '../../workspace-selector'
import {
  insertMention,
  mentionedMembers,
  mentionMatches,
  mentionQuery,
  roomClaims,
  roomTextParts,
  roomUnread,
  type RoomClaim,
} from './room-model'
import { useSeenRooms } from './use-seen-rooms'

const roomResultSchema = Schema.Struct({ room: botRoomSchema })
const messagesSchema = Schema.Struct({
  messages: Schema.Array(botRoomMessageSchema),
  dispatches: Schema.Array(botRoomDispatchSchema),
})
const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export function BotRoomsPanel({ rooms }: { rooms: readonly BotRoom[] }) {
  const uiText = useInterfaceText()
  const { request, connected, tasks, runtimeId } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    tasks: store.workspace.tasks,
    runtimeId: store.snapshot?.runtimeId,
  }))
  const { seen, markSeen } = useSeenRooms()
  const open = rooms.filter((room) => !room.archivedAt)
  const [title, setTitle] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const room = open.find((entry) => entry.id === selectedId) ?? open[0]
  useEffect(() => {
    if (room) markSeen(room)
  }, [room, markSeen])
  const createRoom = async () => {
    if (!title.trim() || !connected) return
    setBusy(true)
    setError('')
    try {
      const result = await request(
        '/api/bot-rooms/create',
        {
          title: title.trim(),
          members: tasks
            .filter((task) => task.bot && !task.archivedAt && !task.replica)
            .slice(0, 4)
            .map((bot) => ({
              runtimeId: runtimeId ?? 'local',
              botId: bot.id,
              displayName: bot.title,
            })),
        },
        roomResultSchema,
      )
      setSelectedId(result.room.id)
      setTitle('')
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label={uiText('Bot Rooms')} className="flex flex-col gap-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-baseline gap-1.5 font-medium">
          {uiText('Bot Rooms')}
          <span className="text-micro font-normal tabular-nums text-muted-foreground">
            {open.length}
          </span>
        </h3>
        <div className="flex items-center gap-1.5">
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            aria-label={uiText('New Bot Room name…')}
            placeholder={uiText('New Bot Room name…')}
            className="h-7.5 w-44 text-xs"
            disabled={!connected || busy}
          />
          <Button
            size="sm"
            variant="outline"
            className="h-7.5 px-2.5 text-xs"
            disabled={!connected || busy || !title.trim()}
            onClick={() => void createRoom()}
          >
            {uiText('Create room')}
          </Button>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {open.length > 1 && (
        <div role="group" aria-label={uiText('Choose a room')} className="flex flex-wrap gap-0.5">
          {open.map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-pressed={entry.id === room?.id}
              data-active={entry.id === room?.id || undefined}
              className="studio-pane-tab inline-flex h-7.5 items-center gap-1.5 px-2.5 text-xs text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-ring data-[active]:text-foreground"
              onClick={() => setSelectedId(entry.id)}
            >
              {entry.title}
              {entry.id !== room?.id && roomUnread(entry, seen) && (
                <span
                  role="img"
                  aria-label={uiText('Unread')}
                  className="size-1.5 rounded-full bg-status-info"
                />
              )}
            </button>
          ))}
        </div>
      )}
      {room && <RoomConversation key={room.id} room={room} />}
    </section>
  )
}

function RoomConversation({ room }: { room: BotRoom }) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const now = useNow(60_000)
  const { sources, snapshot, connected } = useFleetSources()
  const request = useSelectedWorkspace((store) => ({ request: store.request })).request
  const [content, setContent] = useState<{
    messages: readonly BotRoomMessage[]
    dispatches: readonly BotRoomDispatch[]
  }>()
  const [error, setError] = useState('')
  useEffect(() => {
    if (!connected) return
    let live = true
    void request('/api/bot-rooms/messages', { roomId: room.id }, messagesSchema)
      .then((next) => {
        if (!live) return
        setContent(next)
        setError('')
      })
      .catch((cause: unknown) => {
        if (live) setError(errorText(cause))
      })
    return () => {
      live = false
    }
  }, [connected, request, room.id, room.updatedAt])
  const openClaim = (claim: RoomClaim) => {
    if (!claim.taskId) return
    const local = claim.runtimeId === snapshot?.runtimeId
    openWorkerThread(
      host,
      {
        taskId: claim.taskId,
        title: `${room.title} · ${claim.member}`,
        source: sources.find((source) => source.snapshot?.runtimeId === claim.runtimeId),
      },
      local,
    )
  }
  const openAuthor = (message: BotRoomMessage) => {
    if (!message.authorBotId) return
    openWorkerThread(
      host,
      {
        taskId: message.authorBotId,
        title: message.authorLabel,
        source: sources.find((source) => source.snapshot?.runtimeId === message.authorRuntimeId),
      },
      !message.authorRuntimeId || message.authorRuntimeId === snapshot?.runtimeId,
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {content && (
        <ol
          aria-label={uiText('Messages in {value0}', { value0: room.title })}
          className="flex flex-col divide-y divide-border-hairline border-y border-border-hairline"
        >
          {content.messages.map((message) => (
            <li key={message.id} className="space-y-0.5 py-2">
              <div className="flex items-center gap-2 text-micro text-muted-foreground">
                {message.authorBotId ? (
                  <button
                    type="button"
                    className="font-medium text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    aria-label={uiText('Open the thread of {value0}', {
                      value0: message.authorLabel,
                    })}
                    onClick={() => openAuthor(message)}
                  >
                    {message.authorLabel}
                  </button>
                ) : (
                  <span className="font-medium text-foreground">{message.authorLabel}</span>
                )}
                <time dateTime={message.createdAt}>{frameAge(message.createdAt, now)}</time>
              </div>
              <p className="whitespace-pre-wrap break-words">
                {roomTextParts(message.text, room.members).map((part, index) =>
                  part.member ? (
                    <span key={index} className="font-medium text-status-info">
                      {part.text}
                    </span>
                  ) : (
                    part.text
                  ),
                )}
              </p>
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-micro empty:hidden">
                {roomClaims(message, content.dispatches, room.members).map((claim) => (
                  <ClaimStatus
                    key={claim.dispatchId}
                    claim={claim}
                    onOpen={claim.taskId ? () => openClaim(claim) : undefined}
                  />
                ))}
              </div>
            </li>
          ))}
          {!content.messages.length && (
            <li className="py-2 text-muted-foreground">
              {uiText('No messages in this room yet.')}
            </li>
          )}
        </ol>
      )}
      <RoomComposer room={room} onError={setError} />
    </div>
  )
}

const claimTones = {
  active: 'text-status-info',
  done: 'text-status-success',
  problem: 'text-status-warning',
  waiting: 'text-muted-foreground',
} satisfies Record<RoomClaim['tone'], string>

function ClaimStatus({ claim, onOpen }: { claim: RoomClaim; onOpen?: () => void }) {
  const uiText = useInterfaceText()
  const label = uiText(claim.label, { value0: claim.member })
  const text = claim.error ? `${label} · ${claim.error}` : label
  return onOpen ? (
    <button
      type="button"
      aria-label={uiText('{value0}. Open thread', { value0: text })}
      className={`underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring ${claimTones[claim.tone]}`}
      onClick={onOpen}
    >
      {text}
    </button>
  ) : (
    <span className={claimTones[claim.tone]}>{text}</span>
  )
}

function RoomComposer({ room, onError }: { room: BotRoom; onError: (error: string) => void }) {
  const uiText = useInterfaceText()
  const { request, connected } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
  }))
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [caret, setCaret] = useState(0)
  const [highlighted, setHighlighted] = useState(0)
  const [closed, setClosed] = useState(false)
  const [busy, setBusy] = useState(false)
  // A timeout can hide a saved post, so the same text retries with the same mutation ID.
  const mutation = useRef<{ text: string; id: string }>(undefined)
  const placed = useRef<number>(undefined)
  const query = closed ? undefined : mentionQuery(text, caret)
  const matches = query ? mentionMatches(room.members, query.query) : []
  const selected = Math.min(highlighted, matches.length - 1)
  const mentioned = mentionedMembers(text, room.members)
  const listId = `bot-room-mentions-${room.id}`
  const update = (next: string, position: number) => {
    setText(next)
    setCaret(position)
    setHighlighted(0)
    setClosed(false)
  }
  const place = (next: { text: string; caret: number }) => {
    placed.current = next.caret
    update(next.text, next.caret)
    input.current?.focus()
  }
  // Move the caret in the same commit as the text, before the next key arrives.
  useLayoutEffect(() => {
    if (placed.current === undefined) return
    input.current?.setSelectionRange(placed.current, placed.current)
    placed.current = undefined
  }, [text])
  const send = async () => {
    const message = text.trim()
    if (!message || busy || !connected) return
    setBusy(true)
    onError('')
    if (mutation.current?.text !== message) mutation.current = { text: message, id: randomUUID() }
    try {
      await request(
        '/api/bot-rooms/post',
        {
          roomId: room.id,
          text: message,
          mutationId: mutation.current.id,
          mentionedBotIds: mentioned.map((member) => member.botId),
        },
        Schema.Unknown,
      )
      mutation.current = undefined
      update('', 0)
    } catch (cause) {
      onError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-1.5">
      <div
        role="group"
        aria-label={uiText('Mention a Bot')}
        className="flex flex-wrap items-center gap-1"
      >
        {room.members.map((member) => (
          <button
            key={`${member.runtimeId}:${member.botId}`}
            type="button"
            aria-pressed={mentioned.includes(member)}
            className="studio-tool-row px-1.5 py-0.5 text-micro text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-ring aria-pressed:text-foreground"
            onClick={() => {
              if (mentioned.includes(member)) return input.current?.focus()
              const start = text.length && !/\s$/.test(text) ? `${text} ` : text
              place(insertMention(start, start.length, start.length, member))
            }}
          >
            @{member.displayName}
          </button>
        ))}
      </div>
      <div className="relative flex items-center gap-1.5">
        <Input
          ref={input}
          role="combobox"
          aria-label={uiText('Message this room')}
          aria-expanded={matches.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={matches.length ? `${listId}-${selected}` : undefined}
          value={text}
          onChange={(event) =>
            update(event.target.value, event.target.selectionStart ?? event.target.value.length)
          }
          onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? text.length)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            const match = matches[selected]
            if (query && match) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                const step = event.key === 'ArrowDown' ? 1 : -1
                setHighlighted((selected + step + matches.length) % matches.length)
                return
              }
              if (event.key === 'Enter' || event.key === 'Tab') {
                event.preventDefault()
                place(insertMention(text, caret, query.start, match))
                return
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                setClosed(true)
                return
              }
            }
            if (event.key === 'Enter') {
              event.preventDefault()
              void send()
            }
          }}
          placeholder={uiText('Post to room and mention Bots…')}
          className="h-8 flex-1 text-xs"
          disabled={!connected || busy}
        />
        <Button size="sm" disabled={!connected || busy || !text.trim()} onClick={() => void send()}>
          {uiText('Send')}
        </Button>
        {matches.length > 0 && (
          <ul
            id={listId}
            role="listbox"
            aria-label={uiText('Bots in this room')}
            className="studio-menu-surface absolute bottom-full left-0 z-50 mb-1 max-h-[min(10rem,40dvh)] w-56 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
          >
            {matches.map((member, index) => (
              <li
                key={`${member.runtimeId}:${member.botId}`}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === selected}
                className="cursor-default truncate rounded px-2 py-1.5 aria-selected:bg-accent"
                // Keep focus in the text field.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => query && place(insertMention(text, caret, query.start, member))}
              >
                @{member.displayName}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="text-micro text-muted-foreground">
        {mentioned.length
          ? uiText('{value0} will start on this message.', {
              value0: mentioned.map((member) => member.displayName).join(', '),
            })
          : uiText('Mention a Bot to give it this message. Other posts only stay in the room.')}
      </p>
    </div>
  )
}
