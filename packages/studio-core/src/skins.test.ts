import { expect, it } from 'vite-plus/test'
import {
  buildAgentSkinPrompt,
  createCustomSkinFromBuiltin,
  customSkinSchemaGuide,
  customSkinStarterPresets,
  defaultStudioSkin,
  defaultStudioSkinEffects,
  harmonizeLightPalette,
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
import { customSkinSvgTemplates } from './skin-svg'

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

it('defaults to opt-in off with gentle effects and registers all sixteen built-in skins', () => {
  expect(defaultStudioSkin).toBe('none')
  expect(defaultStudioSkinEffects).toBe('gentle')
  expect(studioSkinIds).toEqual([
    'none',
    'winter',
    'spring',
    'summer',
    'autumn',
    'terminal',
    'synthwave',
    'blueprint',
    'paper',
    'obsidian',
    'oceanic',
    'arcade',
    'warcraft',
    'call-of-duty',
    'gta-6',
    'star-trek-tng',
  ])
  expect(studioSkinEffects).toEqual(['minimal', 'gentle', 'lively'])
})

it('validates every curated starter preset and harmonizes light palettes from dark palettes', () => {
  expect(customSkinStarterPresets.length).toBeGreaterThanOrEqual(8)
  for (const preset of customSkinStarterPresets) {
    const parsed = parseCustomStudioSkin(preset.skin, 'studio')
    expect(parsed.id).toBe(preset.skin.id)
    expect(parsed.name).toBe(preset.skin.name)
  }
  const light = harmonizeLightPalette({
    accent: '#00f0ff',
    secondary: '#ff2a85',
    surfaceTint: '#140c29',
    border: '#4f2a7f',
    particle: '#67e8f9',
    rim: '#f472b6',
    background: '#090614',
    codeBackground: '#070412',
    selection: '#2e1652',
    ring: '#00f0ff',
    link: '#22d3ee',
  })
  expect(light.rim).toBe('#ffffff')
  expect(light.accent).toMatch(/^#[\da-f]{6}$/i)
  expect(light.background).toMatch(/^#[\da-f]{6}$/i)
  expect(light.codeBackground).toMatch(/^#[\da-f]{6}$/i)
  expect(light.selection).toMatch(/^#[\da-f]{6}$/i)
  expect(light.ring).toMatch(/^#[\da-f]{6}$/i)
  expect(light.link).toMatch(/^#[\da-f]{6}$/i)
})

it('defines metadata, effects copy, previews, and valid remix blueprints for every registered skin', () => {
  for (const id of studioSkinIds) {
    const skin = studioSkins[id]
    expect(skin.id).toBe(id)
    expect(skin.name.trim()).toBeTruthy()
    expect(skin.description.trim()).toBeTruthy()
    expect(skin.preview.dark.surface).toMatch(/^#/)
    expect(skin.preview.light.surface).toMatch(/^#/)
    const remixed = createCustomSkinFromBuiltin(id)
    expect(parseCustomStudioSkin(remixed, 'studio').id).toBe(remixed.id)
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
  for (const id of studioSkinIds) expect(isStudioSkinId(id)).toBe(true)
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

it('parses, upserts, resolves, and removes v1 and deep v2 custom skins with custom fonts and SVGs', () => {
  const parsed = parseCustomStudioSkin(JSON.stringify(sampleCustomSkin), 'agent')
  expect(parsed.id).toBe('custom-sakura-twilight')
  expect(parsed.createdBy).toBe('agent')
  expect(parsed.particles.kind).toBe('petals')

  const deepSkin = parseCustomStudioSkin(
    {
      ...sampleCustomSkin,
      name: 'Atelier Gold',
      badgeIcon: 'feather',
      typography: 'display',
      chromeStyle: 'glass',
      backdrop: 'paper-wash',
      composerTop: 'custom-svg',
      windowBottom: 'custom-svg',
      particles: {
        kind: 'svg',
        direction: 'diagonal',
        density: 1.3,
        speed: 1.2,
        sizeScale: 1.4,
        opacity: 0.85,
        glow: false,
      },
      surfaces: {
        radius: 'crisp',
        borderWidth: 'thin',
        borderStyle: 'double',
        glassBlur: 12,
        surfaceOpacity: 0.22,
        backdropOpacity: 1.2,
        grain: 0.08,
        shadowDepth: 'deep',
        messageStyle: 'glass',
        assistantStyle: 'left-bar',
        buttonStyle: 'gradient',
        sidebarStyle: 'accent-rail',
        headerStyle: 'accent-line',
        codeBlockStyle: 'accent-left',
        scrollbarStyle: 'pill',
        focusStyle: 'glow',
        windowFrame: 'corner-brackets',
        cursorBlink: true,
        brandText: 'ATELIER',
      },
      pattern: {
        kind: 'custom-svg',
        scale: 48,
        opacity: 0.16,
        svg: customSkinSvgTemplates.find((item) => item.id === 'pattern-seigaiha')?.svg,
      },
      fonts: {
        app: 'Georgia',
        heading: 'Atelier Display',
        code: 'JetBrains Mono Nerd Font',
        headingWeight: 'bold',
        headingTracking: 'wide',
        headingUppercase: true,
        headingItalic: true,
        headingGlow: true,
        bodyLineHeight: 'relaxed',
        bodyTracking: 'wide',
        codeLigatures: true,
        scale: 1.05,
        fontFaces: [
          {
            family: 'Atelier Display',
            dataUrl: 'data:font/woff2;base64,d09GMgABAAAAAA==',
            weight: '700',
            style: 'normal',
          },
        ],
      },
      svg: {
        brandIcon: customSkinSvgTemplates.find((item) => item.id === 'brand-seal')?.svg,
        topBanner: customSkinSvgTemplates.find((item) => item.id === 'banner-lanterns')?.svg,
        corner: customSkinSvgTemplates.find((item) => item.id === 'corner-botanical')?.svg,
        cornerMirror: true,
        cornerSize: 132,
        composerTop: customSkinSvgTemplates.find((item) => item.id === 'composer-crown')?.svg,
        composerTopHeight: 18,
        windowBottom: customSkinSvgTemplates.find((item) => item.id === 'bottom-dunes')?.svg,
        windowBottomHeight: 80,
        particle: customSkinSvgTemplates.find((item) => item.id === 'particle-sakura')?.svg,
        watermark: customSkinSvgTemplates.find((item) => item.id === 'watermark-crest')?.svg,
        watermarkOpacity: 0.08,
        watermarkSize: 220,
        watermarkPosition: 'bottom-right',
        divider: customSkinSvgTemplates.find((item) => item.id === 'divider-filigree')?.svg,
        dividerHeight: 16,
      },
      dark: {
        ...sampleCustomSkin.dark,
        background: '#140f16',
        sidebar: '#0e0a10',
        card: '#1d1621',
        foreground: '#f9f5fc',
        mutedForeground: '#b9aac3',
        action: '#f472b6',
        actionForeground: '#1a0916',
        selection: '#361a3b',
        codeBackground: '#100b14',
        ring: '#f472b6',
        link: '#f9a8d4',
      },
    },
    'studio',
  )
  expect(deepSkin.id).toBe('custom-atelier-gold')
  expect(deepSkin.fonts?.fontFaces?.[0]?.family).toBe('Atelier Display')
  expect(deepSkin.fonts?.headingItalic).toBe(true)
  expect(deepSkin.fonts?.bodyLineHeight).toBe('relaxed')
  expect(deepSkin.fonts?.scale).toBe(1.05)
  expect(deepSkin.svg?.brandIcon).toContain('<svg ')
  expect(deepSkin.svg?.watermark).toContain('<svg ')
  expect(deepSkin.svg?.divider).toContain('<svg ')
  expect(deepSkin.pattern?.kind).toBe('custom-svg')
  expect(deepSkin.surfaces?.brandText).toBe('ATELIER')
  expect(deepSkin.surfaces?.buttonStyle).toBe('gradient')
  expect(deepSkin.surfaces?.windowFrame).toBe('corner-brackets')
  expect(deepSkin.dark.background).toBe('#140f16')
  expect(deepSkin.dark.codeBackground).toBe('#100b14')

  const saved = upsertCustomStudioSkin([], deepSkin)
  expect(saved).toHaveLength(1)
  expect(resolveStudioSkin(deepSkin.id, saved)).toMatchObject({ kind: 'custom', id: deepSkin.id })

  const removed = removeCustomStudioSkin(saved, deepSkin.id)
  expect(removed).toHaveLength(0)
  expect(resolveStudioSkin(deepSkin.id, removed)).toMatchObject({ kind: 'builtin', id: 'none' })
})

it('rejects non-hex colors, unsafe SVGs, external font URLs, and malformed payloads', () => {
  expect(() =>
    parseCustomStudioSkin({
      ...sampleCustomSkin,
      dark: { ...sampleCustomSkin.dark, accent: 'url(https://evil.example)' },
    }),
  ).toThrow(/Invalid custom skin/)
  expect(() =>
    parseCustomStudioSkin({
      ...sampleCustomSkin,
      svg: { brandIcon: '<svg viewBox="0 0 24 24"><script>alert(1)</script></svg>' },
    }),
  ).toThrow(/Unsupported or unsafe SVG element/)
  expect(() =>
    parseCustomStudioSkin({
      ...sampleCustomSkin,
      fonts: {
        fontFaces: [{ family: 'Evil', dataUrl: 'https://evil.example/font.woff2' }],
      },
    }),
  ).toThrow(/Invalid custom skin/)
  expect(() => parseCustomStudioSkin('not json')).toThrow(/Invalid skin JSON/)
  expect(customSkinSchemaGuide().badgeIcon).toContain('flower')
  expect(customSkinSchemaGuide().fonts).toBeDefined()
  expect(customSkinSchemaGuide().svg).toBeDefined()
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
