import { useEffect, useRef, useState } from 'react'
import { Schema } from 'effect'
import {
  allowedExternalSenderSchema,
  type AllowedExternalSender,
  externalSecretReferenceSchema,
  localConnectorKindSchema,
  type ExternalSecretReference,
  type LocalConnectorKind,
  type RuntimeConnection,
} from '@dovo/protocol'
import type { WorkspaceRequest } from './workspace/context'

const connectorList = Schema.Struct({
  reviewableRequestIds: Schema.optional(Schema.Array(Schema.String)),
  allowedSenders: Schema.optional(Schema.Array(allowedExternalSenderSchema)),
  connectors: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      botId: Schema.String,
      kind: localConnectorKindSchema,
      label: Schema.String,
      enabled: Schema.Boolean,
      socketOpen: Schema.optional(Schema.Boolean),
      lastSuccessfulPollAt: Schema.optional(Schema.String),
      lastStatus: Schema.optional(Schema.String),
      lastError: Schema.optional(Schema.String),
      pollIntervalSeconds: Schema.optional(Schema.Number),
    }),
  ),
})
type Connector = (typeof connectorList.Type.connectors)[number]
export function connectorStatus(c: Connector) {
  if (!c.enabled) return 'Paused'
  if (c.lastStatus === 'error') return 'Last attempt failed'
  if (c.kind === 'slack-socket')
    return c.socketOpen === true
      ? 'Live at last refresh'
      : c.socketOpen === false
        ? 'Socket disconnected'
        : 'Socket status unavailable'
  if (c.lastSuccessfulPollAt)
    return 'Last successful poll · ' + new Date(c.lastSuccessfulPollAt).toLocaleString()
  return c.lastStatus === 'connected' ? 'Last poll succeeded' : 'Waiting for next poll'
}
const pollResult = Schema.Struct({
  outcomes: Schema.optional(
    Schema.Struct({
      review: Schema.Number,
      access: Schema.Number,
      blocked: Schema.Number,
      started: Schema.Number,
      ignored: Schema.Number,
      unresolved: Schema.Number,
    }),
  ),
  error: Schema.optional(Schema.String),
  processed: Schema.optional(Schema.Number),
  connected: Schema.optional(Schema.Boolean),
})
const base = '/api/bot-trust/connectors/'

