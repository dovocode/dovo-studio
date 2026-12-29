import { existsSync, readdirSync, statSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'

export interface DiscoveredSpeechModel {
  name: string
  path: string
  folder: string
  sizeBytes: number
}

const SPEECH_MODEL_EXTENSIONS = new Set(['.bin', '.gguf', '.onnx', '.safetensors', '.pt'])

/** Scan user-configured shared speech model folders for local Whisper / transcription weights. */
export function discoverLocalSpeechModels(folders: readonly string[]): DiscoveredSpeechModel[] {
  const results: DiscoveredSpeechModel[] = []
  const seen = new Set<string>()
  for (const rawFolder of folders.slice(0, 16)) {
    const folder = resolve(rawFolder.trim())
    if (!folder || seen.has(folder) || !existsSync(folder)) continue
    seen.add(folder)
    try {
      for (const entry of readdirSync(folder).slice(0, 100)) {
        const ext = extname(entry).toLowerCase()
        if (!SPEECH_MODEL_EXTENSIONS.has(ext)) continue
        const full = join(folder, entry)
        try {
          const st = statSync(full)
          if (!st.isFile()) continue
          results.push({
            name: entry,
            path: full,
            folder,
            sizeBytes: st.size,
          })
        } catch {
          // Skip unreadable entries.
        }
      }
    } catch {
      // Skip unreadable directories.
    }
  }
  return results
}

/** Playback resolves the language against the client's installed speech synthesis voices. */
export const readAloudVoices = [
  { id: 'default', name: 'System default' },
  ...['en-US', 'en-GB', 'nl-NL', 'de-DE', 'fr-FR', 'es-ES', 'ja-JP'].map((lang) => ({
    id: lang,
    name: new Intl.DisplayNames(['en'], { type: 'language' }).of(lang) ?? lang,
    lang,
  })),
]
