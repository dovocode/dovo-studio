/**
 * Axis C — Physical Material Skin Kernel & Character Skin Physics Declarations.
 *
 * Physical Material Skins (`solid`, `liquid-glass`, `machined`, `swiss-editorial`) are
 * 100% orthogonal to Chromatic Theme (`data-theme`) and Polarity (`data-polarity`):
 * every color derives from the active Theme's OKLCH tokens via `color-mix(in oklch, ...)`.
 */

export const materialSkinIds = ['solid', 'liquid-glass', 'machined', 'swiss-editorial'] as const
export type MaterialSkinId = (typeof materialSkinIds)[number]

export const defaultMaterialSkin: MaterialSkinId = 'solid'

export type MaterialSkinPhysics = {
  readonly id: MaterialSkinId
  readonly name: string
  readonly description: string
  /** Multiplier applied to base radii (0 = razor Swiss, 0.625 = machined chamfer, 1 = solid, 1.25 = liquid glass). */
  readonly radiusScalar: number
  /** Backdrop blur radius (0px for opaque skins, 18px for liquid glass). */
  readonly blur: string
  /** Backdrop saturation factor. */
  readonly saturate: number
  /** Primary module surface opacity (1 for opaque, 0.74 for refractive glass). */
  readonly surfaceAlpha: number
  /** Overlay/popover surface opacity. */
  readonly overlayAlpha: number
  /** Hairline border style. */
  readonly borderStyle: 'solid' | 'double' | 'dashed'
  /** Border width in px. */
  readonly borderWidth: string
  /** Micro-noise texture grain opacity (0 to disable). */
  readonly grainOpacity: number
  /** Tactile active press scale factor. */
  readonly pressScale: number
  /** Specular top catchlight & multi-stop shadow definitions per polarity. */
  readonly dark: {
    readonly specularHighlight: string
    readonly surfaceGradient: string
    readonly controlGradient: string
    readonly wellGradient: string
    readonly overlayGradient: string
    readonly composerGradient: string
    readonly rowSelectedGradient: string
    readonly kbdGradient: string
    readonly shadowElevation1: string
    readonly shadowElevation2: string
    readonly shadowElevation3: string
    readonly shadowElevation4: string
    readonly shadowWell: string
    readonly shadowComposer: string
    readonly shadowKbd: string
    readonly borderMix: string
  }
  readonly light: {
    readonly specularHighlight: string
    readonly surfaceGradient: string
    readonly controlGradient: string
    readonly wellGradient: string
    readonly overlayGradient: string
    readonly composerGradient: string
    readonly rowSelectedGradient: string
    readonly kbdGradient: string
    readonly shadowElevation1: string
    readonly shadowElevation2: string
    readonly shadowElevation3: string
    readonly shadowElevation4: string
    readonly shadowWell: string
    readonly shadowComposer: string
    readonly shadowKbd: string
    readonly borderMix: string
  }
}

/**
 * Bundled inline SVG micro-noise data URI (no external network requests).
 * Prevents 8-bit gradient banding on refractive glass & anodized metallic surfaces.
 */
export const SKIN_GRAIN_DATA_URI =
  'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27128%27 height=%27128%27 viewBox=%270 0 128 128%27%3E%3Cfilter id=%27n%27%3E%3CfeTurbulence type=%27fractalNoise%27 baseFrequency=%270.85%27 numOctaves=%272%27 stitchTiles=%27stitch%27/%3E%3C/filter%3E%3Crect width=%27128%27 height=%27128%27 filter=%27url(%23n)%27 opacity=%270.5%27/%3E%3C/svg%3E")'

