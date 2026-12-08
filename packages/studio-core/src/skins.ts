import { Schema } from 'effect'
import { parse, printParseErrorCode, type ParseError } from 'jsonc-parser'
import { decodeResult, mutableArray, mutableStruct } from '@dovo/protocol'

export const studioSkinIds = [
  'none',
  'winter',
  'summer',
  'terminal',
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

export const maxCustomSkins = 20
export const maxCustomSkinBytes = 32 * 1024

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
  'shield',
  'crosshair',
  'compass',
  'crown',
] as const
export type CustomSkinBadgeIcon = (typeof customSkinBadgeIcons)[number]

export const customSkinTypographies = ['default', 'mono', 'serif'] as const
export type CustomSkinTypography = (typeof customSkinTypographies)[number]

export const customSkinChromeStyles = ['soft', 'frosted', 'sharp'] as const
export type CustomSkinChromeStyle = (typeof customSkinChromeStyles)[number]

export const customSkinBackdrops = [
  'none',
  'aurora',
  'sunbeam',
  'scanlines',
  'starfield',
  'mist',
] as const
export type CustomSkinBackdrop = (typeof customSkinBackdrops)[number]

export const customSkinComposerTops = ['none', 'glow-rail', 'snowcap', 'wave-glint'] as const
export type CustomSkinComposerTop = (typeof customSkinComposerTops)[number]

export const customSkinWindowBottoms = ['none', 'snowbank', 'waves', 'horizon', 'bezel'] as const
export type CustomSkinWindowBottom = (typeof customSkinWindowBottoms)[number]

export const customSkinParticleKinds = [
  'none',
  'snow',
  'fireflies',
  'petals',
  'stars',
  'glyphs',
  'embers',
] as const
export type CustomSkinParticleKind = (typeof customSkinParticleKinds)[number]

export const customSkinParticleDirections = ['down', 'up', 'float'] as const
export type CustomSkinParticleDirection = (typeof customSkinParticleDirections)[number]

const hexColorSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value), {
      message: 'Skin colors must be #RGB or #RRGGBB hex strings.',
    }),
  ),
)

const shortText = (max: number) =>
  Schema.String.pipe(Schema.check(Schema.isMinLength(1)), Schema.check(Schema.isMaxLength(max)))

export const customSkinPaletteSchema = mutableStruct({
  accent: hexColorSchema,
  secondary: hexColorSchema,
  surfaceTint: hexColorSchema,
  border: hexColorSchema,
  particle: hexColorSchema,
  rim: hexColorSchema,
})
export type CustomSkinPalette = Schema.Schema.Type<typeof customSkinPaletteSchema>

export const customSkinParticlesSchema = mutableStruct({
  kind: Schema.Literals([...customSkinParticleKinds]),
  direction: Schema.optional(Schema.Literals([...customSkinParticleDirections])),
  glyphs: Schema.optional(
    mutableArray(
      Schema.String.pipe(Schema.check(Schema.isMinLength(1)), Schema.check(Schema.isMaxLength(3))),
    ).pipe(Schema.check(Schema.isMaxLength(8))),
  ),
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
  createdBy: Schema.optional(Schema.Literals(['agent', 'import'])),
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

/** Validate a custom skin JSON object or JSON/JSONC string without running code or raw CSS. */
export function parseCustomStudioSkin(
  input: unknown,
  defaultCreatedBy: 'agent' | 'import' = 'import',
): CustomStudioSkin {
  let raw: unknown = input
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).byteLength > maxCustomSkinBytes)
      throw new Error('Skin definition must be smaller than 32 KB.')
    const errors: ParseError[] = []
    raw = parse(input, errors, { allowTrailingComma: true })
    if (errors.length)
      throw new Error(`Invalid skin JSON: ${printParseErrorCode(errors[0].error)}.`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('Skin definition must be a JSON object.')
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
  }
  if (typeof record.effectsLabel === 'string') {
    const trimmed = record.effectsLabel.trim()
    if (trimmed) normalized.effectsLabel = trimmed
    else delete normalized.effectsLabel
  }
  const result = decodeResult(customStudioSkinSchema, normalized)
  if (!result.success) {
    throw new Error(
      'Invalid custom skin. Provide name, description, valid #RGB/#RRGGBB colors for dark and light palettes, and supported visual tokens.',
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
      skyTop: '#070a10',
      skyMid: skin.dark.surfaceTint,
      skyBottom: '#0d131d',
      aurora: skin.dark.secondary,
      frost: skin.dark.rim,
      accent: skin.dark.accent,
      surface: '#11161f',
      border: skin.dark.border,
      flake: skin.dark.particle,
      ridge: skin.dark.secondary,
    },
    light: {
      skyTop: skin.light.surfaceTint,
      skyMid: '#f7fafc',
      skyBottom: '#eef4f8',
      aurora: skin.light.secondary,
      frost: skin.light.rim,
      accent: skin.light.accent,
      surface: '#ffffff',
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

/** Concise schema reference returned by studio_ui skin-read so agents can author valid skins. */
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
      glyphs: 'Optional array of up to 8 short symbols (1-3 chars each) when kind is "glyphs"',
    },
    soundPack: [...customSkinSoundPacks],
    effectsLabel: 'Optional label for intensity picker (e.g. "Petals", "Embers")',
    dark: {
      accent: '#hex',
      secondary: '#hex',
      surfaceTint: '#hex',
      border: '#hex',
      particle: '#hex',
      rim: '#hex',
    },
    light: {
      accent: '#hex',
      secondary: '#hex',
      surfaceTint: '#hex',
      border: '#hex',
      particle: '#hex',
      rim: '#hex',
    },
  }
}

export function buildAgentSkinPrompt(idea: string) {
  const trimmed = idea.trim()
  const request = trimmed || 'a cozy twilight studio skin with tasteful motion and crisp contrast'
  return [
    `Create a custom Dovo Studio skin inspired by: "${request}".`,
    '',
    'If the `studio_ui` tool is available in this session:',
    '1. Call `studio_ui` with `{ action: "list" }` to get the active Studio session ID.',
    '2. Call `studio_ui` with `{ action: "skin-read", sessionId }` to inspect the declarative skin schema and current skins.',
    '3. Call `studio_ui` with `{ action: "skin-save", sessionId, activate: true, skin: { ... } }` to save and apply the new skin live.',
    '',
    'Design both `dark` and `light` palettes with readable contrast, harmonious colors, and thoughtful choices for `badgeIcon`, `typography`, `chromeStyle`, `backdrop`, `composerTop`, `windowBottom`, and `particles`.',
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
  summer: {
    dark: { background: '#19130f', symbol: '#ccb092' },
    light: { background: '#f7efe0', symbol: '#7c5d3f' },
  },
  terminal: {
    dark: { background: '#07110b', symbol: '#66bd82' },
    light: { background: '#e8f4eb', symbol: '#2b6a42' },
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
