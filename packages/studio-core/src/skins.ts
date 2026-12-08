import { Schema } from 'effect'
import { parse, printParseErrorCode, type ParseError } from 'jsonc-parser'
import { decodeResult, mutableArray, mutableStruct } from '@dovo/protocol'
import { fontFamilySchema } from '@dovo/studio-core/fonts'
import {
  customSkinSvgTemplates,
  maxCustomSkinSvgBytes,
  sanitizeCustomSkinSvg,
} from '@dovo/studio-core/skin-svg'

export const studioSkinIds = [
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
] as const
export type BuiltinStudioSkinId = (typeof studioSkinIds)[number]

export const customSkinIdPattern = /^custom-[a-z0-9][a-z0-9-]{0,47}$/
export type CustomStudioSkinId = `custom-${string}`
export type StudioSkinId = BuiltinStudioSkinId | CustomStudioSkinId

export const defaultStudioSkin: BuiltinStudioSkinId = 'none'

export const studioSkinEffects = ['minimal', 'gentle', 'lively'] as const
export type StudioSkinEffects = (typeof studioSkinEffects)[number]

export const defaultStudioSkinEffects: StudioSkinEffects = 'gentle'

export const maxCustomSkins = 30
export const maxCustomSkinBytes = 384 * 1024
export const maxCustomSkinFontFaces = 3
export const maxCustomSkinFontFaceBytes = 180 * 1024

export const customSkinBadgeIcons = [
  'sparkles',
  'snowflake',
  'sun',
  'terminal',
  'flame',
  'leaf',
  'moon',
  'star',
  'zap',
  'heart',
  'flower',
  'compass',
  'feather',
  'gem',
  'cloud',
  'music',
  'cpu',
  'eye',
  'anchor',
  'crown',
  'rocket',
  'ghost',
  'bot',
  'code',
  'palette',
  'globe',
  'coffee',
  'shield',
  'crosshair',
  'atom',
  'layers',
  'wand',
  'orbit',
] as const
export type CustomSkinBadgeIcon = (typeof customSkinBadgeIcons)[number]

export const customSkinTypographies = ['default', 'mono', 'serif', 'rounded', 'display'] as const
export type CustomSkinTypography = (typeof customSkinTypographies)[number]

export const customSkinChromeStyles = [
  'soft',
  'frosted',
  'sharp',
  'glass',
  'retro',
  'paper',
  'neon',
] as const
export type CustomSkinChromeStyle = (typeof customSkinChromeStyles)[number]

export const customSkinBackdrops = [
  'none',
  'aurora',
  'sunbeam',
  'scanlines',
  'starfield',
  'mist',
  'grid',
  'sunset',
  'vignette',
  'radial-glow',
  'paper-wash',
  'mesh-gradient',
  'nebula',
  'prism',
  'spotlight',
  'halftone',
] as const
export type CustomSkinBackdrop = (typeof customSkinBackdrops)[number]

export const customSkinComposerTops = [
  'none',
  'glow-rail',
  'snowcap',
  'wave-glint',
  'neon-bar',
  'blueprint-ticks',
  'double-rule',
  'gradient-bar',
  'braided',
  'circuit-trace',
  'ribbon',
  'custom-svg',
] as const
export type CustomSkinComposerTop = (typeof customSkinComposerTops)[number]

export const customSkinWindowBottoms = [
  'none',
  'snowbank',
  'waves',
  'horizon',
  'bezel',
  'synth-grid',
  'hills',
  'botanical',
  'cityscape',
  'mountains',
  'dunes',
  'circuit-floor',
  'custom-svg',
] as const
export type CustomSkinWindowBottom = (typeof customSkinWindowBottoms)[number]

export const customSkinParticleKinds = [
  'none',
  'snow',
  'fireflies',
  'petals',
  'stars',
  'glyphs',
  'embers',
  'leaves',
  'rain',
  'bubbles',
  'diamonds',
  'confetti',
  'matrix',
  'rings',
  'sparks',
  'svg',
] as const
export type CustomSkinParticleKind = (typeof customSkinParticleKinds)[number]

export const customSkinParticleDirections = [
  'down',
  'up',
  'float',
  'diagonal',
  'swirl',
  'drift-right',
] as const
export type CustomSkinParticleDirection = (typeof customSkinParticleDirections)[number]

export const customSkinRadiusPresets = ['sharp', 'crisp', 'rounded', 'pill'] as const
export type CustomSkinRadiusPreset = (typeof customSkinRadiusPresets)[number]

export const customSkinBorderWidths = ['hairline', 'thin', 'medium'] as const
export type CustomSkinBorderWidth = (typeof customSkinBorderWidths)[number]

export const customSkinBorderStyles = ['solid', 'dashed', 'double'] as const
export type CustomSkinBorderStyle = (typeof customSkinBorderStyles)[number]

export const customSkinShadowDepths = ['none', 'soft', 'deep', 'neon'] as const
export type CustomSkinShadowDepth = (typeof customSkinShadowDepths)[number]

export const customSkinMessageStyles = [
  'default',
  'tinted',
  'outlined',
  'glass',
  'terminal',
] as const
export type CustomSkinMessageStyle = (typeof customSkinMessageStyles)[number]

export const customSkinAssistantStyles = [
  'default',
  'card',
  'left-bar',
  'glass',
  'editorial',
] as const
export type CustomSkinAssistantStyle = (typeof customSkinAssistantStyles)[number]

export const customSkinButtonStyles = [
  'default',
  'pill',
  'sharp',
  'outline',
  'glow',
  'gradient',
  'retro-bevel',
] as const
export type CustomSkinButtonStyle = (typeof customSkinButtonStyles)[number]

export const customSkinSidebarStyles = [
  'default',
  'transparent',
  'bordered',
  'floating',
  'accent-rail',
] as const
export type CustomSkinSidebarStyle = (typeof customSkinSidebarStyles)[number]

export const customSkinHeaderStyles = [
  'default',
  'accent-line',
  'gradient',
  'glass',
  'minimal',
] as const
export type CustomSkinHeaderStyle = (typeof customSkinHeaderStyles)[number]

export const customSkinCodeBlockStyles = [
  'default',
  'tinted',
  'terminal',
  'floating',
  'accent-left',
] as const
export type CustomSkinCodeBlockStyle = (typeof customSkinCodeBlockStyles)[number]

export const customSkinScrollbarStyles = ['default', 'thin', 'pill', 'hidden'] as const
export type CustomSkinScrollbarStyle = (typeof customSkinScrollbarStyles)[number]

export const customSkinFocusStyles = ['default', 'glow', 'crisp', 'underline'] as const
export type CustomSkinFocusStyle = (typeof customSkinFocusStyles)[number]

export const customSkinWindowFrames = [
  'none',
  'top-bar',
  'inset-border',
  'corner-brackets',
  'double-frame',
] as const
export type CustomSkinWindowFrame = (typeof customSkinWindowFrames)[number]

export const customSkinWatermarkPositions = ['center', 'bottom-right', 'top-right'] as const
export type CustomSkinWatermarkPosition = (typeof customSkinWatermarkPositions)[number]

export const customSkinPatternKinds = [
  'none',
  'dots',
  'grid',
  'diagonal',
  'hex',
  'blueprint',
  'paper-grain',
  'waves',
  'circuit',
  'crosshatch',
  'topography',
  'isometric',
  'checker',
  'stars',
  'custom-svg',
] as const
export type CustomSkinPatternKind = (typeof customSkinPatternKinds)[number]

export const customSkinHeadingWeights = ['medium', 'semibold', 'bold'] as const
export type CustomSkinHeadingWeight = (typeof customSkinHeadingWeights)[number]

export const customSkinHeadingTrackings = ['tight', 'normal', 'wide', 'editorial'] as const
export type CustomSkinHeadingTracking = (typeof customSkinHeadingTrackings)[number]

export const customSkinBodyLineHeights = ['compact', 'normal', 'relaxed'] as const
export type CustomSkinBodyLineHeight = (typeof customSkinBodyLineHeights)[number]

export const customSkinBodyTrackings = ['tight', 'normal', 'wide'] as const
export type CustomSkinBodyTracking = (typeof customSkinBodyTrackings)[number]

const hexColorSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value), {
      message: 'Skin colors must be #RGB or #RRGGBB hex strings.',
    }),
  ),
)

const shortText = (max: number) =>
  Schema.String.pipe(Schema.check(Schema.isMinLength(1)), Schema.check(Schema.isMaxLength(max)))

const boundedNumber = (minimum: number, maximum: number) =>
  Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isBetween({ minimum, maximum })),
  )

const safeSvgMarkupSchema = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(maxCustomSkinSvgBytes)),
  Schema.check(
    Schema.makeFilter(
      (value) => {
        try {
          sanitizeCustomSkinSvg(value)
          return true
        } catch {
          return false
        }
      },
      { message: 'Custom SVG must be valid, safe presentation-only SVG markup.' },
    ),
  ),
)

const fontDataUrlPattern =
  /^data:(?:font\/(?:woff2|woff|ttf|otf)|application\/(?:font-woff2|font-woff|x-font-ttf|x-font-otf|octet-stream));base64,[A-Za-z0-9+/]+=*$/

const fontWeightPattern = /^(?:normal|bold|[1-9]00(?:\s+[1-9]00)?)$/

export const customSkinFontFaceSchema = mutableStruct({
  family: fontFamilySchema.pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.check(Schema.isMaxLength(64)),
  ),
  dataUrl: Schema.String.pipe(
    Schema.check(Schema.isMaxLength(maxCustomSkinFontFaceBytes)),
    Schema.check(
      Schema.makeFilter((value) => fontDataUrlPattern.test(value), {
        message: 'Embedded fonts must be base64 data:font/(woff2|woff|ttf|otf) URLs.',
      }),
    ),
  ),
  weight: Schema.optional(
    Schema.String.pipe(
      Schema.check(
        Schema.makeFilter((value) => fontWeightPattern.test(value), {
          message: 'Font weight must be normal, bold, or numeric (e.g. 400 or 100 900).',
        }),
      ),
    ),
  ),
  style: Schema.optional(Schema.Literals(['normal', 'italic'])),
})
export type CustomSkinFontFace = Schema.Schema.Type<typeof customSkinFontFaceSchema>

export const customSkinFontsSchema = mutableStruct({
  app: Schema.optional(fontFamilySchema),
  heading: Schema.optional(fontFamilySchema),
  code: Schema.optional(fontFamilySchema),
  headingWeight: Schema.optional(Schema.Literals([...customSkinHeadingWeights])),
  headingTracking: Schema.optional(Schema.Literals([...customSkinHeadingTrackings])),
  headingUppercase: Schema.optional(Schema.Boolean),
  headingItalic: Schema.optional(Schema.Boolean),
  headingGlow: Schema.optional(Schema.Boolean),
  bodyLineHeight: Schema.optional(Schema.Literals([...customSkinBodyLineHeights])),
  bodyTracking: Schema.optional(Schema.Literals([...customSkinBodyTrackings])),
  codeLigatures: Schema.optional(Schema.Boolean),
  scale: Schema.optional(boundedNumber(0.9, 1.15)),
  fontFaces: Schema.optional(
    mutableArray(customSkinFontFaceSchema).pipe(
      Schema.check(Schema.isMaxLength(maxCustomSkinFontFaces)),
    ),
  ),
})
export type CustomSkinFonts = Schema.Schema.Type<typeof customSkinFontsSchema>

export const customSkinSvgSlotsSchema = mutableStruct({
  brandIcon: Schema.optional(safeSvgMarkupSchema),
  topBanner: Schema.optional(safeSvgMarkupSchema),
  corner: Schema.optional(safeSvgMarkupSchema),
  cornerMirror: Schema.optional(Schema.Boolean),
  cornerSize: Schema.optional(boundedNumber(48, 240)),
  composerTop: Schema.optional(safeSvgMarkupSchema),
  composerTopHeight: Schema.optional(boundedNumber(6, 36)),
  windowBottom: Schema.optional(safeSvgMarkupSchema),
  windowBottomHeight: Schema.optional(boundedNumber(24, 150)),
  particle: Schema.optional(safeSvgMarkupSchema),
  watermark: Schema.optional(safeSvgMarkupSchema),
  watermarkOpacity: Schema.optional(boundedNumber(0.02, 0.3)),
  watermarkSize: Schema.optional(boundedNumber(80, 420)),
  watermarkPosition: Schema.optional(Schema.Literals([...customSkinWatermarkPositions])),
  divider: Schema.optional(safeSvgMarkupSchema),
  dividerHeight: Schema.optional(boundedNumber(8, 32)),
})
export type CustomSkinSvgSlots = Schema.Schema.Type<typeof customSkinSvgSlotsSchema>

