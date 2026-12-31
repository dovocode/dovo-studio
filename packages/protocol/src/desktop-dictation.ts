import { Schema } from 'effect'
import { decodeResult, maxValue } from './shared/schema.js'

export const dictationModelIdSchema = Schema.Literals([
  'tinyasr',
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
  readonly bundled?: boolean
  readonly license: string
  readonly filename: string
  readonly bytes: number
  readonly sha256: string
  readonly url: string
}

export interface TinyAsrAssetSpec {
  readonly id: string
  readonly filename: string
  readonly bytes: number
  readonly sha256: string
  readonly url: string
}

export interface TinyAsrLanguagePackSpec extends TinyAsrAssetSpec {
  readonly label: string
  readonly primaryLanguage: DictationLanguage
  readonly bundled?: boolean
  readonly languages: readonly string[]
}

export const tinyAsrModelRevision = '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239'
const tinyAsrBaseUrl = `https://huggingface.co/TelegramMessenger/TinyASR/resolve/${tinyAsrModelRevision}/models`

export const tinyAsrBaseAssets: readonly TinyAsrAssetSpec[] = [
  {
    id: 'silero-vad',
    filename: 'silero_vad.onnx',
    bytes: 1936861,
    sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
    url: `${tinyAsrBaseUrl}/silero_vad.onnx.gz`,
  },
  {
    id: 'tinylid',
    filename: 'tinylid.bin',
    bytes: 3877996,
    sha256: '40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876',
    url: `${tinyAsrBaseUrl}/tinylid.bin.gz`,
  },
  {
    id: 'tinypar',
    filename: 'tinypar.tpar',
    bytes: 714826,
    sha256: 'cc84c450dd4e4fd84932e09f1e4154cced22ce2026a2e949d26ceeca072a4d50',
    url: `${tinyAsrBaseUrl}/tinypar.tpar.gz`,
  },
]

export const tinyAsrLanguagePacks: readonly TinyAsrLanguagePackSpec[] = [
  {
    id: 'en-es-it-pt',
    label: 'English, Spanish, Italian, Portuguese',
    primaryLanguage: 'en-US',
    bundled: true,
    filename: 'en-es-it-pt.tzf',
    languages: ['en', 'es', 'it', 'pt'],
    bytes: 32201841,
    sha256: '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20',
    url: `${tinyAsrBaseUrl}/en-es-it-pt.tzf.gz`,
  },
  {
    id: 'nl-sv-no-da-is-af',
    label: 'Dutch, Swedish, Norwegian, Danish',
    primaryLanguage: 'nl-NL',
    filename: 'nl-sv-no-da-is-af.tzf',
    languages: ['nl', 'sv', 'no', 'nb', 'da', 'is', 'af'],
    bytes: 38278216,
    sha256: 'f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234',
    url: `${tinyAsrBaseUrl}/nl-sv-no-da-is-af.tzf.gz`,
  },
  {
    id: 'el',
    label: 'Greek',
    primaryLanguage: 'el-GR',
    filename: 'el.tzf',
    languages: ['el'],
    bytes: 35845004,
    sha256: 'd3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361',
    url: `${tinyAsrBaseUrl}/el.tzf.gz`,
  },
  {
    id: 'fr-de',
    label: 'French, German',
    primaryLanguage: 'fr-FR',
    filename: 'fr-de.tzf',
    languages: ['fr', 'de'],
    bytes: 32274593,
    sha256: 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226',
    url: `${tinyAsrBaseUrl}/fr-de.tzf.gz`,
  },
  {
    id: 'en-ru-uk',
    label: 'Russian, Ukrainian',
    primaryLanguage: 'ru-RU',
    filename: 'en-ru-uk.tzf',
    languages: ['ru', 'uk'],
    bytes: 33400935,
    sha256: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53',
    url: `${tinyAsrBaseUrl}/en-ru-uk.tzf.gz`,
  },
  {
    id: 'pl-cs-sk',
    label: 'Polish, Czech, Slovak',
    primaryLanguage: 'pl-PL',
    filename: 'pl-cs-sk.tzf',
    languages: ['pl', 'cs', 'sk'],
    bytes: 31813763,
    sha256: '66ecf9a7b787e9dc77e8b1eb56357e38f309101ea8c531825b34961f8da891fd',
    url: `${tinyAsrBaseUrl}/pl-cs-sk.tzf.gz`,
  },
  {
    id: 'zh',
    label: 'Chinese (Mandarin)',
    primaryLanguage: 'zh-CN',
    filename: 'zh.tzf',
    languages: ['zh'],
    bytes: 37248428,
    sha256: '533cd1ccf30fc6f4e0308dfa81f80f0323bacc51a927c1850a24e7a8e176bb59',
    url: `${tinyAsrBaseUrl}/zh.tzf.gz`,
  },
  {
    id: 'ja',
    label: 'Japanese',
    primaryLanguage: 'ja-JP',
    filename: 'ja.tzf',
    languages: ['ja'],
    bytes: 38764152,
    sha256: 'a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7',
    url: `${tinyAsrBaseUrl}/ja.tzf.gz`,
  },
  {
    id: 'ko',
    label: 'Korean',
    primaryLanguage: 'ko-KR',
    filename: 'ko.tzf',
    languages: ['ko'],
    bytes: 37771646,
    sha256: '90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0',
    url: `${tinyAsrBaseUrl}/ko.tzf.gz`,
  },
  {
    id: 'ar',
    label: 'Arabic',
    primaryLanguage: 'ar-AR',
    filename: 'ar.tzf',
    languages: ['ar'],
    bytes: 31288180,
    sha256: 'ab77dcb6a17fd2b4b0d0ecf1534f6b1147ab28dbabcd6e5a4c4340bdd5eeb4e3',
    url: `${tinyAsrBaseUrl}/ar.tzf.gz`,
  },
  {
    id: 'tr-az',
    label: 'Turkish, Azerbaijani',
    primaryLanguage: 'tr-TR',
    filename: 'tr-az.tzf',
    languages: ['tr', 'az'],
    bytes: 31313496,
    sha256: '8c24de3262e4615cb0734a32be7ebf9e48eaddf60d9a9bfd4f95d16bb0691a78',
    url: `${tinyAsrBaseUrl}/tr-az.tzf.gz`,
  },
  {
    id: 'hi-mr-ur',
    label: 'Hindi, Marathi, Urdu',
    primaryLanguage: 'hi-IN',
    filename: 'hi-mr-ur.tzf',
    languages: ['hi', 'mr', 'ur'],
    bytes: 31845582,
    sha256: 'e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed',
    url: `${tinyAsrBaseUrl}/hi-mr-ur.tzf.gz`,
  },
  {
    id: 'hu-fi-et',
    label: 'Hungarian, Finnish, Estonian',
    primaryLanguage: 'hu-HU',
    filename: 'hu-fi-et.tzf',
    languages: ['hu', 'fi', 'et'],
    bytes: 37774766,
    sha256: '1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353',
    url: `${tinyAsrBaseUrl}/hu-fi-et.tzf.gz`,
  },
  {
    id: 'bg-sr-hr-bs-sl-mk',
    label: 'Bulgarian, Croatian, Serbian, Slovenian',
    primaryLanguage: 'bg-BG',
    filename: 'bg-sr-hr-bs-sl-mk.tzf',
    languages: ['bg', 'sr', 'hr', 'bs', 'sl', 'mk'],
    bytes: 36792910,
    sha256: '5a0818f88129b4ca15a6e5684901329a056661d9b8b8025d69ac8bb242d9d189',
    url: `${tinyAsrBaseUrl}/bg-sr-hr-bs-sl-mk.tzf.gz`,
  },
  {
    id: 'ro-sq',
    label: 'Romanian, Albanian',
    primaryLanguage: 'ro-RO',
    filename: 'ro-sq.tzf',
    languages: ['ro', 'sq'],
    bytes: 36809390,
    sha256: '3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91',
    url: `${tinyAsrBaseUrl}/ro-sq.tzf.gz`,
  },
  {
    id: 'vi',
    label: 'Vietnamese',
    primaryLanguage: 'vi-VN',
    filename: 'vi.tzf',
    languages: ['vi'],
    bytes: 36794068,
    sha256: '57435cb0ccc03aabd571b15fe550dcb5474f7abc75d4e7f541aaa7d5cf6d25fe',
    url: `${tinyAsrBaseUrl}/vi.tzf.gz`,
  },
]

export const tinyAsrStarterPack = tinyAsrLanguagePacks[0]!
export const tinyAsrStarterBytes =
  tinyAsrBaseAssets.reduce((sum, asset) => sum + asset.bytes, 0) + tinyAsrStarterPack.bytes

export const defaultTinyAsrLanguages: readonly DictationLanguage[] = [
  'en-US',
  'es-ES',
  'nl-NL',
  'el-GR',
]

export function resolveTinyAsrLanguagePack(language?: string): TinyAsrLanguagePackSpec {
  const normalized = language?.trim().toLowerCase()
  if (!normalized || normalized === 'auto') return tinyAsrStarterPack
  const base = normalized.split(/[-_]/)[0] ?? ''
  return tinyAsrLanguagePacks.find((pack) => pack.languages.includes(base)) ?? tinyAsrStarterPack
}

export function resolveTinyAsrLanguagePacks(
  languages?: readonly string[],
): readonly TinyAsrLanguagePackSpec[] {
  const selectedIds = new Set<string>([tinyAsrStarterPack.id])
  for (const language of languages ?? []) {
    const normalized = language.trim().toLowerCase()
    if (!normalized || normalized === 'auto') continue
    selectedIds.add(resolveTinyAsrLanguagePack(normalized).id)
  }
  return tinyAsrLanguagePacks.filter((pack) => selectedIds.has(pack.id))
}

export function toggleTinyAsrLanguagePack(
  selectedLanguages: readonly DictationLanguage[],
  packId: string,
): DictationLanguage[] {
  const pack = tinyAsrLanguagePacks.find((entry) => entry.id === packId)
  if (!pack || pack.bundled) return [...selectedLanguages]
  const active = selectedLanguages.some(
    (code) => code !== 'auto' && resolveTinyAsrLanguagePack(code).id === pack.id,
  )
  if (active) {
    return selectedLanguages.filter(
      (code) => code === 'auto' || resolveTinyAsrLanguagePack(code).id !== pack.id,
    )
  }
  return [...selectedLanguages, pack.primaryLanguage]
}

export function missingTinyAsrLanguagePacks(
  selectedLanguages: readonly string[],
  installedPackIds?: readonly string[],
  activeDictationLanguage?: string,
): readonly TinyAsrLanguagePackSpec[] {
  const requested = resolveTinyAsrLanguagePacks([
    ...selectedLanguages,
    ...(activeDictationLanguage ? [activeDictationLanguage] : []),
  ])
  if (!installedPackIds) return requested.filter((pack) => !pack.bundled)
  const installed = new Set(installedPackIds)
  return requested.filter((pack) => !installed.has(pack.id))
}

export function tinyAsrDownloadSizeLabel(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1_000_000))} MB`
}

export const defaultDictationModelId: DictationModelId = 'tinyasr'
export const legacyDefaultDictationModelId: DictationModelId = 'cohere-2.0'

/**
 * Curated local speech-to-text catalog: bundled Telegram TinyASR as the zero-setup default plus
 * optional GGUF models (Q8_0 quantizations from handy-computer, pinned by exact HuggingFace
 * revision, byte size, and SHA-256).
 */
export const dictationModels: Record<DictationModelId, DictationModelSpec> = {
  tinyasr: {
    id: 'tinyasr',
    name: 'TinyASR (Telegram)',
    shortLabel: 'TinyASR (Telegram · Live preview · Bundled)',
    summary:
      'Bundled local streaming speech-to-text by Telegram with live preview, second-pass refinement, and automatic language detection. English, Spanish, Italian, and Portuguese work offline out of the box; Dutch, Greek, and other selected language packs (~31 to 38 MB) download from Speech settings for offline and automatic detection.',
    sizeLabel: 'Bundled',
    streaming: true,
    bundled: true,
    license: 'Apache-2.0',
    filename: tinyAsrStarterPack.filename,
    bytes: tinyAsrStarterBytes,
    sha256: tinyAsrStarterPack.sha256,
    url: tinyAsrStarterPack.url,
  },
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
  dictationModels.tinyasr,
  dictationModels['cohere-2.0'],
  dictationModels['cohere-2.0-nano'],
  dictationModels['nemotron-unified'],
  dictationModels['whisper-v3-turbo'],
]

export function dictationModelsForRuntime(capabilities?: {
  readonly tinyAsrSupported?: boolean
}): readonly DictationModelSpec[] {
  return capabilities?.tinyAsrSupported === false
    ? dictationModelList.filter((entry) => entry.id !== 'tinyasr')
    : dictationModelList
}

export function resolveDictationModel(modelId?: DictationModelId): DictationModelSpec {
  return modelId && modelId in dictationModels
    ? dictationModels[modelId]
    : dictationModels[defaultDictationModelId]
}

export function resolveRuntimeDictationModel(
  modelId?: DictationModelId,
  capabilities?: { readonly tinyAsrSupported?: boolean },
): DictationModelSpec {
  const resolved = resolveDictationModel(modelId)
  if (resolved.id === 'tinyasr' && capabilities?.tinyAsrSupported === false) {
    return dictationModels[legacyDefaultDictationModelId]
  }
  return resolved
}

/** Default local dictation model. */
export const dictationModel = dictationModels[defaultDictationModelId]

export function dictationDownloadProgress(
  downloaded: number,
  modelId?: DictationModelId,
  totalBytes?: number,
) {
  const target = resolveDictationModel(modelId)
  const denominator = totalBytes && totalBytes > 0 ? totalBytes : target.bytes
  return Math.max(0, Math.min(99, Math.floor((downloaded / denominator) * 100)))
}

export interface DictationRuntimeCandidate {
  readonly runtimeId: string
  readonly profileId: string
  readonly name: string
  readonly connected: boolean
  readonly runtimeDictationSupported: boolean
  readonly dictationModelSelectionSupported: boolean
  readonly crossRuntimeDictationSupported: boolean
  readonly tinyAsrSupported?: boolean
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
export const tinyAsrLanguagesSchema = maxValue(Schema.Array(dictationLanguageSchema), 40)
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
  downloadTotalBytes: Schema.optional(Schema.Number),
  modelId: Schema.optional(dictationModelIdSchema),
  installedModels: Schema.optional(Schema.Array(dictationModelIdSchema)),
  installedTinyAsrPacks: Schema.optional(Schema.Array(Schema.String)),
  downloadingModelId: Schema.optional(dictationModelIdSchema),
  appleSpeech: Schema.optional(Schema.Literal(true)),
})
export type DictationStatus = typeof dictationStatusSchema.Type
export type DesktopDictationBridge = {
  status: (modelId?: DictationModelId) => Promise<DictationStatus>
  install: (
    id: string,
    modelId?: DictationModelId,
    languages?: readonly DictationLanguage[],
  ) => Promise<void>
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
      install: (
        id: string,
        requestedModelId?: DictationModelId,
        languages?: readonly DictationLanguage[],
      ) => bridge.install(id, requestedModelId ?? modelId, languages),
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
