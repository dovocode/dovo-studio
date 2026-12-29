import { runtimeIconChoices } from '@dovo/protocol'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vite-plus/test'
import { runtimeIconName } from './runtime-icon-name'

it('gives each computer icon its own glyph and a desktop for older runtimes', () => {
  const names = runtimeIconChoices.map(({ id }) => runtimeIconName(id))
  expect(new Set(names).size).toBe(runtimeIconChoices.length)
  expect(runtimeIconName(undefined)).toBe(runtimeIconName('desktop'))
})

it.each([
  'runtime/preferences/settings-target.tsx',
  'runtime/connection/creation-target.tsx',
  'screens/settings-computer.tsx',
  'screens/repositories.tsx',
  'tasks/creation/folder-picker.tsx',
  'workspace/workspace-overview.tsx',
  'workspace/workspace-starter.tsx',
  'bots/bot-create.tsx',
])('%s shows the chosen computer icon', (file) => {
  const source = readFileSync(join(import.meta.dirname, '../..', file), 'utf8')
  expect(source).toContain('snapshot?.runtimeIcon')
  expect(source).not.toMatch(/icon(: |=)["']device["']|<Icon name="device"/)
})