export const customSkinSurfacesSchema = mutableStruct({
  radius: Schema.optional(Schema.Literals([...customSkinRadiusPresets])),
  borderWidth: Schema.optional(Schema.Literals([...customSkinBorderWidths])),
  borderStyle: Schema.optional(Schema.Literals([...customSkinBorderStyles])),
  glassBlur: Schema.optional(boundedNumber(0, 24)),
  surfaceOpacity: Schema.optional(boundedNumber(0.04, 0.5)),
  backdropOpacity: Schema.optional(boundedNumber(0.2, 1.5)),
  grain: Schema.optional(boundedNumber(0, 0.25)),
  shadowDepth: Schema.optional(Schema.Literals([...customSkinShadowDepths])),
  messageStyle: Schema.optional(Schema.Literals([...customSkinMessageStyles])),
  assistantStyle: Schema.optional(Schema.Literals([...customSkinAssistantStyles])),
  buttonStyle: Schema.optional(Schema.Literals([...customSkinButtonStyles])),
  sidebarStyle: Schema.optional(Schema.Literals([...customSkinSidebarStyles])),
  headerStyle: Schema.optional(Schema.Literals([...customSkinHeaderStyles])),
  codeBlockStyle: Schema.optional(Schema.Literals([...customSkinCodeBlockStyles])),
  scrollbarStyle: Schema.optional(Schema.Literals([...customSkinScrollbarStyles])),
  focusStyle: Schema.optional(Schema.Literals([...customSkinFocusStyles])),
  windowFrame: Schema.optional(Schema.Literals([...customSkinWindowFrames])),
  cursorBlink: Schema.optional(Schema.Boolean),
  brandText: Schema.optional(shortText(24)),
})
export type CustomSkinSurfaces = Schema.Schema.Type<typeof customSkinSurfacesSchema>

export const customSkinPatternSchema = mutableStruct({
  kind: Schema.Literals([...customSkinPatternKinds]),
  scale: Schema.optional(boundedNumber(12, 120)),
  opacity: Schema.optional(boundedNumber(0.02, 0.45)),
  svg: Schema.optional(safeSvgMarkupSchema),
})
export type CustomSkinPattern = Schema.Schema.Type<typeof customSkinPatternSchema>

export const customSkinPaletteSchema = mutableStruct({
  accent: hexColorSchema,
  secondary: hexColorSchema,
  surfaceTint: hexColorSchema,
  border: hexColorSchema,
  particle: hexColorSchema,
  rim: hexColorSchema,
  // Optional deep canvas / surface / text / control overrides for full-app theming
  background: Schema.optional(hexColorSchema),
  sidebar: Schema.optional(hexColorSchema),
  card: Schema.optional(hexColorSchema),
  foreground: Schema.optional(hexColorSchema),
  mutedForeground: Schema.optional(hexColorSchema),
  action: Schema.optional(hexColorSchema),
  actionForeground: Schema.optional(hexColorSchema),
  selection: Schema.optional(hexColorSchema),
  codeBackground: Schema.optional(hexColorSchema),
  ring: Schema.optional(hexColorSchema),
  link: Schema.optional(hexColorSchema),
})
export type CustomSkinPalette = Schema.Schema.Type<typeof customSkinPaletteSchema>

export const customSkinParticlesSchema = mutableStruct({
  kind: Schema.Literals([...customSkinParticleKinds]),
  direction: Schema.optional(Schema.Literals([...customSkinParticleDirections])),
  glyphs: Schema.optional(
    mutableArray(
      Schema.String.pipe(Schema.check(Schema.isMinLength(1)), Schema.check(Schema.isMaxLength(4))),
    ).pipe(Schema.check(Schema.isMaxLength(12))),
  ),
  density: Schema.optional(boundedNumber(0.25, 2)),
  speed: Schema.optional(boundedNumber(0.4, 2.5)),
  sizeScale: Schema.optional(boundedNumber(0.5, 2.2)),
  opacity: Schema.optional(boundedNumber(0.1, 1)),
  glow: Schema.optional(Schema.Boolean),
})
export type CustomSkinParticles = Schema.Schema.Type<typeof customSkinParticlesSchema>

export const customSkinSoundPacks = [
  'default',
  'winter',
  'summer',
  'terminal',
  'warcraft',
  'call-of-duty',
  'gta-6',
  'star-trek-tng',
] as const
export type CustomSkinSoundPack = (typeof customSkinSoundPacks)[number]

export const customStudioSkinSchema = mutableStruct({
  id: Schema.String.pipe(
    Schema.refine((value): value is CustomStudioSkinId => customSkinIdPattern.test(value)),
  ),
  name: shortText(64),
  description: shortText(200),
  badgeIcon: Schema.Literals([...customSkinBadgeIcons]),
  typography: Schema.Literals([...customSkinTypographies]),
  chromeStyle: Schema.Literals([...customSkinChromeStyles]),
  backdrop: Schema.Literals([...customSkinBackdrops]),
  composerTop: Schema.Literals([...customSkinComposerTops]),
  windowBottom: Schema.Literals([...customSkinWindowBottoms]),
  particles: customSkinParticlesSchema,
  soundPack: Schema.optional(Schema.Literals([...customSkinSoundPacks])),
  effectsLabel: Schema.optional(shortText(40)),
  dark: customSkinPaletteSchema,
  light: customSkinPaletteSchema,
  surfaces: Schema.optional(customSkinSurfacesSchema),
  pattern: Schema.optional(customSkinPatternSchema),
  fonts: Schema.optional(customSkinFontsSchema),
  svg: Schema.optional(customSkinSvgSlotsSchema),
  createdBy: Schema.optional(Schema.Literals(['agent', 'import', 'studio'])),
})
export type CustomStudioSkin = Schema.Schema.Type<typeof customStudioSkinSchema>

export const customStudioSkinsSchema = mutableArray(customStudioSkinSchema).pipe(
  Schema.check(Schema.isMaxLength(maxCustomSkins)),
)

export const studioSkinPreferenceSchema = Schema.String.pipe(
  Schema.refine(
    (value): value is StudioSkinId =>
      (studioSkinIds as readonly string[]).includes(value) || customSkinIdPattern.test(value),
  ),
)

export type StudioSkinPreview = {
  skyTop: string
  skyMid: string
  skyBottom: string
  aurora: string
  frost: string
  accent: string
  surface: string
  border: string
  flake: string
  ridge: string
}

export type StudioSkinEffectsCopy = {
  label: string
  description: string
  options: Record<StudioSkinEffects, string>
}

export type StudioSkin = {
  id: BuiltinStudioSkinId
  name: string
  description: string
  category: 'default' | 'seasonal' | 'stylistic' | 'gaming' | 'scifi'
  effects?: StudioSkinEffectsCopy
  preview: {
    dark: StudioSkinPreview
    light: StudioSkinPreview
  }
}

