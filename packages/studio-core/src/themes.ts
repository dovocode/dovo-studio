import { compiledThemes, semanticColors, themeIds, themeSeeds, type ThemeId } from '@dovo/design'

/** Studio adaptations of the 17 perceptually uniform OKLCH palettes compiled in `@dovo/design`.
 * Keep surface, accent-text and filled-action colors separate for readable contrast. */
export const studioThemeIds = themeIds
export type StudioThemeId = ThemeId
export type StudioThemeMode = 'dark' | 'light'
export type StudioThemeColors = {
  background: string
  foreground: string
  sidebar: string
  card: string
  popover: string
  secondary: string
  'muted-foreground': string
  border: string
  primary: string
  selection: string
  action: string
  'action-foreground': string
  signal: string
  pink: string
  'syntax-function': string
  'syntax-keyword': string
}
export type StudioTheme = {
  name: string
  description: string
  source: string
  url?: string
  dark: StudioThemeColors
  light: StudioThemeColors
}

type StudioThemeMeta = {
  name: string
  description: string
  source: string
  url?: string
}

const themeMetadata: Partial<Record<StudioThemeId, StudioThemeMeta>> = {
  dovo: {
    name: 'Dovo',
    description: 'Graphite & blue',
    source:
      'Dark colors sampled from dovocode.com’s live CSS. Light mode is a Studio adaptation of that brand palette.',
    url: 'https://dovocode.com',
  },
  iris: {
    name: 'Iris',
    description: 'Electric violet',
    source:
      'Original Dovo palette · informed by Dracula’s vivid accents and GitHub’s neutral surfaces.',
  },
  lagoon: {
    name: 'Lagoon',
    description: 'Mint & cyan',
    source: 'Original Dovo palette · neutral surfaces with a mint / cyan accent family.',
  },
  ember: {
    name: 'Ember',
    description: 'Tangerine & amber',
    source: 'Original Dovo palette · brighter orange controls, minimal warm surface tint.',
  },
  cobalt: {
    name: 'Cobalt',
    description: 'Electric blue',
    source: 'Original Dovo palette · informed by Tokyo Night’s blue / cyan color family.',
  },
  github: {
    name: 'GitHub',
    description: 'Blue & green',
    source: 'Inspired by GitHub / Primer. Studio-specific mapping; not an exact GitHub theme.',
    url: 'https://primer-docs-preview.github.com/product/getting-started/foundations/color-usage/',
  },
  tokyo: {
    name: 'Tokyo Night',
    description: 'Midnight & cyan',
    source: 'Adapted from Tokyo Night. Surfaces darkened / lightened for this preview.',
    url: 'https://github.com/tokyo-night/tokyo-night-vscode-theme',
  },
  catppuccin: {
    name: 'Catppuccin',
    description: 'Lavender & peach',
    source:
      'Adapted from Catppuccin Mocha / Latte. Surfaces deepened / whitened; text adjusted for contrast.',
    url: 'https://catppuccin.com/palette/',
  },
  dracula: {
    name: 'Dracula',
    description: 'Purple & pink',
    source:
      'Adapted from Dracula / Alucard. Near-black and near-white surfaces replace the originals.',
    url: 'https://draculatheme.com/spec',
  },
  vscode: {
    name: 'VS Code',
    description: 'Dark & Light Modern',
    source:
      'Based on VS Code Dark Modern / Light Modern, with inherited Dark+ / Light+ syntax colors. Studio-specific component mapping.',
    url: 'https://github.com/microsoft/vscode/tree/main/extensions/theme-defaults/themes',
  },
  codex: {
    name: 'Codex',
    description: 'Neutral & monochrome',
    source:
      'Based on color tokens in the installed ChatGPT / Codex app. Surfaces mapped to Studio; syntax and selection tones adapted.',
    url: 'https://learn.chatgpt.com/docs/reference/settings',
  },
  claude: {
    name: 'Claude',
    description: 'Warm & terracotta',
    source:
      'Based on the installed Claude app’s bundled warm-neutral and terracotta tokens. Accent text and controls adjusted for contrast.',
    url: 'https://claude.com',
  },
  t3code: {
    name: 'T3 Code',
    description: 'Black & bright blue',
    source:
      'Mapped from T3 Code’s published default dark / light theme tokens. Blue text uses its readable update color; syntax adapted for the preview.',
    url: 'https://github.com/pingdotgg/t3code/blob/main/packages/shared/src/themePalettes.ts',
  },
  cursor: {
    name: 'Cursor',
    description: 'Graphite & slate blue',
    source:
      'Adapted from the Cursor Themes for VS Code community reproduction. Alpha borders flattened; muted text adjusted for Studio.',
    url: 'https://github.com/evanlong-me/cursor-themes-vscode',
  },
  nord: {
    name: 'Nord',
    description: 'Arctic slate & frost',
    source: 'Studio adaptation of Nord, with deeper dark surfaces and readable light accents.',
    url: 'https://www.nordtheme.com',
  },
  'rose-pine': {
    name: 'Rosé Pine',
    description: 'Moonlit rose & muted gold',
    source: 'Studio adaptation of Rosé Pine Moon and Dawn, with text adjusted for contrast.',
    url: 'https://rosepinetheme.com/palette/',
  },
  sand: {
    name: 'Sand',
    description: 'Warm stone & bronze',
    source: 'Original Dovo palette with warm neutral surfaces and understated bronze accents.',
  },
}

