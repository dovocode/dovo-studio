import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { mobileSettingsFields } from './settings-search-data'

describe('mobile Settings Search index sync (#35)', () => {
  it('indexes every primary mobile settings route with unique non-empty labels', () => {
    const routes = Object.keys(mobileSettingsFields)
    expect(routes.length).toBeGreaterThanOrEqual(8)
    for (const [route, fields] of Object.entries(mobileSettingsFields)) {
      expect(route.startsWith('/settings/')).toBe(true)
      expect(fields.length).toBeGreaterThan(0)
      const trimmed = fields.map((item) => item.trim())
      expect(trimmed.every(Boolean)).toBe(true)
      expect(new Set(trimmed).size).toBe(trimmed.length)
    }
  })

  it('covers every core /settings/<section> route linked from settings.tsx', () => {
    const settingsSource = readFileSync(join(import.meta.dirname, 'settings.tsx'), 'utf8')
    const coreRoutes = [
      '/settings/devices',
      '/settings/general',
      '/settings/appearance',
      '/settings/conversation',
      '/settings/speech',
      '/settings/keyboard',
    ]
    for (const route of coreRoutes) {
      expect(settingsSource).toContain(route.replace('/settings/', ''))
      expect(mobileSettingsFields[route]?.length).toBeGreaterThan(0)
    }
  })
})
