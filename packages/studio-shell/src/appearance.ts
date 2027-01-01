import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import {
  useAppPreferences,
  useResolvedTheme,
  useStudioTheme,
  fontStack,
  systemAppFont,
  systemMonoFont,
  resolveStudioSkin,
  resolveSkinWindowColors,
  type CustomSkinBodyLineHeight,
  type CustomSkinBodyTracking,
  type CustomSkinFontFace,
  type CustomSkinHeadingTracking,
  type CustomSkinHeadingWeight,
  type StudioThemeColors,
} from '@dovo/studio-core'
import { importedThemeToStudioTokens } from '@dovo/studio-core/code-themes'
import { skinSvgToCssDataUrl } from '@dovo/studio-core/skin-svg'
import { appThemeState, readableOn } from './code-theme-report'
import { useSkinPreviewModeOverride, useSkinPreviewOverride } from './skin-preview-store'

let skinsStylesheetLoader: (() => Promise<unknown>) | null = null
let skinsStylesheetPromise: Promise<unknown> | null = null
let skinsStylesheetRequested = false

/** Register a Vite-bundled lazy CSS loader for decorative skin overlays without pulling CSS into esbuild test harnesses. */
export function registerSkinsStylesheetLoader(loader: () => Promise<unknown>): void {
  skinsStylesheetLoader = loader
  if (skinsStylesheetRequested) ensureSkinsStylesheet()
}

/** Lazy-load the decorative skin overlay stylesheet when a character or custom skin is active or Skin Studio opens. */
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