export const materialSkins: Record<MaterialSkinId, MaterialSkinPhysics> = {
  solid: {
    id: 'solid',
    name: 'Solid Matte',
    description:
      'Calm opaque elevation planes with top-lit 1px rim lighting, carved input wells, and zero backdrop blur.',
    radiusScalar: 1,
    blur: '0px',
    saturate: 1,
    surfaceAlpha: 1,
    overlayAlpha: 1,
    borderStyle: 'solid',
    borderWidth: '1px',
    grainOpacity: 0,
    pressScale: 0.985,
    dark: {
      specularHighlight: 'inset 0 1px 0 0 oklch(0.99 0.008 var(--theme-hue) / 0.1)',
      surfaceGradient: 'none',
      controlGradient:
        'linear-gradient(180deg, oklch(0.99 0.008 var(--theme-hue) / 0.045) 0%, transparent 100%)',
      wellGradient:
        'linear-gradient(180deg, oklch(0.06 0.008 var(--theme-hue) / 0.28) 0%, transparent 100%)',
      overlayGradient: 'none',
      composerGradient: 'none',
      rowSelectedGradient:
        'linear-gradient(180deg, oklch(0.99 0.01 var(--theme-hue) / 0.085) 0%, oklch(0.99 0.01 var(--theme-hue) / 0.035) 100%)',
      kbdGradient:
        'linear-gradient(180deg, oklch(0.99 0.006 var(--theme-hue) / 0.08) 0%, oklch(0.99 0.006 var(--theme-hue) / 0.03) 100%)',
      shadowElevation1:
        'inset 0 1px 0 0 oklch(0.99 0.008 var(--theme-hue) / 0.1), 0 1px 2px oklch(0.02 0.01 var(--theme-hue) / 0.36)',
      shadowElevation2: '0 1px 2px oklch(0.02 0.01 var(--theme-hue) / 0.28)',
      shadowElevation3:
        'inset 0 1px 0 0 oklch(0.99 0.008 var(--theme-hue) / 0.09), 0 4px 16px -4px oklch(0.02 0.012 var(--theme-hue) / 0.52)',
      shadowElevation4:
        'inset 0 1px 0 0 oklch(0.99 0.008 var(--theme-hue) / 0.11), 0 16px 40px -10px oklch(0.02 0.012 var(--theme-hue) / 0.72), 0 3px 10px -2px oklch(0.02 0.01 var(--theme-hue) / 0.45)',
      shadowWell:
        'inset 0 1px 2px oklch(0.02 0.01 var(--theme-hue) / 0.42), inset 0 -1px 0 0 oklch(0.99 0.008 var(--theme-hue) / 0.06)',
      shadowComposer:
        'inset 0 1px 0 0 oklch(0.99 0.008 var(--theme-hue) / 0.1), 0 1px 2px oklch(0.02 0.01 var(--theme-hue) / 0.45), 0 8px 24px -8px oklch(0.02 0.012 var(--theme-hue) / 0.52)',
      shadowKbd:
        'inset 0 1px 0 0 oklch(0.99 0.006 var(--theme-hue) / 0.12), 0 1px 0 oklch(0.02 0.01 var(--theme-hue) / 0.5)',
      borderMix: 'var(--border-hairline)',
    },
    light: {
      specularHighlight: 'inset 0 1px 0 0 oklch(1 0 0 / 0.92)',
      surfaceGradient: 'none',
      controlGradient:
        'linear-gradient(180deg, oklch(1 0 0 / 0.65) 0%, oklch(0.2 0.012 var(--theme-hue) / 0.015) 100%)',
      wellGradient:
        'linear-gradient(180deg, oklch(0.2 0.015 var(--theme-hue) / 0.038) 0%, oklch(1 0 0 / 0.2) 100%)',
      overlayGradient: 'none',
      composerGradient: 'none',
      rowSelectedGradient:
        'linear-gradient(180deg, oklch(1 0 0 / 0.82) 0%, oklch(1 0 0 / 0.58) 100%)',
      kbdGradient:
        'linear-gradient(180deg, oklch(1 0 0 / 0.95) 0%, oklch(0.2 0.01 var(--theme-hue) / 0.03) 100%)',
      shadowElevation1:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.9), 0 1px 2px oklch(0.2 0.02 var(--theme-hue) / 0.07)',
      shadowElevation2: '0 1px 2px oklch(0.2 0.02 var(--theme-hue) / 0.05)',
      shadowElevation3:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.9), 0 3px 10px -2px oklch(0.2 0.022 var(--theme-hue) / 0.09)',
      shadowElevation4:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.95), 0 14px 36px -8px oklch(0.2 0.025 var(--theme-hue) / 0.14), 0 2px 8px -2px oklch(0.2 0.02 var(--theme-hue) / 0.07)',
      shadowWell:
        'inset 0 1px 2px oklch(0.2 0.02 var(--theme-hue) / 0.08), inset 0 -1px 0 0 oklch(1 0 0 / 0.65)',
      shadowComposer:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.95), 0 1px 2px oklch(0.2 0.02 var(--theme-hue) / 0.08), 0 6px 18px -6px oklch(0.2 0.025 var(--theme-hue) / 0.09)',
      shadowKbd: '0 1px 0 oklch(0.2 0.018 var(--theme-hue) / 0.1)',
      borderMix: 'var(--border-hairline)',
    },
  },
  'liquid-glass': {
    id: 'liquid-glass',
    name: 'Liquid Glass',
    description:
      'Refractive translucent planes with Fresnel specular catchlights, optical saturation, and micro-noise diffusion.',
    radiusScalar: 1.25,
    blur: '18px',
    saturate: 1.45,
    surfaceAlpha: 0.74,
    overlayAlpha: 0.84,
    borderStyle: 'solid',
    borderWidth: '1px',
    grainOpacity: 0.035,
    pressScale: 0.975,
    dark: {
      specularHighlight:
        'inset 0 1px 0 0 oklch(0.99 0.01 var(--theme-hue) / 0.18), inset 0 0 0 1px oklch(0.99 0.01 var(--theme-hue) / 0.06)',
      surfaceGradient:
        'linear-gradient(155deg, oklch(0.98 0.015 var(--theme-hue) / 0.07) 0%, oklch(0.98 0.01 var(--theme-hue) / 0.015) 42%, transparent 100%)',
      controlGradient:
        'linear-gradient(180deg, oklch(0.99 0.015 var(--theme-hue) / 0.09) 0%, transparent 100%)',
      wellGradient:
        'linear-gradient(180deg, oklch(0.05 0.012 var(--theme-hue) / 0.32) 0%, transparent 100%)',
      overlayGradient:
        'linear-gradient(155deg, oklch(0.98 0.015 var(--theme-hue) / 0.09) 0%, oklch(0.98 0.01 var(--theme-hue) / 0.02) 48%, transparent 100%)',
      composerGradient:
        'linear-gradient(155deg, oklch(0.98 0.015 var(--theme-hue) / 0.08) 0%, transparent 65%)',
      rowSelectedGradient:
        'linear-gradient(180deg, oklch(0.99 0.015 var(--theme-hue) / 0.12) 0%, oklch(0.99 0.012 var(--theme-hue) / 0.04) 100%)',
      kbdGradient:
        'linear-gradient(180deg, oklch(0.99 0.01 var(--theme-hue) / 0.12) 0%, oklch(0.99 0.01 var(--theme-hue) / 0.04) 100%)',
      shadowElevation1: 'inset 0 1px 0 0 oklch(0.99 0.01 var(--theme-hue) / 0.09)',
      shadowElevation2:
        'inset 0 1px 0 0 oklch(0.99 0.015 var(--theme-hue) / 0.16), 0 8px 28px -12px oklch(0.04 0.02 var(--theme-hue) / 0.62)',
      shadowElevation3:
        'inset 0 1px 0 0 oklch(0.99 0.015 var(--theme-hue) / 0.22), 0 12px 32px -12px oklch(0.04 0.02 var(--theme-hue) / 0.68)',
      shadowElevation4:
        'inset 0 1px 0 0 oklch(0.99 0.015 var(--theme-hue) / 0.26), 0 24px 56px -14px oklch(0.03 0.022 var(--theme-hue) / 0.78), 0 4px 14px -4px oklch(0.04 0.018 var(--theme-hue) / 0.5)',
      shadowWell:
        'inset 0 1px 2px oklch(0.03 0.015 var(--theme-hue) / 0.45), inset 0 -1px 0 0 oklch(0.99 0.01 var(--theme-hue) / 0.1)',
      shadowComposer:
        'inset 0 1px 0 0 oklch(0.99 0.015 var(--theme-hue) / 0.2), 0 12px 32px -12px oklch(0.04 0.02 var(--theme-hue) / 0.68)',
      shadowKbd:
        'inset 0 1px 0 0 oklch(0.99 0.01 var(--theme-hue) / 0.16), 0 1px 0 oklch(0.03 0.015 var(--theme-hue) / 0.5)',
      borderMix: 'color-mix(in oklch, var(--ink-primary) 16%, var(--border-default))',
    },
    light: {
      specularHighlight: 'inset 0 1px 0 0 oklch(1 0 0 / 0.92), inset 0 0 0 1px oklch(1 0 0 / 0.45)',
      surfaceGradient:
        'linear-gradient(155deg, oklch(1 0 0 / 0.42) 0%, oklch(1 0 0 / 0.12) 45%, transparent 100%)',
      controlGradient:
        'linear-gradient(180deg, oklch(1 0 0 / 0.16) 0%, transparent 52%, oklch(0.18 0.02 var(--theme-hue) / 0.05) 100%)',
      wellGradient:
        'linear-gradient(180deg, oklch(0.2 0.02 var(--theme-hue) / 0.05) 0%, oklch(1 0 0 / 0.25) 100%)',
      overlayGradient:
        'linear-gradient(155deg, oklch(1 0 0 / 0.52) 0%, oklch(1 0 0 / 0.18) 48%, transparent 100%)',
      composerGradient: 'linear-gradient(155deg, oklch(1 0 0 / 0.55) 0%, oklch(1 0 0 / 0.18) 65%)',
      rowSelectedGradient:
        'linear-gradient(180deg, oklch(1 0 0 / 0.86) 0%, oklch(1 0 0 / 0.62) 100%)',
      kbdGradient:
        'linear-gradient(180deg, oklch(1 0 0 / 0.92) 0%, oklch(0.2 0.015 var(--theme-hue) / 0.04) 100%)',
      shadowElevation1: 'inset 0 1px 0 0 oklch(1 0 0 / 0.75)',
      shadowElevation2:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.9), 0 8px 26px -10px oklch(0.24 0.035 var(--theme-hue) / 0.13), 0 1px 3px oklch(0.24 0.025 var(--theme-hue) / 0.06)',
      shadowElevation3:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.95), 0 12px 32px -10px oklch(0.22 0.04 var(--theme-hue) / 0.16), 0 2px 6px oklch(0.22 0.03 var(--theme-hue) / 0.07)',
      shadowElevation4:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.98), 0 24px 54px -12px oklch(0.2 0.04 var(--theme-hue) / 0.22), 0 4px 12px -2px oklch(0.2 0.03 var(--theme-hue) / 0.09)',
      shadowWell:
        'inset 0 1px 2px oklch(0.2 0.025 var(--theme-hue) / 0.1), inset 0 -1px 0 0 oklch(1 0 0 / 0.75)',
      shadowComposer:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.95), 0 10px 28px -10px oklch(0.22 0.04 var(--theme-hue) / 0.15)',
      shadowKbd: '0 1px 0 oklch(0.2 0.02 var(--theme-hue) / 0.12)',
      borderMix: 'color-mix(in oklch, var(--ink-primary) 14%, var(--border-default))',
    },
  },
  machined: {
    id: 'machined',
    name: 'Tactile Machined',
    description:
      'Precision-milled opaque anodized blocks with dual-border bevels, directional top sheen, and tight contact shadows.',
    radiusScalar: 0.625,
    blur: '0px',
    saturate: 1,
    surfaceAlpha: 1,
    overlayAlpha: 1,
    borderStyle: 'solid',
    borderWidth: '1px',
    grainOpacity: 0.022,
    pressScale: 0.98,
    dark: {
      specularHighlight:
        'inset 0 1px 0 0 oklch(0.98 0.01 var(--theme-hue) / 0.14), inset 0 -1px 0 0 oklch(0.05 0.01 var(--theme-hue) / 0.55)',
      surfaceGradient:
        'linear-gradient(180deg, oklch(0.98 0.01 var(--theme-hue) / 0.035) 0%, transparent 32%, oklch(0.05 0.01 var(--theme-hue) / 0.12) 100%)',
      controlGradient:
        'linear-gradient(180deg, oklch(0.98 0.01 var(--theme-hue) / 0.065) 0%, oklch(0.05 0.01 var(--theme-hue) / 0.1) 100%)',
      wellGradient:
        'linear-gradient(180deg, oklch(0.04 0.01 var(--theme-hue) / 0.35) 0%, oklch(0.98 0.008 var(--theme-hue) / 0.02) 100%)',
      overlayGradient:
        'linear-gradient(180deg, oklch(0.98 0.01 var(--theme-hue) / 0.055) 0%, transparent 45%, oklch(0.05 0.01 var(--theme-hue) / 0.12) 100%)',
      composerGradient:
        'linear-gradient(180deg, oklch(0.98 0.01 var(--theme-hue) / 0.06) 0%, oklch(0.05 0.01 var(--theme-hue) / 0.12) 100%)',
      rowSelectedGradient:
        'linear-gradient(180deg, oklch(0.98 0.01 var(--theme-hue) / 0.1) 0%, oklch(0.98 0.01 var(--theme-hue) / 0.04) 100%)',
      kbdGradient:
        'linear-gradient(180deg, oklch(0.98 0.01 var(--theme-hue) / 0.1) 0%, oklch(0.05 0.01 var(--theme-hue) / 0.15) 100%)',
      shadowElevation1:
        'inset 0 1px 0 0 oklch(0.98 0.01 var(--theme-hue) / 0.08), inset 0 -1px 0 0 oklch(0.04 0.01 var(--theme-hue) / 0.45)',
      shadowElevation2:
        'inset 0 1px 0 0 oklch(0.98 0.01 var(--theme-hue) / 0.12), inset 0 -1px 0 0 oklch(0.04 0.01 var(--theme-hue) / 0.55), 0 1px 2px oklch(0.04 0.01 var(--theme-hue) / 0.55), 0 4px 12px -4px oklch(0.04 0.012 var(--theme-hue) / 0.5)',
      shadowElevation3:
        'inset 0 1px 0 0 oklch(0.98 0.01 var(--theme-hue) / 0.15), inset 0 -1px 0 0 oklch(0.04 0.01 var(--theme-hue) / 0.5), 0 2px 6px -1px oklch(0.04 0.012 var(--theme-hue) / 0.55), 0 8px 20px -6px oklch(0.04 0.015 var(--theme-hue) / 0.58)',
      shadowElevation4:
        'inset 0 1px 0 0 oklch(0.98 0.01 var(--theme-hue) / 0.18), inset 0 -1px 0 0 oklch(0.04 0.01 var(--theme-hue) / 0.6), 0 4px 12px -2px oklch(0.04 0.015 var(--theme-hue) / 0.65), 0 18px 42px -10px oklch(0.03 0.018 var(--theme-hue) / 0.78)',
      shadowWell:
        'inset 0 1px 2px oklch(0.03 0.01 var(--theme-hue) / 0.55), inset 0 -1px 0 0 oklch(0.98 0.01 var(--theme-hue) / 0.1)',
      shadowComposer:
        'inset 0 1px 0 0 oklch(0.98 0.01 var(--theme-hue) / 0.15), inset 0 -1px 0 0 oklch(0.04 0.01 var(--theme-hue) / 0.5), 0 6px 20px -6px oklch(0.04 0.015 var(--theme-hue) / 0.58)',
      shadowKbd:
        'inset 0 1px 0 0 oklch(0.98 0.01 var(--theme-hue) / 0.14), 0 1px 0 oklch(0.03 0.01 var(--theme-hue) / 0.6)',
      borderMix: 'color-mix(in oklch, var(--border-strong) 72%, var(--border-default))',
    },
    light: {
      specularHighlight:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.95), inset 0 -1px 0 0 oklch(0.25 0.02 var(--theme-hue) / 0.08)',
      surfaceGradient:
        'linear-gradient(180deg, oklch(1 0 0 / 0.35) 0%, transparent 45%, oklch(0.25 0.02 var(--theme-hue) / 0.03) 100%)',
      controlGradient:
        'linear-gradient(180deg, oklch(1 0 0 / 0.18) 0%, transparent 48%, oklch(0.2 0.02 var(--theme-hue) / 0.08) 100%)',
      wellGradient:
        'linear-gradient(180deg, oklch(0.22 0.02 var(--theme-hue) / 0.06) 0%, oklch(1 0 0 / 0.3) 100%)',
      overlayGradient:
        'linear-gradient(180deg, oklch(1 0 0 / 0.55) 0%, transparent 45%, oklch(0.25 0.02 var(--theme-hue) / 0.03) 100%)',
      composerGradient:
        'linear-gradient(180deg, oklch(1 0 0 / 0.65) 0%, oklch(0.22 0.02 var(--theme-hue) / 0.03) 100%)',
      rowSelectedGradient:
        'linear-gradient(180deg, oklch(1 0 0 / 0.9) 0%, oklch(1 0 0 / 0.68) 100%)',
      kbdGradient:
        'linear-gradient(180deg, oklch(1 0 0 / 0.98) 0%, oklch(0.22 0.018 var(--theme-hue) / 0.05) 100%)',
      shadowElevation1:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.85), inset 0 -1px 0 0 oklch(0.25 0.02 var(--theme-hue) / 0.06)',
      shadowElevation2:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.92), inset 0 -1px 0 0 oklch(0.25 0.02 var(--theme-hue) / 0.07), 0 1px 2px oklch(0.24 0.025 var(--theme-hue) / 0.08), 0 3px 8px -3px oklch(0.24 0.025 var(--theme-hue) / 0.09)',
      shadowElevation3:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.95), inset 0 -1px 0 0 oklch(0.25 0.02 var(--theme-hue) / 0.08), 0 2px 5px -1px oklch(0.22 0.03 var(--theme-hue) / 0.1), 0 8px 18px -6px oklch(0.22 0.03 var(--theme-hue) / 0.12)',
      shadowElevation4:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.98), 0 4px 10px -2px oklch(0.22 0.03 var(--theme-hue) / 0.12), 0 18px 38px -10px oklch(0.22 0.035 var(--theme-hue) / 0.18)',
      shadowWell:
        'inset 0 1px 2px oklch(0.22 0.025 var(--theme-hue) / 0.12), inset 0 -1px 0 0 oklch(1 0 0 / 0.8)',
      shadowComposer:
        'inset 0 1px 0 0 oklch(1 0 0 / 0.95), inset 0 -1px 0 0 oklch(0.25 0.02 var(--theme-hue) / 0.07), 0 6px 18px -6px oklch(0.22 0.03 var(--theme-hue) / 0.12)',
      shadowKbd: '0 1px 0 oklch(0.22 0.025 var(--theme-hue) / 0.15)',
      borderMix: 'color-mix(in oklch, var(--border-strong) 62%, var(--border-default))',
    },
  },
  'swiss-editorial': {
    id: 'swiss-editorial',
    name: 'Swiss Editorial',
    description:
      'Zero blur, zero decorative shadow; razor-sharp 0px Bento modularity with architectural 1px hairlines.',
    radiusScalar: 0,
    blur: '0px',
    saturate: 1,
    surfaceAlpha: 1,
    overlayAlpha: 1,
    borderStyle: 'solid',
    borderWidth: '1px',
    grainOpacity: 0,
    pressScale: 0.992,
    dark: {
      specularHighlight: 'none',
      surfaceGradient: 'none',
      controlGradient: 'none',
      wellGradient: 'none',
      overlayGradient: 'none',
      composerGradient: 'none',
      rowSelectedGradient: 'none',
      kbdGradient: 'none',
      shadowElevation1: 'none',
      shadowElevation2: 'none',
      shadowElevation3: 'none',
      shadowElevation4: '0 0 0 1px var(--border-strong)',
      shadowWell: 'none',
      shadowComposer: 'none',
      shadowKbd: 'none',
      borderMix: 'var(--border-strong)',
    },
    light: {
      specularHighlight: 'none',
      surfaceGradient: 'none',
      controlGradient: 'none',
      wellGradient: 'none',
      overlayGradient: 'none',
      composerGradient: 'none',
      rowSelectedGradient: 'none',
      kbdGradient: 'none',
      shadowElevation1: 'none',
      shadowElevation2: 'none',
      shadowElevation3: 'none',
      shadowElevation4: '0 0 0 1px var(--border-strong)',
      shadowWell: 'none',
      shadowComposer: 'none',
      shadowKbd: 'none',
      borderMix: 'var(--border-strong)',
    },
  },
}
