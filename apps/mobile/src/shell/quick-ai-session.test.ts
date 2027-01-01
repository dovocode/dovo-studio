import { quickAiTextLimit, type RuntimeOverview, type RuntimeProfile } from '@dovo/protocol'
import { describe, expect, it, vi } from 'vite-plus/test'
import { companionCopy } from './companion-copy'
import {
  QUICK_AI_COMMANDS,
  QUICK_AI_MAX_TURNS,
  applyQuickAiAnswer,
  applyQuickAiCommand,
  buildQuickAiRequest,
  createQuickAiChat,
  formatQuickAiThreadDraft,
  prepareDelegatedThreadDraft,
  quickAiRuntimeAvailability,
  recentQuickAiTurns,
  regenerateQuickAiTurn,
  rememberQuickAiChat,
  resolveNewThreadTarget,
  resolveQuickAiRuntime,
  switchQuickAiReply,
  validateClipboardAttachment,
  type QuickAiTurn,
} from './quick-ai-session'

function makeProfile(id: string, name: string): RuntimeProfile {
  return {
    id,
    name,
    connection: {
      address: `http://127.0.0.1:${51460 + Number(id.replace(/\D/g, '') || 1)}`,
      token: `token-${id}`,
      runtimeId: `rt-${id}`,
    },
  }
}

function makeOverview(
  id: string,
  name: string,
  options: {
    connected: boolean
    error?: string
    hasSnapshot?: boolean
    quickAiSupported?: true
  },
): RuntimeOverview {
  const profile = makeProfile(id, name)
  return {
    profile,
    connected: options.connected,
    lastSeen: null,
    pulls: { total: 0, needsAttention: 0, reviewRequested: 0, partial: false },
    pullError: '',
    error: options.error ?? '',
    snapshot:
      options.hasSnapshot === false
        ? null
        : ({
            runtimeId: `rt-${id}`,
            revision: 1,
            workspace: { tasks: [], repositories: [], agents: [] },
            approvals: [],
            questions: [],
            terminals: [],
            ...(options.quickAiSupported ? { quickAiSupported: true } : {}),
          } as unknown as RuntimeOverview['snapshot']),
  }
}

