import { useEffect, useEffectEvent, useState } from 'react'
import { Check, Copy, Lock } from 'lucide-react'
import { randomUUID, RuntimeRequestError, type PairReviewComment } from '@dovo/protocol'
import { subscribeClock } from '@dovo/studio-core/clock'
import { fleetFeatureAccess } from '@dovo/studio-core/fleet-capabilities'
import {
  closePairRoom,
  joinPairRoom,
  openPairRoom,
  readPairRoom,
  sendToPairRoom,
  type FleetResult,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useFleetClient } from '@dovo/studio-core/use-fleet'
import { Badge, Button, FormField, Input, Textarea } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  acceptedCommentText,
  addComment,
  guestSession,
  ownerSession,
  readInvite,
  receivePackets,
  sealMessage,
  setCommentStatus,
  type RoomMessage,
  type RoomSession,
} from './pair-room-model'

/** Kept in memory only: a saved key would outlive the room. */
const sessions = new Map<string, RoomSession>()

const ready = <T,>(result: FleetResult<T>) => {
  if (result.status === 'unavailable') throw new Error(result.message)
  return result.data
}
const roomIsGone = (cause: unknown) =>
  cause instanceof RuntimeRequestError && (cause.status === 404 || cause.status === 410)

export function PairRoom({
  taskId,
  filePath,
  onReference,
}: {
  taskId: string
  filePath: string
  onReference?: (text: string) => void
}) {
  const uiText = useInterfaceText()
  const client = useFleetClient()
  const access = fleetFeatureAccess(client.snapshot, 'frontier-workflows', uiText)
  const [session, setSession] = useState(() => sessions.get(taskId))
  const [joining, setJoining] = useState('')
  const [author, setAuthor] = useState('')
  const [line, setLine] = useState('1')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  const update = (change: (current: RoomSession | undefined) => RoomSession | undefined) => {
    const next = change(sessions.get(taskId))
    if (next) sessions.set(taskId, next)
    else sessions.delete(taskId)
    setSession(next)
  }
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const poll = useEffectEvent(async () => {
    const current = sessions.get(taskId)
    if (!current || !client.connected) return
    try {
      const reply = ready(await readPairRoom(client, taskId, current.roomId, current.cursor))
      update((value) => (value?.roomId === current.roomId ? receivePackets(value, reply) : value))
      setError('')
    } catch (cause) {
      if (roomIsGone(cause)) {
        update((value) => (value?.roomId === current.roomId ? undefined : value))
        setError(uiText('This room is closed.'))
      } else setError(cause instanceof Error ? cause.message : String(cause))
    }
  })
  const roomId = session?.roomId
  useEffect(() => {
    if (!roomId) return
    void poll()
    return subscribeClock(3000, () => void poll())
  }, [roomId])

  if (!access.available) return <p className="text-xs text-muted-foreground">{access.message}</p>

  const send = async (current: RoomSession, message: RoomMessage) => {
    ready(
      await sendToPairRoom(client, taskId, current.roomId, {
        kind: message.type === 'comment' ? 'encrypted_comment' : 'encrypted_review',
        data: sealMessage(message, current.key),
      }),
    )
  }
  const decide = (
    current: RoomSession,
    comment: PairReviewComment,
    status: 'accepted' | 'dismissed',
  ) =>
    run(async () => {
      await send(current, {
        type: 'status',
        roomId: current.roomId,
        commentId: comment.id,
        status,
      })
      update((value) => value && setCommentStatus(value, comment.id, status))
      if (status === 'accepted') onReference?.(acceptedCommentText(comment))
    })

  const problem = error && (
    <p role="alert" className="text-xs text-destructive">
      {error}
    </p>
  )
  if (!session)
    return (
      <div className="grid gap-4">
        <p className="text-xs text-muted-foreground">
          {uiText(
            'Review with another device that is paired with this computer. The computer relays comments but cannot read them.',
          )}
        </p>
        <Button
          size="sm"
          className="justify-self-start"
          loading={busy}
          disabled={busy || !client.connected}
          onClick={() =>
            void run(async () => {
              const room = ready(await openPairRoom(client, taskId))
              update(() => ownerSession(room))
            })
          }
        >
          {uiText('Start a room')}
        </Button>
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              const invite = readInvite(joining)
              if (!invite) throw new Error(uiText('This is not a review invitation.'))
              if (invite.taskId !== taskId)
                throw new Error(uiText('This invitation is for another thread.'))
              ready(await joinPairRoom(client, taskId, invite.roomId, invite.code))
              update(() => guestSession(invite))
              setJoining('')
            })
          }}
        >
          <FormField label={uiText('Or paste an invitation')}>
            <Input
              value={joining}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => setJoining(event.target.value)}
            />
          </FormField>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            className="justify-self-start"
            disabled={busy || !joining.trim() || !client.connected}
          >
            {uiText('Join room')}
          </Button>
        </form>
        {problem}
      </div>
    )

  const owner = session.role === 'owner'
  const validLine = Number.isInteger(Number(line)) && Number(line) > 0
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge variant="info">
          <Lock aria-hidden="true" className="size-3" />
          {uiText('End-to-end encrypted')}
        </Badge>
        <span role="status" className="text-muted-foreground">
          {session.peers ? uiText('Reviewer connected') : uiText('Waiting for a reviewer')}
          {session.expiresAt &&
            ` · ${uiText('Closes at {value0}', {
              value0: new Date(session.expiresAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              }),
            })}`}
        </span>
      </div>
      {owner && session.invite && !session.peers && (
        <div className="grid gap-1">
          <Button
            size="sm"
            variant="outline"
            className="justify-self-start"
            onClick={() =>
              void run(async () => {
                await copyTextToClipboard(session.invite!)
                setCopied(true)
              })
            }
          >
            {copied ? (
              <Check aria-hidden="true" className="size-3.5" />
            ) : (
              <Copy aria-hidden="true" className="size-3.5" />
            )}
            {uiText(copied ? 'Invitation copied' : 'Copy invitation')}
          </Button>
          <p className="text-micro text-muted-foreground">
            {uiText('It contains the key and works once. Send it over a channel you trust.')}
          </p>
        </div>
      )}
      <ul aria-label={uiText('Room comments')} className="grid gap-2">
        {session.comments.map((comment) => (
          <li key={comment.id} className="grid gap-1 rounded-lg border border-border p-3 text-xs">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-semibold">{comment.authorLabel}</span>
              <span className="min-w-0 truncate font-mono text-micro text-muted-foreground">
                {comment.filePath}:{comment.line}
              </span>
              {comment.status !== 'pending' && (
                <Badge variant={comment.status === 'accepted' ? 'success' : 'secondary'}>
                  {uiText(comment.status === 'accepted' ? 'Accepted' : 'Dismissed')}
                </Badge>
              )}
            </div>
            <p className="whitespace-pre-wrap break-words">{comment.body}</p>
            {owner && (
              <div className="flex gap-2">
                {comment.status !== 'accepted' && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void decide(session, comment, 'accepted')}
                  >
                    {uiText('Add to my message')}
                  </Button>
                )}
                {comment.status !== 'dismissed' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void decide(session, comment, 'dismissed')}
                  >
                    {uiText('Dismiss')}
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {session.unreadable > 0 && (
        <p role="note" className="text-xs text-muted-foreground">
          {uiText('{value0} messages could not be opened with this key.', {
            value0: session.unreadable,
          })}
        </p>
      )}
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            const comment: PairReviewComment = {
              id: randomUUID(),
              roomId: session.roomId,
              authorLabel: author.trim() || uiText(owner ? 'Owner' : 'Reviewer'),
              filePath,
              line: Number(line),
              body: body.trim(),
              status: 'pending',
              createdAt: new Date().toISOString(),
            }
            await send(session, { type: 'comment', comment })
            update((value) => value && addComment(value, comment))
            setBody('')
          })
        }}
      >
        <div className="grid grid-cols-[1fr_5rem] gap-2">
          <FormField label={uiText('Your name')}>
            <Input
              value={author}
              maxLength={120}
              onChange={(event) => setAuthor(event.target.value)}
            />
          </FormField>
          <FormField label={uiText('Line')}>
            <Input
              inputMode="numeric"
              value={line}
              aria-invalid={!validLine}
              onChange={(event) => setLine(event.target.value)}
            />
          </FormField>
        </div>
        <FormField
          label={uiText('Comment on {value0}', { value0: filePath || uiText('this diff') })}
        >
          <Textarea
            rows={3}
            maxLength={4000}
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
        </FormField>
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            size="sm"
            disabled={busy || !client.connected || !body.trim() || !filePath || !validLine}
          >
            {uiText('Send comment')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                if (owner) ready(await closePairRoom(client, taskId, session.roomId))
                update(() => undefined)
              })
            }
          >
            {uiText(owner ? 'Close room' : 'Leave room')}
          </Button>
        </div>
      </form>
      <p className="text-micro text-muted-foreground">
        {uiText('Only this computer’s owner can send work to the agent.')}
      </p>
      {problem}
    </div>
  )
}
