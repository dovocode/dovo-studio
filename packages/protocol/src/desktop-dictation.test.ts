import { describe, expect, it } from 'vite-plus/test'
import {
  defaultDictationModelId,
  defaultDictationPreferencePatch,
  defaultTinyAsrLanguages,
  dictationDownloadProgress,
  dictationLanguages,
  dictationModelsForRuntime,
  legacyDefaultDictationModelId,
  missingTinyAsrLanguagePacks,
  resolveDefaultDictationTarget,
  resolveRuntimeDictationModel,
  resolveTinyAsrLanguagePack,
  resolveTinyAsrLanguagePacks,
  tinyAsrDownloadSizeLabel,
  tinyAsrStarterPack,
  toggleTinyAsrLanguagePack,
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

describe('TinyASR default model and runtime capability gating', () => {
  it('defaults to bundled TinyASR and falls back to Cohere 2.0 on older runtimes without tinyAsrSupported', () => {
    expect(defaultDictationModelId).toBe('tinyasr')
    expect(resolveRuntimeDictationModel('tinyasr', { tinyAsrSupported: true }).id).toBe('tinyasr')
    expect(resolveRuntimeDictationModel(undefined, { tinyAsrSupported: true }).id).toBe('tinyasr')
    expect(resolveRuntimeDictationModel('tinyasr', { tinyAsrSupported: false }).id).toBe(
      legacyDefaultDictationModelId,
    )
    expect(resolveRuntimeDictationModel(undefined, { tinyAsrSupported: false }).id).toBe(
      legacyDefaultDictationModelId,
    )
    expect(resolveRuntimeDictationModel('nemotron-unified', { tinyAsrSupported: false }).id).toBe(
      'nemotron-unified',
    )
    expect(dictationModelsForRuntime({ tinyAsrSupported: true }).map((m) => m.id)).toContain(
      'tinyasr',
    )
    expect(dictationModelsForRuntime({ tinyAsrSupported: false }).map((m) => m.id)).not.toContain(
      'tinyasr',
    )
  })

  it('maps every supported dictation language to a pinned TinyASR language pack', () => {
    expect(resolveTinyAsrLanguagePack('auto').id).toBe(tinyAsrStarterPack.id)
    expect(resolveTinyAsrLanguagePack('en-US').id).toBe('en-es-it-pt')
    expect(resolveTinyAsrLanguagePack('nl-NL').id).toBe('nl-sv-no-da-is-af')
    expect(resolveTinyAsrLanguagePack('nb-NO').id).toBe('nl-sv-no-da-is-af')
    expect(resolveTinyAsrLanguagePack('de-DE').id).toBe('fr-de')
    expect(resolveTinyAsrLanguagePack('ja-JP').id).toBe('ja')
    for (const [code] of dictationLanguages) {
      if (code === 'auto') continue
      const base = code.split('-')[0]!.toLowerCase()
      const pack = resolveTinyAsrLanguagePack(code)
      expect(pack.languages).toContain(base)
    }
  })

  it('defaults TinyASR selected languages to English, Spanish, Dutch, and Greek and supports reversible pack toggles', () => {
    expect(defaultTinyAsrLanguages).toEqual(['en-US', 'es-ES', 'nl-NL', 'el-GR'])
    expect(resolveTinyAsrLanguagePacks(defaultTinyAsrLanguages).map((pack) => pack.id)).toEqual([
      'en-es-it-pt',
      'nl-sv-no-da-is-af',
      'el',
    ])
    expect(
      missingTinyAsrLanguagePacks(defaultTinyAsrLanguages, ['en-es-it-pt']).map((pack) => pack.id),
    ).toEqual(['nl-sv-no-da-is-af', 'el'])
    expect(
      missingTinyAsrLanguagePacks(
        defaultTinyAsrLanguages,
        ['en-es-it-pt', 'nl-sv-no-da-is-af', 'el'],
        'de-DE',
      ).map((pack) => pack.id),
    ).toEqual(['fr-de'])
    const withoutGreek = toggleTinyAsrLanguagePack(defaultTinyAsrLanguages, 'el')
    expect(withoutGreek).toEqual(['en-US', 'es-ES', 'nl-NL'])
    expect(toggleTinyAsrLanguagePack(withoutGreek, 'el')).toEqual([
      'en-US',
      'es-ES',
      'nl-NL',
      'el-GR',
    ])
    // Bundled pack stays included.
    expect(toggleTinyAsrLanguagePack(defaultTinyAsrLanguages, 'en-es-it-pt')).toEqual(
      defaultTinyAsrLanguages,
    )
    expect(tinyAsrDownloadSizeLabel(38_278_216 + 35_845_004)).toBe('74 MB')
    expect(dictationDownloadProgress(37_000_000, 'tinyasr', 74_000_000)).toBe(50)
  })
})
