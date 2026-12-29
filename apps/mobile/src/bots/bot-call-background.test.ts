import { describe, expect, it } from 'vite-plus/test'
import { evaluateBotCallAppStateTransition, isBotCallSessionActive } from './bot-call-background'

describe('bot-call-background', () => {
  it('ends call on background when hands-free background mode is off', () => {
    expect(
      evaluateBotCallAppStateTransition('background', {
        handsFreeBackgroundCall: false,
        callPhase: 'listening',
      }),
    ).toEqual({ endCall: true, backgroundActive: false })
  })

  it('keeps an active call alive on background when hands-free background mode is on', () => {
    expect(
      evaluateBotCallAppStateTransition('background', {
        handsFreeBackgroundCall: true,
        callPhase: 'listening',
      }),
    ).toEqual({ endCall: false, backgroundActive: true })
    expect(
      evaluateBotCallAppStateTransition('background', {
        handsFreeBackgroundCall: true,
        callPhase: 'speaking',
      }),
    ).toEqual({ endCall: false, backgroundActive: true })
  })

  it('ends idle or ended calls on background even when hands-free mode is on', () => {
    expect(isBotCallSessionActive('idle')).toBe(false)
    expect(isBotCallSessionActive('ended')).toBe(false)
    expect(
      evaluateBotCallAppStateTransition('background', {
        handsFreeBackgroundCall: true,
        callPhase: 'idle',
      }),
    ).toEqual({ endCall: true, backgroundActive: false })
  })

  it('clears backgroundActive indicator when returning to foreground', () => {
    expect(
      evaluateBotCallAppStateTransition('active', {
        handsFreeBackgroundCall: true,
        callPhase: 'listening',
      }),
    ).toEqual({ endCall: false, backgroundActive: false })
  })
})
