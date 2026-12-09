/**
 * Declarative OKLCH specifications for Dovo Studio's 15 built-in character/atmospheric skins.
 * Each character skin composes onto one of the 4 core Physical Material Skins
 * (`liquid-glass`, `machined`, `swiss-editorial`, `solid`) and compiles its chromatic
 * tokens through the exact same APCA/WCAG-verified OKLCH engine as Themes—eliminating
 * the 4-way duplicated hardcoded hex tables across skins.css, skins.ts, and mobile/theme.ts.
 */

import { compileThemeMode, type CompiledThemeMode, type ThemeSeed } from './themes.js'
import type { MaterialSkinId } from './skins.js'

export const characterSkinIds = [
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
] as const
export type CharacterSkinId = (typeof characterSkinIds)[number]

export type CharacterSkinTypography = 'sans' | 'mono' | 'serif' | 'rounded'

export type CharacterSkinSpec = {
  readonly id: CharacterSkinId
  readonly material: MaterialSkinId
  readonly radiusScalar: number
  readonly typography: CharacterSkinTypography
  readonly seed: Omit<ThemeSeed, 'id' | 'name' | 'description' | 'source'>
}

export const characterSkinSpecs: Record<CharacterSkinId, CharacterSkinSpec> = {
  winter: {
    id: 'winter',
    material: 'liquid-glass',
    radiusScalar: 1.0,
    typography: 'sans',
    seed: {
      neutralHue: 242,
      neutralChromaDark: 0.022,
      neutralChromaLight: 0.014,
      darkLift: -0.006,
      primaryHue: 224,
      primaryChromaDark: 0.145,
      primaryChromaLight: 0.15,
      signalHue: 184,
      signalChroma: 0.125,
      tertiaryHue: 282,
      tertiaryChroma: 0.125,
    },
  },
  spring: {
    id: 'spring',
    material: 'liquid-glass',
    radiusScalar: 1.15,
    typography: 'serif',
    seed: {
      neutralHue: 325,
      neutralChromaDark: 0.018,
      neutralChromaLight: 0.014,
      darkLift: 0.004,
      primaryHue: 345,
      primaryChromaDark: 0.155,
      primaryChromaLight: 0.185,
      signalHue: 300,
      signalChroma: 0.115,
      tertiaryHue: 25,
      tertiaryChroma: 0.135,
    },
  },
  summer: {
    id: 'summer',
    material: 'liquid-glass',
    radiusScalar: 1.1,
    typography: 'sans',
    seed: {
      neutralHue: 66,
      neutralChromaDark: 0.015,
      neutralChromaLight: 0.015,
      darkLift: -0.002,
      primaryHue: 76,
      primaryChromaDark: 0.155,
      primaryChromaLight: 0.155,
      actionHue: 64,
      actionChromaDark: 0.165,
      actionChromaLight: 0.165,
      signalHue: 188,
      signalChroma: 0.11,
      tertiaryHue: 38,
      tertiaryChroma: 0.15,
    },
  },
  autumn: {
    id: 'autumn',
    material: 'machined',
    radiusScalar: 0.9,
    typography: 'serif',
    seed: {
      neutralHue: 46,
      neutralChromaDark: 0.018,
      neutralChromaLight: 0.016,
      darkLift: 0.004,
      primaryHue: 46,
      primaryChromaDark: 0.15,
      primaryChromaLight: 0.165,
      actionHue: 38,
      actionChromaDark: 0.175,
      actionChromaLight: 0.175,
      signalHue: 82,
      signalChroma: 0.12,
      tertiaryHue: 20,
      tertiaryChroma: 0.15,
    },
  },
  terminal: {
    id: 'terminal',
    material: 'swiss-editorial',
    radiusScalar: 0.15,
    typography: 'mono',
    seed: {
      neutralHue: 148,
      neutralChromaDark: 0.02,
      neutralChromaLight: 0.014,
      darkLift: -0.016,
      primaryHue: 146,
      primaryChromaDark: 0.185,
      primaryChromaLight: 0.15,
      signalHue: 165,
      signalChroma: 0.13,
      tertiaryHue: 108,
      tertiaryChroma: 0.14,
    },
  },
  synthwave: {
    id: 'synthwave',
    material: 'machined',
    radiusScalar: 0.55,
    typography: 'sans',
    seed: {
      neutralHue: 296,
      neutralChromaDark: 0.028,
      neutralChromaLight: 0.015,
      darkLift: -0.008,
      primaryHue: 350,
      primaryChromaDark: 0.2,
      primaryChromaLight: 0.2,
      signalHue: 204,
      signalChroma: 0.14,
      tertiaryHue: 312,
      tertiaryChroma: 0.18,
    },
  },
  blueprint: {
    id: 'blueprint',
    material: 'swiss-editorial',
    radiusScalar: 0.35,
    typography: 'mono',
    seed: {
      neutralHue: 252,
      neutralChromaDark: 0.032,
      neutralChromaLight: 0.016,
      darkLift: -0.002,
      primaryHue: 250,
      primaryChromaDark: 0.15,
      primaryChromaLight: 0.185,
      signalHue: 202,
      signalChroma: 0.125,
      tertiaryHue: 276,
      tertiaryChroma: 0.135,
    },
  },
  paper: {
    id: 'paper',
    material: 'swiss-editorial',
    radiusScalar: 0.5,
    typography: 'serif',
    seed: {
      neutralHue: 74,
      neutralChromaDark: 0.014,
      neutralChromaLight: 0.02,
      darkLift: 0.006,
      primaryHue: 28,
      primaryChromaDark: 0.145,
      primaryChromaLight: 0.175,
      signalHue: 70,
      signalChroma: 0.125,
      tertiaryHue: 242,
      tertiaryChroma: 0.105,
    },
  },
  obsidian: {
    id: 'obsidian',
    material: 'machined',
    radiusScalar: 0.55,
    typography: 'serif',
    seed: {
      neutralHue: 78,
      neutralChromaDark: 0.012,
      neutralChromaLight: 0.014,
      darkLift: -0.01,
      primaryHue: 80,
      primaryChromaDark: 0.145,
      primaryChromaLight: 0.14,
      signalHue: 60,
      signalChroma: 0.13,
      tertiaryHue: 30,
      tertiaryChroma: 0.12,
    },
  },
  oceanic: {
    id: 'oceanic',
    material: 'liquid-glass',
    radiusScalar: 1.15,
    typography: 'rounded',
    seed: {
      neutralHue: 220,
      neutralChromaDark: 0.026,
      neutralChromaLight: 0.016,
      darkLift: -0.004,
      primaryHue: 204,
      primaryChromaDark: 0.135,
      primaryChromaLight: 0.135,
      signalHue: 175,
      signalChroma: 0.125,
      tertiaryHue: 255,
      tertiaryChroma: 0.13,
    },
  },
  arcade: {
    id: 'arcade',
    material: 'machined',
    radiusScalar: 0.4,
    typography: 'mono',
    seed: {
      neutralHue: 68,
      neutralChromaDark: 0.022,
      neutralChromaLight: 0.016,
      darkLift: -0.01,
      primaryHue: 76,
      primaryChromaDark: 0.165,
      primaryChromaLight: 0.155,
      signalHue: 46,
      signalChroma: 0.155,
      tertiaryHue: 15,
      tertiaryChroma: 0.155,
    },
  },
  warcraft: {
    id: 'warcraft',
    material: 'machined',
    radiusScalar: 0.55,
    typography: 'serif',
    seed: {
      neutralHue: 256,
      neutralChromaDark: 0.014,
      neutralChromaLight: 0.018,
      darkLift: 0.002,
      primaryHue: 82,
      primaryChromaDark: 0.13,
      primaryChromaLight: 0.135,
      actionHue: 24,
      actionChromaDark: 0.17,
      actionChromaLight: 0.175,
      signalHue: 238,
      signalChroma: 0.13,
      tertiaryHue: 38,
      tertiaryChroma: 0.14,
    },
  },
  'call-of-duty': {
    id: 'call-of-duty',
    material: 'machined',
    radiusScalar: 0.25,
    typography: 'sans',
    seed: {
      neutralHue: 145,
      neutralChromaDark: 0.008,
      neutralChromaLight: 0.01,
      darkLift: -0.006,
      primaryHue: 74,
      primaryChromaDark: 0.16,
      primaryChromaLight: 0.15,
      signalHue: 132,
      signalChroma: 0.125,
      tertiaryHue: 32,
      tertiaryChroma: 0.145,
    },
  },
  'gta-6': {
    id: 'gta-6',
    material: 'liquid-glass',
    radiusScalar: 1.0,
    typography: 'sans',
    seed: {
      neutralHue: 306,
      neutralChromaDark: 0.022,
      neutralChromaLight: 0.014,
      darkLift: -0.006,
      primaryHue: 350,
      primaryChromaDark: 0.21,
      primaryChromaLight: 0.195,
      signalHue: 204,
      signalChroma: 0.14,
      tertiaryHue: 68,
      tertiaryChroma: 0.15,
    },
  },
  'star-trek-tng': {
    id: 'star-trek-tng',
    material: 'machined',
    radiusScalar: 1.1,
    typography: 'sans',
    seed: {
      neutralHue: 274,
      neutralChromaDark: 0.022,
      neutralChromaLight: 0.015,
      darkLift: -0.012,
      primaryHue: 64,
      primaryChromaDark: 0.165,
      primaryChromaLight: 0.155,
      signalHue: 280,
      signalChroma: 0.145,
      tertiaryHue: 342,
      tertiaryChroma: 0.145,
    },
  },
}

export type CompiledCharacterSkin = {
  readonly spec: CharacterSkinSpec
  readonly dark: CompiledThemeMode
  readonly light: CompiledThemeMode
}

export const compiledCharacterSkins: Record<CharacterSkinId, CompiledCharacterSkin> =
  Object.fromEntries(
    characterSkinIds.map((id) => {
      const spec = characterSkinSpecs[id]
      const syntheticSeed: ThemeSeed = {
        id: 'dovo',
        name: id,
        description: id,
        source: id,
        ...spec.seed,
      }
      return [
        id,
        {
          spec,
          dark: compileThemeMode(syntheticSeed, 'dark', false),
          light: compileThemeMode(syntheticSeed, 'light', false),
        } satisfies CompiledCharacterSkin,
      ]
    }),
  ) as Record<CharacterSkinId, CompiledCharacterSkin>
