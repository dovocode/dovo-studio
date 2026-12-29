import type { AppStateStatus } from 'react-native'

export type BotCallBackgroundPolicyInput = {
  handsFreeBackgroundCall: boolean
  callPhase: string
}

export type BotCallAppStateTransition = {
  endCall: boolean
  backgroundActive: boolean
}

export function isBotCallSessionActive(phase: string): boolean {
  return phase !== 'idle' && phase !== 'ended'
}

/** Decide whether backgrounding or locking the phone should keep an active Bot call alive. */
export function evaluateBotCallAppStateTransition(
  nextState: AppStateStatus,
  input: BotCallBackgroundPolicyInput,
): BotCallAppStateTransition {
  const active = isBotCallSessionActive(input.callPhase)
  if (nextState === 'background') {
    if (input.handsFreeBackgroundCall && active) {
      return { endCall: false, backgroundActive: true }
    }
    return { endCall: true, backgroundActive: false }
  }
  if (nextState === 'inactive') {
    return {
      endCall: false,
      backgroundActive: input.handsFreeBackgroundCall && active,
    }
  }
  return { endCall: false, backgroundActive: false }
}
