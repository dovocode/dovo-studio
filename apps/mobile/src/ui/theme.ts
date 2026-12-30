import {
  characterSkinSpecs,
  compiledCharacterSkins,
  compiledThemes,
  designTokens,
  oklchToHex,
  type CharacterSkinId,
} from '@dovo/design'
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

const ON_SATURATED_INK = oklchToHex({ l: 0.99, c: 0.004, h: 250 })
const SCRIM_COLOR = `${compiledThemes.dovo.dark.hex.background}80`
const SHADOW_COLOR = `${compiledThemes.dovo.dark.hex.background}30`

/** A quiet fill in a status color. Custom skins may supply colors that take no alpha suffix. */
function toneFill(color: string, fallback: string): string {
  return /^#[0-9a-f]{6}$/i.test(color) ? `${color}1f` : fallback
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
  const shared = {
    onSaturated: ON_SATURATED_INK,
    scrim: SCRIM_COLOR,
    shadow: SHADOW_COLOR,
  }
  if (
    !accessibility.highContrast &&
    accessibility.skin &&
    accessibility.skin !== 'none' &&
    Object.hasOwn(compiledCharacterSkins, accessibility.skin)
  ) {
    const compiled = compiledCharacterSkins[accessibility.skin as CharacterSkinId][mode]
    return {
      background: compiled.hex.background,
      surface: compiled.hex.card,
      elevated: compiled.hex.popover,
      border: compiled.hex.border,
      text: compiled.hex.foreground,
      muted: compiled.hex['muted-foreground'],
      accent: compiled.hex.primary,
      selection: compiled.hex.selection,
      action: compiled.hex.action,
      onAccent: compiled.hex['action-foreground'],
      ...shared,
      ...status,
      syntaxFunction: compiled.hex['syntax-function'],
      syntaxKeyword: compiled.hex['syntax-keyword'],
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
    ...shared,
    ...status,
    syntaxFunction: tokens['syntax-function'],
    syntaxKeyword: tokens['syntax-keyword'],
  }
}
export type MobileColors = ReturnType<typeof createMobileColors>
export { mobileRadii, mobileTypeScale } from './design-tokens'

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
  const builtinSkinSpec =
    skin !== 'none' && Object.hasOwn(characterSkinSpecs, skin)
      ? characterSkinSpecs[skin as CharacterSkinId]
      : undefined
  const skinUiFont: '' | 'rounded' | 'serif' | 'mono' | undefined = customSkin
    ? customSkin.typography === 'serif' ||
      customSkin.typography === 'mono' ||
      customSkin.typography === 'rounded'
      ? customSkin.typography
      : undefined
    : builtinSkinSpec && builtinSkinSpec.typography !== 'sans'
      ? builtinSkinSpec.typography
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
    fontScale: 1,
    colors,
    textColor: { color: colors.text },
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
  const builtinSkinSpec =
    skin !== 'none' && Object.hasOwn(characterSkinSpecs, skin)
      ? characterSkinSpecs[skin as CharacterSkinId]
      : undefined
  const cardRadius = customSkin?.surfaces?.radius
    ? customSkin.surfaces.radius === 'sharp'
      ? 4
      : customSkin.surfaces.radius === 'crisp'
        ? 8
        : customSkin.surfaces.radius === 'pill'
          ? 22
          : designTokens.radius.card
    : customSkin?.chromeStyle === 'sharp'
      ? 4
      : customSkin?.chromeStyle === 'retro'
        ? 6
        : builtinSkinSpec
          ? Math.max(3, Math.round(designTokens.radius.card * builtinSkinSpec.radiusScalar))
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
    /** A card whose state matters shows it as a fill. The default skin draws no card border. */
    toneAccent: {
      backgroundColor: toneFill(colors.accent, colors.selection),
      borderColor: colors.accent,
    },
    toneSuccess: {
      backgroundColor: toneFill(colors.success, colors.selection),
      borderColor: colors.success,
    },
    toneWarning: {
      backgroundColor: toneFill(colors.warning, colors.selection),
      borderColor: colors.warning,
    },
    toneError: {
      backgroundColor: toneFill(colors.error, colors.selection),
      borderColor: colors.error,
    },
    /** Names a screen or a sheet. Headings inside a card use `sectionTitle`. */
    title: { color: colors.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
    sectionTitle: {
      color: colors.text,
      fontSize: 15,
      lineHeight: 20,
      fontWeight: '600',
      letterSpacing: -0.1,
    },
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
    /** Section headings and field labels: sentence case, never tracked capitals. */
    caption: { color: colors.muted, fontSize: 12, lineHeight: 16, fontWeight: '600' },
    error: { color: colors.error, fontSize: 13, lineHeight: 18 },
    input: {
      color: colors.text,
      borderColor: colors.border,
      borderWidth: highContrast ? 1 : StyleSheet.hairlineWidth,
      borderRadius: skin === 'terminal' ? 2 : designTokens.radius.control,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 16,
      minHeight: 44,
      backgroundColor: colors.surface,
    },
  })
}
