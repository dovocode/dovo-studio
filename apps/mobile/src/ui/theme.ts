import { designTokens } from '@dovo/design'
import { accessibleThemeColors, statusColors } from '@dovo/studio-core/accessibility'
import { nativeCodeColors, type resolveCodeTheme } from '@dovo/studio-core/code-themes'
import * as ReactNative from 'react-native'
import { createContext, useContext } from 'react'
import { nerdFontFamily } from '@dovo/studio-core/fonts'
import { nativeTerminalFontFamily } from '@dovo/terminal/native-font'
import {
  studioSyntaxTheme,
  studioThemes,
  type StudioThemeId,
  type StudioThemeMode,
} from '@dovo/studio-core/themes'
import {
  defaultStudioSkin,
  defaultStudioSkinEffects,
  resolveStudioSkin,
  type BuiltinStudioSkinId,
  type CustomStudioSkin,
  type StudioSkinEffects,
  type StudioSkinId,
} from '@dovo/studio-core/skins'

const { StyleSheet } = ReactNative
const platformOs = (): string => {
  try {
    return ReactNative.Platform?.OS ?? 'ios'
  } catch {
    return 'ios'
  }
}

const mobileSkinColorOverrides: Record<
  Exclude<BuiltinStudioSkinId, 'none'>,
  Record<
    StudioThemeMode,
    {
      background: string
      surface: string
      elevated: string
      border: string
      text: string
      muted: string
      accent: string
      selection: string
      action: string
      onAccent: string
    }
  >
