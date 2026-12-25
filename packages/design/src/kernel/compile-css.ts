/**
 * Deterministic 4-Tier CSS Kernel Compiler.
 *
 * Generates zero-entropy, strictly layered CSS stylesheets:
 * - `@layer tokens`: Base spatial/typographic/motion/z-index/concentric-radius contracts & default Dovo dark/light tokens
 * - `@layer themes`: Complete 4-Axis Polarity × 17 OKLCH Chromatic Themes × Color Vision matrices
 * - `@layer skins`: Complete Physical Material Skin optics (`solid`, `liquid-glass`, `machined`, `swiss-editorial`),
 *   15 rebuilt Character Skin token sets, and Density (`compact | comfortable | spacious`) matrices.
 *
 * Guarantees: 0 `!important`, 0 `:root:root`, 0 sRGB `color-mix`, 100% OKLCH perceptual uniformity.
 */

import {
  BASE_RADII_PX,
  BASE_SPATIAL_UNIT_PX,
  FOCUS_RING_WIDTH_PX,
  FONT_STACKS,
  MOTION_PHYSICS,
  SPACING_STEPS,
  TOUCH_TARGET_MIN_PX,
  TYPOGRAPHY_ROLES,
  Z_SCALE,
} from './constants.js'
import { densityIds, densityMatrix, type DensityMetrics } from './density.js'
import {
  SKIN_GRAIN_DATA_URI,
  materialSkinIds,
  materialSkins,
  type MaterialSkinPhysics,
} from './skins.js'
import {
  compileStatusMatrix,
  compiledThemes,
  themeIds,
  type ColorVisionMode,
  type CompiledThemeMode,
  type PolarityBase,
  type StatusMatrix,
} from './themes.js'
import {
  characterSkinIds,
  compiledCharacterSkins,
  type CharacterSkinTypography,
} from './character-skins.js'

