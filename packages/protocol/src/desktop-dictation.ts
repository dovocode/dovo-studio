import { Schema } from 'effect'
import { decodeResult } from './shared/schema.js'

export const dictationModelIdSchema = Schema.Literals([
  'cohere-2.0',
  'cohere-2.0-nano',
  'nemotron-unified',
  'whisper-v3-turbo',
])
export type DictationModelId = typeof dictationModelIdSchema.Type

export interface DictationModelSpec {
  readonly id: DictationModelId
  readonly name: string
  readonly shortLabel: string
  readonly summary: string
  readonly sizeLabel: string
  readonly streaming: boolean
  readonly license: string
  readonly filename: string
  readonly bytes: number
  readonly sha256: string
  readonly url: string
}

export const defaultDictationModelId: DictationModelId = 'cohere-2.0'

/**
 * Curated local GGUF speech-to-text catalog (Q8_0 quantizations from handy-computer, pinned by
 * exact HuggingFace revision, byte size, and SHA-256).
 */
export const dictationModels: Record<DictationModelId, DictationModelSpec> = {
  'cohere-2.0': {
    id: 'cohere-2.0',
    name: 'Cohere Transcribe 2.0',
    shortLabel: 'Cohere Transcribe 2.0 (Best accuracy · 2.35 GB)',
    summary:
      'Best accuracy (1.37% LibriSpeech, 3.27% EN, 4.48% NL), clean disfluency removal, 14 languages. Transcribes when you stop recording.',
    sizeLabel: '2.35 GB',
    streaming: false,
    license: 'Apache-2.0',
    filename: 'cohere-transcribe-2.0-Q8_0.gguf',
    bytes: 2352361856,
    sha256: '5541edf296d1c2eac72aa299d653ad750dc1161c8986e1a3df560c3f1507d9ca',
    url: 'https://huggingface.co/handy-computer/cohere-transcribe-2.0-gguf/resolve/c5ee570b152bafdede71a08da15a10526d889209/cohere-transcribe-2.0-Q8_0.gguf',
  },
  'cohere-2.0-nano': {
    id: 'cohere-2.0-nano',
    name: 'Cohere Transcribe 2.0 Nano',
    shortLabel: 'Cohere Transcribe 2.0 Nano (Fast · 528 MB)',
    summary:
      'Fast and compact (1.59% LibriSpeech, 4.05% EN, 5.38% NL), clean disfluency removal, 14 languages. Great on CPU-only laptops.',
    sizeLabel: '528 MB',
    streaming: false,
    license: 'Apache-2.0',
    filename: 'cohere-transcribe-2.0-nano-Q8_0.gguf',
    bytes: 527797280,
    sha256: '2afb16bce03e75f2c25aefc3dbc0eaba8734a98a6ddb3bba50147d6b6fcbcd89',
    url: 'https://huggingface.co/handy-computer/cohere-transcribe-2.0-nano-gguf/resolve/e964315c3683c5c767418452ccce0819f455ac11/cohere-transcribe-2.0-nano-Q8_0.gguf',
  },
  'nemotron-unified': {
    id: 'nemotron-unified',
    name: 'Nemotron Labs Unified ASR 0.6B',
    shortLabel: 'Nemotron Unified 0.6B (Live preview · 740 MB)',
    summary:
      'Live word-by-word preview while speaking (1.69% LibriSpeech, 4.74% EN, 7.75% NL) across 25 European languages.',
    sizeLabel: '740 MB',
    streaming: true,
    license: 'OpenMDW-1.1',
    filename: 'nemotron-labs-unified-asr-0.6b-Q8_0.gguf',
    bytes: 740361088,
    sha256: '53af479a0b724cf53a4c60931bac1808f5cee6d3c0fe52bbd29a310ad8fd662c',
    url: 'https://huggingface.co/handy-computer/nemotron-labs-unified-asr-0.6b-gguf/resolve/b4e9896606dea32ab54d35ad8751e54864fb1af2/nemotron-labs-unified-asr-0.6b-Q8_0.gguf',
  },
  'whisper-v3-turbo': {
    id: 'whisper-v3-turbo',
    name: 'Whisper Large v3 Turbo',
    shortLabel: 'Whisper Large v3 Turbo (99 languages · 886 MB)',
    summary:
      'Broad 99-language coverage (2.01% LibriSpeech, 4.38% EN, 5.98% NL). Transcribes when you stop recording.',
    sizeLabel: '886 MB',
    streaming: false,
    license: 'MIT',
    filename: 'whisper-large-v3-turbo-Q8_0.gguf',
    bytes: 886381728,
    sha256: '257aa7ec9121c22c167d5e2c49e3e76b4ba0e6e27ebc13074eba0a80f8190220',
    url: 'https://huggingface.co/handy-computer/whisper-large-v3-turbo-gguf/resolve/18ada752005f5fddef499256f9a458d0b37a203a/whisper-large-v3-turbo-Q8_0.gguf',
  },
}

