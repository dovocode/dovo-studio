import { expect, it } from 'vite-plus/test'
import {
  buildAgentSkinPrompt,
  customSkinSchemaGuide,
  defaultStudioSkin,
  defaultStudioSkinEffects,
  isStudioSkinEffects,
  isStudioSkinId,
  parseCustomStudioSkin,
  removeCustomStudioSkin,
  resolveSkinWindowColors,
  resolveStudioSkin,
  studioSkinEffects,
  studioSkinIds,
  studioSkins,
  upsertCustomStudioSkin,
} from './skins'

const sampleCustomSkin = {
  name: 'Sakura Twilight',
  description: 'Soft cherry blossoms drifting through indigo dusk.',
  badgeIcon: 'sparkles',
  typography: 'serif',
  chromeStyle: 'frosted',
  backdrop: 'mist',
  composerTop: 'wave-glint',
  windowBottom: 'horizon',
  particles: { kind: 'petals', direction: 'down' },
  effectsLabel: 'Petals',
  dark: {
    accent: '#f472b6',
    secondary: '#a855f7',
    surfaceTint: '#31142d',
    border: '#7e3a67',
    particle: '#fbcfe8',
    rim: '#fce7f3',
  },
  light: {
    accent: '#db2777',
    secondary: '#c084fc',
    surfaceTint: '#fdf2f8',
    border: '#f5b4d3',
    particle: '#f472b6',
    rim: '#ffffff',
  },
}

it('defaults to opt-in off with gentle effects and registers all built-in skins', () => {
  expect(defaultStudioSkin).toBe('none')
  expect(defaultStudioSkinEffects).toBe('gentle')
  expect(studioSkinIds).toEqual([
    'none',
    'winter',
    'summer',
    'terminal',
    'warcraft',
    'call-of-duty',
    'gta-6',
    'star-trek-tng',
  ])
  expect(studioSkinEffects).toEqual(['minimal', 'gentle', 'lively'])
})

it('defines metadata, effects copy, and previews for every registered skin', () => {
  for (const id of studioSkinIds) {
    const skin = studioSkins[id]
    expect(skin.id).toBe(id)
    expect(skin.name.trim()).toBeTruthy()
    expect(skin.description.trim()).toBeTruthy()
    expect(skin.preview.dark.surface).toMatch(/^#/)
    expect(skin.preview.light.surface).toMatch(/^#/)
  }
  for (const id of studioSkinIds.filter((skinId) => skinId !== 'none')) {
    const effects = studioSkins[id].effects
    expect(effects?.label.trim()).toBeTruthy()
    expect(effects?.options.minimal.trim()).toBeTruthy()
    expect(effects?.options.gentle.trim()).toBeTruthy()
    expect(effects?.options.lively.trim()).toBeTruthy()
  }
})

it('validates skin identifiers and effect levels strictly', () => {
  expect(isStudioSkinId('none')).toBe(true)
  expect(isStudioSkinId('winter')).toBe(true)
  expect(isStudioSkinId('summer')).toBe(true)
  expect(isStudioSkinId('terminal')).toBe(true)
  expect(isStudioSkinId('warcraft')).toBe(true)
  expect(isStudioSkinId('call-of-duty')).toBe(true)
  expect(isStudioSkinId('gta-6')).toBe(true)
  expect(isStudioSkinId('star-trek-tng')).toBe(true)
  expect(isStudioSkinId('custom-sakura')).toBe(true)
  expect(isStudioSkinId('unknown')).toBe(false)
  expect(isStudioSkinId(null)).toBe(false)
  expect(isStudioSkinId(123)).toBe(false)

  expect(isStudioSkinEffects('minimal')).toBe(true)
  expect(isStudioSkinEffects('gentle')).toBe(true)
  expect(isStudioSkinEffects('lively')).toBe(true)
  expect(isStudioSkinEffects('blizzard')).toBe(false)
  expect(isStudioSkinEffects(undefined)).toBe(false)
})

it('parses, upserts, resolves, and removes agent-created custom skins safely', () => {
  const parsed = parseCustomStudioSkin(JSON.stringify(sampleCustomSkin), 'agent')
  expect(parsed.id).toBe('custom-sakura-twilight')
  expect(parsed.createdBy).toBe('agent')
  expect(parsed.particles.kind).toBe('petals')

  const saved = upsertCustomStudioSkin([], parsed)
  expect(saved).toHaveLength(1)
  expect(resolveStudioSkin(parsed.id, saved)).toMatchObject({ kind: 'custom', id: parsed.id })

  const removed = removeCustomStudioSkin(saved, parsed.id)
  expect(removed).toHaveLength(0)
  expect(resolveStudioSkin(parsed.id, removed)).toMatchObject({ kind: 'builtin', id: 'none' })
})

it('rejects non-hex colors or malformed custom skin payloads', () => {
  expect(() =>
    parseCustomStudioSkin({
      ...sampleCustomSkin,
      dark: { ...sampleCustomSkin.dark, accent: 'url(https://evil.example)' },
    }),
  ).toThrow(/Invalid custom skin/)
  expect(() => parseCustomStudioSkin('not json')).toThrow(/Invalid skin JSON/)
  expect(customSkinSchemaGuide().badgeIcon).toContain('sparkles')
  expect(buildAgentSkinPrompt('Sakura twilight')).toContain('skin-save')
})

it('resolves native window chrome colors per built-in skin and respects high contrast', () => {
  expect(resolveSkinWindowColors('none', 'dark', false)).toBeNull()
  expect(resolveSkinWindowColors('warcraft', 'dark', true)).toBeNull()
  expect(resolveSkinWindowColors('custom-sakura-twilight', 'dark', false)).toBeNull()
  for (const id of studioSkinIds) {
    if (id === 'none') continue
    for (const mode of ['dark', 'light'] as const) {
      const colors = resolveSkinWindowColors(id, mode, false)
      expect(colors).not.toBeNull()
      expect(colors?.background).toMatch(/^#[0-9a-f]{6}$/i)
      expect(colors?.symbol).toMatch(/^#[0-9a-f]{6}$/i)
    }
  }
})