function pickThemeColors(
  hex: (typeof compiledThemes)[StudioThemeId]['dark']['hex'],
): StudioThemeColors {
  return {
    background: hex.background,
    foreground: hex.foreground,
    sidebar: hex.sidebar,
    card: hex.card,
    popover: hex.popover,
    secondary: hex.secondary,
    'muted-foreground': hex['muted-foreground'],
    border: hex.border,
    primary: hex.primary,
    selection: hex.selection,
    action: hex.action,
    'action-foreground': hex['action-foreground'],
    signal: hex.signal,
    pink: hex.pink,
    'syntax-function': hex['syntax-function'],
    'syntax-keyword': hex['syntax-keyword'],
  }
}

function buildTheme(id: StudioThemeId): StudioTheme {
  const compiled = compiledThemes[id]
  const seed = themeSeeds[id]
  const meta = themeMetadata[id] ?? {
    name: seed.name,
    description: seed.description,
    source: seed.source,
    url: seed.url,
  }
  return {
    ...meta,
    dark: pickThemeColors(compiled.dark.hex),
    light: pickThemeColors(compiled.light.hex),
  }
}

export const studioThemes: Record<StudioThemeId, StudioTheme> = Object.fromEntries(
  studioThemeIds.map((id) => [id, buildTheme(id)]),
) as Record<StudioThemeId, StudioTheme>

/** A Shiki-compatible theme used by both markdown and file/diff viewers. */
function createSyntaxTheme(id: StudioThemeId, mode: StudioThemeMode) {
  const colors = studioThemes[id][mode]
  return {
    name: `dovo-${id}-${mode}`,
    type: mode,
    fg: colors.foreground,
    bg: colors.card,
    colors: {
      'editor.foreground': colors.foreground,
      'editor.background': colors.card,
      'editor.selectionBackground': colors.selection,
      'editorLineNumber.foreground': colors['muted-foreground'],
      'editorGutter.addedBackground': semanticColors[mode].success,
      'editorGutter.deletedBackground': semanticColors[mode].error,
    },
    tokenColors: [
      {
        scope: ['comment', 'punctuation.definition.comment'],
        settings: { foreground: colors['muted-foreground'] },
      },
      { scope: ['keyword', 'storage'], settings: { foreground: colors['syntax-keyword'] } },
      { scope: ['string', 'constant.other.symbol'], settings: { foreground: colors.signal } },
      { scope: ['constant.numeric', 'constant.language'], settings: { foreground: colors.pink } },
      {
        scope: ['entity.name.function', 'support.function'],
        settings: { foreground: colors['syntax-function'] },
      },
      {
        scope: ['entity.name.type', 'entity.name.class', 'support.type'],
        settings: { foreground: colors.primary },
      },
    ],
  }
}
const syntaxThemes = new Map(
  studioThemeIds.map((id) => [
    id,
    {
      light: createSyntaxTheme(id, 'light'),
      dark: createSyntaxTheme(id, 'dark'),
    },
  ]),
)
export function studioSyntaxTheme(id: StudioThemeId, mode: StudioThemeMode) {
  // Every validated palette ID is initialized above.
  const themes = syntaxThemes.get(id)
  if (!themes) throw new Error(`Unknown Studio theme: ${id}`)
  return themes[mode]
}
