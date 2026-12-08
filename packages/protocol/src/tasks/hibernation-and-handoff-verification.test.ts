import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { evaluateHibernationEligibility } from './session-hibernation.js'
import {
  canStructuredChatSend,
  transitionChatToPty,
  transitionPtyToChat,
  type ThreadExecutionOwner,
} from './chat-terminal-handoff.js'

describe('SessionHibernation & ChatTerminalHandoff Lean 4 formal verification replay', () => {
  it('matches every Lean golden case in verification/session-hibernation-cases.jsonl', () => {
    const file = resolve(
      import.meta.dirname,
      '../../../../verification/session-hibernation-cases.jsonl',
    )
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, boolean>)
    expect(cases).toHaveLength(64)

    for (const c of cases) {
      const out = evaluateHibernationEligibility({
        enabled: c.enabled!,
        turnDone: c.turnDone!,
        hasPendingHumanInput: c.pending!,
        hasActiveChildrenOrTerminals: c.children!,
        hasActiveViewer: c.viewer!,
        providerSupportsResume: c.resume!,
        idleMs: 31 * 60_000,
        thresholdMs: 30 * 60_000,
      })
      expect(out.eligible).toBe(c.expectedEligible)
    }
  })

  it('matches every Lean golden case in verification/chat-terminal-handoff-cases.jsonl', () => {
    const file = resolve(
      import.meta.dirname,
      '../../../../verification/chat-terminal-handoff-cases.jsonl',
    )
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(cases).toHaveLength(24)

    const chatOwner: ThreadExecutionOwner = { kind: 'structured-chat' }
    const ptyOwner: ThreadExecutionOwner = {
      kind: 'interactive-pty',
      terminalId: 'term-1',
      providerSessionId: 'sess-1',
      startedAt: '2026-12-07T10:00:00.000Z',
      transcriptWatermark: 10,
    }
    expect(canStructuredChatSend(chatOwner)).toBe(true)
    expect(canStructuredChatSend(ptyOwner)).toBe(false)

    for (const c of cases.filter((entry) => entry.case === 'toPty')) {
      const owner = c.owner === 'structured-chat' ? chatOwner : ptyOwner
      const res = transitionChatToPty({
        owner,
        threadIdle: Boolean(c.idle),
        queueEmptyOrPaused: Boolean(c.queueReady),
        providerSupportsResume: Boolean(c.supportsResume),
        terminalId: 'term-2',
        providerSessionId: 'sess-2',
        transcriptWatermark: 12,
        nowIso: '2026-12-07T10:05:00.000Z',
      })
      expect(res.ok).toBe(c.expectedOk)
    }
    for (const c of cases.filter((entry) => entry.case !== 'toPty')) {
      const owner = c.owner === 'structured-chat' ? chatOwner : ptyOwner
      const res = transitionPtyToChat({
        owner,
        ptyProcessExited: Boolean(c.ptyExited),
        watermarkCommitted: Boolean(c.watermarkCommitted),
      })
      expect(res.ok).toBe(c.expectedOk)
    }
  })
})