function emitThemeModeVars(compiled: CompiledThemeMode, includeScale = true): string {
  const { tokens, neutralScale, accentScale, neutralHue, primaryHue } = compiled
  const parts: string[] = [`--theme-hue:${neutralHue};`, `--theme-primary-hue:${primaryHue};`]
  if (includeScale) {
    neutralScale.forEach((v, i) => parts.push(`--neutral-${i + 1}:${v};`))
    accentScale.forEach((v, i) => parts.push(`--accent-${i + 1}:${v};`))
  }
  parts.push(
    // 5-tier Z-stratified surfaces
    `--surface-l0-canvas:${tokens.surfaceL0Canvas};`,
    `--surface-l1-shell:${tokens.surfaceL1Shell};`,
    `--surface-l2-module:${tokens.surfaceL2Module};`,
    `--surface-l3-raised:${tokens.surfaceL3Raised};`,
    `--surface-l4-overlay:${tokens.surfaceL4Overlay};`,
    `--surface-inset:${tokens.surfaceInset};`,
    `--surface-selection:${tokens.surfaceSelection};`,
    // Interactive control state surfaces
    `--control-bg:${tokens.controlBg};`,
    `--control-bg-hover:${tokens.controlBgHover};`,
    `--control-bg-active:${tokens.controlBgActive};`,
    `--control-bg-selected:${tokens.controlBgSelected};`,
    `--control-bg-disabled:${tokens.controlBgDisabled};`,
    // Perimeter & hairline physics
    `--border-hairline:${tokens.borderHairline};`,
    `--border-default:${tokens.borderDefault};`,
    `--border-strong:${tokens.borderStrong};`,
    `--border-interactive:${tokens.borderInteractive};`,
    `--border-specular-top:${tokens.borderSpecularTop};`,
    `--border-focus:${tokens.borderFocus};`,
    // Ink roles
    `--ink-primary:${tokens.inkPrimary};`,
    `--ink-secondary:${tokens.inkSecondary};`,
    `--ink-tertiary:${tokens.inkTertiary};`,
    `--ink-disabled:${tokens.inkDisabled};`,
    `--ink-on-accent:${tokens.inkOnAccent};`,
    `--ink-accent:${tokens.inkAccent};`,
    `--ink-inverse:${tokens.inkInverse};`,
    // Primary action solids
    `--action-solid:${tokens.actionSolid};`,
    `--action-solid-hover:${tokens.actionSolidHover};`,
    `--action-solid-active:${tokens.actionSolidActive};`,
    `--action-on-solid:${tokens.actionOnSolid};`,
    // Data visualization & syntax accents
    `--syntax-function:${tokens.syntaxFunction};`,
    `--syntax-keyword:${tokens.syntaxKeyword};`,
    `--syntax-string:${tokens.signal};`,
    `--syntax-constant:${tokens.tertiary};`,
    `--chart-1:${tokens.chart[0]};`,
    `--chart-2:${tokens.chart[1]};`,
    `--chart-3:${tokens.chart[2]};`,
    `--chart-4:${tokens.chart[3]};`,
    `--chart-5:${tokens.chart[4]};`,
    `--chart-6:${tokens.chart[5]};`,
    `--chart-grid:${tokens.borderHairline};`,
    `--chart-axis:${tokens.inkTertiary};`,
    // Compatibility aliases mapped strictly to Tier 2 semantic tokens
    `--dovo-background:var(--surface-l0-canvas);`,
    `--dovo-sidebar:var(--surface-l1-shell);`,
    `--dovo-card:var(--surface-l2-module);`,
    `--dovo-popover:var(--surface-l4-overlay);`,
    `--dovo-secondary:var(--surface-selection);`,
    `--dovo-foreground:var(--ink-primary);`,
    `--dovo-muted-foreground:var(--ink-secondary);`,
    `--dovo-border:var(--border-default);`,
    `--dovo-primary:var(--ink-accent);`,
    `--dovo-primary-foreground:var(--ink-on-accent);`,
    `--dovo-selection:var(--surface-selection);`,
    `--dovo-action:var(--action-solid);`,
    `--dovo-action-foreground:var(--action-on-solid);`,
    `--dovo-signal:${tokens.signal};`,
    `--dovo-pink:${tokens.tertiary};`,
    `--dovo-syntax-function:var(--syntax-function);`,
    `--dovo-syntax-keyword:var(--syntax-keyword);`,
    `--background:var(--surface-l0-canvas);`,
    `--sidebar:var(--surface-l1-shell);`,
    `--card:var(--surface-l2-module);`,
    `--popover:var(--surface-l4-overlay);`,
    `--muted:var(--surface-l3-raised);`,
    `--secondary:var(--surface-selection);`,
    `--accent:var(--control-bg-hover);`,
    `--foreground:var(--ink-primary);`,
    `--muted-foreground:var(--ink-secondary);`,
    `--border:var(--border-default);`,
    `--control-edge:var(--border-interactive);`,
    `--primary:var(--ink-accent);`,
    `--primary-foreground:var(--ink-on-accent);`,
    `--selection:var(--surface-selection);`,
    `--action:var(--action-solid);`,
    `--action-foreground:var(--action-on-solid);`,
    `--ring:var(--border-focus);`,
    `--signal:${tokens.signal};`,
    `--pink:${tokens.tertiary};`,
  )
  return parts.join('')
}

function emitStatusMatrixVars(matrix: StatusMatrix): string {
  const names = ['info', 'success', 'warning', 'danger', 'done'] as const
  const parts: string[] = []
  for (const name of names) {
    const t = matrix[name]
    parts.push(
      `--status-${name}-surface-soft:${t.surfaceSoft};`,
      `--status-${name}-surface-solid:${t.surfaceSolid};`,
      `--status-${name}-border:${t.border};`,
      `--status-${name}-ink:${t.ink};`,
      `--status-${name}-icon:${t.icon};`,
      `--status-${name}-on-solid:${t.onSolid};`,
    )
  }
  parts.push(
    `--status-success:var(--status-success-ink);`,
    `--status-error:var(--status-danger-ink);`,
    `--status-warning:var(--status-warning-ink);`,
    `--status-info:var(--status-info-ink);`,
    `--status-done:var(--status-done-ink);`,
    `--dovo-status-success:var(--status-success-ink);`,
    `--dovo-status-error:var(--status-danger-ink);`,
    `--dovo-status-warning:var(--status-warning-ink);`,
    `--dovo-status-done:var(--status-done-ink);`,
    `--dovo-status-onError:var(--status-danger-on-solid);`,
    `--destructive:var(--status-danger-ink);`,
    `--destructive-foreground:var(--status-danger-on-solid);`,
  )
  return parts.join('')
}