export function useLocalConnectors(
  request: WorkspaceRequest,
  connection: RuntimeConnection | null,
  botId: string,
  enabled: boolean,
  deliveryReport = false,
) {
  const [label, setLabel] = useState('')
  const [target, setTarget] = useState('')
  const [kind, selectKind] = useState<LocalConnectorKind>('github-poll')
  const [secretRef, setSecretRef] = useState<ExternalSecretReference>()
  const [reviewable, setReviewable] = useState<ReadonlySet<string>>(new Set())
  const [senders, setSenders] = useState<readonly AllowedExternalSender[]>([])
  const [connectors, setConnectors] = useState<readonly Connector[]>([])
  const [removingId, setRemovingId] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const generation = useRef(0)
  const scope = JSON.stringify([connection?.address, connection?.token, botId, enabled])
  const owner = JSON.stringify([connection?.address, connection?.token, botId])
  function reset() {
    setLabel('')
    setTarget('')
    setSecretRef(undefined)
  }
  useEffect(reset, [owner])
  const [loaded, setLoaded] = useState('')
  async function run(action?: () => Promise<string | void>) {
    if (!enabled || !botId) return false
    const version = ++generation.current
    setRemovingId('')
    setBusy(true)
    setNote('')
    let saved = false
    try {
      const result = await action?.()
      if (version !== generation.current) return false
      saved = !!action
      if (result) setNote(result)
      const list = await request(base + 'list', { botId }, connectorList)
      if (version !== generation.current) return false
      setReviewable(new Set(list.reviewableRequestIds))
      setSenders(list.allowedSenders ?? [])
      setConnectors(list.connectors.filter((c) => c.botId === botId))
      setLoaded(scope)
      return true
    } catch (error) {
      if (version !== generation.current) return false
      if (!action || saved) setLoaded('')
      const message = error instanceof Error ? error.message : 'Could not refresh connectors.'
      setNote(
        saved
          ? 'Request completed. Refresh failed. Refresh the list before trying again. ' + message
          : message,
      )
      return saved
    } finally {
      if (version === generation.current) setBusy(false)
    }
  }
  useEffect(() => {
    setLoaded('')
    setRemovingId('')
    setBusy(false)
    setNote('')
    void run()
    return () => {
      generation.current++
    }
  }, [scope])
  return {
    label,
    setLabel,
    kind,
    setKind: (next: LocalConnectorKind) => {
      if (next !== kind) {
        selectKind(next)
        setTarget('')
        setSecretRef(undefined)
      }
    },
    target,
    setTarget,
    secretRef,
    setSecretRef,
    canAdd:
      enabled &&
      loaded === scope &&
      !busy &&
      !!label.trim() &&
      ((kind !== 'github-poll' && kind !== 'linear-poll') || !!target.trim()) &&
      (secretRef ? Schema.is(externalSecretReferenceSchema)(secretRef) : kind === 'github-poll'),
    canReviewMessage: (id: string) => deliveryReport && loaded === scope && reviewable.has(id),
    senders: loaded === scope ? senders : [],
    decide: (requestId: string, decision: 'allow-once' | 'allow-sender' | 'deny') =>
      run(async () => {
        await request(
          '/api/bot-trust/access-requests/decide',
          { requestId, decision, executionMode: 'review-first' },
          Schema.Unknown,
        )
        return decision === 'allow-once'
          ? 'Message queued for review. Sender permissions unchanged.'
          : decision === 'allow-sender'
            ? 'Future messages from this sender require review.'
            : 'Request denied.'
      }),
    revoke: (sender: AllowedExternalSender) =>
      run(async () => {
        await request('/api/bot-trust/access-requests/revoke', { botId, sender }, Schema.Unknown)
      }),
    connectors: loaded === scope ? connectors : [],
    busy,
    note,
    refresh: () => run(),
    add: async () => {
      const saved = await run(async () => {
        await request(
          base + 'upsert',
          {
            kind,
            label: label.trim(),
            target: target.trim() || undefined,
            secretRef,
            botId,
            enabled: true,
          },
          Schema.Unknown,
        )
      })
      if (saved) reset()
    },
    toggle: ({ id, kind, label, enabled, pollIntervalSeconds }: Connector) =>
      run(async () => {
        await request(
          base + 'upsert',
          { id, botId, kind, label, enabled: !enabled, pollIntervalSeconds },
          Schema.Unknown,
        )
      }),
    removingId,
    setRemovingId,
    confirmRemoval: () => {
      if (!removingId || busy || loaded !== scope) return
      return run(async () => {
        await request(base + 'delete', { id: removingId }, Schema.Unknown)
      })
    },
    poll: ({ id, kind }: Connector) =>
      run(async () => {
        const slack = kind === 'slack-socket'
        const result = await request(
          base + (slack ? 'connect-slack' : 'poll-now'),
          { id },
          pollResult,
        )
        if (deliveryReport && result.outcomes) {
          const o = result.outcomes
          return [
            result.error,
            'Queued for review ' + o.review,
            'Access requested ' + o.access,
            'Blocked ' + o.blocked,
            'Started ' + o.started,
            'Ignored ' + o.ignored,
            'Unresolved ' + o.unresolved,
          ]
            .filter(Boolean)
            .join(' · ')
        }
        return (
          result.error ??
          (slack
            ? result.connected
              ? 'Slack connection requested.'
              : 'Slack connection failed.'
            : 'Events handled ' +
              (result.processed ?? 0) +
              '. This computer does not report individual outcomes.')
        )
      }),
  }
}

export function localConnectorKinds(telegram: boolean): LocalConnectorKind[] {
  const kinds: LocalConnectorKind[] = [
    'slack-socket',
    'google-direct',
    'github-poll',
    'linear-poll',
  ]
  return telegram ? [...kinds, 'telegram-local'] : kinds
}