export const studioSkins: Record<BuiltinStudioSkinId, StudioSkin> = {
  none: {
    id: 'none',
    name: 'None',
    description: 'Standard Dovo Studio surfaces without skin effects.',
    category: 'default',
    preview: {
      dark: {
        skyTop: '#0b0d10',
        skyMid: '#0f1217',
        skyBottom: '#13161b',
        aurora: 'transparent',
        frost: '#242933',
        accent: '#6ea8fe',
        surface: '#161920',
        border: '#272c35',
        flake: 'transparent',
        ridge: 'transparent',
      },
      light: {
        skyTop: '#f7f8fa',
        skyMid: '#f3f5f8',
        skyBottom: '#eef1f5',
        aurora: 'transparent',
        frost: '#dce3ec',
        accent: '#2563eb',
        surface: '#ffffff',
        border: '#d6dde6',
        flake: 'transparent',
        ridge: 'transparent',
      },
    },
  },
  winter: {
    id: 'winter',
    name: 'Winter',
    description: 'Boreal aurora light, frosted crystal glass chrome, and layered alpine snowfall.',
    category: 'seasonal',
    effects: {
      label: 'Snowfall',
      description: 'Choose frosted chrome only, gentle snowfall, or a lively alpine flurry.',
      options: {
        minimal: 'Frost only',
        gentle: 'Gentle',
        lively: 'Flurry',
      },
    },
    preview: {
      dark: {
        skyTop: '#050e1a',
        skyMid: '#0a1c30',
        skyBottom: '#0f2842',
        aurora: '#2dd4bf',
        frost: '#bae6fd',
        accent: '#38bdf8',
        surface: '#0b1a2b',
        border: '#2c557a',
        flake: '#f0f9ff',
        ridge: '#173859',
      },
      light: {
        skyTop: '#d7eeff',
        skyMid: '#eaf6ff',
        skyBottom: '#f5faff',
        aurora: '#0ea5e9',
        frost: '#7dd3fc',
        accent: '#0284c7',
        surface: '#ffffff',
        border: '#93c5e8',
        flake: '#0284c7',
        ridge: '#bae0fa',
      },
    },
  },
  spring: {
    id: 'spring',
    name: 'Sakura',
    description:
      'Cherry blossom branches, twilight mist, editorial serif headings, and drifting petals.',
    category: 'seasonal',
    effects: {
      label: 'Blossom breeze',
      description: 'Choose blossom chrome only, gentle petal drift, or full sakura flurry.',
      options: {
        minimal: 'Blossom only',
        gentle: 'Gentle',
        lively: 'Petal drift',
      },
    },
    preview: {
      dark: {
        skyTop: '#1a0e1d',
        skyMid: '#28152b',
        skyBottom: '#1d1224',
        aurora: '#f472b6',
        frost: '#fbcfe8',
        accent: '#f9a8d4',
        surface: '#211324',
        border: '#6b325c',
        flake: '#fbcfe8',
        ridge: '#4a1d44',
      },
      light: {
        skyTop: '#ffeef6',
        skyMid: '#fff5fa',
        skyBottom: '#f7ecff',
        aurora: '#ec4899',
        frost: '#fbcfe8',
        accent: '#db2777',
        surface: '#ffffff',
        border: '#f5b8d5',
        flake: '#f472b6',
        ridge: '#f9d5e8',
      },
    },
  },
  summer: {
    id: 'summer',
    name: 'Summer',
    description:
      'Riviera golden-hour sunbeams, warm coastal glass, and glowing twilight fireflies.',
    category: 'seasonal',
    effects: {
      label: 'Sun & fireflies',
      description: 'Choose sunlit chrome only, gentle shimmer, or lively twilight fireflies.',
      options: {
        minimal: 'Sunlit only',
        gentle: 'Gentle',
        lively: 'Fireflies',
      },
    },
    preview: {
      dark: {
        skyTop: '#14100d',
        skyMid: '#1c1612',
        skyBottom: '#101b20',
        aurora: '#fb923c',
        frost: '#fde68a',
        accent: '#f59e0b',
        surface: '#1d1713',
        border: '#4a3623',
        flake: '#fef08a',
        ridge: '#0d9488',
      },
      light: {
        skyTop: '#fbf3e0',
        skyMid: '#fdf8ee',
        skyBottom: '#eef8fa',
        aurora: '#f59e0b',
        frost: '#fcd34d',
        accent: '#d97706',
        surface: '#ffffff',
        border: '#e5cfa4',
        flake: '#ea580c',
        ridge: '#0ea5e9',
      },
    },
  },
  autumn: {
    id: 'autumn',
    name: 'Autumn',
    description:
      'Hearthlit amber canopy, misty ridge silhouettes, warm serif framing, and tumbling leaves.',
    category: 'seasonal',
    effects: {
      label: 'Falling leaves',
      description:
        'Choose warm hearth chrome only, gentle foliage drift, or gusting autumn leaves.',
      options: {
        minimal: 'Hearth only',
        gentle: 'Gentle',
        lively: 'Autumn gust',
      },
    },
    preview: {
      dark: {
        skyTop: '#1a0f0a',
        skyMid: '#27160d',
        skyBottom: '#1c100b',
        aurora: '#ea580c',
        frost: '#fed7aa',
        accent: '#fb923c',
        surface: '#22140e',
        border: '#7c3a1d',
        flake: '#f97316',
        ridge: '#5c2414',
      },
      light: {
        skyTop: '#fff1e2',
        skyMid: '#fff7ee',
        skyBottom: '#faebd8',
        aurora: '#ea580c',
        frost: '#fdba74',
        accent: '#c2410c',
        surface: '#fffdf9',
        border: '#e9bfa0',
        flake: '#ea580c',
        ridge: '#f3cfb4',
      },
    },
  },
  terminal: {
    id: 'terminal',
    name: 'Terminal',
    description:
      'Full-monospace P31 phosphor CRT console, sharp TUI framing, shell prompts, and scanlines.',
    category: 'stylistic',
    effects: {
      label: 'CRT effects',
      description: 'Choose clean scanlines, a gentle phosphor sweep, or cascading Matrix rain.',
      options: {
        minimal: 'Clean CRT',
        gentle: 'Gentle',
        lively: 'Matrix rain',
      },
    },
    preview: {
      dark: {
        skyTop: '#020804',
        skyMid: '#040e07',
        skyBottom: '#020804',
        aurora: '#22c55e',
        frost: '#b8f7c8',
        accent: '#39ff7a',
        surface: '#06140b',
        border: '#1f6338',
        flake: '#39ff7a',
        ridge: '#0f2b18',
      },
      light: {
        skyTop: '#e6f5ea',
        skyMid: '#f1f9f3',
        skyBottom: '#e4f2e8',
        aurora: '#15803d',
        frost: '#14532d',
        accent: '#15803d',
        surface: '#f8fdf9',
        border: '#6fb385',
        flake: '#15803d',
        ridge: '#cde7d4',
      },
    },
  },
  warcraft: {
    id: 'warcraft',
    name: 'Warcraft',
    description:
      'Gilded Azeroth ironwork, carved stone framing, arcane sapphire runes, and forge embers.',
    category: 'gaming',
    effects: {
      label: 'Arcane & embers',
      description: 'Choose gilded ironwork only, gentle arcane drift, or rising forge embers.',
      options: {
        minimal: 'Gilded chrome',
        gentle: 'Gentle',
        lively: 'Forge embers',
      },
    },
    preview: {
      dark: {
        skyTop: '#0e1015',
        skyMid: '#151821',
        skyBottom: '#0f1622',
        aurora: '#38bdf8',
        frost: '#f5d78e',
        accent: '#d8ab54',
        surface: '#171a22',
        border: '#4e3f25',
        flake: '#fbbf24',
        ridge: '#1e3a5f',
      },
      light: {
        skyTop: '#f3ebd8',
        skyMid: '#f9f4e7',
        skyBottom: '#ede2ca',
        aurora: '#2563eb',
        frost: '#d9a441',
        accent: '#9a6b1f',
        surface: '#fffdf8',
        border: '#cdb483',
        flake: '#b45309',
        ridge: '#d8c398',
      },
    },
  },
  'call-of-duty': {
    id: 'call-of-duty',
    name: 'Call of Duty',
    description:
      'Tactical night-ops HUD, matte gunmetal plates, target-lock reticles, and radar sweep.',
    category: 'gaming',
    effects: {
      label: 'Tactical HUD',
      description: 'Choose stealth chrome only, gentle telemetry sweep, or active radar pings.',
      options: {
        minimal: 'Stealth HUD',
        gentle: 'Gentle',
        lively: 'Active radar',
      },
    },
    preview: {
      dark: {
        skyTop: '#0a0c0d',
        skyMid: '#111416',
        skyBottom: '#0d1011',
        aurora: '#84cc16',
        frost: '#fcd34d',
        accent: '#f59e0b',
        surface: '#14181b',
        border: '#2d3638',
        flake: '#a3e635',
        ridge: '#1f2822',
      },
      light: {
        skyTop: '#e9ece6',
        skyMid: '#f3f5f1',
        skyBottom: '#e5e8e1',
        aurora: '#4d7c0f',
        frost: '#d97706',
        accent: '#b45309',
        surface: '#fcfcfa',
        border: '#b5bdb0',
        flake: '#4d7c0f',
        ridge: '#cdd3c6',
      },
    },
  },
  'gta-6': {
    id: 'gta-6',
    name: 'GTA 6',
    description:
      'Vice City neon twilight, palm-lined sunset gradients, glossy chrome, and Miami glow.',
    category: 'gaming',
    effects: {
      label: 'Neon & haze',
      description: 'Choose neon chrome only, gentle sunset glow, or lively Vice City nights.',
      options: {
        minimal: 'Neon chrome',
        gentle: 'Gentle',
        lively: 'Vice nights',
      },
    },
    preview: {
      dark: {
        skyTop: '#0d0915',
        skyMid: '#150f22',
        skyBottom: '#0c1624',
        aurora: '#ff2e97',
        frost: '#22d3ee',
        accent: '#ff4ca8',
        surface: '#171126',
        border: '#47285c',
        flake: '#67e8f9',
        ridge: '#ff7a45',
      },
      light: {
        skyTop: '#fce7f1',
        skyMid: '#fff4f0',
        skyBottom: '#e6f9fd',
        aurora: '#ec4899',
        frost: '#06b6d4',
        accent: '#db2777',
        surface: '#ffffff',
        border: '#eab4cf',
        flake: '#0891b2',
        ridge: '#fb923c',
      },
    },
  },
  'star-trek-tng': {
    id: 'star-trek-tng',
    name: 'Star Trek TNG',
    description:
      'Enterprise-D LCARS console framing, amber-lilac pill bars, and deep-space starfield.',
    category: 'scifi',
    effects: {
      label: 'LCARS & warp',
      description: 'Choose LCARS console framing only, gentle starfield, or warp-speed streaks.',
      options: {
        minimal: 'LCARS console',
        gentle: 'Gentle',
        lively: 'Warp stars',
      },
    },
    preview: {
      dark: {
        skyTop: '#05060b',
        skyMid: '#0b0d16',
        skyBottom: '#070911',
        aurora: '#cc99cc',
        frost: '#ffcc99',
        accent: '#ff9933',
        surface: '#101320',
        border: '#2d3250',
        flake: '#9999ff',
        ridge: '#cc99cc',
      },
      light: {
        skyTop: '#f6f2ea',
        skyMid: '#faf7f1',
        skyBottom: '#f2eef7',
        aurora: '#8b5cf6',
        frost: '#f59e0b',
        accent: '#d97706',
        surface: '#ffffff',
        border: '#d9c5a3',
        flake: '#6366f1',
        ridge: '#a78bfa',
      },
    },
  },
  synthwave: {
    id: 'synthwave',
    name: 'Synthwave',
    description:
      'Outrun sunset horizon, perspective neon laser grid, and magenta-cyan console glow.',
    category: 'stylistic',
    effects: {
      label: 'Neon pulse',
      description: 'Choose retro chrome only, gentle starlight, or full neon horizon pulse.',
      options: {
        minimal: 'Grid only',
        gentle: 'Gentle',
        lively: 'Overdrive',
      },
    },
    preview: {
      dark: {
        skyTop: '#0f0620',
        skyMid: '#1f0b38',
        skyBottom: '#140826',
        aurora: '#ec4899',
        frost: '#67e8f9',
        accent: '#f43f5e',
        surface: '#190b2e',
        border: '#831843',
        flake: '#22d3ee',
        ridge: '#6d28d9',
      },
      light: {
        skyTop: '#fce7f3',
        skyMid: '#f5f3ff',
        skyBottom: '#ecfeff',
        aurora: '#db2777',
        frost: '#06b6d4',
        accent: '#be185d',
        surface: '#ffffff',
        border: '#f0abfc',
        flake: '#0891b2',
        ridge: '#d8b4fe',
      },
    },
  },
  blueprint: {
    id: 'blueprint',
    name: 'Blueprint',
    description:
      'Architectural drafting grid, technical crosshairs, ruler ticks, and crisp monospace specs.',
    category: 'stylistic',
    effects: {
      label: 'Drafting lines',
      description:
        'Choose static drafting sheet, subtle reticle motes, or lively technical telemetry.',
      options: {
        minimal: 'Sheet only',
        gentle: 'Gentle',
        lively: 'Telemetry',
      },
    },
    preview: {
      dark: {
        skyTop: '#061529',
        skyMid: '#0b2242',
        skyBottom: '#081b35',
        aurora: '#38bdf8',
        frost: '#bae6fd',
        accent: '#60a5fa',
        surface: '#0c2548',
        border: '#2563eb',
        flake: '#93c5fd',
        ridge: '#1d4ed8',
      },
      light: {
        skyTop: '#e6f0ff',
        skyMid: '#f1f7ff',
        skyBottom: '#e9f3ff',
        aurora: '#2563eb',
        frost: '#60a5fa',
        accent: '#1d4ed8',
        surface: '#ffffff',
        border: '#93c5fd',
        flake: '#2563eb',
        ridge: '#bfdbfe',
      },
    },
  },
  paper: {
    id: 'paper',
    name: 'Atelier',
    description:
      'Warm tactile studio paper, hairline double-rule frames, vermilion seal accents, and serif type.',
    category: 'stylistic',
    effects: {
      label: 'Paper dust',
      description:
        'Choose crisp paper frames only, subtle gold-leaf motes, or lively studio shimmer.',
      options: {
        minimal: 'Paper only',
        gentle: 'Gentle',
        lively: 'Gold leaf',
      },
    },
    preview: {
      dark: {
        skyTop: '#161310',
        skyMid: '#1e1a15',
        skyBottom: '#181511',
        aurora: '#d97706',
        frost: '#f5e6cc',
        accent: '#ef4444',
        surface: '#211c17',
        border: '#574c3e',
        flake: '#eab308',
        ridge: '#3a3127',
      },
      light: {
        skyTop: '#f6f0e4',
        skyMid: '#fbf7ef',
        skyBottom: '#f2eadb',
        aurora: '#b45309',
        frost: '#fef3c7',
        accent: '#b91c1c',
        surface: '#fffdf8',
        border: '#d6c8b2',
        flake: '#ca8a04',
        ridge: '#e6dbc7',
      },
    },
  },
  obsidian: {
    id: 'obsidian',
    name: 'Obsidian Gold',
    description:
      'Lacquer black surfaces, gilded champagne rim lines, serif display headers, and slow gold dust.',
    category: 'stylistic',
    effects: {
      label: 'Gilded motes',
      description: 'Choose gilded trim only, gentle gold motes, or lively atelier shimmer.',
      options: {
        minimal: 'Trim only',
        gentle: 'Gentle',
        lively: 'Gilded shimmer',
      },
    },
    preview: {
      dark: {
        skyTop: '#070606',
        skyMid: '#12100c',
        skyBottom: '#0b0907',
        aurora: '#eab308',
        frost: '#fef3c7',
        accent: '#f59e0b',
        surface: '#16130f',
        border: '#6b5324',
        flake: '#fde68a',
        ridge: '#362912',
      },
      light: {
        skyTop: '#faf7f0',
        skyMid: '#fdfbf6',
        skyBottom: '#f3ede0',
        aurora: '#ca8a04',
        frost: '#fffbeb',
        accent: '#a16207',
        surface: '#ffffff',
        border: '#d9c598',
        flake: '#d97706',
        ridge: '#e6d7b5',
      },
    },
  },
  oceanic: {
    id: 'oceanic',
    name: 'Deep Sea',
    description:
      'Abyssal teal water caustics, bioluminescent cyan accents, rising bubbles, and frosted glass panels.',
    category: 'stylistic',
    effects: {
      label: 'Ocean drift',
      description: 'Choose ocean glass only, gentle rising bubbles, or lively deep-sea caustics.',
      options: {
        minimal: 'Glass only',
        gentle: 'Gentle',
        lively: 'Bioluminescence',
      },
    },
    preview: {
      dark: {
        skyTop: '#03131d',
        skyMid: '#072233',
        skyBottom: '#051a28',
        aurora: '#2dd4bf',
        frost: '#a5f3fc',
        accent: '#06b6d4',
        surface: '#0a2538',
        border: '#155e75',
        flake: '#67e8f9',
        ridge: '#0e7490',
      },
      light: {
        skyTop: '#e6f9fc',
        skyMid: '#f0fcfe',
        skyBottom: '#dff5fa',
        aurora: '#0d9488',
        frost: '#ffffff',
        accent: '#0891b2',
        surface: '#ffffff',
        border: '#99dce8',
        flake: '#06b6d4',
        ridge: '#bae6fd',
      },
    },
  },
  arcade: {
    id: 'arcade',
    name: 'CRT Amber',
    description:
      'Warm amber phosphor monitor glow, crisp scanlines, sharp bevels, and retro terminal telemetry.',
    category: 'stylistic',
    effects: {
      label: 'Phosphor glow',
      description: 'Choose amber bezel only, gentle phosphor scanlines, or lively telemetry.',
      options: {
        minimal: 'Bezel only',
        gentle: 'Gentle',
        lively: 'Phosphor rain',
      },
    },
    preview: {
      dark: {
        skyTop: '#100a03',
        skyMid: '#181005',
        skyBottom: '#120b03',
        aurora: '#f59e0b',
        frost: '#fde68a',
        accent: '#fbbf24',
        surface: '#1b1206',
        border: '#78480e',
        flake: '#fcd34d',
        ridge: '#452806',
      },
      light: {
        skyTop: '#fdf5e6',
        skyMid: '#fefaf0',
        skyBottom: '#f8ebd4',
        aurora: '#d97706',
        frost: '#fffbeb',
        accent: '#b45309',
        surface: '#fffdf7',
        border: '#dfbe89',
        flake: '#d97706',
        ridge: '#f0d9b2',
      },
    },
  },
}