function emitDensityVars(d: DensityMetrics): string {
  return [
    `--density-scale:${d.multiplier};`,
    `--control-h-xs:${d.controlHeight.xs}px;`,
    `--control-h-sm:${d.controlHeight.sm}px;`,
    `--control-h-md:${d.controlHeight.md}px;`,
    `--control-h-lg:${d.controlHeight.lg}px;`,
    `--control-h-xl:${d.controlHeight.xl}px;`,
    `--module-pad:${d.modulePad}px;`,
    `--module-pad-compact:${d.modulePadCompact}px;`,
    `--gap-xs:${d.gapXs}px;`,
    `--gap-sm:${d.gapSm}px;`,
    `--gap-md:${d.gapMd}px;`,
    `--gap-lg:${d.gapLg}px;`,
    `--table-row-h:${d.tableRowHeight}px;`,
    `--table-header-h:${d.tableHeaderHeight}px;`,
    `--studio-header-height:${d.headerHeight}px;`,
    `--studio-work-pane-gap:${d.paneGap}px;`,
  ].join('')
}

/** A light line on the top edge of a solid button and a hairline shadow below it. The shadow is one
 * pixel smaller because the button clips its fill inside a transparent border. */
function buttonShadow(p: MaterialSkinPhysics['dark'], base: PolarityBase): string {
  if (p.shadowElevation1 === 'none') return 'none'
  const [edge, drop] = base === 'dark' ? [0.34, 0.5] : [0.28, 0.24]
  return `inset 0 1px 0 0 oklch(1 0 0 / ${edge}), 0 1px 0 oklch(0.02 0.01 var(--theme-hue) / ${drop}), 0 2px 3px -1px oklch(0.02 0.01 var(--theme-hue) / ${drop / 2})`
}