> = {
  winter: {
    dark: {
      background: '#08111e',
      surface: '#0f1d30',
      elevated: '#12233a',
      border: 'rgba(148, 210, 255, 0.16)',
      text: '#e6f2fc',
      muted: '#8bb0ce',
      accent: '#38bdf8',
      selection: 'rgba(56, 189, 248, 0.16)',
      action: '#0ea5e9',
      onAccent: '#031524',
    },
    light: {
      background: '#f2f7fc',
      surface: '#ffffff',
      elevated: '#ffffff',
      border: 'rgba(14, 116, 174, 0.16)',
      text: '#0d2238',
      muted: '#4c6f91',
      accent: '#0284c7',
      selection: 'rgba(2, 132, 199, 0.12)',
      action: '#0284c7',
      onAccent: '#ffffff',
    },
  },
  spring: {
    dark: {
      background: '#16101b',
      surface: '#211828',
      elevated: '#281d31',
      border: 'rgba(244, 114, 182, 0.2)',
      text: '#fbeff5',
      muted: '#c5a5b9',
      accent: '#f472b6',
      selection: 'rgba(244, 114, 182, 0.17)',
      action: '#ec4899',
      onAccent: '#ffffff',
    },
    light: {
      background: '#fdf5f8',
      surface: '#ffffff',
      elevated: '#ffffff',
      border: 'rgba(219, 39, 119, 0.18)',
      text: '#2d1424',
      muted: '#7d4a65',
      accent: '#db2777',
      selection: 'rgba(219, 39, 119, 0.12)',
      action: '#db2777',
      onAccent: '#ffffff',
    },
  },
  summer: {
    dark: {
      background: '#14100d',
      surface: '#1f1813',
      elevated: '#251d17',
      border: 'rgba(251, 191, 36, 0.15)',
      text: '#f8efe4',
      muted: '#bfa78f',
      accent: '#fbbf24',
      selection: 'rgba(251, 191, 36, 0.16)',
      action: '#f59e0b',
      onAccent: '#1c0f04',
    },
    light: {
      background: '#fbf7ef',
      surface: '#ffffff',
      elevated: '#ffffff',
      border: 'rgba(180, 112, 24, 0.16)',
      text: '#2e1d0f',
      muted: '#7c6044',
      accent: '#d97706',
      selection: 'rgba(217, 119, 6, 0.12)',
      action: '#d97706',
      onAccent: '#ffffff',
    },
  },
  autumn: {
    dark: {
      background: '#18100a',
      surface: '#24180f',
      elevated: '#2b1d13',
      border: 'rgba(251, 146, 60, 0.2)',
      text: '#faf0e6',
      muted: '#c4a488',
      accent: '#fb923c',
      selection: 'rgba(251, 146, 60, 0.17)',
      action: '#ea580c',
      onAccent: '#ffffff',
    },
    light: {
      background: '#fcf6ef',
      surface: '#ffffff',
      elevated: '#ffffff',
      border: 'rgba(194, 65, 12, 0.18)',
      text: '#2c170b',
      muted: '#7d5438',
      accent: '#c2410c',
      selection: 'rgba(194, 65, 12, 0.12)',
      action: '#c2410c',
      onAccent: '#ffffff',
    },
  },
  terminal: {
    dark: {
      background: '#050b07',
      surface: '#0a160f',
      elevated: '#0d1c13',
      border: 'rgba(52, 245, 122, 0.2)',
      text: '#cef5d8',
      muted: '#66a37a',
      accent: '#34f57a',
      selection: 'rgba(52, 245, 122, 0.15)',
      action: '#34f57a',
      onAccent: '#031208',
    },
    light: {
      background: '#f1f7f2',
      surface: '#fafdfb',
      elevated: '#fafdfb',
      border: 'rgba(21, 128, 61, 0.2)',
      text: '#0d2b18',
      muted: '#376d4a',
      accent: '#15803d',
      selection: 'rgba(21, 128, 61, 0.12)',
      action: '#15803d',
      onAccent: '#f2fbf4',
    },
  },
  synthwave: {
    dark: {
      background: '#0d071c',
      surface: '#170d2e',
      elevated: '#1f123c',
      border: 'rgba(244, 63, 94, 0.24)',
      text: '#f8eefe',
      muted: '#b99bd1',
      accent: '#f43f5e',
      selection: 'rgba(244, 63, 94, 0.18)',
      action: '#ec4899',
      onAccent: '#ffffff',
    },
    light: {
      background: '#faf2ff',
      surface: '#ffffff',
      elevated: '#ffffff',
      border: 'rgba(190, 24, 93, 0.18)',
      text: '#240f36',
      muted: '#74488f',
      accent: '#be185d',
      selection: 'rgba(190, 24, 93, 0.12)',
      action: '#be185d',
      onAccent: '#ffffff',
    },
  },
  blueprint: {
    dark: {
      background: '#071426',
      surface: '#0d203a',
      elevated: '#11294a',
      border: 'rgba(96, 165, 250, 0.24)',
      text: '#e6f1fe',
      muted: '#8fb4dc',
      accent: '#60a5fa',
      selection: 'rgba(96, 165, 250, 0.18)',
      action: '#3b82f6',
      onAccent: '#ffffff',
    },
    light: {
      background: '#eff6ff',
      surface: '#ffffff',
      elevated: '#ffffff',
      border: 'rgba(29, 78, 216, 0.2)',
      text: '#0e2447',
      muted: '#46689b',
      accent: '#1d4ed8',
      selection: 'rgba(29, 78, 216, 0.12)',
      action: '#1d4ed8',
      onAccent: '#ffffff',
    },
  },
  paper: {
    dark: {
      background: '#171411',
      surface: '#211d18',
      elevated: '#28231d',
      border: 'rgba(168, 152, 126, 0.24)',
      text: '#f3ece0',
      muted: '#b8a892',
      accent: '#d97706',
      selection: 'rgba(217, 119, 6, 0.16)',
      action: '#b91c1c',
      onAccent: '#fef2f2',
    },
    light: {
      background: '#f7f1e5',
      surface: '#fdfbf6',
      elevated: '#ffffff',
      border: 'rgba(148, 128, 102, 0.28)',
      text: '#231c15',
      muted: '#6e5e4d',
      accent: '#b91c1c',
      selection: 'rgba(185, 28, 28, 0.11)',
      action: '#b91c1c',
      onAccent: '#ffffff',
    },
  },
  obsidian: {
    dark: {
      background: '#0a0907',
      surface: '#14110c',
      elevated: '#1b1610',
      border: 'rgba(245, 158, 11, 0.24)',
      text: '#faf4e6',
      muted: '#bcae92',
      accent: '#f59e0b',
      selection: 'rgba(245, 158, 11, 0.18)',
      action: '#d97706',
      onAccent: '#0a0907',
    },
    light: {
      background: '#fbf9f3',
      surface: '#ffffff',
      elevated: '#ffffff',
      border: 'rgba(161, 98, 7, 0.22)',
      text: '#211a0e',
      muted: '#705e3e',
      accent: '#a16207',
      selection: 'rgba(161, 98, 7, 0.12)',
      action: '#a16207',
      onAccent: '#ffffff',
    },
  },
  oceanic: {
    dark: {
      background: '#04141f',
      surface: '#082030',
      elevated: '#0c2a3e',
      border: 'rgba(6, 182, 212, 0.24)',
      text: '#e6f9fc',
      muted: '#82bac8',
      accent: '#06b6d4',
      selection: 'rgba(6, 182, 212, 0.18)',
      action: '#0891b2',
      onAccent: '#ffffff',
    },
    light: {
      background: '#edfbfd',
      surface: '#ffffff',
      elevated: '#ffffff',
      border: 'rgba(8, 145, 178, 0.2)',
      text: '#082834',
      muted: '#3e6f7e',
      accent: '#0891b2',
      selection: 'rgba(8, 145, 178, 0.12)',
      action: '#0891b2',
      onAccent: '#ffffff',
    },
  },
  arcade: {
    dark: {
      background: '#110a02',
      surface: '#191004',
      elevated: '#221506',
      border: 'rgba(251, 191, 36, 0.28)',
      text: '#fef3c7',
      muted: '#d4a359',
      accent: '#fbbf24',
      selection: 'rgba(251, 191, 36, 0.18)',
      action: '#f59e0b',
      onAccent: '#110a02',
    },
    light: {
      background: '#fdf7eb',
      surface: '#fffdf7',
      elevated: '#ffffff',
      border: 'rgba(180, 83, 9, 0.24)',
      text: '#2b1804',
      muted: '#7d5220',
      accent: '#b45309',
      selection: 'rgba(180, 83, 9, 0.12)',
      action: '#b45309',
      onAccent: '#ffffff',
    },
  },
  warcraft: {
    dark: {
      background: '#0f1116',
      surface: '#191d26',
      elevated: '#1e232e',
      border: 'rgba(216, 171, 84, 0.2)',
      text: '#f2e8d4',
      muted: '#aba18e',
      accent: '#e0b458',
      selection: 'rgba(216, 171, 84, 0.17)',
      action: '#a52424',
      onAccent: '#fef3c7',
    },
    light: {
      background: '#f5efe1',
      surface: '#fcf9f2',
      elevated: '#fffdf8',
      border: 'rgba(154, 107, 31, 0.2)',
      text: '#281e11',
      muted: '#6e593d',
      accent: '#9a6714',
      selection: 'rgba(154, 103, 20, 0.14)',
      action: '#9b1c1c',
      onAccent: '#fef3c7',
    },
  },
  'call-of-duty': {
    dark: {
      background: '#0b0d0f',
      surface: '#15191d',
      elevated: '#1a1f24',
      border: 'rgba(148, 163, 184, 0.16)',
      text: '#e8edf0',
      muted: '#8c9aa0',
      accent: '#f59e0b',
      selection: 'rgba(245, 158, 11, 0.16)',
      action: '#f59e0b',
      onAccent: '#0b0d0f',
    },
    light: {
      background: '#eff1ed',
      surface: '#fafbf9',
      elevated: '#ffffff',
      border: 'rgba(74, 89, 72, 0.18)',
      text: '#171e18',
      muted: '#546153',
      accent: '#b45309',
      selection: 'rgba(180, 83, 9, 0.13)',
      action: '#b45309',
      onAccent: '#ffffff',
    },
  },
  'gta-6': {
    dark: {
      background: '#0d0914',
      surface: '#181126',
      elevated: '#1e1530',
      border: 'rgba(244, 114, 182, 0.16)',
      text: '#f8edf7',
      muted: '#b795be',
      accent: '#ff2e97',
      selection: 'rgba(255, 46, 151, 0.18)',
      action: '#ff2e97',
      onAccent: '#ffffff',
    },
    light: {
      background: '#fdf5f8',
      surface: '#ffffff',
      elevated: '#ffffff',
      border: 'rgba(219, 39, 119, 0.16)',
      text: '#27102f',
      muted: '#7d4a75',
      accent: '#db2777',
      selection: 'rgba(219, 39, 119, 0.12)',
      action: '#db2777',
      onAccent: '#ffffff',
    },
  },
  'star-trek-tng': {
    dark: {
      background: '#06070d',
      surface: '#101321',
      elevated: '#151829',
      border: 'rgba(153, 153, 255, 0.18)',
      text: '#f8e9d6',
      muted: '#a5a6d4',
      accent: '#ff9933',
      selection: 'rgba(255, 153, 51, 0.17)',
      action: '#ff9933',
      onAccent: '#07070c',
    },
    light: {
      background: '#f8f5ee',
      surface: '#ffffff',
      elevated: '#ffffff',
      border: 'rgba(139, 92, 246, 0.18)',
      text: '#1c1528',
      muted: '#66517f',
      accent: '#d97706',
      selection: 'rgba(217, 119, 6, 0.13)',
      action: '#d97706',
      onAccent: '#ffffff',
    },
  },
}