export const dictationModelList: readonly DictationModelSpec[] = [
  dictationModels['cohere-2.0'],
  dictationModels['cohere-2.0-nano'],
  dictationModels['nemotron-unified'],
  dictationModels['whisper-v3-turbo'],
]

export function resolveDictationModel(modelId?: DictationModelId): DictationModelSpec {
  return modelId && modelId in dictationModels
    ? dictationModels[modelId]
    : dictationModels[defaultDictationModelId]
}

/** Default high-accuracy SOTA dictation model. */
export const dictationModel = dictationModels[defaultDictationModelId]

export function dictationDownloadProgress(downloaded: number, modelId?: DictationModelId) {
  const target = resolveDictationModel(modelId)
  return Math.max(0, Math.min(99, Math.floor((downloaded / target.bytes) * 100)))
}

export interface DictationRuntimeCandidate {
  readonly runtimeId: string
  readonly profileId: string
  readonly name: string
  readonly connected: boolean
  readonly runtimeDictationSupported: boolean
  readonly dictationModelSelectionSupported: boolean
  readonly crossRuntimeDictationSupported: boolean
}

export type DictationTargetResolution =
  | { readonly mode: 'device' }
  | {
      readonly mode: 'runtime'
      readonly targetRuntimeId: string
      readonly target: DictationRuntimeCandidate | null
      readonly sameComputer: boolean
      readonly canTranscribe: boolean
      readonly reason?: 'unpaired' | 'offline' | 'unsupported' | 'update-required'
    }

export function resolveDefaultDictationTarget({
  defaultDictationRuntimeId,
  runtimeDictationIds,
  threadRuntimeId,
  candidates,
}: {
  readonly defaultDictationRuntimeId?: string | null
  readonly runtimeDictationIds?: readonly string[]
  readonly threadRuntimeId?: string
  readonly candidates: readonly DictationRuntimeCandidate[]
}): DictationTargetResolution {
  const chosenId = defaultDictationRuntimeId?.trim() || null
  const legacyId =
    !chosenId && threadRuntimeId && runtimeDictationIds?.includes(threadRuntimeId)
      ? threadRuntimeId
      : null
  const targetRuntimeId = chosenId ?? legacyId
  if (!targetRuntimeId) return { mode: 'device' }
  const target =
    candidates.find(
      (entry) => entry.runtimeId === targetRuntimeId || entry.profileId === targetRuntimeId,
    ) ?? null
  const sameComputer =
    !!threadRuntimeId &&
    (targetRuntimeId === threadRuntimeId ||
      target?.runtimeId === threadRuntimeId ||
      target?.profileId === threadRuntimeId)
  if (!target) {
    return {
      mode: 'runtime',
      targetRuntimeId,
      target: null,
      sameComputer,
      canTranscribe: false,
      reason: 'unpaired',
    }
  }
  if (!target.connected) {
    return {
      mode: 'runtime',
      targetRuntimeId: target.runtimeId,
      target,
      sameComputer,
      canTranscribe: false,
      reason: 'offline',
    }
  }
  if (!target.runtimeDictationSupported) {
    return {
      mode: 'runtime',
      targetRuntimeId: target.runtimeId,
      target,
      sameComputer,
      canTranscribe: false,
      reason: 'unsupported',
    }
  }
  if (!sameComputer && !target.crossRuntimeDictationSupported) {
    return {
      mode: 'runtime',
      targetRuntimeId: target.runtimeId,
      target,
      sameComputer,
      canTranscribe: false,
      reason: 'update-required',
    }
  }
  return {
    mode: 'runtime',
    targetRuntimeId: target.runtimeId,
    target,
    sameComputer,
    canTranscribe: true,
  }
}

export function defaultDictationPreferencePatch(runtimeId: string | null) {
  const normalized = runtimeId?.trim() || null
  return normalized
    ? { defaultDictationRuntimeId: normalized, runtimeDictationIds: [normalized] }
    : { defaultDictationRuntimeId: null, runtimeDictationIds: [] as string[] }
}