function emitMaterialPhysicsVars(skin: MaterialSkinPhysics, base: PolarityBase): string {
  const p = base === 'dark' ? skin.dark : skin.light
  const pct = Math.round(skin.surfaceAlpha * 100)
  const overlayPct = Math.round(skin.overlayAlpha * 100)
  const backdrop =
    skin.blur === '0px' ? 'none' : `blur(var(--skin-blur)) saturate(var(--skin-saturate))`
  const moduleSurfaceBg =
    skin.surfaceAlpha >= 1
      ? 'var(--surface-l2-module)'
      : `color-mix(in oklch, var(--surface-l2-module) ${pct}%, transparent)`
  const shellSurfaceBg =
    skin.surfaceAlpha >= 1
      ? 'var(--surface-l1-shell)'
      : `color-mix(in oklch, var(--surface-l1-shell) ${Math.min(100, pct + 8)}%, transparent)`
  const raisedSurfaceBg =
    skin.surfaceAlpha >= 1
      ? 'var(--surface-l3-raised)'
      : `color-mix(in oklch, var(--surface-l3-raised) ${Math.min(100, pct + 10)}%, transparent)`
  const overlaySurfaceBg =
    skin.overlayAlpha >= 1
      ? 'var(--surface-l4-overlay)'
      : `color-mix(in oklch, var(--surface-l4-overlay) ${overlayPct}%, transparent)`
  return [
    `--skin-radius-scalar:${skin.radiusScalar};`,
    `--skin-blur:${skin.blur};`,
    `--skin-saturate:${skin.saturate};`,
    `--skin-backdrop-filter:${backdrop};`,
    `--skin-surface-alpha:${skin.surfaceAlpha};`,
    `--skin-overlay-alpha:${skin.overlayAlpha};`,
    `--skin-specular-highlight:${p.specularHighlight};`,
    `--skin-surface-gradient:${p.surfaceGradient};`,
    `--skin-control-gradient:${p.controlGradient};`,
    `--skin-well-gradient:${p.wellGradient};`,
    `--skin-overlay-gradient:${p.overlayGradient};`,
    `--skin-composer-gradient:${p.composerGradient};`,
    `--skin-row-selected-gradient:${p.rowSelectedGradient};`,
    `--skin-kbd-gradient:${p.kbdGradient};`,
    `--skin-border-style:${skin.borderStyle};`,
    `--skin-border-width:${skin.borderWidth};`,
    `--skin-border-color:${p.borderMix};`,
    `--skin-shadow-elevation-1:${p.shadowElevation1};`,
    `--skin-shadow-elevation-2:${p.shadowElevation2};`,
    `--skin-shadow-elevation-3:${p.shadowElevation3};`,
    `--skin-shadow-elevation-4:${p.shadowElevation4};`,
    `--skin-shadow-well:${p.shadowWell};`,
    `--skin-shadow-composer:${p.shadowComposer};`,
    `--skin-shadow-kbd:${p.shadowKbd};`,
    `--skin-button-shadow:${buttonShadow(p, base)};`,
    `--skin-grain-opacity:${skin.grainOpacity};`,
    `--skin-press-scale:${skin.pressScale};`,
    `--surface-shell-effective:${shellSurfaceBg};`,
    `--surface-module-effective:${moduleSurfaceBg};`,
    `--surface-raised-effective:${raisedSurfaceBg};`,
    `--surface-overlay-effective:${overlaySurfaceBg};`,
    // Dynamic scaled radii obeying concentric floor
    `--dovo-radius-xs:calc(${BASE_RADII_PX.xs}px * var(--skin-radius-scalar));`,
    `--dovo-radius-sm:calc(${BASE_RADII_PX.sm}px * var(--skin-radius-scalar));`,
    `--dovo-radius-md:calc(${BASE_RADII_PX.control}px * var(--skin-radius-scalar));`,
    `--dovo-radius-lg:calc(12px * var(--skin-radius-scalar));`,
    `--dovo-radius-xl:calc(${BASE_RADII_PX.card}px * var(--skin-radius-scalar));`,
    `--dovo-radius-2xl:calc(${BASE_RADII_PX.overlay}px * var(--skin-radius-scalar));`,
    `--dovo-radius-3xl:calc(${BASE_RADII_PX.composer}px * var(--skin-radius-scalar));`,
    `--radius-control:var(--dovo-radius-md);`,
    `--radius-card:var(--dovo-radius-xl);`,
    `--radius-overlay:var(--dovo-radius-2xl);`,
    `--radius-composer:var(--dovo-radius-3xl);`,
    `--dovo-radius-control:var(--radius-control);`,
    `--dovo-radius-card:var(--radius-card);`,
    `--dovo-radius-overlay:var(--radius-overlay);`,
    `--dovo-radius-composer:var(--radius-composer);`,
    `--studio-work-pane-radius:var(--radius-card);`,
    `--studio-surface-shadow:var(--skin-shadow-elevation-4);`,
    `--studio-surface-rim:var(--skin-specular-highlight);`,
    `--studio-surface-sheen:var(--skin-surface-gradient);`,
    `--studio-floating-fill:var(--surface-overlay-effective);`,
  ].join('')
}

function typographyStackFor(kind: CharacterSkinTypography): string {
  switch (kind) {
    case 'mono':
      return FONT_STACKS.mono
    case 'serif':
      return FONT_STACKS.serif
    case 'rounded':
      return FONT_STACKS.rounded
    default:
      return FONT_STACKS.sans
  }
}

