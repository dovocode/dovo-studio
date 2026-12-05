import { expect, it } from 'vite-plus/test'
import { mcpPresets, mcpPresetServer } from './mcp-presets.js'
import { mcpServerSchema } from './resources.js'
import { decode } from './schema.js'

it('every built-in MCP preset decodes cleanly through mcpServerSchema', () => {
  expect(mcpPresets.length).toBeGreaterThanOrEqual(8)
  const ids = new Set(mcpPresets.map((preset) => preset.id))
  expect(ids.size).toBe(mcpPresets.length)
  const serverPresets = mcpPresets.filter((preset) => preset.authMode !== 'cli')
  const cliPresets = mcpPresets.filter((preset) => preset.authMode === 'cli')
  expect(serverPresets.length).toBeGreaterThanOrEqual(7)
  expect(cliPresets.length).toBeGreaterThanOrEqual(1)
  for (const preset of mcpPresets) {
    expect(preset.setupNotes.length).toBeGreaterThan(0)
  }
  for (const preset of serverPresets) {
    const server = mcpPresetServer(preset)
    expect(decode(mcpServerSchema, server).name).toBe(preset.server.name)
  }
  for (const preset of cliPresets) {
    expect(preset.commands.length).toBeGreaterThan(0)
    expect(preset.docsUrl).toMatch(/^https:\/\//)
  }
})

it('uses Google official gwscli instead of unsupported community gws mcp', () => {
  const gws = mcpPresets.find((preset) => preset.id === 'google-workspace')
  if (!gws || gws.authMode !== 'cli')
    throw Error('Expected official CLI preset for google-workspace')
  expect(gws.commands.some((step) => step.command.includes('dl.google.com/workspace-cli'))).toBe(
    true,
  )
  expect(gws.commands.some((step) => step.command.includes('gwscli auth login'))).toBe(true)
})

it('disambiguates duplicate preset names cleanly', () => {
  const gmail = mcpPresets.find((preset) => preset.id === 'gmail')!
  if (gmail.authMode === 'cli') throw Error('Expected MCP server preset for gmail')
  expect(mcpPresetServer(gmail, ['gmail']).name).toBe('gmail-2')
  expect(mcpPresetServer(gmail, ['gmail', 'gmail-2']).name).toBe('gmail-3')
})