export function isBuiltinStudioSkinId(value: unknown): value is BuiltinStudioSkinId {
  return typeof value === 'string' && (studioSkinIds as readonly string[]).includes(value)
}

export function isCustomStudioSkinId(value: unknown): value is CustomStudioSkinId {
  return typeof value === 'string' && customSkinIdPattern.test(value)
}

export function isStudioSkinId(value: unknown): value is StudioSkinId {
  return isBuiltinStudioSkinId(value) || isCustomStudioSkinId(value)
}

export function isStudioSkinEffects(value: unknown): value is StudioSkinEffects {
  return typeof value === 'string' && (studioSkinEffects as readonly string[]).includes(value)
}

export function slugifyCustomSkinId(name: string): CustomStudioSkinId {
  const slug = name
    .toLowerCase()
    .replace(/^custom-/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return `custom-${slug || 'skin'}`
}

function cleanOptionalRecord(record: Record<string, unknown>): Record<string, unknown> | undefined {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined || value === '') continue
    cleaned[key] = value
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined
}

function normalizePaletteInput(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const record = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed) out[key] = trimmed
    } else if (value !== undefined) {
      out[key] = value
    }
  }
  return out
}

function normalizeSvgSlotsInput(raw: unknown): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Skin svg section must be an object.')
  }
  const record = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  const svgFields = [
    'brandIcon',
    'topBanner',
    'corner',
    'composerTop',
    'windowBottom',
    'particle',
    'watermark',
    'divider',
  ] as const
  for (const field of svgFields) {
    const value = record[field]
    if (typeof value === 'string' && value.trim()) {
      out[field] = sanitizeCustomSkinSvg(value)
    }
  }
  if (typeof record.cornerMirror === 'boolean') out.cornerMirror = record.cornerMirror
  if (typeof record.cornerSize === 'number') out.cornerSize = record.cornerSize
  if (typeof record.composerTopHeight === 'number') out.composerTopHeight = record.composerTopHeight
  if (typeof record.windowBottomHeight === 'number') {
    out.windowBottomHeight = record.windowBottomHeight
  }
  if (typeof record.watermarkOpacity === 'number') out.watermarkOpacity = record.watermarkOpacity
  if (typeof record.watermarkSize === 'number') out.watermarkSize = record.watermarkSize
  if (typeof record.watermarkPosition === 'string' && record.watermarkPosition) {
    out.watermarkPosition = record.watermarkPosition
  }
  if (typeof record.dividerHeight === 'number') out.dividerHeight = record.dividerHeight
  return Object.keys(out).length > 0 ? out : undefined
}

function normalizePatternInput(raw: unknown): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Skin pattern section must be an object.')
  }
  const record = raw as Record<string, unknown>
  const out: Record<string, unknown> = {
    kind: typeof record.kind === 'string' ? record.kind : 'none',
  }
  if (typeof record.scale === 'number') out.scale = record.scale
  if (typeof record.opacity === 'number') out.opacity = record.opacity
  if (typeof record.svg === 'string' && record.svg.trim()) {
    out.svg = sanitizeCustomSkinSvg(record.svg)
  }
  return out
}

function normalizeFontsInput(raw: unknown): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Skin fonts section must be an object.')
  }
  const record = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const field of ['app', 'heading', 'code'] as const) {
    if (typeof record[field] === 'string' && record[field].trim()) {
      out[field] = record[field].trim()
    }
  }
  if (typeof record.headingWeight === 'string' && record.headingWeight) {
    out.headingWeight = record.headingWeight
  }
  if (typeof record.headingTracking === 'string' && record.headingTracking) {
    out.headingTracking = record.headingTracking
  }
  if (typeof record.headingUppercase === 'boolean') {
    out.headingUppercase = record.headingUppercase
  }
  if (typeof record.headingItalic === 'boolean') {
    out.headingItalic = record.headingItalic
  }
  if (typeof record.headingGlow === 'boolean') {
    out.headingGlow = record.headingGlow
  }
  if (typeof record.bodyLineHeight === 'string' && record.bodyLineHeight) {
    out.bodyLineHeight = record.bodyLineHeight
  }
  if (typeof record.bodyTracking === 'string' && record.bodyTracking) {
    out.bodyTracking = record.bodyTracking
  }
  if (typeof record.codeLigatures === 'boolean') {
    out.codeLigatures = record.codeLigatures
  }
  if (typeof record.scale === 'number') {
    out.scale = record.scale
  }
  if (Array.isArray(record.fontFaces) && record.fontFaces.length > 0) {
    out.fontFaces = record.fontFaces.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry
      const face = entry as Record<string, unknown>
      return cleanOptionalRecord({
        family: typeof face.family === 'string' ? face.family.trim() : face.family,
        dataUrl: typeof face.dataUrl === 'string' ? face.dataUrl.trim() : face.dataUrl,
        weight: typeof face.weight === 'string' ? face.weight.trim() : face.weight,
        style: face.style,
      })
    })
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function normalizeSurfacesInput(raw: unknown): Record<string, unknown> | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Skin surfaces section must be an object.')
  }
  const record = raw as Record<string, unknown>
  const copy = { ...record }
  if (typeof copy.brandText === 'string') {
    const trimmed = copy.brandText.trim()
    if (trimmed) copy.brandText = trimmed
    else delete copy.brandText
  }
  return cleanOptionalRecord(copy)
}

/** Validate and sanitize a custom skin JSON object or JSON/JSONC string without running code or raw CSS. */
export function parseCustomStudioSkin(
  input: unknown,
  defaultCreatedBy: 'agent' | 'import' | 'studio' = 'import',
): CustomStudioSkin {
  let raw: unknown = input
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).byteLength > maxCustomSkinBytes) {
      throw new Error(
        `Skin definition must be smaller than ${Math.round(maxCustomSkinBytes / 1024)} KB.`,
      )
    }
    const errors: ParseError[] = []
    raw = parse(input, errors, { allowTrailingComma: true })
    if (errors.length) {
      throw new Error(`Invalid skin JSON: ${printParseErrorCode(errors[0]!.error)}.`)
    }
  } else if (raw && typeof raw === 'object') {
    const serializedBytes = new TextEncoder().encode(JSON.stringify(raw)).byteLength
    if (serializedBytes > maxCustomSkinBytes) {
      throw new Error(
        `Skin definition must be smaller than ${Math.round(maxCustomSkinBytes / 1024)} KB.`,
      )
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Skin definition must be a JSON object.')
  }
  const record = raw as Record<string, unknown>
  const name = typeof record.name === 'string' ? record.name.trim() : ''
  const description = typeof record.description === 'string' ? record.description.trim() : ''
  const rawId = typeof record.id === 'string' ? record.id.trim().toLowerCase() : ''
  const normalizedId = rawId
    ? customSkinIdPattern.test(rawId)
      ? rawId
      : slugifyCustomSkinId(rawId)
    : name
      ? slugifyCustomSkinId(name)
      : ''

  const normalizedSvg = normalizeSvgSlotsInput(record.svg)
  const normalizedPattern = normalizePatternInput(record.pattern)
  const normalizedFonts = normalizeFontsInput(record.fonts)
  const normalizedSurfaces = normalizeSurfacesInput(record.surfaces)

  const normalized: Record<string, unknown> = {
    badgeIcon: 'sparkles',
    typography: 'default',
    chromeStyle: 'frosted',
    backdrop: 'aurora',
    composerTop: 'glow-rail',
    windowBottom: 'horizon',
    particles: { kind: 'stars', direction: 'float' },
    createdBy: defaultCreatedBy,
    ...record,
    id: normalizedId,
    name,
    description,
    dark: normalizePaletteInput(record.dark),
    light: normalizePaletteInput(record.light),
  }
  if (typeof record.effectsLabel === 'string') {
    const trimmed = record.effectsLabel.trim()
    if (trimmed) normalized.effectsLabel = trimmed
    else delete normalized.effectsLabel
  }
  if (normalizedSvg) normalized.svg = normalizedSvg
  else delete normalized.svg
  if (normalizedPattern) normalized.pattern = normalizedPattern
  else delete normalized.pattern
  if (normalizedFonts) normalized.fonts = normalizedFonts
  else delete normalized.fonts
  if (normalizedSurfaces) normalized.surfaces = normalizedSurfaces
  else delete normalized.surfaces

  const result = decodeResult(customStudioSkinSchema, normalized)
  if (!result.success) {
    throw new Error(
      'Invalid custom skin. Provide name, description, valid #RGB/#RRGGBB colors for dark and light palettes, safe SVG markup, valid font data URLs, and supported visual tokens.',
    )
  }
  return result.data
}

export function upsertCustomStudioSkin(
  existing: readonly CustomStudioSkin[],
  next: CustomStudioSkin,
): CustomStudioSkin[] {
  const without = existing.filter((item) => item.id !== next.id)
  if (without.length >= maxCustomSkins) {
    throw new Error(`You can save up to ${maxCustomSkins} custom skins. Remove one to add another.`)
  }
  return [...without, next]
}

export function removeCustomStudioSkin(
  existing: readonly CustomStudioSkin[],
  id: string,
): CustomStudioSkin[] {
  return existing.filter((item) => item.id !== id)
}

export type ResolvedStudioSkin =
  | { kind: 'builtin'; id: BuiltinStudioSkinId; skin: StudioSkin }
  | { kind: 'custom'; id: CustomStudioSkinId; skin: CustomStudioSkin }

export function resolveStudioSkin(
  skinId: StudioSkinId,
  customSkins: readonly CustomStudioSkin[] = [],
): ResolvedStudioSkin {
  if (isBuiltinStudioSkinId(skinId)) {
    return { kind: 'builtin', id: skinId, skin: studioSkins[skinId] }
  }
  const found = customSkins.find((item) => item.id === skinId)
  if (found) return { kind: 'custom', id: found.id, skin: found }
  return { kind: 'builtin', id: 'none', skin: studioSkins.none }
}

export function customSkinPreview(skin: CustomStudioSkin): {
  dark: StudioSkinPreview
  light: StudioSkinPreview
} {
  return {
    dark: {
      skyTop: skin.dark.background ?? '#070a10',
      skyMid: skin.dark.surfaceTint,
      skyBottom: skin.dark.sidebar ?? '#0d131d',
      aurora: skin.dark.secondary,
      frost: skin.dark.rim,
      accent: skin.dark.accent,
      surface: skin.dark.card ?? '#11161f',
      border: skin.dark.border,
      flake: skin.dark.particle,
      ridge: skin.dark.secondary,
    },
    light: {
      skyTop: skin.light.background ?? skin.light.surfaceTint,
      skyMid: skin.light.surfaceTint,
      skyBottom: skin.light.sidebar ?? '#eef4f8',
      aurora: skin.light.secondary,
      frost: skin.light.rim,
      accent: skin.light.accent,
      surface: skin.light.card ?? '#ffffff',
      border: skin.light.border,
      flake: skin.light.particle,
      ridge: skin.light.secondary,
    },
  }
}

export function customSkinEffectsCopy(skin: CustomStudioSkin): StudioSkinEffectsCopy {
  return {
    label: skin.effectsLabel || 'Skin effects',
    description: 'Choose chrome only, gentle ambiance, or lively motion.',
    options: {
      minimal: 'Chrome only',
      gentle: 'Gentle',
      lively: 'Lively',
    },
  }
}

