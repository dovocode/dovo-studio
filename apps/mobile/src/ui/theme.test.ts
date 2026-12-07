import { expect, it, vi } from 'vite-plus/test'
import { resolveCodeTheme } from '@dovo/studio-core/code-themes'
import { statusColors } from '@dovo/studio-core/accessibility'

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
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
    border: '#888888',
    text: '#ffffff',
  })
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
