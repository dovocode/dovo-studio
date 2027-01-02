import { providerDisplayName, supportsAccess, type Agent } from '@dovo/protocol'
import type { DirectorText } from './copy'

/** What "Coordinates only" can promise for the harness that runs the Director. */
export type DirectorEnforcement = 'enforced' | 'asks-first' | 'instructions-only' | 'unknown'

export function directorEnforcement(provider: Agent['provider'] | undefined): DirectorEnforcement {
  if (!provider) return 'unknown'
  if (provider === 'acp') return 'asks-first'
  return supportsAccess(provider, 'read-only') ? 'enforced' : 'instructions-only'
}

export function directorEnforcementText(
  provider: Agent['provider'] | undefined,
  uiText: DirectorText,
): string {
  const name = provider ? providerDisplayName(provider) : ''
  switch (directorEnforcement(provider)) {
    case 'enforced':
      return uiText('{value0} runs read-only, so the Director cannot change files.', {
        value0: name,
      })
    case 'asks-first':
      return uiText(
        'Studio denies every edit this agent asks for. It cannot block an edit the agent makes without asking.',
      )
    case 'instructions-only':
      return uiText(
        '{value0} has no read-only mode. The Director is told not to edit files, but Studio cannot block it.',
        { value0: name },
      )
    case 'unknown':
      return uiText('How strictly Studio can block edits depends on the agent you choose.')
  }
}