const customPaletteRootVars = [
  '--surface-l0-canvas',
  '--surface-l1-shell',
  '--surface-l2-module',
  '--surface-l3-raised',
  '--surface-l4-overlay',
  '--surface-selection',
  '--ink-primary',
  '--ink-secondary',
  '--ink-accent',
  '--action-solid',
  '--action-on-solid',
  '--border-focus',
  '--background',
  '--sidebar',
  '--card',
  '--popover',
  '--secondary',
  '--selection',
  '--foreground',
  '--muted-foreground',
  '--primary',
  '--action',
  '--action-foreground',
  '--ring',
  '--border',
  '--terminal-bg',
  '--terminal-fg',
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

/** Applies the 4-Axis Appearance Matrix (Polarity × Chromatic Theme × Physical Material/Character Skin × Spatial Density)
 * purely via root DOM attributes so `@dovo/design/kernel.css` owns all surface physics with zero inline token leaks. */
export function useAppearance(onWindowColors?: (colors: WindowColors) => unknown) {
  const {
    themePalette,
    materialSkin,
    density,
    skin,
    skinEffects,
    customSkins,
    themeGlow,
    themeGradients,
    textSize,
    motion,
    chatWidth,
    navigationLabels,
    appFontFamily,
    codeFontFamily,
    codeTheme,
    importedCodeThemes,
    applyCodeThemeToApp,
    colorVision,
    highContrast,
  } = useAppPreferences()
  const deviceMode = useResolvedTheme()
  const baseColors = useStudioTheme()
  const previewSkin = useSkinPreviewOverride()
  const previewMode = useSkinPreviewModeOverride()
  const resolvedSkin = useMemo(
    () =>
      previewSkin
        ? ({ kind: 'custom', id: previewSkin.id, skin: previewSkin } as const)
        : resolveStudioSkin(skin, customSkins),
    [previewSkin, skin, customSkins],
  )
  const importedAppThemeTokens = useMemo(() => {
    const imported = importedCodeThemes.find((candidate) => candidate.name === codeTheme)
    const state = appThemeState({
      applyCodeThemeToApp,
      imported: !!imported,
      highContrast,
      customSkin: resolvedSkin.kind === 'custom',
    })
    return imported && state === 'applied' ? importedThemeToStudioTokens(imported) : null
  }, [applyCodeThemeToApp, highContrast, resolvedSkin.kind, importedCodeThemes, codeTheme])
  // Surfaces, borders and status colors all follow the mode, so an imported theme brings its own.
  const mode = previewMode ?? importedAppThemeTokens?.type ?? deviceMode
  const lastAxisSignature = useRef<string | null>(null)

  // Effective colors for Electron native window chrome and optional custom-skin deep palette overrides.
  const effectiveColors = useMemo<StudioThemeColors>(() => {
    if (importedAppThemeTokens) {
      return {
        ...baseColors,
        background: importedAppThemeTokens.background,
        sidebar: importedAppThemeTokens.sidebar,
        card: importedAppThemeTokens.card,
        popover: importedAppThemeTokens.card,
        foreground: importedAppThemeTokens.foreground,
        'muted-foreground': importedAppThemeTokens.mutedForeground,
        action: importedAppThemeTokens.accent,
        'action-foreground': readableOn(importedAppThemeTokens.accent),
        primary: importedAppThemeTokens.accent,
        selection: importedAppThemeTokens.selection,
      }
    }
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
  }, [baseColors, highContrast, importedAppThemeTokens, mode, resolvedSkin])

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
    if (typeof document !== 'undefined') {
      const meta =
        document.querySelector('meta[name="theme-color"]:not([media])') ??
        document.querySelector('meta[name="theme-color"]')
      meta?.setAttribute('content', effectiveColors.background)
    }
  }, [effectiveColors, highContrast, mode, onWindowColors, resolvedSkin.kind, skin])

  useLayoutEffect(() => {
    const root = document.documentElement
    const axisSignature = `${highContrast ? 'hc' : mode}|${themePalette}|${materialSkin}|${resolvedSkin.id}|${density}`
    const shouldSuppressTransition =
      lastAxisSignature.current !== null && lastAxisSignature.current !== axisSignature
    lastAxisSignature.current = axisSignature

    let rafId1 = 0
    let rafId2 = 0
    if (shouldSuppressTransition) {
      root.dataset.switchingTheme = 'true'
      rafId1 = requestAnimationFrame(() => {
        rafId2 = requestAnimationFrame(() => {
          delete root.dataset.switchingTheme
        })
      })
    }

    const baseAppStack = fontStack(appFontFamily, systemAppFont)
    const baseCodeStack = fontStack(codeFontFamily, systemMonoFont)
    const customFonts = resolvedSkin.kind === 'custom' ? resolvedSkin.skin.fonts : undefined

    if (customFonts?.app || appFontFamily.trim()) {
      root.style.setProperty(
        '--app-font-family',
        customFonts?.app ? fontStack(customFonts.app, baseAppStack) : baseAppStack,
      )
    } else {
      root.style.removeProperty('--app-font-family')
    }

    if (customFonts?.code || codeFontFamily.trim()) {
      root.style.setProperty(
        '--code-font-family',
        customFonts?.code ? fontStack(customFonts.code, baseCodeStack) : baseCodeStack,
      )
    } else {
      root.style.removeProperty('--code-font-family')
    }

    // 4-Axis Orthogonal DOM Matrix
    root.dataset.polarity = highContrast ? 'high-contrast' : mode
    root.dataset.polarityBase = mode
    root.dataset.theme = mode
    root.dataset.themePalette = themePalette
    root.dataset.material = materialSkin
    root.dataset.density = density

    const domSkin =
      resolvedSkin.kind === 'custom'
        ? 'custom'
        : resolvedSkin.id === 'none'
          ? materialSkin === 'solid'
            ? 'none'
            : materialSkin
          : resolvedSkin.id
    root.dataset.skin = domSkin

    if (resolvedSkin.kind === 'builtin' && resolvedSkin.id !== 'none' && materialSkin !== 'solid') {
      root.dataset.materialOverride = 'true'
    } else {
      delete root.dataset.materialOverride
    }

    root.dataset.textSize = textSize
    root.dataset.motion = motion
    root.dataset.highContrast = String(highContrast)
    root.dataset.colorVision = colorVision
    root.dataset.chatWidth = chatWidth
    root.dataset.navigationLabels = String(navigationLabels)
    root.dataset.skinEffects = skinEffects
    root.dataset.themeGlow = String(themeGlow)
    root.dataset.themeGradients = String(themeGradients)
    root.style.setProperty('--studio-glow-strength', String(themeGlow))
    root.classList.toggle('dark', mode === 'dark')

    if (resolvedSkin.id !== 'none') ensureSkinsStylesheet()

    // Clear any previous custom palette overrides first so built-in layered CSS is authoritative.
    for (const prop of customPaletteRootVars) root.style.removeProperty(prop)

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

      // Apply optional deep palette overrides from a custom skin when High Contrast is off.
      if (!highContrast) {
        if (customPalette.background) {
          root.style.setProperty('--surface-l0-canvas', customPalette.background)
          root.style.setProperty('--background', customPalette.background)
        }
        if (customPalette.sidebar) {
          root.style.setProperty('--surface-l1-shell', customPalette.sidebar)
          root.style.setProperty('--sidebar', customPalette.sidebar)
        }
        if (customPalette.card) {
          root.style.setProperty('--surface-l2-module', customPalette.card)
          root.style.setProperty('--surface-l4-overlay', customPalette.card)
          root.style.setProperty('--card', customPalette.card)
          root.style.setProperty('--popover', customPalette.card)
        }
        if (customPalette.foreground) {
          root.style.setProperty('--ink-primary', customPalette.foreground)
          root.style.setProperty('--foreground', customPalette.foreground)
        }
        if (customPalette.mutedForeground) {
          root.style.setProperty('--ink-secondary', customPalette.mutedForeground)
          root.style.setProperty('--muted-foreground', customPalette.mutedForeground)
        }
        if (customPalette.action) {
          root.style.setProperty('--action-solid', customPalette.action)
          root.style.setProperty('--action', customPalette.action)
          root.style.setProperty('--ink-accent', customPalette.action)
          root.style.setProperty('--primary', customPalette.action)
        }
        if (customPalette.actionForeground) {
          root.style.setProperty('--action-on-solid', customPalette.actionForeground)
          root.style.setProperty('--action-foreground', customPalette.actionForeground)
        }
        if (customPalette.selection) {
          root.style.setProperty('--surface-selection', customPalette.selection)
          root.style.setProperty('--selection', customPalette.selection)
          root.style.setProperty('--secondary', customPalette.selection)
        }
        if (customPalette.ring) {
          root.style.setProperty('--border-focus', customPalette.ring)
          root.style.setProperty('--ring', customPalette.ring)
          root.style.setProperty('--ink-accent', customPalette.ring)
          root.style.setProperty('--primary', customPalette.ring)
        }
      }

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
      if (importedAppThemeTokens) {
        root.style.setProperty('--surface-l0-canvas', importedAppThemeTokens.background)
        root.style.setProperty('--background', importedAppThemeTokens.background)
        root.style.setProperty('--surface-l1-shell', importedAppThemeTokens.sidebar)
        root.style.setProperty('--sidebar', importedAppThemeTokens.sidebar)
        root.style.setProperty('--surface-l2-module', importedAppThemeTokens.card)
        root.style.setProperty(
          '--surface-l3-raised',
          `color-mix(in oklch, ${importedAppThemeTokens.card} 94%, ${importedAppThemeTokens.foreground})`,
        )
        root.style.setProperty('--surface-l4-overlay', importedAppThemeTokens.card)
        root.style.setProperty('--card', importedAppThemeTokens.card)
        root.style.setProperty('--popover', importedAppThemeTokens.card)
        root.style.setProperty('--ink-primary', importedAppThemeTokens.foreground)
        root.style.setProperty('--foreground', importedAppThemeTokens.foreground)
        root.style.setProperty('--ink-secondary', importedAppThemeTokens.mutedForeground)
        root.style.setProperty('--muted-foreground', importedAppThemeTokens.mutedForeground)
        root.style.setProperty('--action-solid', importedAppThemeTokens.accent)
        root.style.setProperty('--action', importedAppThemeTokens.accent)
        const onAccent = readableOn(importedAppThemeTokens.accent)
        root.style.setProperty('--action-on-solid', onAccent)
        root.style.setProperty('--action-foreground', onAccent)
        root.style.setProperty('--ink-accent', importedAppThemeTokens.accent)
        root.style.setProperty('--primary', importedAppThemeTokens.accent)
        root.style.setProperty('--border-focus', importedAppThemeTokens.accent)
        root.style.setProperty('--ring', importedAppThemeTokens.accent)
        root.style.setProperty('--border', importedAppThemeTokens.border)
        root.style.setProperty('--surface-selection', importedAppThemeTokens.selection)
        root.style.setProperty('--selection', importedAppThemeTokens.selection)
        root.style.setProperty('--secondary', importedAppThemeTokens.selection)
        root.style.setProperty('--terminal-bg', importedAppThemeTokens.terminalBackground)
        root.style.setProperty('--terminal-fg', importedAppThemeTokens.terminalForeground)
      }
    }

    return () => {
      if (rafId1) cancelAnimationFrame(rafId1)
      if (rafId2) cancelAnimationFrame(rafId2)
    }
  }, [
    mode,
    themePalette,
    materialSkin,
    density,
    resolvedSkin,
    importedAppThemeTokens,
    skinEffects,
    themeGlow,
    themeGradients,
    textSize,
    motion,
    chatWidth,
    navigationLabels,
    appFontFamily,
    codeFontFamily,
    colorVision,
    highContrast,
  ])
}
