import {
  decode,
  quickAiContextLimit,
  quickAiCommands as QUICK_AI_COMMANDS,
  quickAiHistoryLimit,
  quickAiRequestSchema,
  quickAiTextLimit,
  runtimeReachability,
  type QuickAiModel,
  type QuickAiRequest,
  type RuntimeOverview,
  type RuntimeProfile,
} from '@dovo/protocol'
import { companionCopy } from './companion-copy'

export const QUICK_AI_MAX_TURNS = 20
export const QUICK_AI_RECENT_LIMIT = 8
export const MOBILE_QUICK_AI_STORAGE_KEY = 'dovo.mobile-quick-ai.v1'

export type PersistedQuickAiState = {
  readonly activeChat: QuickAiChat | null
  readonly recentChats: readonly QuickAiChat[]
}

function sanitizeReply(value: unknown): QuickAiReply | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (typeof record.answer !== 'string' || typeof record.modelName !== 'string') return null
  return { answer: record.answer, modelName: record.modelName }
}

function sanitizeTurn(value: unknown): QuickAiTurn | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (
    typeof record.question !== 'string' ||
    typeof record.answer !== 'string' ||
    typeof record.modelName !== 'string'
  ) {
    return null
  }
  const previous = Array.isArray(record.previous)
    ? record.previous.map(sanitizeReply).filter((entry): entry is QuickAiReply => entry !== null)
    : undefined
  const next = Array.isArray(record.next)
    ? record.next.map(sanitizeReply).filter((entry): entry is QuickAiReply => entry !== null)
    : undefined
  return {
    question: record.question,
    ...(typeof record.context === 'string' && record.context ? { context: record.context } : {}),
    answer: record.answer,
    modelName: record.modelName,
    ...(previous && previous.length ? { previous: previous.slice(-4) } : {}),
    ...(next && next.length ? { next: next.slice(0, 4) } : {}),
  }
}

function sanitizeChat(value: unknown): QuickAiChat | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (
    typeof record.id !== 'string' ||
    !record.id.trim() ||
    typeof record.runtimeId !== 'string' ||
    typeof record.runtimeName !== 'string' ||
    typeof record.question !== 'string' ||
    typeof record.context !== 'string' ||
    typeof record.model !== 'string' ||
    !Array.isArray(record.turns)
  ) {
    return null
  }
  const turns = record.turns
    .map(sanitizeTurn)
    .filter((entry): entry is QuickAiTurn => entry !== null)
    .slice(-QUICK_AI_MAX_TURNS)
  const chat: QuickAiChat = {
    id: record.id,
    runtimeId: record.runtimeId,
    runtimeName: record.runtimeName,
    turns,
    question: record.question,
    context: record.context,
    model: record.model,
  }
  if (isQuickAiTextTooLong(chat)) return null
  return chat
}

/** Serialize mobile Quick AI history without runtime addresses, tokens, or credentials. */
export function serializePersistedQuickAiState(state: PersistedQuickAiState): string {
  const activeChat = state.activeChat ? sanitizeChat(state.activeChat) : null
  const recentChats = state.recentChats
    .map(sanitizeChat)
    .filter((entry): entry is QuickAiChat => entry !== null && entry.turns.length > 0)
    .slice(0, QUICK_AI_RECENT_LIMIT)
  return JSON.stringify({
    version: 1,
    activeChat:
      activeChat &&
      (activeChat.turns.length > 0 || activeChat.question.trim() || activeChat.context.trim())
        ? activeChat
        : null,
    recentChats,
  })
}

/** Safely restore mobile Quick AI history from AsyncStorage, ignoring corrupt or unsupported entries. */
export function parsePersistedQuickAiState(raw: string | null): {
  readonly activeChat: QuickAiChat | null
  readonly recentChats: QuickAiChat[]
} {
  if (!raw) return { activeChat: null, recentChats: [] }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { activeChat: null, recentChats: [] }
    const record = parsed as Record<string, unknown>
    const activeChat = sanitizeChat(record.activeChat)
    const recentChats = Array.isArray(record.recentChats)
      ? record.recentChats
          .map(sanitizeChat)
          .filter((entry): entry is QuickAiChat => entry !== null && entry.turns.length > 0)
          .slice(0, QUICK_AI_RECENT_LIMIT)
      : []
    return { activeChat, recentChats }
  } catch {
    return { activeChat: null, recentChats: [] }
  }
}

export { QUICK_AI_COMMANDS }

export type QuickAiReply = {
  readonly answer: string
  readonly modelName: string
}

export type QuickAiTurn = QuickAiRequest['history'][number] &
  QuickAiReply & {
    readonly previous?: readonly QuickAiReply[]
    readonly next?: readonly QuickAiReply[]
  }

export type QuickAiChat = {
  readonly id: string
  readonly runtimeId: string
  readonly runtimeName: string
  readonly turns: readonly QuickAiTurn[]
  readonly question: string
  readonly context: string
  readonly model: string
}

/** Seed never carries an auto-submit flag: mobile always lets the user review before asking. */
export type QuickAiSeed = {
  readonly question?: string
  readonly context?: string
  readonly runtimeId?: string
}

