import { describe, expect, it } from 'vite-plus/test'
import {
  apcaContrast,
  characterSkinIds,
  compileFullKernelCss,
  compiledCharacterSkins,
  compiledThemes,
  compileStatusMatrix,
  densityIds,
  hexToOklch,
  materialSkinIds,
  materialSkins,
  prePaintHydrationScript,
  themeIds,
  wcagContrast,
} from '../index.js'

describe('4-Tier OKLCH Token Kernel & Psychophysical Invariants', () => {
  it('enforces dark L0 < L1 < L2 < L3 < L4 elevation monotonicity across all 17 themes', () => {
    for (const id of themeIds) {
      const dark = compiledThemes[id].dark
      const l0 = hexToOklch(dark.hex.background).l
      const l1 = hexToOklch(dark.hex.sidebar).l
      const l2 = hexToOklch(dark.hex.card).l
      const l3 = hexToOklch(dark.hex.surfaceL3).l
      const l4 = hexToOklch(dark.hex.popover).l
      expect(l0, `${id} L0 < L1`).toBeLessThan(l1)
      expect(l1, `${id} L1 < L2`).toBeLessThan(l2)
      expect(l2, `${id} L2 < L3`).toBeLessThan(l3)
      expect(l3, `${id} L3 < L4`).toBeLessThan(l4)
    }
  })

  it('enforces light canvas-to-module luminance separation (zero 1.00:1 collapse) across all 17 themes', () => {
    for (const id of themeIds) {
      const light = compiledThemes[id].light
      const canvasL = hexToOklch(light.hex.background).l
      const shellL = hexToOklch(light.hex.sidebar).l
      const moduleL = hexToOklch(light.hex.card).l
      expect(moduleL - canvasL, `${id} light L2 > L0 separation`).toBeGreaterThanOrEqual(0.03)
      expect(moduleL - shellL, `${id} light L2 > L1 separation`).toBeGreaterThanOrEqual(0.015)
      // Selection must be visually distinct from module card
      expect(
        wcagContrast(light.hex.selection, light.hex.card),
        `${id} light selection vs card`,
      ).toBeGreaterThan(1.06)
    }
  })

  it('guarantees APCA Lc & WCAG 2.1 contrast floors across all 17 themes × dark/light/high-contrast', () => {
    for (const id of themeIds) {
      for (const variant of ['dark', 'light', 'highContrastDark', 'highContrastLight'] as const) {
        const mode = compiledThemes[id][variant]
        const isHc = variant.startsWith('highContrast')
        const surfaces = [
          mode.hex.background,
          mode.hex.sidebar,
          mode.hex.card,
          mode.hex.popover,
          mode.hex.secondary,
        ]
        for (const surface of surfaces) {
          expect(
            wcagContrast(mode.hex.foreground, surface),
            `${id}/${variant} primary WCAG on ${surface}`,
          ).toBeGreaterThanOrEqual(isHc ? 12.0 : 7.0)
          expect(
            apcaContrast(mode.hex.foreground, surface),
            `${id}/${variant} primary APCA on ${surface}`,
          ).toBeGreaterThanOrEqual(isHc ? 90 : 75)
          expect(
            wcagContrast(mode.hex['muted-foreground'], surface),
            `${id}/${variant} secondary WCAG on ${surface}`,
          ).toBeGreaterThanOrEqual(isHc ? 7.0 : 4.5)
          expect(
            apcaContrast(mode.hex['muted-foreground'], surface),
            `${id}/${variant} secondary APCA on ${surface}`,
          ).toBeGreaterThanOrEqual(isHc ? 75 : 60)
        }
        expect(
          wcagContrast(mode.hex.action, mode.hex['action-foreground']),
          `${id}/${variant} action button`,
        ).toBeGreaterThanOrEqual(4.5)
        expect(
          wcagContrast(mode.hex.primary, mode.hex.background),
          `${id}/${variant} primary on background`,
        ).toBeGreaterThanOrEqual(4.5)
        expect(
          wcagContrast(mode.hex.selection, mode.hex.card),
          `${id}/${variant} selection distinct from card`,
        ).toBeGreaterThan(1.05)
        expect(
          wcagContrast(mode.hex.border, mode.hex.card),
          `${id}/${variant} border visible on card`,
        ).toBeGreaterThan(isHc ? 4.4 : 1.15)
        for (const syntax of [
          mode.hex['syntax-function'],
          mode.hex['syntax-keyword'],
          mode.hex.signal,
          mode.hex.pink,
        ]) {
          expect(wcagContrast(syntax, mode.hex.card)).toBeGreaterThanOrEqual(4.5)
        }
        expect(mode.neutralScale).toHaveLength(12)
        expect(mode.accentScale).toHaveLength(12)
      }
    }
  })

  it('preserves Dovo diff-line signal readability in both polarities', () => {
    expect(wcagContrast(compiledThemes.dovo.light.hex.signal, '#ffcecd')).toBeGreaterThanOrEqual(
      4.5,
    )
    expect(wcagContrast(compiledThemes.dovo.dark.hex.signal, '#455f57')).toBeGreaterThanOrEqual(4.5)
  })

  it('guarantees APCA & WCAG readability for all 15 compiled character skins', () => {
    for (const id of characterSkinIds) {
      for (const polarity of ['dark', 'light'] as const) {
        const skin = compiledCharacterSkins[id][polarity]
        expect(
          wcagContrast(skin.hex.foreground, skin.hex.card),
          `${id}/${polarity} fg`,
        ).toBeGreaterThanOrEqual(7.0)
        expect(
          apcaContrast(skin.hex.foreground, skin.hex.card),
          `${id}/${polarity} fg APCA`,
        ).toBeGreaterThanOrEqual(75)
        expect(
          wcagContrast(skin.hex['muted-foreground'], skin.hex.card),
          `${id}/${polarity} muted`,
        ).toBeGreaterThanOrEqual(4.5)
        expect(
          wcagContrast(skin.hex.action, skin.hex['action-foreground']),
          `${id}/${polarity} action`,
        ).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('compiles all status matrices (default + blue-orange, normal + high-contrast) above contrast floors', () => {
    for (const base of ['dark', 'light'] as const) {
      for (const vision of ['default', 'blue-orange'] as const) {
        for (const hc of [false, true]) {
          const cardHex = hc
            ? compiledThemes.dovo[base === 'dark' ? 'highContrastDark' : 'highContrastLight'].hex
                .card
            : compiledThemes.dovo[base].hex.card
          const matrix = compileStatusMatrix(base, vision, hc, cardHex)
          for (const key of ['info', 'success', 'warning', 'danger', 'done'] as const) {
            expect(wcagContrast(matrix[key].hex, cardHex)).toBeGreaterThanOrEqual(hc ? 6.5 : 4.5)
            expect(
              wcagContrast(matrix[key].hex, matrix[key].surfaceSoftHex),
              `${base}/${vision}/hc=${hc} ${key} on soft surface`,
            ).toBeGreaterThanOrEqual(hc ? 6.5 : 4.5)
          }
        }
      }
    }
  })

  it('gives solid buttons a light edge in materials with depth and none elsewhere', () => {
    const rules = compileFullKernelCss().split('}')
    const shadows = (selector: string) =>
      rules
        .filter((rule) => rule.includes(selector))
        .flatMap((rule) => rule.match(/--skin-button-shadow:([^;]*);/)?.[1] ?? [])
    const raised = shadows("[data-material='solid']")
    expect(raised.length).toBeGreaterThan(1)
    for (const shadow of raised) expect(shadow).toMatch(/^inset 0 1px 0 0 oklch/)
    expect(new Set(shadows("[data-material='swiss-editorial']"))).toEqual(new Set(['none']))
    expect(new Set(shadows('--skin-shadow-kbd:none;--skin-button'))).toEqual(new Set(['none']))
  })

  it('emits clean layered kernel CSS with zero !important, zero :root:root hacks, and all 4 axes', () => {
    const css = compileFullKernelCss()
    expect(css).toContain(
      '@layer reset, tokens, themes, skins, theme, base, layouts, components, primitives, patterns, utilities;',
    )
    expect(css).toContain('@layer tokens {')
    expect(css).toContain('@layer themes {')
    expect(css).toContain('@layer skins {')
    expect(css).not.toContain('!important')
    expect(css).not.toContain(':root:root')
    expect(css).toContain('oklch(')
    for (const id of materialSkinIds) {
      expect(materialSkins[id].id).toBe(id)
      expect(css).toContain(`data-material='${id}'`)
    }
    for (const d of densityIds) {
      expect(css).toContain(`data-density='${d}'`)
    }
    expect(prePaintHydrationScript).toContain('data-polarity'.replace('data-', '') || 'polarity')
    expect(prePaintHydrationScript).toContain('dovo.app-preferences.v1')
  })
})