/** Compiles `@layer tokens` base foundation stylesheet. */
export function compileTokensCss(): string {
  const dovoDark = compiledThemes.dovo.dark
  const dovoLight = compiledThemes.dovo.light
  const statusDark = compileStatusMatrix(
    'dark',
    'default',
    false,
    dovoDark.hex.card,
    dovoDark.neutralHue,
  )
  const statusLight = compileStatusMatrix(
    'light',
    'default',
    false,
    dovoLight.hex.card,
    dovoLight.neutralHue,
  )

  const spacingVars = Object.entries(SPACING_STEPS)
    .map(([step, px]) => `--space-${step.replace('.', '_')}:${px}px;`)
    .join('')

  const zVars = Object.entries(Z_SCALE)
    .map(([k, v]) => `--z-${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}:${v};`)
    .join('')

  const typeVars = Object.entries(TYPOGRAPHY_ROLES)
    .map(
      ([role, spec]) =>
        `--type-${role}-size:${spec.sizePx / 16}rem;--type-${role}-line:${spec.linePx / 16}rem;--type-${role}-weight:${spec.weight};--type-${role}-tracking:${spec.tracking};`,
    )
    .join('')

  const legacyTypeVars = [
    `--dovo-type-page-size:var(--type-title-page-size);--dovo-type-page-line:var(--type-title-page-line);--dovo-type-page-weight:var(--type-title-page-weight);`,
    `--dovo-type-section-size:var(--type-title-section-size);--dovo-type-section-line:var(--type-title-section-line);--dovo-type-section-weight:var(--type-title-section-weight);`,
    `--dovo-type-row-size:var(--type-label-control-size);--dovo-type-row-line:1.125rem;--dovo-type-row-weight:var(--type-label-control-weight);`,
    `--dovo-type-meta-size:var(--type-caption-meta-size);--dovo-type-meta-line:var(--type-caption-meta-line);--dovo-type-meta-weight:var(--type-caption-meta-weight);`,
    `--dovo-type-machine-size:var(--type-code-inline-size);--dovo-type-machine-line:var(--type-code-inline-line);--dovo-type-machine-weight:400;`,
  ].join('')

  const motionVars = [
    `--motion-instant:${MOTION_PHYSICS.instantEnterMs}ms;`,
    `--motion-instant-exit:${MOTION_PHYSICS.instantExitMs}ms;`,
    `--motion-fast:${MOTION_PHYSICS.fastEnterMs}ms;`,
    `--motion-fast-exit:${MOTION_PHYSICS.fastExitMs}ms;`,
    `--motion-structural:${MOTION_PHYSICS.structuralEnterMs}ms;`,
    `--motion-structural-exit:${MOTION_PHYSICS.structuralExitMs}ms;`,
    `--ease-tactile:${MOTION_PHYSICS.easeTactile};`,
    `--ease-fast:${MOTION_PHYSICS.easeFast};`,
    `--ease-structural:${MOTION_PHYSICS.easeStructural};`,
    `--ease-exit:${MOTION_PHYSICS.easeExit};`,
  ].join('')

  const concentricVars = [
    `--space-unit:${BASE_SPATIAL_UNIT_PX}px;`,
    `--touch-target:${TOUCH_TARGET_MIN_PX}px;`,
    `--focus-ring-width:${FOCUS_RING_WIDTH_PX}px;`,
    `--radius-floor:${BASE_RADII_PX.floor}px;`,
    `--radius-pill:${BASE_RADII_PX.pill}px;`,
    `--radius-outer:var(--radius-card);`,
    `--pad-container:var(--module-pad);`,
    `--radius-inner:max(calc(var(--radius-floor) * min(var(--skin-radius-scalar, 1), 1)), calc(var(--radius-outer) - var(--pad-container)));`,
    `--ink-on-saturated:oklch(1 0 0);`,
    `--skin-grain-image:${SKIN_GRAIN_DATA_URI};`,
    `--dovo-font-sans:${FONT_STACKS.sans};`,
    `--dovo-font-mono:${FONT_STACKS.mono};`,
    `--dovo-font-serif:${FONT_STACKS.serif};`,
    `--dovo-font-rounded:${FONT_STACKS.rounded};`,
    `--app-font-family:var(--dovo-font-sans);`,
    `--code-font-family:var(--dovo-font-mono);`,
  ].join('')

  const defaultDensityCss = emitDensityVars(densityMatrix.comfortable)
  const defaultMaterialDark = emitMaterialPhysicsVars(materialSkins.solid, 'dark')
  const defaultMaterialLight = emitMaterialPhysicsVars(materialSkins.solid, 'light')

  const categoryDark = `--dovo-cat-normal:var(--chart-1);--dovo-cat-tests:var(--chart-5);--dovo-cat-mocks:var(--chart-2);--dovo-cat-docs:var(--chart-3);--dovo-cat-generated:var(--status-warning-ink);`

  return [
    `/* Compiled by @dovo/design — Tier 2 Semantic Token Kernel. Do not edit by hand. */`,
    `@layer tokens {`,
    `:root{color-scheme:dark;--backdrop-scrim:oklch(0 0 0 / 0.62);${spacingVars}${zVars}${typeVars}${legacyTypeVars}${motionVars}${concentricVars}${defaultDensityCss}${emitThemeModeVars(dovoDark)}${emitStatusMatrixVars(statusDark)}${categoryDark}${defaultMaterialDark}}`,
    `:root:is([data-polarity='light'],[data-theme='light']:not([data-polarity='dark']):not([data-polarity='high-contrast'])){color-scheme:light;--backdrop-scrim:oklch(0 0 0 / 0.45);${emitThemeModeVars(dovoLight)}${emitStatusMatrixVars(statusLight)}${defaultMaterialLight}}`,
    `}`,
  ].join('\n')
}

