import { randomUUID } from 'node:crypto'
import {
  botPaused,
  SCRATCH_PROJECT_ID,
  type BotRoom,
  type BotRoomDispatch,
  type BotRoomMessage,
  type Task,
} from '@dovo/protocol'
import type { Services } from '../../services.js'
import { studioPeers } from '../../studio/peers.js'
import { HttpError } from '../../errors.js'

const ROOM_DISPATCH_DOC_PREFIX = 'bot-room-dispatch-task:'

/** Execute local and paired-remote Bot turns for every dispatched mention in a Bot Room post. */
export async function dispatchBotRoomPost(
  s: Services,
  room: BotRoom,
  message: BotRoomMessage,
  dispatches: readonly BotRoomDispatch[],
  options: { startWorkers?: boolean } = {},
): Promise<{ startedLocal: string[]; forwardedRemote: string[]; offlineRemote: string[] }> {
  const startedLocal: string[] = []
  const forwardedRemote: string[] = []
  const offlineRemote: string[] = []

  const recentTranscript = s.botRooms
    .messages(room.id)
    .slice(-10)
    .map((m) => `${m.authorLabel}: ${m.text}`)
    .join('\n')

  for (const dispatch of dispatches) {
    if (dispatch.status !== 'queued') continue
    const member = room.members.find(
      (m) => m.runtimeId === dispatch.memberRuntimeId && m.botId === dispatch.memberBotId,
    )
    if (!member) continue

    if (dispatch.memberRuntimeId === s.runtimeId) {
      const botTask = s.store.get().tasks.find((t) => t.id === dispatch.memberBotId)
      if (!botTask?.bot || botTask.archivedAt || botPaused(botTask)) {
        s.botRooms.updateDispatchStatus(
          room.id,
          dispatch.dispatchId,
          botTask?.bot && botPaused(botTask) ? 'paused' : 'removed',
        )
        continue
      }
      const childId = randomUUID()
      const now = new Date().toISOString()
      const prompt = [
        `[BOT ROOM: ${room.title}]`,
        `You were mentioned by ${message.authorLabel}. Reply concisely for the room.`,
        'Private Bot memory remains strictly isolated to you; never assume access to sibling Bots’ private notes.',
        '',
        'Recent room messages:',
        recentTranscript,
      ].join('\n')

      const childTask: Task = {
        id: childId,
        title: `Room · ${room.title} · ${member.displayName}`.slice(0, 120),
        repositoryId: SCRATCH_PROJECT_ID,
        agentId: botTask.agentId,
        ...(botTask.harness ? { harness: botTask.harness } : {}),
        status: 'draft',
        createdAt: now,
        updatedAt: now,
        messages: [{ id: randomUUID(), role: 'user', text: prompt, createdAt: now }],
        files: [],
        draft: '',
        example: false,
        botJob: {
          botId: botTask.id,
          runId: dispatch.dispatchId,
        },
      }

      s.store.transaction(() => {
        s.store.update((w) => ({ ...w, tasks: [...w.tasks, childTask] }))
        s.db
          .prepare(
            'INSERT INTO documents (id, value) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value',
          )
          .run(
            `${ROOM_DISPATCH_DOC_PREFIX}${childId}`,
            JSON.stringify({
              roomId: room.id,
              dispatchId: dispatch.dispatchId,
              memberRuntimeId: member.runtimeId,
              memberBotId: member.botId,
              displayName: member.displayName,
              mentionDepth: message.mentionDepth,
            }),
          )
        s.botRooms.updateDispatchStatus(room.id, dispatch.dispatchId, 'working')
      })

      startedLocal.push(childId)
      if (options.startWorkers !== false) {
        void s.tasks.start(childId).catch(() => {
          s.botRooms.updateDispatchStatus(
            room.id,
            dispatch.dispatchId,
            'failed',
            'Could not start local room turn.',
          )
          s.store.bumpRevision()
        })
      }
    } else {
      // Remote paired computer fan-out via paired Studio peer connection (fail-closed if offline).
      const peer = studioPeers(s)
        .list()
        .find(
          (p) =>
            p.connection.runtimeId === dispatch.memberRuntimeId ||
            p.id === dispatch.memberRuntimeId,
        )
      if (!peer || !peer.connection.address) {
        s.botRooms.updateDispatchStatus(
          room.id,
          dispatch.dispatchId,
          'offline',
          'Paired computer is offline.',
        )
        offlineRemote.push(dispatch.dispatchId)
        continue
      }
      forwardedRemote.push(dispatch.dispatchId)
      void fetch(new URL('/api/bots/mention-handoff', peer.connection.address), {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: {
          'content-type': 'application/json',
          'x-dovo-mutation-id': dispatch.dispatchId,
          ...(peer.connection.token ? { authorization: `Bearer ${peer.connection.token}` } : {}),
        },
        body: JSON.stringify({
          botId: dispatch.memberBotId,
          prompt: `[BOT ROOM: ${room.title}] ${message.authorLabel}: ${message.text}`,
          sourceRoomId: room.id,
          dispatchId: dispatch.dispatchId,
        }),
      })
        .then((res) => {
          s.botRooms.updateDispatchStatus(
            room.id,
            dispatch.dispatchId,
            res.ok ? 'working' : 'failed',
            res.ok ? undefined : `Remote peer returned HTTP ${res.status}`,
          )
          s.store.bumpRevision()
        })
        .catch(() => {
          s.botRooms.updateDispatchStatus(
            room.id,
            dispatch.dispatchId,
            'offline',
            'Paired computer unreachable during room dispatch.',
          )
          s.store.bumpRevision()
        })
    }
  }

  return { startedLocal, forwardedRemote, offlineRemote }
}

