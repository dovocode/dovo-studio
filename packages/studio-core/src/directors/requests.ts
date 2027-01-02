import {
  collectDirectorDecisions,
  directorAttachedRefs,
  sameDirectorCrewRef,
  type Approval,
  type DirectorCrewDecision,
  type DirectorCrewDecisionKind,
  type DirectorCrewRefInput,
  type PendingQuestion,
  type PendingSecureInput,
} from '@dovo/protocol'
import type { DirectorText } from './copy'

type CollectInput = Parameters<typeof collectDirectorDecisions>[0]
type CrewSources = NonNullable<CollectInput['fleetSources']>
type CrewSnapshot = NonNullable<CollectInput['localSnapshot']>
type PendingLists = Required<Pick<CrewSnapshot, 'approvals' | 'questions' | 'secureInputs'>>
type PartialSnapshot = Omit<CrewSnapshot, keyof PendingLists> & Partial<PendingLists>
type RequestsInput = Omit<CollectInput, 'localSnapshot' | 'fleetSources'> & {
  readonly localSnapshot: PartialSnapshot | null
  readonly fleetSources?: readonly (Omit<CrewSources[number], 'snapshot'> & {
    readonly snapshot: PartialSnapshot | null
  })[]
  readonly localOnline: boolean
}

export type DirectorRequestTier = 'crew' | 'managed' | 'watching'

type DirectorRequestBase = {
  /** `ownerRuntimeId:kind:requestId`. It stays the same while a request changes form. */
  readonly key: string
  readonly requestId: string
  readonly tier: DirectorRequestTier
  readonly runtimeId: string
  readonly profileId?: string
  readonly computerName: string
  readonly threadId: string
  readonly threadTitle: string
  readonly title: string
  readonly local: boolean
  readonly online: boolean
}

export type DirectorRequest =
  | (DirectorRequestBase & { readonly kind: 'approval'; readonly approval: Approval })
  | (DirectorRequestBase & { readonly kind: 'question'; readonly question: PendingQuestion })
  | (DirectorRequestBase & {
      readonly kind: 'secure-input'
      readonly secureInput: PendingSecureInput
    })
  /** This client is not paired with the owner, so the request opens on another computer. */
  | (DirectorRequestBase & {
      readonly kind: 'elsewhere'
      readonly requested: DirectorCrewDecisionKind
    })
  /** The thread stopped before anyone answered. Only names are kept, never form content. */
  | (DirectorRequestBase & {
      readonly kind: 'expired'
      readonly requested: DirectorCrewDecisionKind
    })

/** The Director holds a new question for 30 seconds. The user can still take it at any time. */
const withoutGrace = (question: PendingQuestion): PendingQuestion =>
  question.directorAnswering && question.routing === 'parent'
    ? { ...question, routing: 'human' }
    : question

/** A partial snapshot can leave these lists out. Nothing is known to wait for an answer then. */
export function withPendingLists<S extends Partial<PendingLists>>(snapshot: S): S & PendingLists {
  return {
    ...snapshot,
    approvals: snapshot.approvals ?? [],
    questions: snapshot.questions ?? [],
    secureInputs: snapshot.secureInputs ?? [],
  }
}

function revealGrace(snapshot: PartialSnapshot | null): CrewSnapshot | null {
  if (!snapshot) return null
  const complete = withPendingLists(snapshot)
  return { ...complete, questions: complete.questions.map(withoutGrace) }
}

const sourceFor = (sources: NonNullable<RequestsInput['fleetSources']>, runtimeId: string) =>
  sources.find((source) => source.runtimeId === runtimeId || source.profileId === runtimeId)

function toRequest(
  decision: DirectorCrewDecision,
  tier: DirectorRequestTier,
  online: boolean,
): DirectorRequest {
  const { kind, approval, question, secureInput, tier: _tier, ...base } = decision
  const shared = { ...base, tier, online }
  if (decision.local || decision.profileId) {
    if (kind === 'approval' && approval) return { ...shared, kind, approval }
    if (kind === 'question' && question) return { ...shared, kind, question }
    if (kind === 'secure-input' && secureInput) return { ...shared, kind, secureInput }
  }
  return { ...shared, kind: 'elsewhere', requested: kind }
}

/** Requests from Crew, Managed, and Watched threads. The Director's own stay in its composer. */
export function collectDirectorRequests(input: RequestsInput): readonly DirectorRequest[] {
  const { localOnline, ...collect } = input
  const sources = collect.fleetSources ?? []
  const managed = directorAttachedRefs(collect.captainTask).filter((ref) => ref.mode === 'managed')
  return collectDirectorDecisions({
    ...collect,
    localSnapshot: revealGrace(collect.localSnapshot),
    fleetSources: sources.map((source) => ({ ...source, snapshot: revealGrace(source.snapshot) })),
  }).map((decision) =>
    toRequest(
      decision,
      managed.some((ref) => sameDirectorCrewRef(ref, decision)) ? 'managed' : decision.tier,
      decision.local ? localOnline : (sourceFor(sources, decision.runtimeId)?.online ?? true),
    ),
  )
}

