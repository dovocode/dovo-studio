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

function createMobileColors(
  palette: StudioThemeId,
  mode: StudioThemeMode,
  accessibility: { highContrast?: boolean; colorVision?: 'default' | 'blue-orange' } = {},
) {
  const tokens = accessibleThemeColors(
    studioThemes[palette][mode],
    mode,
    !!accessibility.highContrast,
  )
  const status = statusColors(mode, accessibility.colorVision, accessibility.highContrast)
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
}): MobileTypography {
  const os = platformOs()
  const monoChoice = options?.monospaceFontFamily === nerdFontFamily ? 'bundled-nerd' : 'system'
  const mono =
    os === 'web'
      ? options?.monospaceFontFamily || 'ui-monospace, SFMono-Regular, Menlo, monospace'
      : nativeTerminalFontFamily(os === 'android' ? 'android' : 'ios', monoChoice) ||
        (os === 'ios' ? 'Menlo' : 'monospace')
  const uiChoice = options?.uiFontFamily ?? ''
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
  const baseColors = createMobileColors(palette, mode, accessibility)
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
    : skin === 'spring' || skin === 'autumn' || skin === 'paper' || skin === 'obsidian'
      ? 'serif'
      : skin === 'terminal' || skin === 'blueprint' || skin === 'arcade'
        ? 'mono'
        : skin === 'oceanic'
          ? 'rounded'
          : undefined
  const baseTypography = resolveMobileTypography({
    ...accessibility,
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
      : skin === 'winter'
        ? mode === 'dark'
          ? 'rgba(186, 230, 253, 0.24)'
          : 'rgba(56, 189, 248, 0.34)'
        : skin === 'spring'
          ? mode === 'dark'
            ? 'rgba(244, 114, 182, 0.28)'
            : 'rgba(219, 39, 119, 0.32)'
          : skin === 'summer'
            ? mode === 'dark'
              ? 'rgba(251, 191, 36, 0.26)'
              : 'rgba(245, 158, 11, 0.34)'
            : skin === 'autumn'
              ? mode === 'dark'
                ? 'rgba(251, 146, 60, 0.28)'
                : 'rgba(194, 65, 12, 0.32)'
              : skin === 'terminal'
                ? mode === 'dark'
                  ? 'rgba(74, 222, 128, 0.32)'
                  : 'rgba(22, 163, 74, 0.34)'
                : skin === 'synthwave'
                  ? mode === 'dark'
                    ? 'rgba(244, 63, 94, 0.36)'
                    : 'rgba(190, 24, 93, 0.34)'
                  : skin === 'blueprint'
                    ? mode === 'dark'
                      ? 'rgba(96, 165, 250, 0.36)'
                      : 'rgba(29, 78, 216, 0.34)'
                    : skin === 'paper'
                      ? mode === 'dark'
                        ? 'rgba(168, 152, 126, 0.34)'
                        : 'rgba(184, 166, 141, 0.5)'
                      : skin === 'obsidian'
                        ? mode === 'dark'
                          ? 'rgba(245, 158, 11, 0.36)'
                          : 'rgba(161, 98, 7, 0.34)'
                        : skin === 'oceanic'
                          ? mode === 'dark'
                            ? 'rgba(6, 182, 212, 0.38)'
                            : 'rgba(8, 145, 178, 0.34)'
                          : skin === 'arcade'
                            ? mode === 'dark'
                              ? 'rgba(251, 191, 36, 0.42)'
                              : 'rgba(180, 83, 9, 0.36)'
                            : colors.border
  const cardRadius = customSkin?.surfaces?.radius
    ? customSkin.surfaces.radius === 'sharp'
      ? 4
      : customSkin.surfaces.radius === 'crisp'
        ? 8
        : customSkin.surfaces.radius === 'pill'
          ? 22
          : designTokens.radius.card
    : skin === 'terminal' ||
        skin === 'blueprint' ||
        skin === 'arcade' ||
        customSkin?.chromeStyle === 'sharp' ||
        customSkin?.chromeStyle === 'retro'
      ? 6
      : skin === 'synthwave' || skin === 'paper' || skin === 'obsidian'
        ? 8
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
      borderRadius: designTokens.radius.control,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 16,
      minHeight: 44,
      backgroundColor: colors.surface,
    },
  })
}
