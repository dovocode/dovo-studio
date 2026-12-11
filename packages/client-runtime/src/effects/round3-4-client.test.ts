import { describe, expect, it } from 'vite-plus/test'
import {
  DailySpendTracker,
  formatLiveToolElapsed,
  probeCrossPathDirectEndpoint,
  shouldHopComposerTabToTerminal,
  SpeculativePrewarmCoordinator,
  VoicePillController,
} from '../index.js'

describe('Round 3 + Round 4 client-runtime effects', () => {
  it('#5 probes LAN before Tailscale/NetBird while preserving HTTP scheme', async () => {
    const probed: string[] = []
    const result = await probeCrossPathDirectEndpoint({
      activePath: 'relay',
      candidates: [
        { address: 'http://100.64.0.10:8787', kind: 'tailscale' },
        { address: 'http://192.168.1.50:8787', kind: 'lan' },
      ],
      probe: async (candidate) => {
        probed.push(candidate.address)
        return candidate.kind === 'tailscale'
      },
    })
    expect(probed).toEqual(['http://192.168.1.50:8787', 'http://100.64.0.10:8787'])
    expect(result.upgraded).toBe(true)
    expect(result.selected?.address).toBe('http://100.64.0.10:8787')
  })

  it('#7 manages unified one-tap voice pill state and preserves existing draft text', () => {
    const pill = new VoicePillController()
    expect(pill.tap(1000).phase).toBe('listening')
    expect(pill.updateLevel(0.8, 1500).level).toBeGreaterThan(0.5)
    expect(pill.tap(2200).phase).toBe('transcribing')
    const merged = pill.completeTranscript('Existing draft', 'spoken follow-up')
    expect(merged.nextDraft).toBe('Existing draft spoken follow-up')
    expect(merged.state.phase).toBe('idle')
    expect(pill.toggleAdvanced().advancedExpanded).toBe(true)
  })

  it('#12 and #14 track daily API spend, format tool elapsed time, and guard Tab-to-terminal hop', () => {
    const tracker = new DailySpendTracker('2026-12-11')
    const summary = tracker.record({
      inputTokens: 500_000,
      outputTokens: 100_000,
      usdPerMillionInput: 3,
      usdPerMillionOutput: 15,
    })
    expect(summary.label).toBe('~$3.00 today')

    expect(formatLiveToolElapsed(1000, 3500)).toBe('2.5s')
    expect(formatLiveToolElapsed(0, 65_000)).toBe('1m 05s')

    expect(
      shouldHopComposerTabToTerminal({
        key: 'Tab',
        autocompleteOpen: false,
        terminalOpen: true,
        draftText: '',
      }),
    ).toBe(true)
    expect(
      shouldHopComposerTabToTerminal({
        key: 'Tab',
        autocompleteOpen: false,
        terminalOpen: true,
        draftText: 'typing',
      }),
    ).toBe(false)
  })

  it('#24 deduplicates and cools down speculative transport pre-warm', async () => {
    const coordinator = new SpeculativePrewarmCoordinator()
    let calls = 0
    const policy = {
      enabled: true,
      cooldownMs: 5_000,
      triggerOnFocus: true,
      triggerOnDraftChange: false,
    }
    const first = await coordinator.maybePrewarm({
      policy,
      nowMs: 10_000,
      hasDraftText: false,
      composerFocused: true,
      warm: async () => {
        calls++
      },
    })
    const second = await coordinator.maybePrewarm({
      policy,
      nowMs: 12_000,
      hasDraftText: false,
      composerFocused: true,
      warm: async () => {
        calls++
      },
    })
    const third = await coordinator.maybePrewarm({
      policy,
      nowMs: 16_000,
      hasDraftText: false,
      composerFocused: true,
      warm: async () => {
        calls++
      },
    })
    expect([first, second, third]).toEqual([true, false, true])
    expect(calls).toBe(2)
  })
})