function createMobileColors(
  palette: StudioThemeId,
  mode: StudioThemeMode,
  accessibility: {
    highContrast?: boolean
    colorVision?: 'default' | 'blue-orange'
    skin?: StudioSkinId
  } = {},
) {
  const tokens = accessibleThemeColors(
    studioThemes[palette][mode],
    mode,
    !!accessibility.highContrast,
  )
  const status = statusColors(mode, accessibility.colorVision, accessibility.highContrast)
  const skinOverride =
    !accessibility.highContrast &&
    accessibility.skin &&
    accessibility.skin !== 'none' &&
    Object.hasOwn(mobileSkinColorOverrides, accessibility.skin)
      ? mobileSkinColorOverrides[accessibility.skin as Exclude<BuiltinStudioSkinId, 'none'>][mode]
      : undefined
  if (skinOverride) {
    return {
      ...skinOverride,
      ...status,
      syntaxFunction: tokens['syntax-function'],
      syntaxKeyword: tokens['syntax-keyword'],
    }
  }
  return {
    background: tokens.background,
    surface: tokens.card,
    elevated: tokens.popover,
    border: tokens.border,
    text: tokens.foreground,
    muted: tokens['muted-foreground'],
    accent: tokens.primary,
    selection: tokens.selection,
    action: tokens.action,
    onAccent: tokens['action-foreground'],
    ...status,
    syntaxFunction: tokens['syntax-function'],
    syntaxKeyword: tokens['syntax-keyword'],
  }
}
export type MobileColors = ReturnType<typeof createMobileColors>
export type MobileTypography = {
  fontFamily: string | undefined
  monospaceFontFamily: string
  textSize: number
  textScale: number
}

