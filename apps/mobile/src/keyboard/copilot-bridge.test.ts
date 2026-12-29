import type { DecisionDeckItem } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import {
  buildCopilotRepoQueryPrompt,
  buildCopilotStartFixPrompt,
  projectWatchDecisionDeckCatalog,
  reduceWatchPanicKillSwitchState,
} from './copilot-bridge'

describe('copilot-bridge', () => {
  it('builds consistent repo query and start fix prompts for Keyboard and Share Sheet', () => {
    expect(
      buildCopilotRepoQueryPrompt({
        question: 'Where is token auth checked?',
        context: 'HTTP 401 from /api/tasks',
        projectName: 'dovocode',
      }),
    ).toBe('Query repository dovocode: Where is token auth checked?\n\nHTTP 401 from /api/tasks')

    expect(
      buildCopilotStartFixPrompt({
        context: 'TypeError: cannot read properties of undefined',
        projectName: 'dovocode',
      }),
    ).toBe('Start fix in dovocode:\nTypeError: cannot read properties of undefined')

    expect(
      buildCopilotStartFixPrompt({
        context: 'Crash on launch',
        projectName: 'No Project',
      }),
    ).toBe('Start fix:\nCrash on launch')
  })

  it('projects urgency-ordered Decision Deck cards for Apple Watch sync', () => {
    const items: DecisionDeckItem[] = [
      {
        id: 'd1',
        kind: 'question',
        runtimeId: 'rt-1',
        runtimeName: 'Mac',
        title: 'Choose port',
        summary: 'Use 3000 or 3120?',
        urgency: 'normal',
        createdAt: '2026-12-29T08:00:00.000Z',
        actionChoices: [{ id: 'answer', label: 'Answer', style: 'primary' }],
      },
      {
        id: 'd2',
        kind: 'captcha',
        runtimeId: 'rt-2',
        runtimeName: 'Ubuntu',
        title: 'Human CAPTCHA check',
        summary: 'Bot paused awaiting verification',
        urgency: 'critical',
        createdAt: '2026-12-29T08:05:00.000Z',
        actionChoices: [{ id: 'takeover', label: 'Takeover', style: 'primary' }],
      },
    ]

    const projected = projectWatchDecisionDeckCatalog(items)
    expect(projected.map((item) => item.id)).toEqual(['d2', 'd1'])
    expect(projected[0]?.machineName).toBe('Ubuntu')
  })

  it('enforces reversible 2-tap confirmation on the Watch panic kill-switch', () => {
    let state = reduceWatchPanicKillSwitchState('idle', 'tap_confirm')
    expect(state).toBe('idle')

    state = reduceWatchPanicKillSwitchState(state, 'tap_arm')
    expect(state).toBe('armed')

    // Reversible cancel returns to idle cleanly without firing.
    expect(reduceWatchPanicKillSwitchState(state, 'tap_cancel')).toBe('idle')

    state = reduceWatchPanicKillSwitchState(state, 'tap_confirm')
    expect(state).toBe('executing')

    state = reduceWatchPanicKillSwitchState(state, 'completed')
    expect(state).toBe('paused')

    expect(reduceWatchPanicKillSwitchState(state, 'reset')).toBe('idle')
  })
})
