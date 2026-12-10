import { useReducedMotion } from './use-reduced-motion'
import { useAppearanceAccessibility } from './use-appearance-accessibility'
import { resolveCodeTheme } from '@dovo/studio-core/code-themes'
import { useEffect, useMemo, type ReactNode } from 'react'
import { Appearance, useColorScheme, useWindowDimensions } from 'react-native'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { createMobileTheme, MobileThemeContext } from './theme'

export function MobileAppearance({ children }: { children: ReactNode }) {
  const {
    theme,
    themePalette,
    skin,
    skinEffects,
    customSkins,
    codeTheme,
    importedCodeThemes,
    highContrast,
    colorVision,
    uiFontFamily,
    uiTextSize,
    terminalFontFamily,
  } = useMobilePreferences()
  const reduceMotion = useReducedMotion()
  const accessibility = useAppearanceAccessibility()
  const { fontScale } = useWindowDimensions()
  const system = useColorScheme()
  const mode = theme === 'system' ? (system === 'dark' ? 'dark' : 'light') : theme
  const value = useMemo(
    () => ({
      ...createMobileTheme(
        themePalette,
        mode,
        {
          theme: resolveCodeTheme(codeTheme, importedCodeThemes, themePalette, mode),
          custom: codeTheme !== 'app',
        },
        {
          highContrast: highContrast || accessibility.highContrast,
          colorVision,
          reduceTransparency: accessibility.reduceTransparency,
          uiFontFamily,
          uiTextSize,
          monospaceFontFamily: terminalFontFamily,
          skin,
          skinEffects,
          customSkins,
        },
      ),
      reduceMotion,
      fontScale,
    }),
    [
      themePalette,
      skin,
      skinEffects,
      customSkins,
      mode,
      codeTheme,
      importedCodeThemes,
      highContrast,
      colorVision,
      uiFontFamily,
      uiTextSize,
      terminalFontFamily,
      reduceMotion,
      fontScale,
      accessibility.highContrast,
      accessibility.reduceTransparency,
    ],
  )
  useEffect(() => {
    Appearance.setColorScheme(theme === 'system' ? 'unspecified' : theme)
  }, [theme])
  return <MobileThemeContext.Provider value={value}>{children}</MobileThemeContext.Provider>
}
