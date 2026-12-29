import { decodeResult, mutableArray, mutableStruct } from '@dovo/protocol'
import type { recentTools } from '@dovo/studio-core'
import { Schema } from 'effect'

type Tool = ReturnType<typeof recentTools>[number]
type ToolIdentity = Pick<Tool, 'turnId' | 'toolId'>

const clipSchema = mutableStruct({ path: Schema.String, mimeType: Schema.String })
const clipsSchema = mutableStruct({ soundClips: mutableArray(clipSchema) })
const recordSchema = mutableStruct({
  turnId: Schema.String,
  toolId: Schema.String,
  soundClips: mutableArray(clipSchema),
})
export type SoundClip = (typeof clipSchema)['Type']
export type SoundClipsByTool = ReadonlyMap<string, readonly SoundClip[]>

/** Finds activity records that hold clips. The runtime searches the stored JSON. */
export const soundClipQuery = '"soundClips":['

const audio = (clips: readonly SoundClip[]) =>
  clips.filter(({ mimeType }) => mimeType.startsWith('audio/'))
const toolKey = ({ turnId, toolId }: ToolIdentity) => JSON.stringify([turnId, toolId])

function parse(payload: string): unknown {
  try {
    return JSON.parse(payload)
  } catch {
    return undefined
  }
}

/** The audio files a tool made inside the project of its thread. */
export function soundClips(payload: string): SoundClip[] {
  // Payloads can be large, and almost none of them hold a clip.
  if (!payload.includes(soundClipQuery)) return []
  return audio(decodeResult(clipsSchema, parse(payload)).data?.soundClips ?? [])
}

export function soundClipsByTool(events: readonly { payload: string }[]): SoundClipsByTool {
  return new Map(
    events.flatMap(({ payload }) => {
      const { data } = decodeResult(recordSchema, parse(payload))
      const clips = audio(data?.soundClips ?? [])
      return data && clips.length ? [[toolKey(data), clips] as const] : []
    }),
  )
}

/** Compact activity leaves the clips out. Puts them back on the tool that made them. */
export function withSoundClips<T extends Tool>(tools: T[], clips: SoundClipsByTool): T[] {
  if (!clips.size) return tools
  return tools.map((tool) => {
    const own = clips.get(toolKey(tool))
    if (!own || soundClips(tool.payload).length) return tool
    const payload = parse(tool.payload)
    if (typeof payload !== 'object' || payload === null) return tool
    return { ...tool, payload: JSON.stringify({ ...payload, soundClips: own }) }
  })
}

export function clipName(path: string) {
  return path.split('/').at(-1) || path
}