/** When a Bot Room child turn finishes, post its assistant reply back into the room timeline. */
export function completeBotRoomDispatchOnTurnEnd(s: Services, taskId: string): boolean {
  const docId = `${ROOM_DISPATCH_DOC_PREFIX}${taskId}`
  const raw = s.db.prepare('SELECT value FROM documents WHERE id = ?').pluck().get(docId) as
    | string
    | undefined
  if (!raw) return false
  const meta = JSON.parse(raw) as {
    roomId: string
    dispatchId: string
    memberRuntimeId: string
    memberBotId: string
    displayName: string
    mentionDepth: number
  }
  const task = s.store.task(taskId)
  const targetStatus =
    task.status === 'cancelled'
      ? ('stopped' as const)
      : task.status === 'failed'
        ? ('failed' as const)
        : ('completed' as const)
  const updated = s.botRooms.updateDispatchStatus(
    meta.roomId,
    meta.dispatchId,
    targetStatus,
    task.status === 'failed'
      ? task.error
      : task.status === 'cancelled'
        ? 'Stopped by owner'
        : undefined,
  )
  const reply = [...task.messages]
    .reverse()
    .find((m) => m.role === 'assistant')
    ?.text?.trim()
  if (reply && updated.status === 'completed') {
    s.botRooms.postMessage({
      roomId: meta.roomId,
      isOwnerPost: false,
      mutationId: `reply:${meta.dispatchId}`,
      authorRuntimeId: meta.memberRuntimeId,
      authorBotId: meta.memberBotId,
      authorLabel: meta.displayName,
      text: reply,
      mentionedBotIds: [],
      mentionDepth: meta.mentionDepth + 1,
      memberAvailability: () => 'active',
    })
  }
  s.db.prepare('DELETE FROM documents WHERE id = ?').run(docId)
  s.store.bumpRevision()
  return true
}

/** Explicit active `@Bot` handoff: starts one isolated Bot invocation without polluting permanent Bot memory/history. */
export function startActiveBotMentionHandoff(
  s: Services,
  input: { botId: string; prompt: string; sourceTaskId?: string; startWorker?: boolean },
): { childTaskId: string } {
  const botTask = s.store.get().tasks.find((t) => t.id === input.botId)
  if (!botTask?.bot || botTask.archivedAt || botTask.replica) {
    throw new HttpError(404, 'Target Bot not found.')
  }
  if (botPaused(botTask)) {
    throw new HttpError(409, 'This Bot is paused. Resume it before asking it directly.')
  }
  const childId = randomUUID()
  const now = new Date().toISOString()
  const childTask: Task = {
    id: childId,
    title: `Ask @${botTask.title}`.slice(0, 120),
    repositoryId: SCRATCH_PROJECT_ID,
    agentId: botTask.agentId,
    ...(botTask.harness ? { harness: botTask.harness } : {}),
    status: 'draft',
    createdAt: now,
    updatedAt: now,
    messages: [{ id: randomUUID(), role: 'user', text: input.prompt.trim(), createdAt: now }],
    files: [],
    draft: '',
    example: false,
    botJob: {
      botId: botTask.id,
      runId: childId,
    },
  }
  s.store.update((w) => ({ ...w, tasks: [...w.tasks, childTask] }))
  s.activity.add('task', botTask.id, 'Started active @Bot handoff', { childId })
  if (input.startWorker !== false) {
    void s.tasks.start(childId).catch(() => {})
  }
  return { childTaskId: childId }
}
