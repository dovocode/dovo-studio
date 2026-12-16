import { describe, expect, it } from 'vite-plus/test'
import {
  defaultDictationPreferencePatch,
  resolveDefaultDictationTarget,
  type DictationRuntimeCandidate,
} from './desktop-dictation'

const macStudio: DictationRuntimeCandidate = {
  runtimeId: 'rt-mac-studio',
  profileId: 'prof-mac-studio',
  name: 'Mac Studio',
  connected: true,
  runtimeDictationSupported: true,
  dictationModelSelectionSupported: true,
  crossRuntimeDictationSupported: true,
}

const olderMac: DictationRuntimeCandidate = {
  runtimeId: 'rt-older-mac',
  profileId: 'prof-older-mac',
  name: 'Older Mac',
  connected: true,
  runtimeDictationSupported: true,
  dictationModelSelectionSupported: false,
  crossRuntimeDictationSupported: false,
}

const offlineBox: DictationRuntimeCandidate = {
  runtimeId: 'rt-offline',
  profileId: 'prof-offline',
  name: 'Offline Box',
  connected: false,
  runtimeDictationSupported: true,
  dictationModelSelectionSupported: true,
  crossRuntimeDictationSupported: true,
}

describe('resolveDefaultDictationTarget', () => {
  it('defaults to the current device when no runtime is selected', () => {
    expect(
      resolveDefaultDictationTarget({
        defaultDictationRuntimeId: null,
        runtimeDictationIds: [],
        threadRuntimeId: 'rt-mac-studio',
        candidates: [macStudio],
      }),
    ).toEqual({ mode: 'device' })
  })

  it('routes threads on another computer to the default dictation computer when cross-runtime is supported', () => {
    expect(
      resolveDefaultDictationTarget({
        defaultDictationRuntimeId: 'rt-mac-studio',
        runtimeDictationIds: [],
        threadRuntimeId: 'rt-linux-vps',
        candidates: [macStudio],
      }),
    ).toEqual({
      mode: 'runtime',
      targetRuntimeId: 'rt-mac-studio',
      target: macStudio,
      sameComputer: false,
      canTranscribe: true,
    })
  })

  it('allows older runtimes on the same computer and flags update-required for other computers', () => {
    expect(
      resolveDefaultDictationTarget({
        defaultDictationRuntimeId: 'rt-older-mac',
        runtimeDictationIds: [],
        threadRuntimeId: 'rt-older-mac',
        candidates: [olderMac],
      }),
    ).toEqual({
      mode: 'runtime',
      targetRuntimeId: 'rt-older-mac',
      target: olderMac,
      sameComputer: true,
      canTranscribe: true,
    })

    expect(
      resolveDefaultDictationTarget({
        defaultDictationRuntimeId: 'rt-older-mac',
        runtimeDictationIds: [],
        threadRuntimeId: 'rt-linux-vps',
        candidates: [olderMac],
      }),
    ).toEqual({
      mode: 'runtime',
      targetRuntimeId: 'rt-older-mac',
      target: olderMac,
      sameComputer: false,
      canTranscribe: false,
      reason: 'update-required',
    })
  })

  it('reports offline and unpaired default dictation computers cleanly', () => {
    expect(
      resolveDefaultDictationTarget({
        defaultDictationRuntimeId: 'rt-offline',
        runtimeDictationIds: [],
        threadRuntimeId: 'rt-mac-studio',
        candidates: [macStudio, offlineBox],
      }),
    ).toMatchObject({
      mode: 'runtime',
      targetRuntimeId: 'rt-offline',
      canTranscribe: false,
      reason: 'offline',
    })

    expect(
      resolveDefaultDictationTarget({
        defaultDictationRuntimeId: 'rt-removed',
        runtimeDictationIds: [],
        threadRuntimeId: 'rt-mac-studio',
        candidates: [macStudio],
      }),
    ).toMatchObject({
      mode: 'runtime',
      targetRuntimeId: 'rt-removed',
      target: null,
      canTranscribe: false,
      reason: 'unpaired',
    })
  })

  it('preserves legacy per-computer runtimeDictationIds opt-in when defaultDictationRuntimeId is null', () => {
    expect(
      resolveDefaultDictationTarget({
        defaultDictationRuntimeId: null,
        runtimeDictationIds: ['rt-older-mac'],
        threadRuntimeId: 'rt-older-mac',
        candidates: [olderMac],
      }),
    ).toEqual({
      mode: 'runtime',
      targetRuntimeId: 'rt-older-mac',
      target: olderMac,
      sameComputer: true,
      canTranscribe: true,
    })
  })

  it('makes switching default dictation device atomic and reversible', () => {
    expect(defaultDictationPreferencePatch('rt-mac-studio')).toEqual({
      defaultDictationRuntimeId: 'rt-mac-studio',
      runtimeDictationIds: ['rt-mac-studio'],
    })
    expect(defaultDictationPreferencePatch(null)).toEqual({
      defaultDictationRuntimeId: null,
      runtimeDictationIds: [],
    })
  })
})
