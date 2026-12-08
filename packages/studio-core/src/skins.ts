import { Schema } from 'effect'
import { parse, printParseErrorCode, type ParseError } from 'jsonc-parser'
import { decodeResult, mutableArray, mutableStruct } from '@dovo/protocol'

export const studioSkinIds = ['none', 'winter', 'summer', 'terminal'] as const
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
  category: 'default' | 'seasonal' | 'stylistic'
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
    description: 'Northern aurora glow, frosted glacial chrome, and gentle falling snow.',
    category: 'seasonal',
    effects: {
      label: 'Snowfall',
      description: 'Choose frosted chrome only, gentle drift, or a lively flurry.',
      options: {
        minimal: 'Frost only',
        gentle: 'Gentle',
        lively: 'Flurry',
      },
    },
    preview: {
      dark: {
        skyTop: '#06111e',
        skyMid: '#0c2136',
        skyBottom: '#13314d',
        aurora: '#2dd4bf',
        frost: '#bae6fd',
        accent: '#7dd3fc',
        surface: '#0d1d2f',
        border: '#2f5375',
        flake: '#f0f9ff',
        ridge: '#173754',
      },
      light: {
        skyTop: '#dff1ff',
        skyMid: '#edf7ff',
        skyBottom: '#f7fbff',
        aurora: '#38bdf8',
        frost: '#7dd3fc',
        accent: '#0284c7',
        surface: '#ffffff',
        border: '#afd6f2',
        flake: '#ffffff',
        ridge: '#cfe8fb',
      },
    },
  },
  summer: {
    id: 'summer',
    name: 'Summer',
    description: 'Golden-hour sunbeams, breezy coastal waves, and warm drifting fireflies.',
    category: 'seasonal',
    effects: {
      label: 'Sun & fireflies',
      description: 'Choose sunlit chrome only, gentle breeze, or lively summer fireflies.',
      options: {
        minimal: 'Sunlit only',
        gentle: 'Gentle',
        lively: 'Fireflies',
      },
    },
    preview: {
      dark: {
        skyTop: '#1f1108',
        skyMid: '#2b1910',
        skyBottom: '#12222c',
        aurora: '#fb923c',
        frost: '#fde68a',
        accent: '#fbbf24',
        surface: '#211812',
        border: '#664329',
        flake: '#fef08a',
        ridge: '#155e75',
      },
      light: {
        skyTop: '#fff3d6',
        skyMid: '#fff9eb',
        skyBottom: '#e6f7fb',
        aurora: '#fbbf24',
        frost: '#fcd34d',
        accent: '#d97706',
        surface: '#ffffff',
        border: '#f3d299',
        flake: '#f59e0b',
        ridge: '#7dd3fc',
      },
    },
  },
  terminal: {
    id: 'terminal',
    name: 'Terminal',
    description: 'CRT scanlines, phosphor-green console chrome, and sharp monospace framing.',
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
        skyTop: '#030a06',
        skyMid: '#06130b',
        skyBottom: '#040d07',
        aurora: '#22c55e',
        frost: '#86efac',
        accent: '#4ade80',
        surface: '#08170e',
        border: '#1d5c35',
        flake: '#4ade80',
        ridge: '#113a21',
      },
      light: {
        skyTop: '#eaf6ee',
        skyMid: '#f2fbf5',
        skyBottom: '#e3f3e8',
        aurora: '#16a34a',
        frost: '#4ade80',
        accent: '#15803d',
        surface: '#fbfffc',
        border: '#9bd3ae',
        flake: '#16a34a',
        ridge: '#c5e8d1',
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