function resolveMobileTypography(options?: {
  uiFontFamily?: '' | 'rounded' | 'serif' | 'mono'
  uiTextSize?: number
  monospaceFontFamily?: string
  skin?: StudioSkinId
}): MobileTypography {
  const os = platformOs()
  const monoChoice = options?.monospaceFontFamily === nerdFontFamily ? 'bundled-nerd' : 'system'
  const mono =
    os === 'web'
      ? options?.monospaceFontFamily || 'ui-monospace, SFMono-Regular, Menlo, monospace'
      : nativeTerminalFontFamily(os === 'android' ? 'android' : 'ios', monoChoice) ||
        (os === 'ios' ? 'Menlo' : 'monospace')
  const uiChoice =
    options?.uiFontFamily ||
    (options?.skin === 'terminal' ? 'mono' : options?.skin === 'warcraft' ? 'serif' : '')
  const fontFamily =
    uiChoice === 'rounded'
      ? os === 'ios'
        ? 'ui-rounded'
        : os === 'web'
          ? 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif'
          : 'sans-serif-medium'
      : uiChoice === 'serif'
        ? os === 'ios'
          ? 'Georgia'
          : 'serif'
        : uiChoice === 'mono'
          ? mono
          : undefined
  const textSize = Math.max(13, Math.min(20, Math.round(options?.uiTextSize ?? 16)))
  return {
    fontFamily,
    monospaceFontFamily: mono,
    textSize,
    textScale: textSize / 16,
  }
}

