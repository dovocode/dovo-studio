import { useLayoutEffect } from 'react'
import {
  useAppPreferences,
  useResolvedTheme,
  useStudioTheme,
  fontStack,
  systemAppFont,
  systemMonoFont,
  statusColors,
  resolveStudioSkin,
  resolveSkinWindowColors,
} from '@dovo/studio-core'

/** Colours for native window chrome the document cannot paint: the title bar strip and the
 * caption buttons on Windows and Linux. */
export type WindowColors = { background: string; symbol: string }
/** Applies Settings → Appearance to the document; "System" follows the OS live. The desktop
 * app receives the title bar palette so its native window controls follow the theme. */
export function useAppearance(onWindowColors?: (colors: WindowColors) => unknown) {
  const {
    themePalette,
    skin,
    skinEffects,
    customSkins,
    themeGlow,
    themeGradients,
    textSize,
    motion,
    chatWidth,
    appFontFamily,
    codeFontFamily,
    colorVision,
    highContrast,
  } = useAppPreferences()
  const mode = useResolvedTheme()
  const colors = useStudioTheme()
  useLayoutEffect(() => {
    const windowColors = resolveSkinWindowColors(skin, mode, highContrast) ?? {
      background: colors.sidebar,
      symbol: colors['muted-foreground'],
    }
    void Promise.resolve(onWindowColors?.(windowColors)).catch((error: unknown) =>
      console.warn('Could not update window colours', error),
    )
  }, [colors, highContrast, mode, onWindowColors, skin])
  useLayoutEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--app-font-family', fontStack(appFontFamily, systemAppFont))
    root.style.setProperty('--code-font-family', fontStack(codeFontFamily, systemMonoFont))
    root.dataset.textSize = textSize
    root.dataset.motion = motion
    root.dataset.highContrast = String(highContrast)
    root.dataset.colorVision = colorVision
    root.dataset.chatWidth = chatWidth
    root.dataset.theme = mode
    root.dataset.themePalette = themePalette
    const resolvedSkin = resolveStudioSkin(skin, customSkins)
    root.dataset.skin = resolvedSkin.kind === 'custom' ? 'custom' : resolvedSkin.id
    root.dataset.skinEffects = skinEffects
    if (resolvedSkin.kind === 'custom') {
      const customPalette = resolvedSkin.skin[mode]
      root.dataset.skinId = resolvedSkin.id
      root.dataset.skinChrome = resolvedSkin.skin.chromeStyle
      root.dataset.skinTypography = resolvedSkin.skin.typography
      root.dataset.skinComposerTop = resolvedSkin.skin.composerTop
      root.style.setProperty('--skin-custom-accent', customPalette.accent)
      root.style.setProperty('--skin-custom-secondary', customPalette.secondary)
      root.style.setProperty('--skin-custom-surface-tint', customPalette.surfaceTint)
      root.style.setProperty('--skin-custom-border', customPalette.border)
      root.style.setProperty('--skin-custom-particle', customPalette.particle)
      root.style.setProperty('--skin-custom-rim', customPalette.rim)
    } else {
      delete root.dataset.skinId
      delete root.dataset.skinChrome
      delete root.dataset.skinTypography
      delete root.dataset.skinComposerTop
      for (const prop of [
        '--skin-custom-accent',
        '--skin-custom-secondary',
        '--skin-custom-surface-tint',
        '--skin-custom-border',
        '--skin-custom-particle',
        '--skin-custom-rim',
      ]) {
        root.style.removeProperty(prop)
      }
    }
    root.dataset.themeGlow = String(themeGlow)
    root.dataset.themeGradients = String(themeGradients)
    root.style.setProperty('--studio-glow-strength', String(themeGlow))
    root.classList.toggle('dark', mode === 'dark')
    for (const [name, value] of Object.entries(colors)) root.style.setProperty(`--${name}`, value)
    root.style.setProperty('--primary-foreground', mode === 'dark' ? colors.background : '#ffffff')
    root.style.setProperty('--muted', colors.card)
    root.style.setProperty('--accent', colors.selection)
    root.style.setProperty('--ring', colors.primary)
    const status = statusColors(mode, colorVision, highContrast)
    for (const name of ['success', 'error', 'warning', 'done'] as const)
      root.style.setProperty(`--status-${name}`, status[name])
    root.style.setProperty('--destructive', status.error)
    root.style.setProperty('--destructive-foreground', status.onError)
  }, [
    mode,
    themePalette,
    skin,
    skinEffects,
    customSkins,
    themeGlow,
    themeGradients,
    colors,
    textSize,
    motion,
    chatWidth,
    appFontFamily,
    codeFontFamily,
    colorVision,
    highContrast,
  ])
}
