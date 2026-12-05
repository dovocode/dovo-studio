import { expect, it } from 'vite-plus/test'
import { mcpPresets, mcpPresetServer } from './mcp-presets.js'
import { mcpServerSchema } from './resources.js'
import { decode } from './schema.js'

it('every built-in MCP preset decodes cleanly through mcpServerSchema', () => {
  expect(mcpPresets.length).toBeGreaterThanOrEqual(8)
  const ids = new Set(mcpPresets.map((preset) => preset.id))
  expect(ids.size).toBe(mcpPresets.length)
  for (const preset of mcpPresets) {
    const server = mcpPresetServer(preset)
    expect(decode(mcpServerSchema, server).name).toBe(preset.server.name)
    expect(preset.setupNotes.length).toBeGreaterThan(0)
  }
})

it('disambiguates duplicate preset names cleanly', () => {
  const gmail = mcpPresets.find((preset) => preset.id === 'gmail')!
  expect(mcpPresetServer(gmail, ['gmail']).name).toBe('gmail-2')
  expect(mcpPresetServer(gmail, ['gmail', 'gmail-2']).name).toBe('gmail-3')
})
