import type { DecisionDeckItem } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import {
  buildDecisionDeckVoiceResolution,
  formatDecisionDeckVoicePrompt,
  formatVoiceConfirmationPrompt,
  formatVoiceTriagePrompt,
  hasNegatedVoiceCommand,
  orderDecisionDeckForVoice,
  parseDecisionDeckVoiceIntent,
  parseVoiceConfirmationResponse,
  parseVoiceTriageCommand,
  requiresVoiceConfirmation,
} from './car-voice-triage'

const sampleDeckItem: DecisionDeckItem = {
  id: 'deck-1',
  kind: 'question',
  runtimeId: 'rt-mac',
  runtimeName: 'Mac Studio',
  taskId: 'task-42',
  title: 'Checkout migration',
  summary: 'Should we keep SQLite WAL enabled on mobile?',
  urgency: 'high',
  createdAt: '2026-12-29T08:00:00.000Z',
  actionChoices: [
    { id: 'answer', label: 'Answer', style: 'primary' },
    { id: 'snooze', label: 'Snooze', style: 'secondary' },
  ],
}

describe('car-voice-triage', () => {
  it('parses natural spoken triage commands deterministically', () => {
    expect(parseVoiceTriageCommand('Approve it')).toBe('approve')
    expect(parseVoiceTriageCommand('Yes, go ahead')).toBe('approve')
    expect(parseVoiceTriageCommand('Deny that')).toBe('deny')
    expect(parseVoiceTriageCommand('Skip to next')).toBe('skip')
    expect(parseVoiceTriageCommand('Repeat please')).toBe('repeat')
    expect(parseVoiceTriageCommand('Stop reading')).toBe('stop')
    expect(parseVoiceTriageCommand('hello world')).toBeNull()
  })

  it('formats concise spoken prompts with appropriate available actions', () => {
    const approvalPrompt = formatVoiceTriagePrompt(
      {
        id: 'approval:1',
        kind: 'approval',
        priority: 1,
        runtimeId: 'r1',
        runtimeName: 'Mac',
        taskId: 't1',
        requestId: 'req-1',
        title: 'Release Bot',
        summary: 'Run pnpm test',
        updatedAt: '2026-12-06T09:00:00Z',
        isBot: true,
      },
      0,
      2,
    )
    expect(approvalPrompt).toContain('Item 1 of 2')
    expect(approvalPrompt).toContain('Say Approve, Deny, Skip, or Stop.')

    const reviewPrompt = formatVoiceTriagePrompt(
      {
        id: 'review:1',
        kind: 'review',
        priority: 6,
        runtimeId: 'r1',
        runtimeName: 'Mac',
        taskId: 't2',
        title: 'Fix parser',
        summary: 'Ready for review',
        updatedAt: '2026-12-06T09:00:00Z',
        isBot: false,
      },
      1,
      2,
    )
    expect(reviewPrompt).toContain('Say Skip, Repeat, or Stop.')
  })

  it('parses Fleet Decision Deck voice approvals, answers, snooze, takeover, and pause all', () => {
    expect(parseDecisionDeckVoiceIntent('Answer: yes, keep WAL enabled')).toEqual({
      command: 'answer',
      answerText: 'yes, keep WAL enabled',
    })
    expect(parseDecisionDeckVoiceIntent('Reply use Postgres 16')).toEqual({
      command: 'answer',
      answerText: 'use Postgres 16',
    })
    expect(parseDecisionDeckVoiceIntent('Snooze this one')).toEqual({ command: 'snooze' })
    expect(parseDecisionDeckVoiceIntent('Take over the screen')).toEqual({ command: 'takeover' })
    expect(parseDecisionDeckVoiceIntent('Pause all agents')).toEqual({ command: 'pause_all' })
    expect(parseDecisionDeckVoiceIntent('Approve')).toEqual({ command: 'approve' })
    expect(parseDecisionDeckVoiceIntent('unintelligible chatter')).toBeNull()
  })

  it('orders Decision Deck items by urgency and builds deterministic resolutions', () => {
    const ordered = orderDecisionDeckForVoice([
      sampleDeckItem,
      {
        ...sampleDeckItem,
        id: 'deck-critical',
        kind: 'captcha',
        urgency: 'critical',
        createdAt: '2026-12-29T08:05:00.000Z',
      },
    ])
    expect(ordered.map((item) => item.id)).toEqual(['deck-critical', 'deck-1'])

    const questionPrompt = formatDecisionDeckVoicePrompt(sampleDeckItem, 0, 2)
    expect(questionPrompt).toContain('Decision 1 of 2 on Mac Studio')
    expect(questionPrompt).toContain('Say Answer followed by your reply')

    const captchaPrompt = formatDecisionDeckVoicePrompt(ordered[0]!, 0, 2)
    expect(captchaPrompt).toContain('Urgent.')
    expect(captchaPrompt).toContain('Say Takeover, Snooze, Pause all')

    const resolution = buildDecisionDeckVoiceResolution(
      sampleDeckItem,
      { command: 'answer', answerText: 'Keep WAL enabled' },
      'req-voice-1',
      '2026-12-29T08:10:00.000Z',
      'iphone-16',
    )
    expect(resolution).toEqual({
      itemId: 'deck-1',
      requestId: 'req-voice-1',
      decision: 'answer',
      note: 'Keep WAL enabled',
      resolvedAt: '2026-12-29T08:10:00.000Z',
      deviceId: 'iphone-16',
    })
    expect(
      buildDecisionDeckVoiceResolution(
        sampleDeckItem,
        { command: 'skip' },
        'req-voice-2',
        '2026-12-29T08:10:00.000Z',
      ),
    ).toBeNull()
  })

  it('ignores negated voice commands instead of triggering the negated action (#143)', () => {
    expect(hasNegatedVoiceCommand('do not approve')).toBe(true)
    expect(hasNegatedVoiceCommand("don't reject that")).toBe(true)
    expect(parseVoiceTriageCommand('do not approve')).toBeNull()
    expect(parseVoiceTriageCommand("please don't deny")).toBeNull()
    expect(parseDecisionDeckVoiceIntent('never pause all')).toBeNull()
    expect(parseVoiceTriageCommand('nicht genehmigen', 'de-DE')).toBeNull()
    expect(parseVoiceTriageCommand('niet goedkeuren', 'nl-NL')).toBeNull()
  })

  it('supports localized voice commands across TinyASR locales (#143)', () => {
    expect(parseVoiceTriageCommand('genehmigen', 'de-DE')).toBe('approve')
    expect(parseVoiceTriageCommand('ablehnen', 'de-DE')).toBe('deny')
    expect(parseVoiceTriageCommand('approuver', 'fr-FR')).toBe('approve')
    expect(parseVoiceTriageCommand('goedkeuren', 'nl-NL')).toBe('approve')
    expect(parseDecisionDeckVoiceIntent('alle pausieren', 'de-DE')).toEqual({
      command: 'pause_all',
    })
    expect(parseDecisionDeckVoiceIntent('Antwort: Ja, bitte weiter', 'de-DE')).toEqual({
      command: 'answer',
      answerText: 'Ja, bitte weiter',
    })
    expect(parseVoiceTriageCommand('承認', 'ja-JP')).toBe('approve')
  })

  it('requires explicit confirmation for destructive or critical voice actions (#143)', () => {
    expect(requiresVoiceConfirmation('pause_all')).toBe(true)
    expect(requiresVoiceConfirmation('approve', { urgency: 'critical', kind: 'approval' })).toBe(
      true,
    )
    expect(requiresVoiceConfirmation('approve', { urgency: 'normal', kind: 'promotion' })).toBe(
      true,
    )
    expect(requiresVoiceConfirmation('approve', { urgency: 'normal', kind: 'egress_prompt' })).toBe(
      true,
    )
    expect(requiresVoiceConfirmation('approve', { urgency: 'normal', kind: 'approval' })).toBe(
      false,
    )
    expect(requiresVoiceConfirmation('snooze', { urgency: 'critical', kind: 'approval' })).toBe(
      false,
    )
    expect(formatVoiceConfirmationPrompt('pause_all')).toContain('Confirm pausing all')
    expect(parseVoiceConfirmationResponse('Confirm')).toBe('confirm')
    expect(parseVoiceConfirmationResponse('Cancel')).toBe('cancel')
    expect(parseVoiceConfirmationResponse('do not confirm')).toBe('cancel')
  })
})
