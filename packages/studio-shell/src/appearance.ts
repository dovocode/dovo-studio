import { useEffect, useLayoutEffect, useMemo } from 'react'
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
  type CustomSkinBodyLineHeight,
  type CustomSkinBodyTracking,
  type CustomSkinFontFace,
  type CustomSkinHeadingTracking,
  type CustomSkinHeadingWeight,
  type StudioThemeColors,
} from '@dovo/studio-core'
import { skinSvgToCssDataUrl } from '@dovo/studio-core/skin-svg'
import { useSkinPreviewOverride } from './skin-preview-store'

let skinsStylesheetLoader: (() => Promise<unknown>) | null = null
let skinsStylesheetPromise: Promise<unknown> | null = null
let skinsStylesheetRequested = false

/** Register a Vite-bundled lazy CSS loader for skins without pulling CSS into esbuild test harnesses. */
export function registerSkinsStylesheetLoader(loader: () => Promise<unknown>): void {
  skinsStylesheetLoader = loader
  if (skinsStylesheetRequested) ensureSkinsStylesheet()
}

/** Lazy-load the skins stylesheet only when a non-default skin is active or Skin Studio opens. */
export function ensureSkinsStylesheet(): void {
  skinsStylesheetRequested = true
  if (skinsStylesheetPromise || !skinsStylesheetLoader || typeof document === 'undefined') return
  skinsStylesheetPromise = skinsStylesheetLoader().catch(() => {
    skinsStylesheetPromise = null
  })
}

/** Colours for native window chrome the document cannot paint: the title bar strip and the
 * caption buttons on Windows and Linux. */
export type WindowColors = { background: string; symbol: string }

const emptyFontFaces: readonly CustomSkinFontFace[] = []

const headingWeightValues: Record<CustomSkinHeadingWeight, string> = {
  medium: '500',
  semibold: '600',
  bold: '700',
}

const headingTrackingValues: Record<CustomSkinHeadingTracking, string> = {
  tight: '-0.025em',
  normal: '0em',
  wide: '0.07em',
  editorial: '0.015em',
}

const bodyLineHeightValues: Record<CustomSkinBodyLineHeight, string> = {
  compact: '1.38',
  normal: '1.52',
  relaxed: '1.7',
}

const bodyTrackingValues: Record<CustomSkinBodyTracking, string> = {
  tight: '-0.012em',
  normal: '0em',
  wide: '0.024em',
}

function decodeFontDataUrl(dataUrl: string): ArrayBuffer | null {
  const comma = dataUrl.indexOf(',')
  if (comma === -1) return null
  try {
    const binary = globalThis.atob(dataUrl.slice(comma + 1))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes.buffer
  } catch {
    return null
  }
}

const customSkinRootVars = [
  '--skin-custom-accent',
  '--skin-custom-secondary',
  '--skin-custom-surface-tint',
  '--skin-custom-border',
  '--skin-custom-particle',
  '--skin-custom-rim',
  '--skin-custom-code-bg',
  '--skin-custom-link',
  '--skin-glass-blur',
  '--skin-surface-opacity',
  '--skin-backdrop-opacity',
  '--skin-grain-opacity',
  '--skin-heading-font',
  '--skin-heading-weight',
  '--skin-heading-tracking',
  '--skin-body-line-height',
  '--skin-body-tracking',
  '--skin-font-scale',
  '--skin-custom-composer-cap',
  '--skin-custom-composer-cap-height',
] as const