/** Create an editable custom skin pre-populated from any built-in skin (for 1-click "Customize"). */
export function createCustomSkinFromBuiltin(
  builtinId: BuiltinStudioSkinId,
  nameOverride?: string,
): CustomStudioSkin {
  const base = studioSkins[builtinId]
  const name =
    nameOverride?.trim() || (builtinId === 'none' ? 'My Studio Skin' : `${base.name} Remix`)
  const id = slugifyCustomSkinId(name)
  const templates: Record<
    BuiltinStudioSkinId,
    Omit<CustomStudioSkin, 'id' | 'name' | 'createdBy'>
  > = {
    none: {
      description: 'Custom Studio workspace skin with tailored colors, fonts, and vector accents.',
      badgeIcon: 'sparkles',
      typography: 'default',
      chromeStyle: 'frosted',
      backdrop: 'aurora',
      composerTop: 'glow-rail',
      windowBottom: 'horizon',
      particles: {
        kind: 'stars',
        direction: 'float',
        density: 1,
        speed: 1,
        sizeScale: 1,
        glow: true,
      },
      effectsLabel: 'Ambiance',
      surfaces: {
        radius: 'rounded',
        borderWidth: 'hairline',
        borderStyle: 'solid',
        glassBlur: 8,
        surfaceOpacity: 0.16,
        shadowDepth: 'soft',
        messageStyle: 'tinted',
      },
      pattern: { kind: 'dots', scale: 28, opacity: 0.08 },
      dark: {
        accent: '#60a5fa',
        secondary: '#a78bfa',
        surfaceTint: '#162136',
        border: '#3b5685',
        particle: '#bfdbfe',
        rim: '#dbeafe',
      },
      light: {
        accent: '#2563eb',
        secondary: '#7c3aed',
        surfaceTint: '#eff6ff',
        border: '#bfdbfe',
        particle: '#3b82f6',
        rim: '#ffffff',
      },
    },
    winter: {
      description: base.description,
      badgeIcon: 'snowflake',
      typography: 'default',
      chromeStyle: 'frosted',
      backdrop: 'aurora',
      composerTop: 'snowcap',
      windowBottom: 'snowbank',
      particles: {
        kind: 'snow',
        direction: 'down',
        density: 1,
        speed: 1,
        sizeScale: 1,
        glow: true,
      },
      effectsLabel: 'Snowfall',
      surfaces: {
        radius: 'rounded',
        borderWidth: 'hairline',
        borderStyle: 'solid',
        glassBlur: 10,
        surfaceOpacity: 0.16,
        shadowDepth: 'soft',
        messageStyle: 'glass',
      },
      dark: {
        accent: '#7dd3fc',
        secondary: '#2dd4bf',
        surfaceTint: '#0c2136',
        border: '#2f5375',
        particle: '#f0f9ff',
        rim: '#bae6fd',
      },
      light: {
        accent: '#0284c7',
        secondary: '#38bdf8',
        surfaceTint: '#e0f2fe',
        border: '#afd6f2',
        particle: '#38bdf8',
        rim: '#ffffff',
      },
    },
    spring: {
      description: base.description,
      badgeIcon: 'flower',
      typography: 'serif',
      chromeStyle: 'soft',
      backdrop: 'mist',
      composerTop: 'wave-glint',
      windowBottom: 'botanical',
      particles: {
        kind: 'petals',
        direction: 'diagonal',
        density: 1,
        speed: 0.9,
        sizeScale: 1.1,
        glow: true,
      },
      effectsLabel: 'Blossom breeze',
      fonts: { heading: 'Georgia', headingTracking: 'editorial' },
      surfaces: {
        radius: 'rounded',
        borderWidth: 'hairline',
        borderStyle: 'solid',
        glassBlur: 8,
        surfaceOpacity: 0.18,
        shadowDepth: 'soft',
        messageStyle: 'tinted',
      },
      svg: {
        corner: customSkinSvgTemplates.find((item) => item.id === 'corner-botanical')?.svg,
        particle: customSkinSvgTemplates.find((item) => item.id === 'particle-sakura')?.svg,
      },
      dark: {
        accent: '#f472b6',
        secondary: '#c084fc',
        surfaceTint: '#2b142d',
        border: '#7a3465',
        particle: '#fbcfe8',
        rim: '#fce7f3',
      },
      light: {
        accent: '#db2777',
        secondary: '#a855f7',
        surfaceTint: '#fdf2f8',
        border: '#f5b8d5',
        particle: '#f472b6',
        rim: '#ffffff',
      },
    },
    summer: {
      description: base.description,
      badgeIcon: 'sun',
      typography: 'rounded',
      chromeStyle: 'soft',
      backdrop: 'sunbeam',
      composerTop: 'wave-glint',
      windowBottom: 'waves',
      particles: {
        kind: 'fireflies',
        direction: 'up',
        density: 1,
        speed: 1,
        sizeScale: 1,
        glow: true,
      },
      effectsLabel: 'Sun & fireflies',
      surfaces: {
        radius: 'rounded',
        borderWidth: 'hairline',
        borderStyle: 'solid',
        glassBlur: 6,
        surfaceOpacity: 0.16,
        shadowDepth: 'soft',
        messageStyle: 'tinted',
      },
      dark: {
        accent: '#fbbf24',
        secondary: '#fb923c',
        surfaceTint: '#2b1910',
        border: '#664329',
        particle: '#fef08a',
        rim: '#fde68a',
      },
      light: {
        accent: '#d97706',
        secondary: '#38bdf8',
        surfaceTint: '#fef3c7',
        border: '#f3d299',
        particle: '#f59e0b',
        rim: '#ffffff',
      },
    },
    autumn: {
      description: base.description,
      badgeIcon: 'leaf',
      typography: 'serif',
      chromeStyle: 'paper',
      backdrop: 'radial-glow',
      composerTop: 'glow-rail',
      windowBottom: 'hills',
      particles: {
        kind: 'leaves',
        direction: 'diagonal',
        density: 1,
        speed: 0.9,
        sizeScale: 1.2,
        glow: false,
      },
      effectsLabel: 'Falling leaves',
      fonts: { heading: 'Georgia', headingTracking: 'editorial' },
      surfaces: {
        radius: 'crisp',
        borderWidth: 'thin',
        borderStyle: 'solid',
        surfaceOpacity: 0.18,
        shadowDepth: 'soft',
        messageStyle: 'tinted',
      },
      svg: {
        particle: customSkinSvgTemplates.find((item) => item.id === 'particle-leaf')?.svg,
      },
      dark: {
        accent: '#fb923c',
        secondary: '#dc2626',
        surfaceTint: '#29160d',
        border: '#7c3a1d',
        particle: '#f97316',
        rim: '#fed7aa',
      },
      light: {
        accent: '#c2410c',
        secondary: '#d97706',
        surfaceTint: '#ffedd5',
        border: '#e9bfa0',
        particle: '#ea580c',
        rim: '#fffbeb',
      },
    },
    terminal: {
      description: base.description,
      badgeIcon: 'terminal',
      typography: 'mono',
      chromeStyle: 'sharp',
      backdrop: 'scanlines',
      composerTop: 'glow-rail',
      windowBottom: 'bezel',
      particles: {
        kind: 'glyphs',
        direction: 'down',
        glyphs: ['0', '1', '>', 'λ', '_', '◈'],
        density: 1,
        speed: 1,
        sizeScale: 1,
        glow: true,
      },
      effectsLabel: 'CRT effects',
      surfaces: {
        radius: 'sharp',
        borderWidth: 'thin',
        borderStyle: 'solid',
        surfaceOpacity: 0.14,
        shadowDepth: 'neon',
        messageStyle: 'terminal',
        cursorBlink: true,
      },
      dark: {
        accent: '#4ade80',
        secondary: '#22c55e',
        surfaceTint: '#061a0e',
        border: '#1d5c35',
        particle: '#4ade80',
        rim: '#86efac',
      },
      light: {
        accent: '#15803d',
        secondary: '#16a34a',
        surfaceTint: '#dcfce7',
        border: '#9bd3ae',
        particle: '#16a34a',
        rim: '#ffffff',
      },
    },
    synthwave: {
      description: base.description,
      badgeIcon: 'zap',
      typography: 'display',
      chromeStyle: 'neon',
      backdrop: 'sunset',
      composerTop: 'neon-bar',
      windowBottom: 'synth-grid',
      particles: {
        kind: 'diamonds',
        direction: 'float',
        density: 1,
        speed: 1,
        sizeScale: 1.1,
        glow: true,
      },
      effectsLabel: 'Neon pulse',
      fonts: { headingTracking: 'wide', headingUppercase: true, headingWeight: 'bold' },
      surfaces: {
        radius: 'crisp',
        borderWidth: 'thin',
        borderStyle: 'solid',
        glassBlur: 10,
        surfaceOpacity: 0.2,
        shadowDepth: 'neon',
        messageStyle: 'outlined',
        brandText: 'OUTRUN',
      },
      pattern: { kind: 'grid', scale: 36, opacity: 0.08 },
      dark: {
        accent: '#f43f5e',
        secondary: '#22d3ee',
        surfaceTint: '#250b3b',
        border: '#9d174d',
        particle: '#67e8f9',
        rim: '#fda4af',
        background: '#0d061b',
        sidebar: '#090413',
        card: '#180a2e',
      },
      light: {
        accent: '#be185d',
        secondary: '#0891b2',
        surfaceTint: '#fce7f3',
        border: '#f0abfc',
        particle: '#06b6d4',
        rim: '#ffffff',
      },
    },
    blueprint: {
      description: base.description,
      badgeIcon: 'compass',
      typography: 'mono',
      chromeStyle: 'sharp',
      backdrop: 'grid',
      composerTop: 'blueprint-ticks',
      windowBottom: 'bezel',
      particles: {
        kind: 'glyphs',
        direction: 'float',
        glyphs: ['+', '⌖', '┼', '△', '□'],
        density: 0.7,
        speed: 0.8,
        sizeScale: 1,
        glow: false,
      },
      effectsLabel: 'Drafting lines',
      fonts: { headingTracking: 'wide', headingUppercase: true },
      surfaces: {
        radius: 'sharp',
        borderWidth: 'hairline',
        borderStyle: 'dashed',
        surfaceOpacity: 0.16,
        shadowDepth: 'none',
        messageStyle: 'outlined',
        brandText: 'SPEC-01',
      },
      pattern: { kind: 'blueprint', scale: 32, opacity: 0.16 },
      svg: {
        corner: customSkinSvgTemplates.find((item) => item.id === 'corner-reticle')?.svg,
      },
      dark: {
        accent: '#60a5fa',
        secondary: '#38bdf8',
        surfaceTint: '#0b2242',
        border: '#2563eb',
        particle: '#93c5fd',
        rim: '#bae6fd',
        background: '#061529',
        sidebar: '#041020',
        card: '#0b203d',
      },
      light: {
        accent: '#1d4ed8',
        secondary: '#0284c7',
        surfaceTint: '#e6f0ff',
        border: '#93c5fd',
        particle: '#2563eb',
        rim: '#ffffff',
        background: '#f2f7ff',
        sidebar: '#e8f1ff',
        card: '#ffffff',
      },
    },
    paper: {
      description: base.description,
      badgeIcon: 'feather',
      typography: 'serif',
      chromeStyle: 'paper',
      backdrop: 'paper-wash',
      composerTop: 'double-rule',
      windowBottom: 'none',
      particles: {
        kind: 'stars',
        direction: 'float',
        density: 0.65,
        speed: 0.7,
        sizeScale: 0.9,
        glow: false,
      },
      effectsLabel: 'Paper dust',
      fonts: { app: 'Georgia', heading: 'Georgia', headingTracking: 'editorial' },
      surfaces: {
        radius: 'crisp',
        borderWidth: 'thin',
        borderStyle: 'double',
        surfaceOpacity: 0.14,
        shadowDepth: 'soft',
        messageStyle: 'outlined',
      },
      pattern: { kind: 'paper-grain', scale: 24, opacity: 0.1 },
      svg: {
        brandIcon: customSkinSvgTemplates.find((item) => item.id === 'brand-seal')?.svg,
      },
      dark: {
        accent: '#ef4444',
        secondary: '#d97706',
        surfaceTint: '#241e18',
        border: '#5c4f40',
        particle: '#eab308',
        rim: '#f5e6cc',
        background: '#161310',
        sidebar: '#120f0c',
        card: '#1f1a15',
      },
      light: {
        accent: '#b91c1c',
        secondary: '#b45309',
        surfaceTint: '#f6f0e4',
        border: '#d6c8b2',
        particle: '#ca8a04',
        rim: '#fffdf8',
        background: '#faf6ee',
        sidebar: '#f3ecdf',
        card: '#fffdf8',
      },
    },
    obsidian: {
      description: base.description,
      badgeIcon: 'crown',
      typography: 'serif',
      chromeStyle: 'paper',
      backdrop: 'spotlight',
      composerTop: 'double-rule',
      windowBottom: 'none',
      particles: {
        kind: 'sparks',
        direction: 'float',
        density: 0.75,
        speed: 0.75,
        sizeScale: 0.95,
        glow: true,
      },
      effectsLabel: 'Gilded motes',
      fonts: {
        heading: 'Georgia',
        headingTracking: 'editorial',
        headingWeight: 'semibold',
      },
      surfaces: {
        radius: 'crisp',
        borderWidth: 'hairline',
        borderStyle: 'solid',
        surfaceOpacity: 0.14,
        shadowDepth: 'deep',
        messageStyle: 'outlined',
        assistantStyle: 'editorial',
        buttonStyle: 'gradient',
        headerStyle: 'accent-line',
        sidebarStyle: 'accent-rail',
        codeBlockStyle: 'accent-left',
        windowFrame: 'double-frame',
        grain: 0.05,
        brandText: 'NOIR',
      },
      svg: {
        watermark: customSkinSvgTemplates.find((item) => item.id === 'watermark-crest')?.svg,
        watermarkOpacity: 0.05,
        watermarkSize: 220,
        watermarkPosition: 'bottom-right',
      },
      dark: {
        accent: '#f59e0b',
        secondary: '#d97706',
        surfaceTint: '#1b150b',
        border: '#6b5324',
        particle: '#fde68a',
        rim: '#fef3c7',
        background: '#0a0907',
        sidebar: '#070605',
        card: '#14110c',
        action: '#d97706',
        actionForeground: '#0a0907',
      },
      light: {
        accent: '#a16207',
        secondary: '#b45309',
        surfaceTint: '#faf5e6',
        border: '#d9c598',
        particle: '#ca8a04',
        rim: '#fffbeb',
        background: '#fbf9f3',
        sidebar: '#f5efe2',
        card: '#ffffff',
      },
    },
    oceanic: {
      description: base.description,
      badgeIcon: 'anchor',
      typography: 'rounded',
      chromeStyle: 'glass',
      backdrop: 'mesh-gradient',
      composerTop: 'wave-glint',
      windowBottom: 'waves',
      particles: {
        kind: 'bubbles',
        direction: 'up',
        density: 1,
        speed: 0.9,
        sizeScale: 1.05,
        glow: true,
      },
      effectsLabel: 'Ocean drift',
      surfaces: {
        radius: 'rounded',
        borderWidth: 'hairline',
        borderStyle: 'solid',
        glassBlur: 14,
        surfaceOpacity: 0.18,
        shadowDepth: 'soft',
        messageStyle: 'glass',
        assistantStyle: 'glass',
        buttonStyle: 'pill',
        headerStyle: 'glass',
        sidebarStyle: 'floating',
        scrollbarStyle: 'pill',
      },
      pattern: { kind: 'waves', scale: 44, opacity: 0.09 },
      dark: {
        accent: '#06b6d4',
        secondary: '#2dd4bf',
        surfaceTint: '#062638',
        border: '#155e75',
        particle: '#67e8f9',
        rim: '#cffafe',
        background: '#04141f',
        sidebar: '#031019',
        card: '#082030',
      },
      light: {
        accent: '#0891b2',
        secondary: '#0d9488',
        surfaceTint: '#e6f9fc',
        border: '#99dce8',
        particle: '#06b6d4',
        rim: '#ffffff',
      },
    },
    arcade: {
      description: base.description,
      badgeIcon: 'cpu',
      typography: 'mono',
      chromeStyle: 'retro',
      backdrop: 'scanlines',
      composerTop: 'circuit-trace',
      windowBottom: 'bezel',
      particles: {
        kind: 'matrix',
        direction: 'down',
        glyphs: ['0', '1', '>', '█', '▒', ':'],
        density: 0.9,
        speed: 1.05,
        sizeScale: 1,
        glow: true,
      },
      effectsLabel: 'Phosphor glow',
      fonts: { headingTracking: 'wide', headingUppercase: true, headingGlow: true },
      surfaces: {
        radius: 'sharp',
        borderWidth: 'thin',
        borderStyle: 'solid',
        surfaceOpacity: 0.16,
        shadowDepth: 'neon',
        messageStyle: 'terminal',
        assistantStyle: 'left-bar',
        buttonStyle: 'retro-bevel',
        headerStyle: 'accent-line',
        codeBlockStyle: 'terminal',
        focusStyle: 'crisp',
        windowFrame: 'corner-brackets',
        cursorBlink: true,
        brandText: 'CRT-84',
      },
      svg: {
        brandIcon: customSkinSvgTemplates.find((item) => item.id === 'brand-crt')?.svg,
      },
      dark: {
        accent: '#fbbf24',
        secondary: '#f59e0b',
        surfaceTint: '#1f1304',
        border: '#854d0e',
        particle: '#fcd34d',
        rim: '#fef08a',
        background: '#110a02',
        sidebar: '#0b0701',
        card: '#191004',
        foreground: '#fef3c7',
        mutedForeground: '#d4a359',
        action: '#f59e0b',
        actionForeground: '#110a02',
      },
      light: {
        accent: '#b45309',
        secondary: '#d97706',
        surfaceTint: '#fef3c7',
        border: '#dfbe89',
        particle: '#d97706',
        rim: '#fffbeb',
      },
    },
    warcraft: {
      description: base.description,
      badgeIcon: 'shield',
      typography: 'serif',
      chromeStyle: 'retro',
      backdrop: 'vignette',
      composerTop: 'double-rule',
      windowBottom: 'mountains',
      particles: {
        kind: 'embers',
        direction: 'up',
        density: 1,
        speed: 0.95,
        sizeScale: 1.05,
        glow: true,
      },
      soundPack: 'warcraft',
      effectsLabel: 'Arcane & embers',
      surfaces: {
        radius: 'crisp',
        borderWidth: 'thin',
        borderStyle: 'double',
        surfaceOpacity: 0.2,
        shadowDepth: 'deep',
        messageStyle: 'outlined',
        assistantStyle: 'card',
        headerStyle: 'accent-line',
        windowFrame: 'double-frame',
        brandText: 'AZEROTH',
      },
      dark: {
        accent: '#d8ab54',
        secondary: '#38bdf8',
        surfaceTint: '#171a22',
        border: '#4e3f25',
        particle: '#fbbf24',
        rim: '#f5d78e',
        background: '#0e1015',
        sidebar: '#12151d',
        card: '#171a22',
      },
      light: {
        accent: '#9a6b1f',
        secondary: '#2563eb',
        surfaceTint: '#f9f4e7',
        border: '#cdb483',
        particle: '#b45309',
        rim: '#fffdf8',
      },
    },
    'call-of-duty': {
      description: base.description,
      badgeIcon: 'crosshair',
      typography: 'mono',
      chromeStyle: 'sharp',
      backdrop: 'grid',
      composerTop: 'blueprint-ticks',
      windowBottom: 'bezel',
      particles: {
        kind: 'sparks',
        direction: 'diagonal',
        density: 0.85,
        speed: 1.1,
        sizeScale: 0.95,
        glow: true,
      },
      soundPack: 'call-of-duty',
      effectsLabel: 'Tactical HUD',
      surfaces: {
        radius: 'sharp',
        borderWidth: 'thin',
        borderStyle: 'solid',
        surfaceOpacity: 0.18,
        shadowDepth: 'soft',
        messageStyle: 'terminal',
        assistantStyle: 'left-bar',
        buttonStyle: 'sharp',
        headerStyle: 'accent-line',
        windowFrame: 'corner-brackets',
        brandText: 'TAC-OPS',
      },
      dark: {
        accent: '#f59e0b',
        secondary: '#84cc16',
        surfaceTint: '#14181b',
        border: '#2d3638',
        particle: '#a3e635',
        rim: '#fcd34d',
        background: '#0d1011',
        sidebar: '#101315',
        card: '#14181b',
      },
      light: {
        accent: '#b45309',
        secondary: '#4d7c0f',
        surfaceTint: '#f3f5f1',
        border: '#b5bdb0',
        particle: '#4d7c0f',
        rim: '#fcfcfa',
      },
    },
    'gta-6': {
      description: base.description,
      badgeIcon: 'sun',
      typography: 'display',
      chromeStyle: 'neon',
      backdrop: 'sunset',
      composerTop: 'gradient-bar',
      windowBottom: 'cityscape',
      particles: {
        kind: 'sparks',
        direction: 'float',
        density: 1.05,
        speed: 1,
        sizeScale: 1.1,
        glow: true,
      },
      soundPack: 'gta-6',
      effectsLabel: 'Neon & haze',
      surfaces: {
        radius: 'rounded',
        borderWidth: 'hairline',
        borderStyle: 'solid',
        glassBlur: 12,
        surfaceOpacity: 0.2,
        shadowDepth: 'neon',
        messageStyle: 'glass',
        assistantStyle: 'glass',
        buttonStyle: 'gradient',
        headerStyle: 'gradient',
        brandText: 'VICE',
      },
      dark: {
        accent: '#ff4ca8',
        secondary: '#22d3ee',
        surfaceTint: '#171126',
        border: '#47285c',
        particle: '#67e8f9',
        rim: '#ff7a45',
        background: '#0d0915',
        sidebar: '#140e20',
        card: '#171126',
      },
      light: {
        accent: '#db2777',
        secondary: '#06b6d4',
        surfaceTint: '#fff4f0',
        border: '#eab4cf',
        particle: '#0891b2',
        rim: '#ffffff',
      },
    },
    'star-trek-tng': {
      description: base.description,
      badgeIcon: 'compass',
      typography: 'rounded',
      chromeStyle: 'glass',
      backdrop: 'starfield',
      composerTop: 'glow-rail',
      windowBottom: 'horizon',
      particles: {
        kind: 'stars',
        direction: 'drift-right',
        density: 1.1,
        speed: 1.15,
        sizeScale: 1,
        glow: true,
      },
      soundPack: 'star-trek-tng',
      effectsLabel: 'LCARS & warp',
      surfaces: {
        radius: 'pill',
        borderWidth: 'thin',
        borderStyle: 'solid',
        surfaceOpacity: 0.18,
        shadowDepth: 'soft',
        messageStyle: 'tinted',
        assistantStyle: 'left-bar',
        buttonStyle: 'pill',
        sidebarStyle: 'accent-rail',
        headerStyle: 'accent-line',
        brandText: 'LCARS',
      },
      dark: {
        accent: '#ff9933',
        secondary: '#cc99cc',
        surfaceTint: '#101320',
        border: '#2d3250',
        particle: '#9999ff',
        rim: '#ffcc99',
        background: '#05060b',
        sidebar: '#0a0c15',
        card: '#101320',
      },
      light: {
        accent: '#d97706',
        secondary: '#8b5cf6',
        surfaceTint: '#faf7f1',
        border: '#d9c5a3',
        particle: '#6366f1',
        rim: '#ffffff',
      },
    },
  }
  return {
    id,
    name,
    ...templates[builtinId],
    createdBy: 'studio',
  }
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '')
  if (clean.length === 3) {
    return [
      Number.parseInt(clean[0]! + clean[0]!, 16),
      Number.parseInt(clean[1]! + clean[1]!, 16),
      Number.parseInt(clean[2]! + clean[2]!, 16),
    ]
  }
  if (clean.length === 6) {
    return [
      Number.parseInt(clean.slice(0, 2), 16),
      Number.parseInt(clean.slice(2, 4), 16),
      Number.parseInt(clean.slice(4, 6), 16),
    ]
  }
  return null
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)))
  return `#${clamp(r).toString(16).padStart(2, '0')}${clamp(g).toString(16).padStart(2, '0')}${clamp(b).toString(16).padStart(2, '0')}`
}