/** Compiles `@layer themes` for all 17 themes × polarities (dark, light, high-contrast) × color vision. */
export function compileThemesCss(): string {
  const rules: string[] = [
    `/* Compiled by @dovo/design — 4-Axis Polarity & OKLCH Chromatic Theme Matrix. */`,
    `@layer themes {`,
  ]

  for (const id of themeIds) {
    const compiled = compiledThemes[id]
    const themeSel = `:is([data-theme-palette='${id}'],[data-theme='${id}'])`

    // Dark polarity
    rules.push(
      `:root${themeSel}:not([data-polarity='light']):not([data-polarity='high-contrast']):not([data-high-contrast='true']):not([data-theme='light']){color-scheme:dark;${emitThemeModeVars(compiled.dark)}}`,
    )
    // Light polarity
    rules.push(
      `:root${themeSel}:is([data-polarity='light'],[data-theme='light']):not([data-polarity='high-contrast']):not([data-high-contrast='true']){color-scheme:light;${emitThemeModeVars(compiled.light)}}`,
    )
  }

  // High-Contrast Polarity (Dark base & Light base) — overrides theme surfaces deterministically
  const hcDark = compiledThemes.dovo.highContrastDark
  const hcLight = compiledThemes.dovo.highContrastLight
  const statusHcDark = compileStatusMatrix(
    'dark',
    'default',
    true,
    hcDark.hex.card,
    hcDark.neutralHue,
  )
  const statusHcLight = compileStatusMatrix(
    'light',
    'default',
    true,
    hcLight.hex.card,
    hcLight.neutralHue,
  )

  rules.push(
    `:root:is([data-polarity='high-contrast'],[data-high-contrast='true']):not([data-polarity-base='light']):not([data-theme='light']){color-scheme:dark;${emitThemeModeVars(hcDark)}${emitStatusMatrixVars(statusHcDark)}--focus-ring-width:2.5px;}`,
  )
  rules.push(
    `:root:is([data-polarity='high-contrast'],[data-high-contrast='true']):is([data-polarity-base='light'],[data-theme='light']){color-scheme:light;${emitThemeModeVars(hcLight)}${emitStatusMatrixVars(statusHcLight)}--focus-ring-width:2.5px;}`,
  )

  // Color Vision (blue-orange) across all polarities
  const visions: readonly [ColorVisionMode, PolarityBase, boolean, string][] = [
    [
      'blue-orange',
      'dark',
      false,
      `:root[data-color-vision='blue-orange']:not([data-polarity='light']):not([data-theme='light']):not([data-polarity='high-contrast']):not([data-high-contrast='true'])`,
    ],
    [
      'blue-orange',
      'light',
      false,
      `:root[data-color-vision='blue-orange']:is([data-polarity='light'],[data-theme='light']):not([data-polarity='high-contrast']):not([data-high-contrast='true'])`,
    ],
    [
      'blue-orange',
      'dark',
      true,
      `:root[data-color-vision='blue-orange']:is([data-polarity='high-contrast'],[data-high-contrast='true']):not([data-polarity-base='light']):not([data-theme='light'])`,
    ],
    [
      'blue-orange',
      'light',
      true,
      `:root[data-color-vision='blue-orange']:is([data-polarity='high-contrast'],[data-high-contrast='true']):is([data-polarity-base='light'],[data-theme='light'])`,
    ],
  ]
  for (const [vision, base, hc, selector] of visions) {
    const matrix = compileStatusMatrix(base, vision, hc)
    rules.push(`${selector}{${emitStatusMatrixVars(matrix)}}`)
  }

  // Density matrix (Axis D)
  for (const densityId of densityIds) {
    rules.push(`:root[data-density='${densityId}']{${emitDensityVars(densityMatrix[densityId])}}`)
  }

  rules.push(`}`)
  return rules.join('\n')
}