export const dictationLanguages = [
  ['auto', 'Automatic'],
  ['nl-NL', 'Dutch'],
  ['en-US', 'English (US)'],
  ['en-GB', 'English (UK)'],
  ['ar-AR', 'Arabic'],
  ['bg-BG', 'Bulgarian'],
  ['zh-CN', 'Chinese (Mandarin)'],
  ['hr-HR', 'Croatian'],
  ['cs-CZ', 'Czech'],
  ['da-DK', 'Danish'],
  ['et-EE', 'Estonian'],
  ['fi-FI', 'Finnish'],
  ['fr-FR', 'French'],
  ['fr-CA', 'French (Canada)'],
  ['de-DE', 'German'],
  ['el-GR', 'Greek'],
  ['hi-IN', 'Hindi'],
  ['hu-HU', 'Hungarian'],
  ['it-IT', 'Italian'],
  ['ja-JP', 'Japanese'],
  ['ko-KR', 'Korean'],
  ['nb-NO', 'Norwegian Bokmål'],
  ['pl-PL', 'Polish'],
  ['pt-PT', 'Portuguese'],
  ['pt-BR', 'Portuguese (Brazil)'],
  ['ro-RO', 'Romanian'],
  ['ru-RU', 'Russian'],
  ['sk-SK', 'Slovak'],
  ['es-ES', 'Spanish'],
  ['es-US', 'Spanish (US)'],
  ['sv-SE', 'Swedish'],
  ['tr-TR', 'Turkish'],
  ['uk-UA', 'Ukrainian'],
  ['vi-VN', 'Vietnamese'],
] as const
export const dictationLanguageSchema = Schema.Literals(dictationLanguages.map(([code]) => code))
export type DictationLanguage = typeof dictationLanguageSchema.Type
export const dictationProviderSchema = Schema.Literals(['nemotron', 'apple'])
export type DictationProvider = typeof dictationProviderSchema.Type
export const botVoicePauseOptions = [1100, 1500, 2000, 3000, 5000] as const
export const botVoicePauseSchema = Schema.Literals(botVoicePauseOptions)
export type BotVoicePause = typeof botVoicePauseSchema.Type
export const dictationUpdateSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('text'), text: Schema.String }),
  Schema.Struct({ type: Schema.Literal('error'), message: Schema.String }),
])
export type DictationUpdate = typeof dictationUpdateSchema.Type
export const dictationStatusSchema = Schema.Struct({
  engine: Schema.Boolean,
  model: Schema.Boolean,
  downloading: Schema.Boolean,
  downloaded: Schema.Number,
  modelId: Schema.optional(dictationModelIdSchema),
  installedModels: Schema.optional(Schema.Array(dictationModelIdSchema)),
  downloadingModelId: Schema.optional(dictationModelIdSchema),
  appleSpeech: Schema.optional(Schema.Literal(true)),
})
export type DictationStatus = typeof dictationStatusSchema.Type
export type DesktopDictationBridge = {
  status: (modelId?: DictationModelId) => Promise<DictationStatus>
  install: (id: string, modelId?: DictationModelId) => Promise<void>
  start: (
    id: string,
    language: DictationLanguage,
    provider?: DictationProvider,
    modelId?: DictationModelId,
  ) => Promise<void>
  feed: (id: string, pcm: ArrayBuffer) => Promise<void>
  finish: (id: string) => Promise<string>
  subscribe: (id: string, listener: (update: DictationUpdate) => void) => () => void
  cancel: (id: string) => Promise<void>
}

const bridgeSchema = Schema.Struct({
  dovo: Schema.Struct({
    dictation: Schema.Unknown.pipe(
      Schema.refine(
        (value): value is DesktopDictationBridge =>
          typeof value === 'object' &&
          value !== null &&
          ['status', 'install', 'start', 'feed', 'finish', 'subscribe', 'cancel'].every(
            (key) => key in value && typeof Reflect.get(value, key) === 'function',
          ),
      ),
    ),
  }),
})
export function desktopDictationBridge(
  provider: DictationProvider = 'nemotron',
  modelId?: DictationModelId,
) {
  const result = decodeResult(bridgeSchema, globalThis)
  if (!result.success) return undefined
  const bridge = result.data.dovo.dictation
  if (provider === 'nemotron') {
    if (!modelId) return bridge
    return {
      ...bridge,
      status: (requestedModelId?: DictationModelId) => bridge.status(requestedModelId ?? modelId),
      install: (id: string, requestedModelId?: DictationModelId) =>
        bridge.install(id, requestedModelId ?? modelId),
      start: (
        id: string,
        language: DictationLanguage,
        requestedProvider?: DictationProvider,
        requestedModelId?: DictationModelId,
      ) => bridge.start(id, language, requestedProvider ?? 'nemotron', requestedModelId ?? modelId),
    }
  }
  return {
    ...bridge,
    status: async () => {
      const status = await bridge.status()
      return { ...status, engine: status.appleSpeech === true, model: status.appleSpeech === true }
    },
    start: (id: string, language: DictationLanguage) => bridge.start(id, language, 'apple'),
  }
}