function mixHex(a: string, b: string, ratio: number): string {
  const rgbA = parseHexRgb(a)
  const rgbB = parseHexRgb(b)
  if (!rgbA || !rgbB) return a
  return rgbToHex(
    rgbA[0] * (1 - ratio) + rgbB[0] * ratio,
    rgbA[1] * (1 - ratio) + rgbB[1] * ratio,
    rgbA[2] * (1 - ratio) + rgbB[2] * ratio,
  )
}

/** Generate a readable, harmonized light-mode palette derived from a dark-mode custom skin palette. */
export function harmonizeLightPalette(dark: CustomSkinPalette): CustomSkinPalette {
  const accent = mixHex(dark.accent, '#0f172a', 0.24)
  const secondary = mixHex(dark.secondary, '#0f172a', 0.22)
  const surfaceTint = mixHex(dark.accent, '#ffffff', 0.88)
  const border = mixHex(dark.accent, '#cbd5e1', 0.62)
  const particle = mixHex(dark.accent, '#1e293b', 0.14)
  return {
    accent,
    secondary,
    surfaceTint,
    border,
    particle,
    rim: '#ffffff',
    ...(dark.background ? { background: mixHex(dark.accent, '#ffffff', 0.96) } : {}),
    ...(dark.sidebar ? { sidebar: mixHex(dark.accent, '#f8fafc', 0.92) } : {}),
    ...(dark.card ? { card: '#ffffff' } : {}),
    ...(dark.foreground ? { foreground: '#111827' } : {}),
    ...(dark.mutedForeground ? { mutedForeground: '#4b5563' } : {}),
    ...(dark.action ? { action: mixHex(dark.action, '#0f172a', 0.2) } : {}),
    ...(dark.actionForeground ? { actionForeground: '#ffffff' } : {}),
    ...(dark.selection ? { selection: mixHex(dark.accent, '#ffffff', 0.82) } : {}),
    ...(dark.codeBackground ? { codeBackground: mixHex(dark.accent, '#f8fafc', 0.94) } : {}),
    ...(dark.ring ? { ring: accent } : {}),
    ...(dark.link ? { link: accent } : {}),
  }
}