export function createMobileTheme(
  palette: StudioThemeId,
  mode: StudioThemeMode,
  code?: { theme: ReturnType<typeof resolveCodeTheme>; custom: boolean },
  accessibility: {
    highContrast?: boolean
    colorVision?: 'default' | 'blue-orange'
    reduceTransparency?: boolean
    uiFontFamily?: '' | 'rounded' | 'serif' | 'mono'
    uiTextSize?: number
    monospaceFontFamily?: string
    skin?: StudioSkinId
    skinEffects?: StudioSkinEffects
    customSkins?: readonly CustomStudioSkin[]
  } = {},
) {
  const customSkins = accessibility.customSkins ?? []
  const resolvedSkin = resolveStudioSkin(accessibility.skin ?? defaultStudioSkin, customSkins)
  const skin = resolvedSkin.id
  const customSkin = resolvedSkin.kind === 'custom' ? resolvedSkin.skin : undefined
  const skinEffects = accessibility.skinEffects ?? defaultStudioSkinEffects
  const baseColors = createMobileColors(palette, mode, { ...accessibility, skin })
  const customPalette = !accessibility.highContrast && customSkin ? customSkin[mode] : undefined
  const colors: MobileColors = customPalette
    ? {
        ...baseColors,
        ...(customPalette.background ? { background: customPalette.background } : {}),
        ...(customPalette.card
          ? { surface: customPalette.card, elevated: customPalette.card }
          : {}),
        ...(customPalette.foreground ? { text: customPalette.foreground } : {}),
        ...(customPalette.mutedForeground ? { muted: customPalette.mutedForeground } : {}),
        ...(customPalette.action
          ? { accent: customPalette.action, action: customPalette.action }
          : {}),
        ...(customPalette.actionForeground ? { onAccent: customPalette.actionForeground } : {}),
        ...(customPalette.selection ? { selection: customPalette.selection } : {}),
        ...(customPalette.ring && !customPalette.action ? { accent: customPalette.ring } : {}),
      }
    : baseColors
  const skinUiFont: '' | 'rounded' | 'serif' | 'mono' | undefined = customSkin
    ? customSkin.typography === 'serif' ||
      customSkin.typography === 'mono' ||
      customSkin.typography === 'rounded'
      ? customSkin.typography
      : undefined
    : skin === 'spring' ||
        skin === 'autumn' ||
        skin === 'paper' ||
        skin === 'obsidian' ||
        skin === 'warcraft'
      ? 'serif'
      : skin === 'terminal' || skin === 'blueprint' || skin === 'arcade'
        ? 'mono'
        : skin === 'oceanic'
          ? 'rounded'
          : undefined
  const baseTypography = resolveMobileTypography({
    ...accessibility,
    skin,
    uiFontFamily: accessibility.uiFontFamily || skinUiFont,
    monospaceFontFamily: customSkin?.fonts?.code || accessibility.monospaceFontFamily,
  })
  const fontScaleMultiplier = customSkin?.fonts?.scale ?? 1
  const typography: MobileTypography = {
    ...baseTypography,
    ...(customSkin?.fonts?.app && !accessibility.uiFontFamily
      ? { fontFamily: customSkin.fonts.app }
      : {}),
    ...(fontScaleMultiplier !== 1
      ? {
          textSize: Math.max(
            13,
            Math.min(22, Math.round(baseTypography.textSize * fontScaleMultiplier)),
          ),
          textScale: baseTypography.textScale * fontScaleMultiplier,
        }
      : {}),
  }
  return {
    palette,
    skin,
    customSkin,
    skinEffects,
    mode,
    highContrast: !!accessibility.highContrast,
    reduceTransparency: accessibility.reduceTransparency ?? true,
    reduceMotion: false,
    colors,
    typography,
    styles: createStyles(colors, !!accessibility.highContrast, skin, customSkin, mode),
    syntaxTheme: code?.theme ?? studioSyntaxTheme(palette, mode),
    code: code
      ? {
          colors: {
            ...nativeCodeColors(code.theme),
            addition: statusColors(
              code.theme.type,
              accessibility.colorVision,
              accessibility.highContrast,
            ).success,
            deletion: statusColors(
              code.theme.type,
              accessibility.colorVision,
              accessibility.highContrast,
            ).error,
          },
          custom: code.custom,
        }
      : undefined,
  }
}
export type MobileTheme = ReturnType<typeof createMobileTheme>
export const MobileThemeContext = createContext(createMobileTheme('dovo', 'dark'))
export const useTheme = () => useContext(MobileThemeContext)