const customSkinDatasetKeys = [
  'skinId',
  'skinChrome',
  'skinTypography',
  'skinComposerTop',
  'skinRadius',
  'skinBorderWidth',
  'skinBorderStyle',
  'skinShadow',
  'skinMessageStyle',
  'skinAssistantStyle',
  'skinButtonStyle',
  'skinSidebarStyle',
  'skinHeaderStyle',
  'skinCodeBlockStyle',
  'skinScrollbarStyle',
  'skinFocusStyle',
  'skinGlassBlur',
  'skinHasHeadingFont',
  'skinHeadingUppercase',
  'skinHeadingItalic',
  'skinHeadingGlow',
  'skinBodyLineHeight',
  'skinBodyTracking',
  'skinCodeLigatures',
  'skinFontScale',
  'skinHasSelection',
  'skinHasLink',
  'skinHasCodeBg',
] as const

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
  const baseColors = useStudioTheme()
  const previewSkin = useSkinPreviewOverride()
  const resolvedSkin = useMemo(
    () =>
      previewSkin
        ? ({ kind: 'custom', id: previewSkin.id, skin: previewSkin } as const)
        : resolveStudioSkin(skin, customSkins),
    [previewSkin, skin, customSkins],
  )

  // Apply optional deep palette overrides from an active custom skin when High Contrast is off.
  const effectiveColors = useMemo<StudioThemeColors>(() => {
    if (highContrast || resolvedSkin.kind !== 'custom') return baseColors
    const palette = resolvedSkin.skin[mode]
    if (
      !palette.background &&
      !palette.sidebar &&
      !palette.card &&
      !palette.foreground &&
      !palette.mutedForeground &&
      !palette.action &&
      !palette.actionForeground &&
      !palette.selection &&
      !palette.ring
    ) {
      return baseColors
    }
    return {
      ...baseColors,
      ...(palette.background ? { background: palette.background } : {}),
      ...(palette.sidebar ? { sidebar: palette.sidebar } : {}),
      ...(palette.card ? { card: palette.card, popover: palette.card } : {}),
      ...(palette.foreground ? { foreground: palette.foreground } : {}),
      ...(palette.mutedForeground ? { 'muted-foreground': palette.mutedForeground } : {}),
      ...(palette.action ? { action: palette.action, primary: palette.action } : {}),
      ...(palette.actionForeground ? { 'action-foreground': palette.actionForeground } : {}),
      ...(palette.selection ? { selection: palette.selection } : {}),
      ...(palette.ring ? { primary: palette.ring } : {}),
    }
  }, [baseColors, highContrast, mode, resolvedSkin])

  // Load any embedded offline font faces from the active custom skin via FontFace API.
  const fontFaces: readonly CustomSkinFontFace[] =
    resolvedSkin.kind === 'custom'
      ? (resolvedSkin.skin.fonts?.fontFaces ?? emptyFontFaces)
      : emptyFontFaces
  const fontFaceKey = useMemo(
    () =>
      fontFaces
        .map(
          (face) =>
            `${face.family}|${face.weight ?? ''}|${face.style ?? ''}|${face.dataUrl.length}|${face.dataUrl.slice(-24)}`,
        )
        .join('\n'),
    [fontFaces],
  )
  useEffect(() => {
    if (
      !fontFaces.length ||
      typeof FontFace === 'undefined' ||
      typeof document === 'undefined' ||
      !document.fonts
    ) {
      return
    }
    let cancelled = false
    const loaded: FontFace[] = []
    for (const face of fontFaces) {
      const buffer = decodeFontDataUrl(face.dataUrl)
      if (!buffer) continue
      try {
        const fontFace = new FontFace(face.family, buffer, {
          weight: face.weight ?? 'normal',
          style: face.style ?? 'normal',
        })
        void fontFace
          .load()
          .then((ready) => {
            if (cancelled) return
            document.fonts.add(ready)
            loaded.push(ready)
          })
          .catch(() => undefined)
      } catch {
        // Skip invalid font payloads safely without blocking appearance updates.
      }
    }
    return () => {
      cancelled = true
      for (const face of loaded) {
        try {
          document.fonts.delete(face)
        } catch {
          // Ignore already removed font faces.
        }
      }
    }
  }, [fontFaceKey, fontFaces])

  useLayoutEffect(() => {
    const windowColors = (resolvedSkin.kind === 'builtin'
      ? resolveSkinWindowColors(skin, mode, highContrast)
      : undefined) ?? {
      background: effectiveColors.sidebar,
      symbol: effectiveColors['muted-foreground'],
    }
    void Promise.resolve(onWindowColors?.(windowColors)).catch((error: unknown) =>
      console.warn('Could not update window colours', error),
    )
  }, [effectiveColors, highContrast, mode, onWindowColors, resolvedSkin.kind, skin])
  useLayoutEffect(() => {
    const root = document.documentElement
    const baseAppStack = fontStack(appFontFamily, systemAppFont)
    const baseCodeStack = fontStack(codeFontFamily, systemMonoFont)
    const customFonts = resolvedSkin.kind === 'custom' ? resolvedSkin.skin.fonts : undefined

    root.style.setProperty(
      '--app-font-family',
      customFonts?.app ? fontStack(customFonts.app, baseAppStack) : baseAppStack,
    )
    root.style.setProperty(
      '--code-font-family',
      customFonts?.code ? fontStack(customFonts.code, baseCodeStack) : baseCodeStack,
    )
    root.dataset.textSize = textSize
    root.dataset.motion = motion
    root.dataset.highContrast = String(highContrast)
    root.dataset.colorVision = colorVision
    root.dataset.chatWidth = chatWidth
    root.dataset.theme = mode
    root.dataset.themePalette = themePalette
    root.dataset.skin = resolvedSkin.kind === 'custom' ? 'custom' : resolvedSkin.id
    root.dataset.skinEffects = skinEffects
    if (resolvedSkin.id !== 'none') ensureSkinsStylesheet()

    if (resolvedSkin.kind === 'custom') {
      const customSkin = resolvedSkin.skin
      const customPalette = customSkin[mode]
      const surfaces = customSkin.surfaces
      const svgSlots = customSkin.svg

      root.dataset.skinId = resolvedSkin.id
      root.dataset.skinChrome = customSkin.chromeStyle
      root.dataset.skinTypography = customSkin.typography
      const effectiveComposerTop =
        svgSlots?.composerTop && customSkin.composerTop === 'custom-svg'
          ? 'custom-svg'
          : customSkin.composerTop
      root.dataset.skinComposerTop = effectiveComposerTop

      if (surfaces?.radius) root.dataset.skinRadius = surfaces.radius
      else delete root.dataset.skinRadius
      if (surfaces?.borderWidth) root.dataset.skinBorderWidth = surfaces.borderWidth
      else delete root.dataset.skinBorderWidth
      if (surfaces?.borderStyle) root.dataset.skinBorderStyle = surfaces.borderStyle
      else delete root.dataset.skinBorderStyle
      if (surfaces?.shadowDepth) root.dataset.skinShadow = surfaces.shadowDepth
      else delete root.dataset.skinShadow
      if (surfaces?.messageStyle) root.dataset.skinMessageStyle = surfaces.messageStyle
      else delete root.dataset.skinMessageStyle
      if (surfaces?.assistantStyle && surfaces.assistantStyle !== 'default') {
        root.dataset.skinAssistantStyle = surfaces.assistantStyle
      } else {
        delete root.dataset.skinAssistantStyle
      }
      if (surfaces?.buttonStyle && surfaces.buttonStyle !== 'default') {
        root.dataset.skinButtonStyle = surfaces.buttonStyle
      } else {
        delete root.dataset.skinButtonStyle
      }
      if (surfaces?.sidebarStyle && surfaces.sidebarStyle !== 'default') {
        root.dataset.skinSidebarStyle = surfaces.sidebarStyle
      } else {
        delete root.dataset.skinSidebarStyle
      }
      if (surfaces?.headerStyle && surfaces.headerStyle !== 'default') {
        root.dataset.skinHeaderStyle = surfaces.headerStyle
      } else {
        delete root.dataset.skinHeaderStyle
      }
      if (surfaces?.codeBlockStyle && surfaces.codeBlockStyle !== 'default') {
        root.dataset.skinCodeBlockStyle = surfaces.codeBlockStyle
      } else {
        delete root.dataset.skinCodeBlockStyle
      }
      if (surfaces?.scrollbarStyle && surfaces.scrollbarStyle !== 'default') {
        root.dataset.skinScrollbarStyle = surfaces.scrollbarStyle
      } else {
        delete root.dataset.skinScrollbarStyle
      }
      if (surfaces?.focusStyle && surfaces.focusStyle !== 'default') {
        root.dataset.skinFocusStyle = surfaces.focusStyle
      } else {
        delete root.dataset.skinFocusStyle
      }
      if (surfaces?.glassBlur && surfaces.glassBlur > 0) {
        root.dataset.skinGlassBlur = 'true'
        root.style.setProperty('--skin-glass-blur', `${surfaces.glassBlur}px`)
      } else {
        delete root.dataset.skinGlassBlur
        root.style.removeProperty('--skin-glass-blur')
      }
      if (surfaces?.surfaceOpacity !== undefined) {
        root.style.setProperty('--skin-surface-opacity', String(surfaces.surfaceOpacity))
      } else {
        root.style.removeProperty('--skin-surface-opacity')
      }
      if (surfaces?.backdropOpacity !== undefined) {
        root.style.setProperty('--skin-backdrop-opacity', String(surfaces.backdropOpacity))
      } else {
        root.style.removeProperty('--skin-backdrop-opacity')
      }
      if (surfaces?.grain !== undefined && surfaces.grain > 0) {
        root.style.setProperty('--skin-grain-opacity', String(surfaces.grain))
      } else {
        root.style.removeProperty('--skin-grain-opacity')
      }

      if (customFonts?.heading) {
        root.dataset.skinHasHeadingFont = 'true'
        root.style.setProperty('--skin-heading-font', fontStack(customFonts.heading, baseAppStack))
      } else {
        delete root.dataset.skinHasHeadingFont
        root.style.removeProperty('--skin-heading-font')
      }
      if (customFonts?.headingWeight) {
        root.style.setProperty(
          '--skin-heading-weight',
          headingWeightValues[customFonts.headingWeight],
        )
      } else {
        root.style.removeProperty('--skin-heading-weight')
      }
      if (customFonts?.headingTracking) {
        root.style.setProperty(
          '--skin-heading-tracking',
          headingTrackingValues[customFonts.headingTracking],
        )
      } else {
        root.style.removeProperty('--skin-heading-tracking')
      }
      if (customFonts?.headingUppercase) {
        root.dataset.skinHeadingUppercase = 'true'
      } else {
        delete root.dataset.skinHeadingUppercase
      }
      if (customFonts?.headingItalic) {
        root.dataset.skinHeadingItalic = 'true'
      } else {
        delete root.dataset.skinHeadingItalic
      }
      if (customFonts?.headingGlow) {
        root.dataset.skinHeadingGlow = 'true'
      } else {
        delete root.dataset.skinHeadingGlow
      }
      if (customFonts?.bodyLineHeight) {
        root.dataset.skinBodyLineHeight = customFonts.bodyLineHeight
        root.style.setProperty(
          '--skin-body-line-height',
          bodyLineHeightValues[customFonts.bodyLineHeight],
        )
      } else {
        delete root.dataset.skinBodyLineHeight
        root.style.removeProperty('--skin-body-line-height')
      }
      if (customFonts?.bodyTracking) {
        root.dataset.skinBodyTracking = customFonts.bodyTracking
        root.style.setProperty('--skin-body-tracking', bodyTrackingValues[customFonts.bodyTracking])
      } else {
        delete root.dataset.skinBodyTracking
        root.style.removeProperty('--skin-body-tracking')
      }
      if (customFonts?.codeLigatures !== undefined) {
        root.dataset.skinCodeLigatures = String(customFonts.codeLigatures)
      } else {
        delete root.dataset.skinCodeLigatures
      }
      if (customFonts?.scale !== undefined && Math.abs(customFonts.scale - 1) > 0.005) {
        root.dataset.skinFontScale = 'true'
        root.style.setProperty('--skin-font-scale', String(customFonts.scale))
      } else {
        delete root.dataset.skinFontScale
        root.style.removeProperty('--skin-font-scale')
      }

      root.style.setProperty('--skin-custom-accent', customPalette.accent)
      root.style.setProperty('--skin-custom-secondary', customPalette.secondary)
      root.style.setProperty('--skin-custom-surface-tint', customPalette.surfaceTint)
      root.style.setProperty('--skin-custom-border', customPalette.border)
      root.style.setProperty('--skin-custom-particle', customPalette.particle)
      root.style.setProperty('--skin-custom-rim', customPalette.rim)
      if (!highContrast && customPalette.selection) {
        root.dataset.skinHasSelection = 'true'
      } else {
        delete root.dataset.skinHasSelection
      }
      if (!highContrast && customPalette.codeBackground) {
        root.dataset.skinHasCodeBg = 'true'
        root.style.setProperty('--skin-custom-code-bg', customPalette.codeBackground)
      } else {
        delete root.dataset.skinHasCodeBg
        root.style.removeProperty('--skin-custom-code-bg')
      }
      if (!highContrast && customPalette.link) {
        root.dataset.skinHasLink = 'true'
        root.style.setProperty('--skin-custom-link', customPalette.link)
      } else {
        delete root.dataset.skinHasLink
        root.style.removeProperty('--skin-custom-link')
      }

      if (svgSlots?.composerTop) {
        const capUrl = skinSvgToCssDataUrl(svgSlots.composerTop, {
          currentColor: customPalette.accent,
          '--skin-custom-accent': customPalette.accent,
          '--skin-custom-secondary': customPalette.secondary,
          '--skin-custom-surface-tint': customPalette.surfaceTint,
          '--skin-custom-border': customPalette.border,
          '--skin-custom-particle': customPalette.particle,
          '--skin-custom-rim': customPalette.rim,
        })
        if (capUrl) {
          root.style.setProperty('--skin-custom-composer-cap', capUrl)
          root.style.setProperty(
            '--skin-custom-composer-cap-height',
            `${svgSlots.composerTopHeight ?? 16}px`,
          )
        } else {
          root.style.removeProperty('--skin-custom-composer-cap')
          root.style.removeProperty('--skin-custom-composer-cap-height')
        }
      } else {
        root.style.removeProperty('--skin-custom-composer-cap')
        root.style.removeProperty('--skin-custom-composer-cap-height')
      }
    } else {
      for (const key of customSkinDatasetKeys) delete root.dataset[key]
      for (const prop of customSkinRootVars) root.style.removeProperty(prop)
    }

    root.dataset.themeGlow = String(themeGlow)
    root.dataset.themeGradients = String(themeGradients)
    root.style.setProperty('--studio-glow-strength', String(themeGlow))
    root.classList.toggle('dark', mode === 'dark')
    for (const [name, value] of Object.entries(effectiveColors)) {
      root.style.setProperty(`--${name}`, value)
    }
    root.style.setProperty(
      '--primary-foreground',
      mode === 'dark' ? effectiveColors.background : '#ffffff',
    )
    root.style.setProperty('--muted', effectiveColors.card)
    root.style.setProperty('--accent', effectiveColors.selection)
    root.style.setProperty('--ring', effectiveColors.primary)
    const status = statusColors(mode, colorVision, highContrast)
    for (const name of ['success', 'error', 'warning', 'done'] as const) {
      root.style.setProperty(`--status-${name}`, status[name])
    }
    root.style.setProperty('--destructive', status.error)
    root.style.setProperty('--destructive-foreground', status.onError)
  }, [
    mode,
    themePalette,
    resolvedSkin,
    skinEffects,
    themeGlow,
    themeGradients,
    effectiveColors,
    textSize,
    motion,
    chatWidth,
    appFontFamily,
    codeFontFamily,
    colorVision,
    highContrast,
  ])
}