/** Compiles `@layer skins` for Physical Material Skins + rebuilt Character Skins. */
export function compileSkinsCss(): string {
  const rules: string[] = [
    `/* Compiled by @dovo/design — Physical Material Skins & Character Skin Token Matrix. */`,
    `@layer skins {`,
  ]

  // 1. Orthogonal Physical Material Skins (solid | liquid-glass | machined | swiss-editorial)
  for (const id of materialSkinIds) {
    const skin = materialSkins[id]
    const sel = `:is([data-material='${id}'],[data-skin='${id}'])`
    rules.push(
      `:root${sel}:not([data-polarity='light']):not([data-theme='light']):not([data-polarity='high-contrast']):not([data-high-contrast='true']){${emitMaterialPhysicsVars(skin, 'dark')}}`,
    )
    rules.push(
      `:root${sel}:is([data-polarity='light'],[data-theme='light']):not([data-polarity='high-contrast']):not([data-high-contrast='true']){${emitMaterialPhysicsVars(skin, 'light')}}`,
    )
  }

  // 2. Rebuilt Character Skins (winter..star-trek-tng) — compiled from OKLCH + Material Skin physics.
  // Skipped automatically under High Contrast polarity so accessibility invariants always win.
  for (const id of characterSkinIds) {
    const compiled = compiledCharacterSkins[id]
    const mat = materialSkins[compiled.spec.material]
    const fontOverride =
      compiled.spec.typography === 'sans'
        ? ''
        : `--app-font-family:${typographyStackFor(compiled.spec.typography)};`
    const radiusOverride = `--skin-radius-scalar:${compiled.spec.radiusScalar};`
    const darkSkinVars = [
      emitThemeModeVars(compiled.dark, false),
      emitMaterialPhysicsVars(mat, 'dark'),
      radiusOverride,
      fontOverride,
      `--skin-accent:${compiled.dark.tokens.inkAccent};`,
      `--skin-accent-2:${compiled.dark.tokens.signal};`,
      `--skin-accent-3:${compiled.dark.tokens.tertiary};`,
      `--skin-border:${compiled.dark.tokens.borderDefault};`,
      `--skin-surface-tint:${compiled.dark.tokens.surfaceL2Module};`,
      `--skin-particle:${compiled.dark.tokens.inkAccent};`,
      `--skin-rim:${compiled.dark.tokens.borderSpecularTop};`,
    ].join('')
    const lightSkinVars = [
      emitThemeModeVars(compiled.light, false),
      emitMaterialPhysicsVars(mat, 'light'),
      radiusOverride,
      fontOverride,
      `--skin-accent:${compiled.light.tokens.inkAccent};`,
      `--skin-accent-2:${compiled.light.tokens.signal};`,
      `--skin-accent-3:${compiled.light.tokens.tertiary};`,
      `--skin-border:${compiled.light.tokens.borderDefault};`,
      `--skin-surface-tint:${compiled.light.tokens.surfaceL2Module};`,
      `--skin-particle:${compiled.light.tokens.inkAccent};`,
      `--skin-rim:${compiled.light.tokens.borderSpecularTop};`,
    ].join('')

    rules.push(
      `:root[data-skin='${id}']:not([data-polarity='light']):not([data-theme='light']):not([data-polarity='high-contrast']):not([data-high-contrast='true']){${darkSkinVars}}`,
    )
    rules.push(
      `:root[data-skin='${id}']:is([data-polarity='light'],[data-theme='light']):not([data-polarity='high-contrast']):not([data-high-contrast='true']){${lightSkinVars}}`,
    )
  }

  // 2b. Explicit user Material override takes precedence over a character skin's default material physics.
  for (const id of materialSkinIds) {
    const skin = materialSkins[id]
    rules.push(
      `:root[data-material-override='true'][data-material='${id}']:not([data-polarity='light']):not([data-theme='light']):not([data-polarity='high-contrast']):not([data-high-contrast='true']){${emitMaterialPhysicsVars(skin, 'dark')}}`,
    )
    rules.push(
      `:root[data-material-override='true'][data-material='${id}']:is([data-polarity='light'],[data-theme='light']):not([data-polarity='high-contrast']):not([data-high-contrast='true']){${emitMaterialPhysicsVars(skin, 'light')}}`,
    )
  }

  // 3. High Contrast & Reduced Transparency always collapse translucency and blur safely.
  const solidCollapse = [
    `--skin-blur:0px;`,
    `--skin-saturate:1;`,
    `--skin-backdrop-filter:none;`,
    `--skin-surface-alpha:1;`,
    `--skin-overlay-alpha:1;`,
    `--skin-grain-opacity:0;`,
    `--skin-surface-gradient:none;`,
    `--skin-control-gradient:none;`,
    `--skin-well-gradient:none;`,
    `--skin-overlay-gradient:none;`,
    `--skin-composer-gradient:none;`,
    `--skin-row-selected-gradient:none;`,
    `--skin-kbd-gradient:none;`,
    `--skin-specular-highlight:none;`,
    `--skin-border-color:var(--border-default);`,
    `--skin-shadow-elevation-1:none;`,
    `--skin-shadow-elevation-2:none;`,
    `--skin-shadow-elevation-3:none;`,
    `--skin-shadow-well:none;`,
    `--skin-shadow-composer:none;`,
    `--skin-shadow-kbd:none;`,
    `--skin-button-shadow:none;`,
    `--surface-shell-effective:var(--surface-l1-shell);`,
    `--surface-module-effective:var(--surface-l2-module);`,
    `--surface-raised-effective:var(--surface-l3-raised);`,
    `--surface-overlay-effective:var(--surface-l4-overlay);`,
    `--studio-surface-sheen:none;`,
    `--studio-surface-rim:none;`,
    `--studio-floating-fill:var(--surface-l4-overlay);`,
  ].join('')

  rules.push(
    `:root:is([data-polarity='high-contrast'],[data-high-contrast='true']){${solidCollapse}}`,
  )
  rules.push(
    `@media (prefers-reduced-transparency:reduce),(forced-colors:active){:root{${solidCollapse}}}`,
  )

  // 4. Reduced Motion collapses spatial transforms & motion durations via tokens (zero !important).
  const reducedMotionVars = [
    `--motion-instant:0.01ms;`,
    `--motion-instant-exit:0.01ms;`,
    `--motion-fast:0.01ms;`,
    `--motion-fast-exit:0.01ms;`,
    `--motion-structural:0.01ms;`,
    `--motion-structural-exit:0.01ms;`,
    `--skin-press-scale:1;`,
  ].join('')
  rules.push(`:root[data-motion='reduce']{${reducedMotionVars}}`)
  rules.push(
    `@media (prefers-reduced-motion:reduce){:root:not([data-motion='force']){${reducedMotionVars}}}`,
  )

  rules.push(`}`)
  return rules.join('\n')
}

