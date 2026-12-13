import { decode } from '@dovo/protocol'
import { Schema } from 'effect'
import { computeEventRevision, type NormalizedConnectorEvent } from './event-ingestion.js'

const message = Schema.Struct({
  id: Schema.String,
  from: Schema.optional(Schema.String),
  snippet: Schema.optional(Schema.String),
  historyId: Schema.optional(Schema.String),
  internalDate: Schema.optional(Schema.String),
})
const metadata = Schema.Struct({
  id: Schema.String,
  payload: Schema.Struct({
    headers: Schema.optional(
      Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
    ),
  }),
})

/** Gmail lists contain immutable message IDs. Fetch only the two headers used for review. */
export async function gmailEvents(
  input: unknown,
  target: string,
  known: (id: string) => boolean,
  read: (url: string) => Promise<Response>,
) {
  const events: NormalizedConnectorEvent[] = []
  const messages = decode(Schema.Array(message), input)
  for (const msg of messages) {
    if (!msg.id.trim()) throw new Error('Missing Gmail message ID.')
    // Local adapters may already supply a sender and preview with their own revision.
    if (msg.from?.trim()) {
      const senderId = msg.from.trim()
      const text = msg.snippet ?? 'Message ' + msg.id
      events.push({
        entityKey: msg.id,
        revision: computeEventRevision({
          revision: msg.historyId ?? msg.internalDate,
          senderId,
          text,
        }),
        senderId,
        senderName: senderId,
        text,
        sourceLabel: 'Gmail',
      })
      continue
    }
    if (known(msg.id)) continue
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(msg.id)) throw new Error('Invalid Gmail message ID.')
    const url = new URL(target)
    url.pathname = url.pathname.replace(/\/$/, '') + '/' + msg.id
    url.search =
      'format=metadata&metadataHeaders=From&metadataHeaders=Subject&fields=id,payload(headers)'
    const response = await read(url.href)
    if (response.status === 404) continue // Removed between list and get.
    const detail = decode(metadata, await response.json())
    if (detail.id !== msg.id) throw new Error('Gmail returned a different message.')
    const header = (name: string) =>
      detail.payload.headers?.find((h) => h.name.toLowerCase() === name)?.value.trim()
    const from = header('from')
    const sender = from && from.length <= 160 ? from : 'unknown:' + msg.id
    events.push({
      entityKey: msg.id,
      revision: msg.id,
      senderId: 'gmail:' + sender,
      senderName: sender,
      text: header('subject') || 'Message ' + msg.id,
      sourceLabel: 'Gmail',
    })
  }
  return events
}
