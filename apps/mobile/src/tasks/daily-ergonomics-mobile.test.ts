import { describe, expect, it } from 'vite-plus/test'
import {
  canQuickApprovePull,
  detectReasoningBudgetExhaustion,
  extractOsc133CommandBlocks,
  shouldAcceptSuggestedPromptOnSpace,
} from '@dovo/protocol'

describe('daily-ergonomics mobile logic', () => {
  it('accepts suggested next prompt on Space only when composer draft is empty', () => {
    expect(
      shouldAcceptSuggestedPromptOnSpace({
        draft: '',
        suggestion: 'Run mobile tests',
        enabled: true,
      }),
    ).toBe(true)
    expect(
      shouldAcceptSuggestedPromptOnSpace({
        draft: 'fix',
        suggestion: 'Run mobile tests',
        enabled: true,
      }),
    ).toBe(false)
  })

  it('guards mobile PR 2-tap approval, OSC 133 last command, and reasoning budget warning', () => {
    expect(canQuickApprovePull({ state: 'OPEN', headSha: 'deadbeef' }).allowed).toBe(true)
    expect(canQuickApprovePull({ state: 'OPEN', draft: true, headSha: 'deadbeef' }).allowed).toBe(
      false,
    )
    const blocks = extractOsc133CommandBlocks(
      '\x1b]133;B\x07npx expo config\x1b]133;C\x07OK\x1b]133;D;0\x07',
      'mobile-pty-1',
    )
    expect(blocks[0]?.command).toBe('npx expo config')
    expect(
      detectReasoningBudgetExhaustion({
        reasoningTokens: 15000,
        outputTokens: 15000,
        maxOutputTokens: 16000,
        replyText: '',
      })?.truncated,
    ).toBe(true)
  })
})
