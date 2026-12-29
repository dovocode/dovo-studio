import { describe, expect, it } from 'vite-plus/test'
import { TransportGenerationTracker } from './transport-generation'

describe('Retire stale phone connections after a network switch (#73)', () => {
  it('switches Wi-Fi -> cellular -> Wi-Fi while streaming, rejects late old callbacks, keeps same pairing, and avoids duplicate sends', () => {
    const tracker = new TransportGenerationTracker()
    const profileId = 'mac-work'

    // Start streaming reply on Wi-Fi (generation 1)
    const wifiGen1 = tracker.begin(profileId, 'http://192.168.1.10:3000|tok-1', 'pairing-1')
    expect(tracker.claimSend(profileId, 'msg-1')).toBe(true)
    expect(
      tracker.acceptCallback(profileId, wifiGen1, {
        runtimeInstanceId: 'inst-1',
        revision: 10,
      }),
    ).toBe(true)

    // Switch Wi-Fi -> cellular: transport failed, retire old generation while keeping pairing
    const cellular = tracker.retireOnNetworkSwitch(profileId, {
      transportFailed: true,
      connectionKey: 'http://100.80.1.2:3000|tok-1',
    })
    expect(cellular.retired).toBe(true)
    expect(cellular.pairingId).toBe('pairing-1')
    const cellGen2 = cellular.generation

    // Duplicate send attempt during handover is blocked
    expect(tracker.claimSend(profileId, 'msg-1')).toBe(false)

    // Switch back cellular -> Wi-Fi (generation 3)
    const wifiBack = tracker.retireOnNetworkSwitch(profileId, {
      transportFailed: true,
      connectionKey: 'http://192.168.1.10:3000|tok-1',
    })
    expect(wifiBack.retired).toBe(true)
    expect(wifiBack.pairingId).toBe('pairing-1')
    const wifiGen3 = wifiBack.generation

    // Healthy network notice with no failed transport does not retire active generation
    const noOp = tracker.retireOnNetworkSwitch(profileId, { transportFailed: false })
    expect(noOp.retired).toBe(false)
    expect(noOp.generation).toBe(wifiGen3)

    // Current Wi-Fi generation 3 delivers streamed reply revision 12
    expect(
      tracker.acceptCallback(profileId, wifiGen3, {
        runtimeInstanceId: 'inst-1',
        revision: 12,
      }),
    ).toBe(true)

    // Late callbacks from Wi-Fi gen 1 and cellular gen 2 arrive LAST and are strictly rejected
    expect(
      tracker.acceptCallback(profileId, wifiGen1, {
        runtimeInstanceId: 'inst-1',
        revision: 11,
      }),
    ).toBe(false)
    expect(
      tracker.acceptCallback(profileId, cellGen2, {
        runtimeInstanceId: 'inst-1',
        revision: 13,
      }),
    ).toBe(false)
    // Stale error callback from gen 1 is also rejected
    expect(tracker.acceptCallback(profileId, wifiGen1)).toBe(false)

    // Pairing stayed identical throughout
    expect(tracker.pairingIdFor(profileId)).toBe('pairing-1')
  })
})