export type CustomSkinStarterPreset = {
  id: string
  name: string
  tagline: string
  skin: CustomStudioSkin
}

/** Rich 1-click starter archetypes for Skin Studio demonstrating deep palettes, controls, fonts, and SVGs. */
export const customSkinStarterPresets: readonly CustomSkinStarterPreset[] = [
  {
    id: 'starter-cyberpunk',
    name: 'Cyberpunk Neon',
    tagline: 'Electric cyan & magenta glow, sharp HUD frame, neon buttons, skyline horizon.',
    skin: {
      id: 'custom-cyberpunk-neon',
      name: 'Cyberpunk Neon',
      description:
        'High-voltage neon HUD with sharp corner brackets, skyline silhouette, and luminous controls.',
      badgeIcon: 'orbit',
      typography: 'display',
      chromeStyle: 'neon',
      backdrop: 'nebula',
      composerTop: 'circuit-trace',
      windowBottom: 'cityscape',
      particles: {
        kind: 'sparks',
        direction: 'up',
        density: 1.1,
        speed: 1.2,
        sizeScale: 1,
        opacity: 0.72,
        glow: true,
      },
      effectsLabel: 'Neon charge',
      fonts: {
        headingTracking: 'wide',
        headingUppercase: true,
        headingWeight: 'bold',
        headingGlow: true,
        codeLigatures: true,
      },
      surfaces: {
        radius: 'sharp',
        borderWidth: 'thin',
        borderStyle: 'solid',
        glassBlur: 10,
        surfaceOpacity: 0.2,
        backdropOpacity: 1.15,
        shadowDepth: 'neon',
        messageStyle: 'outlined',
        assistantStyle: 'left-bar',
        buttonStyle: 'glow',
        sidebarStyle: 'accent-rail',
        headerStyle: 'accent-line',
        codeBlockStyle: 'terminal',
        scrollbarStyle: 'thin',
        focusStyle: 'glow',
        windowFrame: 'corner-brackets',
        brandText: 'NET-09',
      },
      pattern: { kind: 'circuit', scale: 48, opacity: 0.1 },
      svg: {
        brandIcon: customSkinSvgTemplates.find((t) => t.id === 'brand-orbit')?.svg,
        watermark: customSkinSvgTemplates.find((t) => t.id === 'watermark-hex')?.svg,
        watermarkOpacity: 0.05,
        watermarkSize: 220,
        watermarkPosition: 'bottom-right',
      },
      dark: {
        accent: '#00f0ff',
        secondary: '#ff2a85',
        surfaceTint: '#140c29',
        border: '#4f2a7f',
        particle: '#67e8f9',
        rim: '#f472b6',
        background: '#090614',
        sidebar: '#06040e',
        card: '#110a24',
        action: '#ff2a85',
        actionForeground: '#ffffff',
        selection: '#2e1652',
        codeBackground: '#070412',
        ring: '#00f0ff',
        link: '#22d3ee',
      },
      light: {
        accent: '#0284c7',
        secondary: '#db2777',
        surfaceTint: '#ecfeff',
        border: '#a5f3fc',
        particle: '#06b6d4',
        rim: '#ffffff',
        action: '#db2777',
        actionForeground: '#ffffff',
      },
      createdBy: 'studio',
    },
  },
  {
    id: 'starter-matcha',
    name: 'Matcha Zen',
    tagline: 'Calm sage & ceramic paper, relaxed serif spacing, botanical accents, film grain.',
    skin: {
      id: 'custom-matcha-zen',
      name: 'Matcha Zen',
      description:
        'Calm botanical workspace with matcha greens, warm paper grain, and editorial typography.',
      badgeIcon: 'leaf',
      typography: 'serif',
      chromeStyle: 'paper',
      backdrop: 'paper-wash',
      composerTop: 'double-rule',
      windowBottom: 'botanical',
      particles: {
        kind: 'leaves',
        direction: 'diagonal',
        density: 0.7,
        speed: 0.75,
        sizeScale: 1.05,
        opacity: 0.48,
        glow: false,
      },
      effectsLabel: 'Tea garden',
      fonts: {
        heading: 'Georgia',
        headingTracking: 'editorial',
        headingWeight: 'medium',
        bodyLineHeight: 'relaxed',
        codeLigatures: true,
      },
      surfaces: {
        radius: 'rounded',
        borderWidth: 'hairline',
        borderStyle: 'solid',
        surfaceOpacity: 0.14,
        grain: 0.08,
        shadowDepth: 'soft',
        messageStyle: 'tinted',
        assistantStyle: 'editorial',
        buttonStyle: 'pill',
        sidebarStyle: 'transparent',
        headerStyle: 'minimal',
        codeBlockStyle: 'accent-left',
        scrollbarStyle: 'thin',
        windowFrame: 'inset-border',
        brandText: 'ZEN',
      },
      pattern: { kind: 'paper-grain', scale: 22, opacity: 0.1 },
      svg: {
        brandIcon: customSkinSvgTemplates.find((t) => t.id === 'brand-lotus')?.svg,
        divider: customSkinSvgTemplates.find((t) => t.id === 'divider-filigree')?.svg,
        dividerHeight: 16,
      },
      dark: {
        accent: '#86efac',
        secondary: '#bef264',
        surfaceTint: '#142117',
        border: '#2d4a35',
        particle: '#bbf7d0',
        rim: '#dcfce7',
        background: '#0e1510',
        sidebar: '#0b110d',
        card: '#162019',
        foreground: '#ecfdf5',
        mutedForeground: '#9cb5a4',
        action: '#4ade80',
        actionForeground: '#07150b',
      },
      light: {
        accent: '#2f6f44',
        secondary: '#65a30d',
        surfaceTint: '#eef6ee',
        border: '#c7dcc8',
        particle: '#4d7c0f',
        rim: '#ffffff',
        background: '#f7f8f3',
        sidebar: '#eff2e8',
        card: '#fdfef9',
        foreground: '#1c2b20',
        mutedForeground: '#576b5c',
      },
      createdBy: 'studio',
    },
  },
  {
    id: 'starter-nordic-glass',
    name: 'Nordic Glass',
    tagline: 'Frosted floating sidebar, liquid glass cards, soft aurora mesh, pill buttons.',
    skin: {
      id: 'custom-nordic-glass',
      name: 'Nordic Glass',
      description:
        'Airy Scandinavian glassmorphism with frosted floating sidebars and glacial light.',
      badgeIcon: 'gem',
      typography: 'rounded',
      chromeStyle: 'glass',
      backdrop: 'mesh-gradient',
      composerTop: 'gradient-bar',
      windowBottom: 'mountains',
      particles: {
        kind: 'snow',
        direction: 'float',
        density: 0.85,
        speed: 0.7,
        sizeScale: 0.9,
        opacity: 0.5,
        glow: true,
      },
      effectsLabel: 'Glacial mist',
      fonts: {
        headingWeight: 'semibold',
        headingTracking: 'tight',
        bodyLineHeight: 'normal',
      },
      surfaces: {
        radius: 'pill',
        borderWidth: 'hairline',
        borderStyle: 'solid',
        glassBlur: 18,
        surfaceOpacity: 0.2,
        shadowDepth: 'deep',
        messageStyle: 'glass',
        assistantStyle: 'glass',
        buttonStyle: 'pill',
        sidebarStyle: 'floating',
        headerStyle: 'glass',
        codeBlockStyle: 'floating',
        scrollbarStyle: 'pill',
        focusStyle: 'glow',
        windowFrame: 'top-bar',
      },
      pattern: { kind: 'topography', scale: 64, opacity: 0.08 },
      dark: {
        accent: '#7dd3fc',
        secondary: '#a5b4fc',
        surfaceTint: '#111e33',
        border: '#334e75',
        particle: '#e0f2fe',
        rim: '#f0f9ff',
        background: '#0b1220',
        sidebar: '#0e172a',
        card: '#132038',
      },
      light: {
        accent: '#0284c7',
        secondary: '#6366f1',
        surfaceTint: '#eff6ff',
        border: '#c7d2fe',
        particle: '#38bdf8',
        rim: '#ffffff',
        background: '#f5f8ff',
        sidebar: '#edf2fe',
        card: '#ffffff',
      },
      createdBy: 'studio',
    },
  },
  {
    id: 'starter-brutalist',
    name: 'Brutalist Print',
    tagline: 'Razor-sharp 2px borders, hard offset buttons, halftone backdrop, bold editorial ink.',
    skin: {
      id: 'custom-brutalist-print',
      name: 'Brutalist Print',
      description:
        'High-contrast graphic print aesthetic with hard shadows, halftone dots, and bold type.',
      badgeIcon: 'layers',
      typography: 'display',
      chromeStyle: 'retro',
      backdrop: 'halftone',
      composerTop: 'ribbon',
      windowBottom: 'none',
      particles: { kind: 'none', direction: 'float' },
      effectsLabel: 'Print ink',
      fonts: {
        headingWeight: 'bold',
        headingTracking: 'tight',
        headingUppercase: true,
        bodyTracking: 'normal',
      },
      surfaces: {
        radius: 'sharp',
        borderWidth: 'medium',
        borderStyle: 'solid',
        surfaceOpacity: 0.12,
        grain: 0.06,
        shadowDepth: 'none',
        messageStyle: 'outlined',
        assistantStyle: 'card',
        buttonStyle: 'retro-bevel',
        sidebarStyle: 'bordered',
        headerStyle: 'accent-line',
        codeBlockStyle: 'accent-left',
        scrollbarStyle: 'thin',
        focusStyle: 'crisp',
        windowFrame: 'inset-border',
        brandText: 'PRINT',
      },
      pattern: { kind: 'crosshatch', scale: 28, opacity: 0.08 },
      dark: {
        accent: '#facc15',
        secondary: '#fb7185',
        surfaceTint: '#1c1917',
        border: '#facc15',
        particle: '#fde047',
        rim: '#fef08a',
        background: '#111111',
        sidebar: '#171717',
        card: '#1c1c1c',
        foreground: '#fafafa',
        action: '#facc15',
        actionForeground: '#111111',
      },
      light: {
        accent: '#dc2626',
        secondary: '#111827',
        surfaceTint: '#fef2f2',
        border: '#18181b',
        particle: '#dc2626',
        rim: '#ffffff',
        background: '#fafaf9',
        sidebar: '#f5f5f4',
        card: '#ffffff',
        foreground: '#09090b',
        action: '#dc2626',
        actionForeground: '#ffffff',
      },
      createdBy: 'studio',
    },
  },
  {
    id: 'starter-starlight',
    name: 'Starlight Nebula',
    tagline: 'Deep cosmos nebula, swirling rings & stars, compass watermark, gradient buttons.',
    skin: {
      id: 'custom-starlight-nebula',
      name: 'Starlight Nebula',
      description:
        'Celestial indigo workspace with nebula light, swirling star rings, and luminous headings.',
      badgeIcon: 'rocket',
      typography: 'default',
      chromeStyle: 'glass',
      backdrop: 'nebula',
      composerTop: 'gradient-bar',
      windowBottom: 'dunes',
      particles: {
        kind: 'rings',
        direction: 'swirl',
        density: 0.9,
        speed: 0.85,
        sizeScale: 1.15,
        opacity: 0.56,
        glow: true,
      },
      effectsLabel: 'Starfield',
      fonts: {
        headingWeight: 'semibold',
        headingTracking: 'wide',
        headingGlow: true,
      },
      surfaces: {
        radius: 'rounded',
        borderWidth: 'hairline',
        borderStyle: 'solid',
        glassBlur: 12,
        surfaceOpacity: 0.18,
        backdropOpacity: 1.2,
        shadowDepth: 'neon',
        messageStyle: 'glass',
        assistantStyle: 'left-bar',
        buttonStyle: 'gradient',
        sidebarStyle: 'accent-rail',
        headerStyle: 'gradient',
        codeBlockStyle: 'tinted',
        scrollbarStyle: 'pill',
        focusStyle: 'glow',
        windowFrame: 'top-bar',
      },
      pattern: { kind: 'stars', scale: 56, opacity: 0.14 },
      svg: {
        watermark: customSkinSvgTemplates.find((t) => t.id === 'watermark-compass')?.svg,
        watermarkOpacity: 0.05,
        watermarkSize: 240,
        watermarkPosition: 'bottom-right',
      },
      dark: {
        accent: '#a78bfa',
        secondary: '#38bdf8',
        surfaceTint: '#161133',
        border: '#4c3a8a',
        particle: '#e0e7ff',
        rim: '#c4b5fd',
        background: '#080716',
        sidebar: '#060512',
        card: '#110e29',
        action: '#8b5cf6',
        actionForeground: '#ffffff',
      },
      light: {
        accent: '#6d28d9',
        secondary: '#0284c7',
        surfaceTint: '#f5f3ff',
        border: '#ddd6fe',
        particle: '#7c3aed',
        rim: '#ffffff',
      },
      createdBy: 'studio',
    },
  },
  {
    id: 'starter-obsidian',
    name: 'Obsidian Gold',
    tagline: 'Lacquer black, champagne gold rim, atelier crest watermark, editorial serif.',
    skin: createCustomSkinFromBuiltin('obsidian', 'Obsidian Gold'),
  },
  {
    id: 'starter-oceanic',
    name: 'Deep Sea Glass',
    tagline: 'Abyssal cyan caustics, rising bubbles, floating glass sidebar, ocean waves.',
    skin: createCustomSkinFromBuiltin('oceanic', 'Deep Sea Glass'),
  },
  {
    id: 'starter-arcade',
    name: 'CRT Amber',
    tagline:
      'Warm vintage amber phosphor, retro bevel buttons, HUD corner brackets, matrix glyphs.',
    skin: createCustomSkinFromBuiltin('arcade', 'CRT Amber'),
  },
]