/** Complete ordered kernel CSS declaring the 9-layer cascade order upfront. */
export function compileFullKernelCss(): string {
  return [
    `@layer reset, tokens, themes, skins, theme, base, layouts, components, primitives, patterns, utilities;`,
    compileTokensCss(),
    compileThemesCss(),
    compileSkinsCss(),
  ].join('\n')
}

/**
 * Compact standalone OKLCH token sheet for sandboxed embedded HTML surfaces (e.g. A2UI renderer).
 * Defaults to Light polarity on `:root` and switches to Dark on `[data-theme='dark']` / `[data-polarity='dark']`.
 */
export function compileEmbeddedTokensCss(): string {
  const dovoLight = compiledThemes.dovo.light
  const dovoDark = compiledThemes.dovo.dark
  const statusLight = compileStatusMatrix(
    'light',
    'default',
    false,
    dovoLight.hex.card,
    dovoLight.neutralHue,
  )
  const statusDark = compileStatusMatrix(
    'dark',
    'default',
    false,
    dovoDark.hex.card,
    dovoDark.neutralHue,
  )
  const shared = `--dovo-font-sans:${FONT_STACKS.sans};--dovo-font-mono:${FONT_STACKS.mono};--ink-on-saturated:oklch(1 0 0);`
  return [
    `:root{color-scheme:light;--backdrop-scrim:oklch(0 0 0 / 0.45);${shared}${emitThemeModeVars(dovoLight, false)}${emitStatusMatrixVars(statusLight)}}`,
    `:root:is([data-theme='dark'],[data-polarity='dark']){color-scheme:dark;--backdrop-scrim:oklch(0 0 0 / 0.62);${emitThemeModeVars(dovoDark, false)}${emitStatusMatrixVars(statusDark)}}`,
  ].join('\n')
}
