import { compactActivityEvents, recentTools } from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import { clipName, soundClips, soundClipsByTool, withSoundClips } from './sound-clips'

const record = (toolId: string, extra: object) => ({
  id: `event-${toolId}`,
  kind: 'tool',
  scope: 'task',
  summary: toolId === 'music' ? 'audioGeneration' : 'mcp/render_voice',
  time: '2026-12-01T10:00:00.000Z',
  payload: JSON.stringify({ turnId: 'turn', toolId, status: 'completed', ...extra }),
})
const clip = { path: 'out/sound.wav', mimeType: 'audio/wav' }
const full = [
  record('music', { soundClips: [{ ...clip, autoplay: false }] }),
  record('other', { event: { item: { type: 'mcpToolCall' } } }),
]
const compactTools = () => recentTools(compactActivityEvents(full))
const clipsOf = (tools: { toolId?: string; payload: string }[]) =>
  Object.fromEntries(tools.map((tool) => [tool.toolId, soundClips(tool.payload)]))

it('puts the clips back on the tool that made them after compact activity left them out', () => {
  expect(clipsOf(compactTools())).toEqual({ music: [], other: [] })
  expect(clipsOf(withSoundClips(compactTools(), soundClipsByTool(full)))).toEqual({
    music: [clip],
    other: [],
  })
})

it('keeps the same list when the thread has no clips, so nothing renders again', () => {
  const tools = compactTools()
  expect(withSoundClips(tools, soundClipsByTool([full[1]!]))).toBe(tools)
})

it('leaves other tools and full records untouched', () => {
  const tools = recentTools(full)
  const merged = withSoundClips(tools, soundClipsByTool(full))
  expect(merged.map((tool, index) => tool === tools[index])).toEqual([true, true])
})

it('ignores damaged payloads and files that are not audio', () => {
  expect(soundClips('{"soundClips":')).toEqual([])
  const page = record('music', { soundClips: [{ path: 'a.html', mimeType: 'text/html' }] })
  expect(soundClips(page.payload)).toEqual([])
  expect(soundClipsByTool([page, { payload: '"soundClips"' }]).size).toBe(0)
})

it('names a clip after its file', () => {
  expect(clipName('out/sound.wav')).toBe('sound.wav')
})