/** Concise schema reference returned by studio_ui skin-read so agents can author deep custom skins. */
export function customSkinSchemaGuide() {
  return {
    id: 'custom-<slug> (optional; auto-generated from name)',
    name: 'Display name (1-64 chars)',
    description: 'Short description (1-200 chars)',
    badgeIcon: [...customSkinBadgeIcons],
    typography: [...customSkinTypographies],
    chromeStyle: [...customSkinChromeStyles],
    backdrop: [...customSkinBackdrops],
    composerTop: [...customSkinComposerTops],
    windowBottom: [...customSkinWindowBottoms],
    particles: {
      kind: [...customSkinParticleKinds],
      direction: [...customSkinParticleDirections],
      glyphs:
        'Optional array of up to 12 short symbols (1-4 chars) when kind is "glyphs" or "matrix"',
      density: 'Optional number 0.25-2.0',
      speed: 'Optional number 0.4-2.5',
      sizeScale: 'Optional number 0.5-2.2',
      opacity: 'Optional number 0.1-1.0',
      glow: 'Optional boolean',
    },
    surfaces: {
      radius: [...customSkinRadiusPresets],
      borderWidth: [...customSkinBorderWidths],
      borderStyle: [...customSkinBorderStyles],
      glassBlur: 'Optional number 0-24 (px backdrop blur)',
      surfaceOpacity: 'Optional number 0.04-0.5 (chrome wash strength)',
      backdropOpacity: 'Optional number 0.2-1.5 (atmosphere intensity)',
      grain: 'Optional number 0-0.25 (film/paper grain texture)',
      shadowDepth: [...customSkinShadowDepths],
      messageStyle: [...customSkinMessageStyles],
      assistantStyle: [...customSkinAssistantStyles],
      buttonStyle: [...customSkinButtonStyles],
      sidebarStyle: [...customSkinSidebarStyles],
      headerStyle: [...customSkinHeaderStyles],
      codeBlockStyle: [...customSkinCodeBlockStyles],
      scrollbarStyle: [...customSkinScrollbarStyles],
      focusStyle: [...customSkinFocusStyles],
      windowFrame: [...customSkinWindowFrames],
      cursorBlink: 'Optional boolean (blinking titlebar cursor)',
      brandText: 'Optional short badge beside titlebar name (1-24 chars)',
    },
    pattern: {
      kind: [...customSkinPatternKinds],
      scale: 'Optional number 12-120 (px tile size)',
      opacity: 'Optional number 0.02-0.45',
      svg: 'Optional sanitized <svg> tile markup when kind is "custom-svg" (can use var(--skin-custom-*))',
    },
    fonts: {
      app: 'Optional UI font family name (installed font or embedded fontFace family)',
      heading: 'Optional display/heading font family name',
      code: 'Optional monospace/code font family name',
      headingWeight: [...customSkinHeadingWeights],
      headingTracking: [...customSkinHeadingTrackings],
      headingUppercase: 'Optional boolean',
      headingItalic: 'Optional boolean',
      headingGlow: 'Optional boolean',
      bodyLineHeight: [...customSkinBodyLineHeights],
      bodyTracking: [...customSkinBodyTrackings],
      codeLigatures: 'Optional boolean',
      scale: 'Optional number 0.9-1.15 (UI font size multiplier)',
      fontFaces:
        'Optional array (max 3) of { family, dataUrl: "data:font/woff2;base64,...", weight?, style? } (<=180KB each)',
    },
    svg: {
      brandIcon: 'Optional sanitized <svg> replacing the titlebar emblem (24x24 viewBox)',
      topBanner: 'Optional sanitized <svg> spanning below the titlebar (e.g. 1200x28 viewBox)',
      corner:
        'Optional sanitized <svg> rendered in top corners (mirrored unless cornerMirror: false)',
      cornerMirror: 'Optional boolean (default true)',
      cornerSize: 'Optional number 48-240 (px)',
      composerTop:
        'Optional sanitized <svg> draped across composer top when composerTop is "custom-svg"',
      composerTopHeight: 'Optional number 6-36 (px)',
      windowBottom:
        'Optional sanitized <svg> along window bottom when windowBottom is "custom-svg"',
      windowBottomHeight: 'Optional number 24-150 (px)',
      particle: 'Optional sanitized <svg> shape rendered per particle when particles.kind is "svg"',
      watermark: 'Optional sanitized <svg> background emblem watermark',
      watermarkOpacity: 'Optional number 0.02-0.3',
      watermarkSize: 'Optional number 80-420 (px)',
      watermarkPosition: [...customSkinWatermarkPositions],
      divider: 'Optional sanitized <svg> decorative divider ornament',
      dividerHeight: 'Optional number 8-32 (px)',
    },
    soundPack: [...customSkinSoundPacks],
    effectsLabel: 'Optional label for intensity picker (e.g. "Petals", "Embers")',
    dark: {
      accent: '#hex (required)',
      secondary: '#hex (required)',
      surfaceTint: '#hex (required)',
      border: '#hex (required)',
      particle: '#hex (required)',
      rim: '#hex (required)',
      background: '#hex (optional full canvas override)',
      sidebar: '#hex (optional sidebar override)',
      card: '#hex (optional card/popover override)',
      foreground: '#hex (optional primary text override)',
      mutedForeground: '#hex (optional secondary text override)',
      action: '#hex (optional primary button override)',
      actionForeground: '#hex (optional button label override)',
      selection: '#hex (optional selection highlight override)',
      codeBackground: '#hex (optional code block surface override)',
      ring: '#hex (optional focus ring override)',
      link: '#hex (optional link color override)',
    },
    light: {
      accent: '#hex (required)',
      secondary: '#hex (required)',
      surfaceTint: '#hex (required)',
      border: '#hex (required)',
      particle: '#hex (required)',
      rim: '#hex (required)',
      background: '#hex (optional)',
      sidebar: '#hex (optional)',
      card: '#hex (optional)',
      foreground: '#hex (optional)',
      mutedForeground: '#hex (optional)',
      action: '#hex (optional)',
      actionForeground: '#hex (optional)',
      selection: '#hex (optional)',
      codeBackground: '#hex (optional)',
      ring: '#hex (optional)',
      link: '#hex (optional)',
    },
  }
}

export function buildAgentSkinPrompt(idea: string) {
  const trimmed = idea.trim()
  const request =
    trimmed || 'a cozy twilight studio skin with custom SVGs, custom typography, and crisp contrast'
  return [
    `Create a deep custom Dovo Studio skin inspired by: "${request}".`,
    '',
    'If the `studio_ui` tool is available in this session:',
    '1. Call `studio_ui` with `{ action: "list" }` to get the active Studio session ID.',
    '2. Call `studio_ui` with `{ action: "skin-read", sessionId }` to inspect the full declarative skin schema (including custom SVGs, watermarks, fonts, button/sidebar/header/message/code styles, window frames, patterns, and deep color overrides).',
    '3. Call `studio_ui` with `{ action: "skin-save", sessionId, activate: true, skin: { ... } }` to save and apply the new skin live.',
    '',
    'Craft both `dark` and `light` palettes with readable contrast (including optional `background`, `sidebar`, `card`, `codeBackground`, `selection`, and `foreground` overrides when they elevate the theme), bespoke presentation-only `<svg>` artwork in `svg` (`brandIcon`, `corner`, `composerTop`, `windowBottom`, `watermark`, `divider`, or `particle`, using `var(--skin-custom-accent)` / `var(--skin-custom-secondary)` / `var(--skin-custom-rim)`), intentional `fonts` (`app`, `heading`, `code`, line-height, tracking, italic/glow), `surfaces` (button/sidebar/header/message/assistant/codeBlock/scrollbar/focus styles, windowFrame, grain), `pattern`, and tuned `particles`.',
    'If `studio_ui` is not enabled, output the complete validated JSON skin object so I can paste it into Settings → Appearance → Skin → Import JSON.',
  ].join('\n')
}

let pendingAgentPrompt: string | null = null

export function queueAgentPrompt(text: string) {
  const trimmed = text.trim()
  if (trimmed) pendingAgentPrompt = trimmed
}

export function consumeQueuedAgentPrompt(): string | null {
  const next = pendingAgentPrompt
  pendingAgentPrompt = null
  return next
}

const skinWindowChromeColors: Record<
  Exclude<BuiltinStudioSkinId, 'none'>,
  Record<'dark' | 'light', { background: string; symbol: string }>
> = {
  winter: {
    dark: { background: '#0b1626', symbol: '#93c5e6' },
    light: { background: '#e7f2fc', symbol: '#3b678e' },
  },
  spring: {
    dark: { background: '#17111c', symbol: '#f4a7c5' },
    light: { background: '#fdf2f6', symbol: '#9d3d68' },
  },
  summer: {
    dark: { background: '#19130f', symbol: '#ccb092' },
    light: { background: '#f7efe0', symbol: '#7c5d3f' },
  },
  autumn: {
    dark: { background: '#1c120b', symbol: '#e59f67' },
    light: { background: '#faf0e6', symbol: '#8c4a1d' },
  },
  terminal: {
    dark: { background: '#07110b', symbol: '#66bd82' },
    light: { background: '#e8f4eb', symbol: '#2b6a42' },
  },
  synthwave: {
    dark: { background: '#120824', symbol: '#f086d6' },
    light: { background: '#f7ecff', symbol: '#7e2fa8' },
  },
  blueprint: {
    dark: { background: '#08182e', symbol: '#7cc4fa' },
    light: { background: '#e8f3ff', symbol: '#1f5799' },
  },
  paper: {
    dark: { background: '#191613', symbol: '#d4c3aa' },
    light: { background: '#f5efe2', symbol: '#6e5842' },
  },
  obsidian: {
    dark: { background: '#0d0b08', symbol: '#e2b969' },
    light: { background: '#f7f1e3', symbol: '#7c5b1b' },
  },
  oceanic: {
    dark: { background: '#051926', symbol: '#67d8e8' },
    light: { background: '#e6f8fb', symbol: '#136b7d' },
  },
  arcade: {
    dark: { background: '#140c03', symbol: '#f3be53' },
    light: { background: '#fbf1dc', symbol: '#8c530c' },
  },
  warcraft: {
    dark: { background: '#14171f', symbol: '#c8b288' },
    light: { background: '#efe5ce', symbol: '#6b5332' },
  },
  'call-of-duty': {
    dark: { background: '#101315', symbol: '#9aa7a0' },
    light: { background: '#e7eae4', symbol: '#4d594c' },
  },
  'gta-6': {
    dark: { background: '#140e20', symbol: '#c89bc9' },
    light: { background: '#fbe8f2', symbol: '#7f4574' },
  },
  'star-trek-tng': {
    dark: { background: '#0a0c15', symbol: '#b8b4e6' },
    light: { background: '#f3eee4', symbol: '#665080' },
  },
}

/** Native window titlebar / caption colors matching a built-in skin when high contrast is off. */
export function resolveSkinWindowColors(
  skin: StudioSkinId,
  mode: 'dark' | 'light',
  highContrast: boolean,
): { background: string; symbol: string } | null {
  if (highContrast || skin === 'none') return null
  if (!isBuiltinStudioSkinId(skin)) return null
  return skinWindowChromeColors[skin][mode]
}
