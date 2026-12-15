import { createHash } from 'node:crypto'
import { access, mkdir, open, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { LiveDesktopPackId, LiveDesktopPackStatus } from '@dovo/protocol'

export interface LiveDesktopPackFile {
  readonly filename: string
  readonly url: string
  readonly bytes: number
  readonly sha256?: string
}

export interface LiveDesktopPackSpec {
  readonly id: LiveDesktopPackId
  readonly name: string
  readonly license: string
  readonly languages: readonly string[]
  readonly files: readonly LiveDesktopPackFile[]
}

const PARAKEET_EU_LANGUAGES = [
  'bg',
  'hr',
  'cs',
  'da',
  'nl',
  'en',
  'et',
  'fi',
  'fr',
  'de',
  'el',
  'hu',
  'it',
  'lv',
  'lt',
  'mt',
  'pl',
  'pt',
  'ro',
  'sk',
  'sl',
  'es',
  'sv',
  'ru',
  'uk',
] as const

/**
 * Curated, 100% permissive-licensed (Apache-2.0 / MIT / CC-BY-4.0) opt-in local packs
 * for European multilingual Live Desktop mode. Every pack is reversible (install / disable / remove).
 */
export const LIVE_DESKTOP_PACKS: Readonly<Record<LiveDesktopPackId, LiveDesktopPackSpec>> = {
  'parakeet-eu-v3': {
    id: 'parakeet-eu-v3',
    name: 'NVIDIA Parakeet-TDT-0.6B-v3 (25 European Languages, INT8 ONNX)',
    license: 'CC-BY-4.0',
    languages: PARAKEET_EU_LANGUAGES,
    files: [
      {
        filename: 'encoder-model.int8.onnx',
        url: 'https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/encoder-model.int8.onnx',
        bytes: 652_206_548,
      },
      {
        filename: 'decoder_joint-model.int8.onnx',
        url: 'https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/decoder_joint-model.int8.onnx',
        bytes: 18_219_238,
      },
      {
        filename: 'vocab.txt',
        url: 'https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main/vocab.txt',
        bytes: 93_921,
      },
    ],
  },
  'potion-multilingual-int8': {
    id: 'potion-multilingual-int8',
    name: 'Model2Vec Potion Multilingual 128M (INT8 Static Embeddings)',
    license: 'MIT',
    languages: PARAKEET_EU_LANGUAGES,
    files: [
      {
        filename: 'model.safetensors',
        url: 'https://huggingface.co/minishlab/potion-multilingual-128M/resolve/main/model.safetensors',
        bytes: 512_000_000,
      },
      {
        filename: 'tokenizer.json',
        url: 'https://huggingface.co/minishlab/potion-multilingual-128M/resolve/main/tokenizer.json',
        bytes: 17_100_000,
      },
    ],
  },
  'rapidocr-latin': {
    id: 'rapidocr-latin',
    name: 'RapidOCR PP-OCRv4 / Latin European Mobile ONNX',
    license: 'Apache-2.0',
    languages: PARAKEET_EU_LANGUAGES,
    files: [
      {
        filename: 'ch_PP-OCRv4_det_infer.onnx',
        url: 'https://huggingface.co/SWHL/RapidOCR/resolve/main/ONNX/PP-OCRv4/det/ch_PP-OCRv4_det_infer.onnx',
        bytes: 4_748_169,
      },
      {
        filename: 'latin_PP-OCRv3_rec_infer.onnx',
        url: 'https://huggingface.co/SWHL/RapidOCR/resolve/main/ONNX/PP-OCRv3/rec/latin_PP-OCRv3_rec_infer.onnx',
        bytes: 10_600_000,
      },
    ],
  },
  'mai-ui-2b': {
    id: 'mai-ui-2b',
    name: 'MAI-UI-2B GUI Grounding Pack (Q4_K_M + mmproj-Q8, 640px fast mode)',
    license: 'Apache-2.0',
    languages: PARAKEET_EU_LANGUAGES,
    files: [
      {
        filename: 'MAI-UI-2B.Q4_K_M.gguf',
        url: 'https://huggingface.co/mradermacher/MAI-UI-2B-GGUF/resolve/main/MAI-UI-2B.Q4_K_M.gguf',
        bytes: 1_107_406_336,
      },
      {
        filename: 'MAI-UI-2B.mmproj-Q8_0.gguf',
        url: 'https://huggingface.co/mradermacher/MAI-UI-2B-GGUF/resolve/main/MAI-UI-2B.mmproj-Q8_0.gguf',
        bytes: 445_065_920,
      },
    ],
  },
  'qwen3-1.7b': {
    id: 'qwen3-1.7b',
    name: 'Qwen3-1.7B Zero-Shot Multilingual Reflex Router (Q4_K_M)',
    license: 'Apache-2.0',
    languages: PARAKEET_EU_LANGUAGES,
    files: [
      {
        filename: 'Qwen3-1.7B-Q4_K_M.gguf',
        url: 'https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf',
        bytes: 1_107_400_000,
      },
    ],
  },
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}

/**
 * Manages opt-in local model packs under `<rootDir>/<packId>/` with atomic `.part` downloads,
 * optional SHA-256 verification, reversible enable/disable state, and clean removal.
 */
export class LiveDesktopPackManager {
  private readonly activeDownloads = new Map<LiveDesktopPackId, number>()
  private readonly enabledPacks = new Set<LiveDesktopPackId>()

  constructor(
    readonly rootDir: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  packDir(id: LiveDesktopPackId): string {
    return join(this.rootDir, id)
  }

  setEnabled(id: LiveDesktopPackId, enabled: boolean): void {
    if (enabled) this.enabledPacks.add(id)
    else this.enabledPacks.delete(id)
  }

  async status(id: LiveDesktopPackId): Promise<LiveDesktopPackStatus> {
    const spec = LIVE_DESKTOP_PACKS[id]
    const dir = this.packDir(id)
    let installed = true
    for (const file of spec.files) {
      const target = join(dir, file.filename)
      if (!(await fileExists(target))) {
        installed = false
        break
      }
      const info = await stat(target)
      if (info.size === 0) {
        installed = false
        break
      }
    }
    const totalBytes = spec.files.reduce((sum, f) => sum + f.bytes, 0)
    const downloading = this.activeDownloads.has(id)
    return {
      id,
      name: spec.name,
      license: spec.license,
      totalBytes,
      installed,
      enabled: installed && this.enabledPacks.has(id),
      downloading,
      downloadedBytes: this.activeDownloads.get(id) ?? (installed ? totalBytes : 0),
      languages: [...spec.languages],
    }
  }

  async listStatuses(): Promise<LiveDesktopPackStatus[]> {
    const ids = Object.keys(LIVE_DESKTOP_PACKS) as LiveDesktopPackId[]
    return Promise.all(ids.map((id) => this.status(id)))
  }

  async install(id: LiveDesktopPackId, signal: AbortSignal): Promise<LiveDesktopPackStatus> {
    if (this.activeDownloads.has(id)) {
      throw new Error(`Live Desktop pack ${id} is already downloading.`)
    }
    const spec = LIVE_DESKTOP_PACKS[id]
    const dir = this.packDir(id)
    this.activeDownloads.set(id, 0)
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      let downloadedTotal = 0
      for (const file of spec.files) {
        signal.throwIfAborted()
        const target = join(dir, file.filename)
        if (await fileExists(target)) {
          downloadedTotal += (await stat(target)).size
          this.activeDownloads.set(id, downloadedTotal)
          continue
        }
        const partial = `${target}.part`
        const response = await this.fetchImpl(file.url, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(20 * 60_000)]),
        })
        if (!response.ok || !response.body) {
          throw new Error(`Failed to download ${file.filename} (HTTP ${response.status})`)
        }
        const handle = await open(partial, 'w', 0o600)
        const hash = createHash('sha256')
        try {
          for await (const chunk of response.body) {
            signal.throwIfAborted()
            downloadedTotal += chunk.byteLength
            this.activeDownloads.set(id, downloadedTotal)
            hash.update(chunk)
            await handle.writeFile(chunk)
          }
        } finally {
          await handle.close()
        }
        if (file.sha256 && hash.digest('hex') !== file.sha256) {
          await rm(partial, { force: true })
          throw new Error(`Integrity check failed for ${file.filename}`)
        }
        signal.throwIfAborted()
        await rename(partial, target)
      }
      this.enabledPacks.add(id)
    } finally {
      this.activeDownloads.delete(id)
    }
    return this.status(id)
  }

  /** Reversible uninstall: removes downloaded files and disables the pack cleanly. */
  async remove(id: LiveDesktopPackId): Promise<LiveDesktopPackStatus> {
    if (this.activeDownloads.has(id)) {
      throw new Error(`Wait for ${id} download to finish or cancel it before removing.`)
    }
    this.enabledPacks.delete(id)
    await rm(this.packDir(id), { recursive: true, force: true })
    return this.status(id)
  }
}