function createStyles(
  colors: MobileColors,
  highContrast: boolean,
  skin: StudioSkinId,
  customSkin: CustomStudioSkin | undefined,
  mode: StudioThemeMode,
) {
  const skinBorderColor = highContrast
    ? colors.border
    : customSkin
      ? customSkin[mode].border
      : colors.border
  const cardRadius = customSkin?.surfaces?.radius
    ? customSkin.surfaces.radius === 'sharp'
      ? 4
      : customSkin.surfaces.radius === 'crisp'
        ? 8
        : customSkin.surfaces.radius === 'pill'
          ? 22
          : designTokens.radius.card
    : skin === 'terminal'
      ? 3
      : skin === 'call-of-duty' || customSkin?.chromeStyle === 'sharp'
        ? 4
        : skin === 'blueprint' || skin === 'arcade' || customSkin?.chromeStyle === 'retro'
          ? 6
          : skin === 'warcraft' || skin === 'synthwave' || skin === 'paper' || skin === 'obsidian'
            ? 8
            : skin === 'star-trek-tng'
              ? 14
              : designTokens.radius.card
  const skinBorderWidth = highContrast
    ? 1
    : customSkin?.surfaces?.borderWidth === 'medium'
      ? 1.5
      : customSkin?.surfaces?.borderWidth === 'thin'
        ? 1
        : skin !== 'none'
          ? StyleSheet.hairlineWidth
          : 0
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, gap: 12 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
    card: {
      backgroundColor: colors.surface,
      borderRadius: cardRadius,
      padding: 12,
      borderWidth: skinBorderWidth,
      borderColor: skinBorderColor,
      boxShadow: 'none',
      gap: 8,
    },
    title: { color: colors.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
    largeTitle: { color: colors.text, fontSize: 30, fontWeight: '700', letterSpacing: -0.6 },
    separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
    sheetFooter: {
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: 12,
      gap: 6,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
      backgroundColor: colors.surface,
    },
    empty: { paddingHorizontal: 24, paddingVertical: 40, alignItems: 'center', gap: 12 },
    listItem: {
      paddingVertical: 8,
      gap: 3,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    text: { color: colors.text, fontSize: 16, lineHeight: 22 },
    chatText: { color: colors.text, fontSize: 17, lineHeight: 25 },
    muted: { color: colors.muted, fontSize: 13, lineHeight: 18 },
    error: { color: colors.error, fontSize: 13, lineHeight: 18 },
    input: {
      color: colors.text,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: skin === 'terminal' ? 2 : designTokens.radius.control,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 16,
      minHeight: 44,
      backgroundColor: colors.surface,
    },
  })
}
