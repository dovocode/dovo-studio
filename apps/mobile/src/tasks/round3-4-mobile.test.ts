import { describe, expect, it } from 'vite-plus/test'
import { projectCollapsibleAskCards, shouldAcceptSuggestedPromptOnKey } from '@dovo/protocol'
import { attemptMobileCrossPathUpgrade } from '../runtime/connection/cross-path-upgrade'

describe('Round 3 + Round 4 mobile behavior', () => {
  it('#5 upgrades from relay to direct HTTP LAN or Tailscale/NetBird without forcing HTTPS', async () => {
    const probed: string[] = []
    const result = await attemptMobileCrossPathUpgrade({
      savedAddress: 'http://192.168.1.44:8787',
      advertisedAddresses: ['http://100.80.1.9:8787', 'http://192.168.1.44:8787'],
      currentlyOnRelay: true,
      probe: async (address) => {
        probed.push(address)
        return address === 'http://100.80.1.9:8787'
      },
    })
    expect(probed).toEqual(['http://192.168.1.44:8787', 'http://100.80.1.9:8787'])
    expect(result.upgraded).toBe(true)
    expect(result.address).toBe('http://100.80.1.9:8787')
    expect(result.kind).toBe('vpn')
  })

  it('#16 collapses answered ask cards by default while keeping pending asks open', () => {
    const cards = [
      { id: 'done-1', answered: true },
      { id: 'open-1', answered: false },
    ]
    expect(projectCollapsibleAskCards(cards, new Set())).toEqual({
      open: [cards[1]],
      collapsedAnswered: [cards[0]],
      expandedAnswered: [],
    })
    expect(projectCollapsibleAskCards(cards, new Set(['done-1']))).toEqual({
      open: [cards[1]],
      collapsedAnswered: [],
      expandedAnswered: [cards[0]],
    })
  })

  it('#21 accepts suggested next prompt on Space when empty or Tab anytime', () => {
    expect(shouldAcceptSuggestedPromptOnKey({ key: ' ', draftText: '', hasSuggestion: true })).toBe(
      true,
    )
    expect(
      shouldAcceptSuggestedPromptOnKey({ key: 'Tab', draftText: '', hasSuggestion: true }),
    ).toBe(true)
    expect(
      shouldAcceptSuggestedPromptOnKey({ key: ' ', draftText: 'hi', hasSuggestion: true }),
    ).toBe(false)
  })
})