export type QuickAiRuntimeAvailability =
  | { readonly status: 'no-runtime' }
  | { readonly status: 'connecting'; readonly runtimeName: string }
  | { readonly status: 'offline'; readonly runtimeName: string }
  | { readonly status: 'unsupported'; readonly runtimeName: string }
  | { readonly status: 'supported'; readonly runtimeName: string }

export function createQuickAiChat(
  profile: Pick<RuntimeProfile, 'id' | 'name'>,
  id: string,
  seed?: Pick<QuickAiSeed, 'question' | 'context'>,
): QuickAiChat {
  return {
    id,
    runtimeId: profile.id,
    runtimeName: profile.name,
    turns: [],
    question: seed?.question ?? '',
    context: seed?.context ?? '',
    model: '',
  }
}

export function regenerateQuickAiTurn(turn: QuickAiTurn, reply: QuickAiReply): QuickAiTurn {
  const { question, context, answer, modelName, previous = [], next = [] } = turn
  return {
    question,
    ...(context ? { context } : {}),
    ...reply,
    previous: [...previous, { answer, modelName }, ...next].slice(-4),
  }
}

export function switchQuickAiReply(turn: QuickAiTurn, direction: 'previous' | 'next'): QuickAiTurn {
  const { question, context, answer, modelName, previous = [], next = [] } = turn
  const current: QuickAiReply = { answer, modelName }
  const choice = direction === 'previous' ? previous.at(-1) : next[0]
  if (!choice) return turn
  return {
    question,
    ...(context ? { context } : {}),
    ...choice,
    previous: direction === 'previous' ? previous.slice(0, -1) : [...previous, current],
    next: direction === 'previous' ? [current, ...next] : next.slice(1),
  }
}

export function recentQuickAiTurns(turns: readonly QuickAiTurn[]): QuickAiRequest['history'] {
  const history: QuickAiRequest['history'] = []
  let length = 0
  for (const { question, context, answer } of turns.slice(-quickAiHistoryLimit).reverse()) {
    length += question.length + answer.length + (context?.length ?? 0)
    if (length > quickAiContextLimit) break
    history.unshift({ question, ...(context ? { context } : {}), answer })
  }
  return history
}

export function isQuickAiTextTooLong(chat: Pick<QuickAiChat, 'question' | 'context'>): boolean {
  return chat.question.length > quickAiTextLimit || chat.context.length > quickAiTextLimit
}

export function isQuickAiTurnLimitReached(chat: Pick<QuickAiChat, 'turns'>): boolean {
  return chat.turns.length >= QUICK_AI_MAX_TURNS
}

export function buildQuickAiRequest(
  chat: QuickAiChat,
  modelId: string,
  retry = false,
):
  | {
      readonly ok: true
      readonly request: QuickAiRequest
      readonly baseTurns: readonly QuickAiTurn[]
    }
  | { readonly ok: false; readonly error: string } {
  const last = chat.turns.at(-1)
  if (retry) {
    if (!last) return { ok: false, error: companionCopy.couldNotAnswer }
  } else {
    if (isQuickAiTurnLimitReached(chat)) return { ok: false, error: companionCopy.turnLimitReached }
    if (isQuickAiTextTooLong(chat)) return { ok: false, error: companionCopy.textLimitExceeded }
  }
  const source = retry && last ? last : chat
  const question = source.question.trim()
  const context = source.context?.trim()
  if (!question) return { ok: false, error: '' }
  const baseTurns = retry ? chat.turns.slice(0, -1) : chat.turns
  const candidate: QuickAiRequest = {
    model: modelId,
    question,
    ...(context ? { context } : {}),
    history: recentQuickAiTurns(baseTurns),
  }
  try {
    return {
      ok: true,
      request: decode(quickAiRequestSchema, candidate),
      baseTurns,
    }
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : companionCopy.textLimitExceeded,
    }
  }
}

export function applyQuickAiAnswer(
  chat: QuickAiChat,
  model: QuickAiModel,
  answer: string,
  retry = false,
): QuickAiChat {
  const last = chat.turns.at(-1)
  const baseTurns = retry ? chat.turns.slice(0, -1) : chat.turns
  const nextTurn: QuickAiTurn =
    retry && last
      ? regenerateQuickAiTurn(last, { answer, modelName: model.name })
      : {
          question: chat.question.trim(),
          ...(chat.context.trim() ? { context: chat.context.trim() } : {}),
          answer,
          modelName: model.name,
        }
  return {
    ...chat,
    model: model.id,
    turns: [...baseTurns, nextTurn],
    question: retry ? chat.question : '',
    context: retry ? chat.context : '',
  }
}

export function applyQuickAiCommand(chat: QuickAiChat, instruction: string): QuickAiChat {
  const moveTypedTextToContext =
    !chat.context &&
    !!chat.question.trim() &&
    !QUICK_AI_COMMANDS.some(([, preset]) => preset === chat.question)
  return {
    ...chat,
    question: instruction,
    context: moveTypedTextToContext ? chat.question : chat.context,
  }
}

