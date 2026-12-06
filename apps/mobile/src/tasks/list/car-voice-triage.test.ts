import { describe, expect, it } from 'vite-plus/test'
import { formatVoiceTriagePrompt, parseVoiceTriageCommand } from './car-voice-triage'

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
})