function expire(request: DirectorRequest): DirectorRequest {
  return {
    kind: 'expired',
    requested:
      request.kind === 'elsewhere' || request.kind === 'expired' ? request.requested : request.kind,
    key: request.key,
    requestId: request.requestId,
    tier: request.tier,
    runtimeId: request.runtimeId,
    profileId: request.profileId,
    computerName: request.computerName,
    threadId: request.threadId,
    threadTitle: request.threadTitle,
    title: request.title,
    local: request.local,
    online: request.online,
  }
}

export type DirectorRequestFacts = {
  readonly online: (owner: DirectorCrewRefInput) => boolean
  /** True when the owner thread failed or was stopped, so it can no longer take an answer. */
  readonly stopped: (owner: DirectorCrewRefInput) => boolean
  readonly settled: ReadonlySet<string>
}

/**
 * A request can leave the list for three reasons. Its computer went offline, so keep the form and
 * its draft. Its thread stopped, so offer recovery. Otherwise someone answered it, so drop it.
 */
export function carryDirectorRequests(
  previous: readonly DirectorRequest[],
  current: readonly DirectorRequest[],
  { online, stopped, settled }: DirectorRequestFacts,
): readonly DirectorRequest[] {
  const open = new Set(current.map((request) => request.key))
  const carried = previous.flatMap((request): DirectorRequest[] => {
    if (open.has(request.key) || settled.has(request.key)) return []
    if (!online(request)) return [request.online ? { ...request, online: false } : request]
    if (!stopped(request)) return []
    return [
      request.kind === 'expired' && request.online ? request : expire({ ...request, online: true }),
    ]
  })
  return [...current, ...carried]
}

/** Crew order can change between snapshots. The deck keeps its own order so a page never moves. */
export type DeckState = {
  readonly order: readonly string[]
  readonly picked: string | null
  readonly folded: boolean
}

export type DeckAction =
  | { readonly type: 'sync'; readonly keys: readonly string[] }
  | { readonly type: 'pick'; readonly key: string }
  | { readonly type: 'step'; readonly by: 1 | -1 }
  | { readonly type: 'fold'; readonly folded: boolean }

export const emptyDeck: DeckState = { order: [], picked: null, folded: false }

const sameOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((key, index) => key === b[index])

function syncDeck(state: DeckState, keys: readonly string[]): DeckState {
  const open = new Set(keys)
  const known = new Set(state.order)
  const kept = state.order.filter((key) => open.has(key))
  const fresh = keys.filter((key) => !known.has(key))
  const order = [...kept, ...fresh]
  if (!order.length) return state.order.length ? emptyDeck : state
  const following = state.order.slice(state.order.indexOf(state.picked ?? '') + 1)
  const picked =
    state.picked && open.has(state.picked)
      ? state.picked
      : (following.find((key) => open.has(key)) ?? fresh[0] ?? kept.at(-1)!)
  if (picked === state.picked && sameOrder(order, state.order)) return state
  return { ...state, order, picked }
}

export function reduceDeck(state: DeckState, action: DeckAction): DeckState {
  switch (action.type) {
    case 'sync':
      return syncDeck(state, action.keys)
    case 'pick':
      return state.order.includes(action.key)
        ? { ...state, picked: action.key, folded: false }
        : state
    case 'step': {
      const index = state.order.indexOf(state.picked ?? '')
      const next = state.order[index + action.by]
      return index < 0 || !next ? state : { ...state, picked: next }
    }
    case 'fold':
      return state.folded === action.folded ? state : { ...state, folded: action.folded }
  }
}

export function deckPosition(state: DeckState) {
  const index = state.order.indexOf(state.picked ?? '')
  return { page: index + 1, total: state.order.length }
}

export function directorIsAnswering(request: DirectorRequest, now: number): boolean {
  if (request.kind !== 'question' || !request.question.directorAnswering) return false
  const ends = Date.parse(request.question.graceEndsAt ?? '')
  return !Number.isFinite(ends) || ends > now
}

/** Why an answer cannot be sent now. The form stays mounted, so its draft is kept. */
export function directorRequestBlock(
  request: Pick<DirectorRequest, 'online' | 'computerName'>,
  uiText: DirectorText,
): string | undefined {
  return request.online
    ? undefined
    : uiText('{value0} is offline', { value0: request.computerName })
}