describe('quick-ai-session', () => {
  const turn: QuickAiTurn = {
    question: 'First',
    context: 'quoted',
    answer: 'Original',
    modelName: 'Fast',
  }

  it('tracks regenerate variants and only forwards the selected reply to follow-ups or thread drafts', () => {
    const regenerated = regenerateQuickAiTurn(turn, { answer: 'Alternative', modelName: 'Deep' })
    const back = switchQuickAiReply(regenerated, 'previous')
    expect(recentQuickAiTurns([back])).toEqual([
      { question: 'First', context: 'quoted', answer: 'Original' },
    ])
    const forward = switchQuickAiReply(back, 'next')
    expect(recentQuickAiTurns([forward])).toEqual([
      { question: 'First', context: 'quoted', answer: 'Alternative' },
    ])
    expect(
      formatQuickAiThreadDraft({
        turns: [back],
        question: 'Continue',
        context: 'notes',
      }),
    ).toBe(
      'Me: First\n\nQuoted context:\nquoted\n\nQuick AI (Fast): Original\n\nQuoted context:\nnotes\n\nContinue',
    )
  })

  it('bounds follow-up history to 6 recent turns and the 48,000-character context budget', () => {
    const turns = Array.from({ length: 8 }, (_, index) => ({
      ...turn,
      question: String(index),
    }))
    expect(recentQuickAiTurns(turns).map((entry) => entry.question)).toEqual([
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
    ])
    const max = 'a'.repeat(quickAiTextLimit)
    const full = { question: max, context: max, answer: max }
    expect(recentQuickAiTurns([...turns, { ...full, modelName: 'Test' }])).toEqual([full])
  })

  it('builds and validates follow-up and retry requests against quickAiRequestSchema', () => {
    const profile = makeProfile('r1', 'MacBook')
    const base = createQuickAiChat(profile, 'chat-1', {
      question: '  Explain this  ',
      context: '  const x = 1  ',
    })
    const first = buildQuickAiRequest(base, 'model-fast')
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.request).toEqual({
      model: 'model-fast',
      question: 'Explain this',
      context: 'const x = 1',
      history: [],
    })

    const afterFirst = applyQuickAiAnswer(
      base,
      { id: 'model-fast', name: 'Fast' },
      'It assigns 1 to x.',
    )
    expect(afterFirst.question).toBe('')
    expect(afterFirst.context).toBe('')
    expect(afterFirst.turns).toHaveLength(1)

    const followUpChat = { ...afterFirst, question: 'Make it shorter' }
    const second = buildQuickAiRequest(followUpChat, 'model-fast')
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.request.history).toEqual([
      { question: 'Explain this', context: 'const x = 1', answer: 'It assigns 1 to x.' },
    ])

    const retry = buildQuickAiRequest(followUpChat, 'model-deep', true)
    expect(retry.ok).toBe(true)
    if (!retry.ok) return
    expect(retry.request).toEqual({
      model: 'model-deep',
      question: 'Explain this',
      context: 'const x = 1',
      history: [],
    })
    const regenerated = applyQuickAiAnswer(
      followUpChat,
      { id: 'model-deep', name: 'Deep' },
      'x = 1.',
      true,
    )
    expect(regenerated.question).toBe('Make it shorter')
    expect(regenerated.turns[0]?.answer).toBe('x = 1.')
    expect(regenerated.turns[0]?.previous).toEqual([
      { answer: 'It assigns 1 to x.', modelName: 'Fast' },
    ])
  })

  it('rejects oversized fields and enforces the 20-turn limit', () => {
    const profile = makeProfile('r1', 'MacBook')
    const oversized = createQuickAiChat(profile, 'chat-2', {
      question: 'a'.repeat(quickAiTextLimit + 1),
    })
    expect(buildQuickAiRequest(oversized, 'model-fast')).toEqual({
      ok: false,
      error: companionCopy.textLimitExceeded,
    })

    const fullChat = {
      ...createQuickAiChat(profile, 'chat-3', { question: 'One more' }),
      turns: Array.from({ length: QUICK_AI_MAX_TURNS }, () => turn),
    }
    expect(buildQuickAiRequest(fullChat, 'model-fast')).toEqual({
      ok: false,
      error: companionCopy.turnLimitReached,
    })
  })

  it('moves explicit typed text into editable context when choosing an AI command without auto-submitting', () => {
    const profile = makeProfile('r1', 'MacBook')
    const chat = createQuickAiChat(profile, 'chat-4', { question: 'Some paragraph to refine.' })
    const [, improve] = QUICK_AI_COMMANDS[1]
    const updated = applyQuickAiCommand(chat, improve)
    expect(updated.question).toBe(improve)
    expect(updated.context).toBe('Some paragraph to refine.')
    expect(updated.turns).toEqual([])

    const [, translate] = QUICK_AI_COMMANDS[6]
    const switched = applyQuickAiCommand(updated, translate)
    expect(switched.question).toBe(translate)
    expect(switched.context).toBe('Some paragraph to refine.')
  })

  it('validates explicit clipboard text without modifying valid content', () => {
    expect(validateClipboardAttachment('   ')).toEqual({
      ok: false,
      error: companionCopy.clipboardEmpty,
    })
    expect(validateClipboardAttachment('x'.repeat(quickAiTextLimit + 1))).toEqual({
      ok: false,
      error: companionCopy.clipboardTooLong,
    })
    expect(validateClipboardAttachment('hello from clipboard')).toEqual({
      ok: true,
      text: 'hello from clipboard',
    })
  })

  it('distinguishes older runtimes without quickAiSupported, connecting, offline computers, and supported runtimes', () => {
    const older = makeOverview('1', 'Legacy Mac', { connected: true, quickAiSupported: undefined })
    const connecting = makeOverview('2', 'Waking Studio', { connected: false, hasSnapshot: false })
    const offline = makeOverview('5', 'Sleeping Studio', {
      connected: false,
      error: 'Timed out',
      hasSnapshot: false,
    })
    const supported = makeOverview('3', 'Modern Mac', { connected: true, quickAiSupported: true })

    expect(quickAiRuntimeAvailability(undefined)).toEqual({ status: 'no-runtime' })
    expect(quickAiRuntimeAvailability(older)).toEqual({
      status: 'unsupported',
      runtimeName: 'Legacy Mac',
    })
    expect(quickAiRuntimeAvailability(connecting)).toEqual({
      status: 'connecting',
      runtimeName: 'Waking Studio',
    })
    expect(quickAiRuntimeAvailability(offline)).toEqual({
      status: 'offline',
      runtimeName: 'Sleeping Studio',
    })
    // A saved workspace from before an update does not prove that the computer is still outdated.
    const wakingWithOldCache = makeOverview('6', 'Waking Mac', {
      connected: false,
      quickAiSupported: undefined,
    })
    expect(quickAiRuntimeAvailability(wakingWithOldCache)).toEqual({
      status: 'connecting',
      runtimeName: 'Waking Mac',
    })
    const asleep = makeOverview('4', 'Sleeping Mac', {
      connected: false,
      error: 'Timed out',
      quickAiSupported: undefined,
    })
    expect(quickAiRuntimeAvailability(asleep)).toEqual({
      status: 'offline',
      runtimeName: 'Sleeping Mac',
    })
    expect(quickAiRuntimeAvailability(supported)).toEqual({
      status: 'supported',
      runtimeName: 'Modern Mac',
    })

    // Prefers a connected runtime that supports Quick AI over an active older runtime.
    expect(resolveQuickAiRuntime([older, supported], '1')?.profile.id).toBe('3')
    // Respects explicit user computer selection even if unsupported so fallback UI explains why.
    expect(resolveQuickAiRuntime([older, supported], '3', '1')?.profile.id).toBe('1')
  })

  it('remembers recent completed chats in MRU order and resolves delegation targets with snapshots', () => {
    const older = makeOverview('1', 'Legacy Mac', { connected: true })
    const noSnapshot = makeOverview('2', 'Unloaded', { connected: false, hasSnapshot: false })
    expect(resolveNewThreadTarget([noSnapshot, older], '2')?.profile.id).toBe('1')
    expect(resolveNewThreadTarget([noSnapshot, older], '2', '1')?.profile.id).toBe('1')

    const profile = makeProfile('1', 'Legacy Mac')
    const draftOnly = createQuickAiChat(profile, 'c0', { question: 'Unsent' })
    expect(rememberQuickAiChat([], draftOnly)).toEqual([])

    const completed = applyQuickAiAnswer(
      createQuickAiChat(profile, 'c1', { question: 'Hi' }),
      { id: 'm1', name: 'Fast' },
      'Hello',
    )
    const second = applyQuickAiAnswer(
      createQuickAiChat(profile, 'c2', { question: 'Next' }),
      { id: 'm1', name: 'Fast' },
      'World',
    )
    const list = rememberQuickAiChat(rememberQuickAiChat([], completed), second)
    expect(list.map((entry) => entry.id)).toEqual(['c2', 'c1'])
    expect(rememberQuickAiChat(list, completed).map((entry) => entry.id)).toEqual(['c1', 'c2'])
  })

  it('keeps the chat open when its computer disappears, even with another paired computer available', async () => {
    const saveDraft = vi.fn<() => Promise<void>>()
    const other = makeOverview('2', 'Personal laptop', { connected: true })
    const selected = makeOverview('1', 'Work laptop', { connected: false, hasSnapshot: false })
    for (const overviews of [
      [],
      [other],
      [selected, other],
      [{ ...other, profile: selected.profile, unauthorized: true }, other],
    ]) {
      const result = await prepareDelegatedThreadDraft({
        draftText: 'Work context',
        preferredRuntimeId: '1',
        overviews,
        activeId: '2',
        createTaskId: () => 'draft',
        saveDraft,
      })
      expect(result).toEqual({
        ok: false,
        error: companionCopy.delegationSaveFailed(companionCopy.connectionChanged),
      })
      expect(saveDraft).not.toHaveBeenCalled()
    }
  })

  it('navigates with a saved draft on success and blocks navigation with a useful error on save failure', async () => {
    const target = makeOverview('1', 'MacBook', { connected: true, quickAiSupported: true })

    // Success branch: persists trimmed draft and returns draft navigation payload.
    const saved: Array<[string, string, string]> = []
    const success = await prepareDelegatedThreadDraft({
      draftText: '  Me: Explain\n\nQuick AI (Fast): Summary  ',
      preferredRuntimeId: '1',
      overviews: [target],
      activeId: '1',
      createTaskId: () => 'task-123',
      saveDraft: async (runtimeId, taskId, text) => {
        saved.push([runtimeId, taskId, text])
      },
    })
    expect(saved).toEqual([['1', 'task-123', 'Me: Explain\n\nQuick AI (Fast): Summary']])
    expect(success).toEqual({
      ok: true,
      mode: 'draft',
      runtimeId: '1',
      taskId: 'task-123',
      runtimeIdentity: 'rt-1',
    })

    const failed = await prepareDelegatedThreadDraft({
      draftText: 'Keep this text safe',
      preferredRuntimeId: '1',
      overviews: [target],
      activeId: '1',
      createTaskId: () => 'task-456',
      saveDraft: async () => {
        throw new Error('Disk full')
      },
    })
    expect(failed).toEqual({
      ok: false,
      error: companionCopy.delegationSaveFailed('Disk full'),
    })
    expect(failed.ok ? '' : failed.error).toContain('Your text is still here')
    expect(failed.ok ? '' : failed.error).toContain('Disk full')

    // Empty text branch: skips draft write and opens /new directly.
    const saveDraft = vi.fn<() => Promise<void>>()
    const empty = await prepareDelegatedThreadDraft({
      draftText: '   ',
      preferredRuntimeId: '1',
      overviews: [target],
      activeId: '1',
      createTaskId: () => 'task-789',
      saveDraft,
    })
    expect(saveDraft).not.toHaveBeenCalled()
    expect(empty).toEqual({ ok: true, mode: 'empty' })
  })
})