export function formatQuickAiThreadDraft(
  chat: Pick<QuickAiChat, 'turns' | 'question' | 'context'>,
): string {
  return [
    ...chat.turns.map((turn) =>
      [
        `Me: ${turn.question}`,
        turn.context ? `Quoted context:\n${turn.context}` : '',
        `Quick AI (${turn.modelName}): ${turn.answer}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    ),
    chat.context.trim() ? `Quoted context:\n${chat.context.trim()}` : '',
    chat.question.trim(),
  ]
    .filter(Boolean)
    .join('\n\n')
}

export function rememberQuickAiChat(
  recent: readonly QuickAiChat[],
  chat: QuickAiChat,
  limit = QUICK_AI_RECENT_LIMIT,
): QuickAiChat[] {
  if (!chat.turns.length || isQuickAiTextTooLong(chat)) return [...recent]
  return [chat, ...recent.filter((item) => item.id !== chat.id)].slice(0, limit)
}

export function validateClipboardAttachment(
  rawText: string,
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly error: string } {
  if (!rawText.trim()) return { ok: false, error: companionCopy.clipboardEmpty }
  if (rawText.length > quickAiTextLimit) return { ok: false, error: companionCopy.clipboardTooLong }
  return { ok: true, text: rawText }
}

export function resolveQuickAiRuntime(
  overviews: readonly RuntimeOverview[],
  activeId: string | null,
  preferredRuntimeId?: string,
): RuntimeOverview | undefined {
  if (preferredRuntimeId) {
    const preferred = overviews.find((entry) => entry.profile.id === preferredRuntimeId)
    if (preferred) return preferred
  }
  const active = activeId ? overviews.find((entry) => entry.profile.id === activeId) : undefined
  if (active?.connected && active.snapshot?.quickAiSupported) return active
  const connectedSupported = overviews.find(
    (entry) => entry.connected && entry.snapshot?.quickAiSupported,
  )
  if (connectedSupported) return connectedSupported
  if (active) return active
  return overviews.find((entry) => entry.connected) ?? overviews[0]
}

export function quickAiRuntimeAvailability(
  overview: RuntimeOverview | undefined,
): QuickAiRuntimeAvailability {
  if (!overview) return { status: 'no-runtime' }
  const runtimeName = overview.profile.name
  const reachability = runtimeReachability(overview)
  // A saved workspace can predate an update, so only a connected computer is known to be too old.
  if (reachability === 'connecting') {
    return { status: 'connecting', runtimeName }
  }
  if (reachability === 'offline') {
    return { status: 'offline', runtimeName }
  }
  if (overview.snapshot && overview.snapshot.quickAiSupported !== true) {
    return { status: 'unsupported', runtimeName }
  }
  return { status: 'supported', runtimeName }
}

/** Pick the computer that can host a delegated new-thread draft, preferring the selected runtime. */
export function resolveNewThreadTarget(
  overviews: readonly RuntimeOverview[],
  activeId: string | null,
  preferredRuntimeId?: string,
): RuntimeOverview | undefined {
  const available = overviews.filter((entry) => !!entry.snapshot && !entry.unauthorized)
  if (preferredRuntimeId) return available.find((entry) => entry.profile.id === preferredRuntimeId)
  return (
    available.find((entry) => entry.profile.id === activeId) ??
    available.find((entry) => entry.connected) ??
    available[0]
  )
}

export type CompanionDelegationResult =
  | {
      readonly ok: true
      readonly mode: 'draft'
      readonly runtimeId: string
      readonly taskId: string
      readonly runtimeIdentity?: string
    }
  | { readonly ok: true; readonly mode: 'empty' }
  | { readonly ok: false; readonly error: string }

/**
 * Persists a delegated thread draft before navigating into the new thread UI.
 * On save failure, returns an error so the caller keeps the launcher open and preserves user text.
 */
export async function prepareDelegatedThreadDraft(options: {
  readonly draftText?: string
  readonly preferredRuntimeId?: string
  readonly overviews: readonly RuntimeOverview[]
  readonly activeId: string | null
  readonly createTaskId: () => string
  readonly saveDraft: (runtimeId: string, taskId: string, text: string) => Promise<void>
}): Promise<CompanionDelegationResult> {
  const cleaned = options.draftText?.trim() ?? ''
  const target = resolveNewThreadTarget(
    options.overviews,
    options.activeId,
    options.preferredRuntimeId,
  )
  if (!cleaned) return { ok: true, mode: 'empty' }
  if (!target)
    return { ok: false, error: companionCopy.delegationSaveFailed(companionCopy.connectionChanged) }
  const taskId = options.createTaskId()
  try {
    await options.saveDraft(target.profile.id, taskId, cleaned)
  } catch (cause) {
    const detail =
      cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : undefined
    return { ok: false, error: companionCopy.delegationSaveFailed(detail || undefined) }
  }
  const runtimeIdentity = target.snapshot?.runtimeId ?? target.profile.connection.runtimeId
  return {
    ok: true,
    mode: 'draft',
    runtimeId: target.profile.id,
    taskId,
    ...(runtimeIdentity ? { runtimeIdentity } : {}),
  }
}
