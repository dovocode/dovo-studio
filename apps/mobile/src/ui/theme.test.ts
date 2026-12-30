import { expect, it, vi } from 'vite-plus/test'
import { compiledThemes, wcagContrast } from '@dovo/design'
import { resolveCodeTheme } from '@dovo/studio-core/code-themes'
import { statusColors } from '@dovo/studio-core/accessibility'

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 0.5 },
}))

import { createMobileTheme } from './theme'

it('uses the selected status palette and strong borders in mobile settings and thread surfaces', () => {
  const regular = createMobileTheme('iris', 'dark')
  const accessible = createMobileTheme('iris', 'dark', undefined, {
    highContrast: true,
    colorVision: 'blue-orange',
  })
  expect(accessible.colors).toMatchObject({
    ...statusColors('dark', 'blue-orange', true),
    border: compiledThemes.dovo.highContrastDark.hex.border,
    text: '#ffffff',
  })
  expect(wcagContrast(accessible.colors.border, accessible.colors.surface)).toBeGreaterThanOrEqual(
    4.5,
  )
  expect(accessible.highContrast).toBe(true)
  expect(regular.colors.border).not.toBe(accessible.colors.border)
})

it.each(['light', 'dark'] as const)(
  'uses the code theme mode for %s diff colors even when the app mode differs',
  (mode) => {
    const codeTheme = resolveCodeTheme('dovo', [], 'dovo', mode)
    const theme = createMobileTheme(
      'iris',
      mode === 'light' ? 'dark' : 'light',
      { theme: codeTheme, custom: true },
      { colorVision: 'blue-orange' },
    )
    expect(theme.code?.colors.addition).toBe(statusColors(mode, 'blue-orange').success)
    expect(theme.code?.colors.deletion).toBe(statusColors(mode, 'blue-orange').error)
    expect(theme.code?.custom).toBe(true)
    expect(theme.syntaxTheme).toBe(codeTheme)
  },
)

it.each([
  ['default', false],
  ['default', true],
  ['blue-orange', false],
  ['blue-orange', true],
] as const)(
  'keeps %s diff semantics with high contrast %s independent of imported syntax colors',
  (colorVision, highContrast) => {
    for (const mode of ['light', 'dark'] as const) {
      const codeTheme = {
        ...resolveCodeTheme('dovo', [], 'dovo', mode),
        label: 'Conflicting diff colors',
        colors: {
          'editorGutter.addedBackground': '#ff0000',
          'editorGutter.deletedBackground': '#00ff00',
        },
      }
      const theme = createMobileTheme(
        'sand',
        mode,
        { theme: codeTheme, custom: true },
        { colorVision, highContrast },
      )
      expect(theme.code?.colors.addition).toBe(
        statusColors(mode, colorVision, highContrast).success,
      )
      expect(theme.code?.colors.deletion).toBe(statusColors(mode, colorVision, highContrast).error)
      expect(theme.colors.done).toBe(statusColors(mode, colorVision, highContrast).done)
    }
  },
)

it('resolves typography scale, app font, and bundled monospace font cleanly', () => {
  const defaultTheme = createMobileTheme('dovo', 'dark')
  expect(defaultTheme.typography.textSize).toBe(16)
  expect(defaultTheme.typography.textScale).toBe(1)
  expect(defaultTheme.typography.fontFamily).toBeUndefined()

  const customTheme = createMobileTheme('dovo', 'dark', undefined, {
    uiFontFamily: 'rounded',
    uiTextSize: 18,
    monospaceFontFamily: 'JetBrains Mono Nerd Font',
  })
  expect(customTheme.typography.textSize).toBe(18)
  expect(customTheme.typography.textScale).toBeCloseTo(18 / 16)
  expect(customTheme.typography.fontFamily).toBeTruthy()
  expect(customTheme.typography.monospaceFontFamily).toContain('JetBrainsMono')
})

it('applies deep custom skin surface overrides, typography, and geometry while preserving high contrast', () => {
  const customSkin = {
    id: 'custom-atelier' as const,
    name: 'Atelier',
    description: 'Warm ink and paper',
    badgeIcon: 'feather' as const,
    typography: 'serif' as const,
    chromeStyle: 'paper' as const,
    backdrop: 'paper-wash' as const,
    composerTop: 'double-rule' as const,
    windowBottom: 'none' as const,
    particles: { kind: 'stars' as const },
    surfaces: { radius: 'sharp' as const, borderWidth: 'medium' as const },
    fonts: { app: 'Georgia' },
    dark: {
      accent: '#ef4444',
      secondary: '#d97706',
      surfaceTint: '#241e18',
      border: '#5c4f40',
      particle: '#eab308',
      rim: '#f5e6cc',
      background: '#161310',
      card: '#1f1a15',
      foreground: '#faf6ee',
    },
    light: {
      accent: '#b91c1c',
      secondary: '#b45309',
      surfaceTint: '#f6f0e4',
      border: '#d6c8b2',
      particle: '#ca8a04',
      rim: '#fffdf8',
    },
  }
  const styled = createMobileTheme('dovo', 'dark', undefined, {
    skin: customSkin.id,
    customSkins: [customSkin],
  })
  expect(styled.colors.background).toBe('#161310')
  expect(styled.colors.surface).toBe('#1f1a15')
  expect(styled.colors.text).toBe('#faf6ee')
  expect(styled.typography.fontFamily).toBe('Georgia')
  expect(styled.styles.card.borderRadius).toBe(4)
  expect(styled.styles.card.borderWidth).toBe(1.5)

  const accessible = createMobileTheme('dovo', 'dark', undefined, {
    skin: customSkin.id,
    customSkins: [customSkin],
    highContrast: true,
  })
  expect(accessible.colors.background).toBe('#000000')
  expect(accessible.colors.text).toBe('#ffffff')
})

it('keeps in-card headings, inputs and toned cards on one quiet recipe', () => {
  const regular = createMobileTheme('dovo', 'dark')
  expect(regular.styles.sectionTitle).toMatchObject({
    color: regular.colors.text,
    fontSize: 15,
    fontWeight: '600',
  })
  expect(regular.styles.title.fontSize).toBe(19)
  expect(regular.styles.input.borderWidth).toBe(0.5)

  // The default skin draws no card border, so a toned card must carry its tone as a fill.
  expect(regular.styles.card.borderWidth).toBe(0)
  for (const [style, color] of [
    [regular.styles.toneAccent, regular.colors.accent],
    [regular.styles.toneSuccess, regular.colors.success],
    [regular.styles.toneWarning, regular.colors.warning],
    [regular.styles.toneError, regular.colors.error],
  ] as const) {
    expect(style).toEqual({ backgroundColor: `${color}1f`, borderColor: color })
    expect(style.backgroundColor).not.toBe(regular.styles.card.backgroundColor)
  }

  const accessible = createMobileTheme('dovo', 'dark', undefined, { highContrast: true })
  expect(accessible.styles.input.borderWidth).toBe(1)
})
