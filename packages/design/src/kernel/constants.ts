/**
 * Tier 0 — Private Mathematical & Psychophysical Constants.
 * Unexported to UI components; consumed exclusively by the @dovo/design token compiler.
 */

export const BASE_SPATIAL_UNIT_PX = 4

export const SPACING_STEPS = {
  0: 0,
  0.5: 2,
  1: 4,
  1.5: 6,
  2: 8,
  2.5: 10,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  11: 44,
  12: 48,
} as const

/** Semantic Z-index strata — closed scale, zero arbitrary literals allowed elsewhere. */
export const Z_SCALE = {
  base: 0,
  raised: 10,
  sticky: 20,
  shell: 30,
  skinAmbient: 35,
  floating: 40,
  modal: 50,
  popover: 60,
  command: 70,
  toast: 80,
  tooltip: 90,
} as const

/** Psychophysical contrast invariants (APCA-W3 Lc & WCAG 2.1). */
export const CONTRAST_FLOORS = {
  primaryInkApca: 75,
  primaryInkWcag: 7.0,
  secondaryInkApca: 60,
  secondaryInkWcag: 4.5,
  mutedInkApca: 45,
  mutedInkWcag: 4.5,
  accentOnSurfaceApca: 58,
  accentOnSurfaceWcag: 4.5,
  actionOnSolidWcag: 4.5,
  highContrastPrimaryWcag: 13.0,
  highContrastSecondaryWcag: 8.0,
  highContrastMutedWcag: 6.5,
  highContrastBorderWcag: 4.5,
} as const

/** Closed typographic roles snapped strictly to the 4px vertical rhythm grid. */
export const TYPOGRAPHY_ROLES = {
  display: { sizePx: 32, linePx: 40, weight: 650, tracking: '-0.03em' },
  'title-page': { sizePx: 20, linePx: 28, weight: 600, tracking: '-0.025em' },
  'title-section': { sizePx: 14, linePx: 20, weight: 600, tracking: '-0.015em' },
  'title-module': { sizePx: 13, linePx: 20, weight: 600, tracking: '-0.01em' },
  'body-prose': { sizePx: 14, linePx: 24, weight: 400, tracking: '0em' },
  'body-ui': { sizePx: 13, linePx: 20, weight: 400, tracking: '0em' },
  'label-control': { sizePx: 13, linePx: 16, weight: 500, tracking: '-0.005em' },
  'caption-meta': { sizePx: 12, linePx: 16, weight: 400, tracking: '0.005em' },
  'overline-micro': { sizePx: 11, linePx: 16, weight: 600, tracking: '0.07em' },
  'code-inline': { sizePx: 12, linePx: 16, weight: 450, tracking: '0em' },
  'code-block': { sizePx: 12, linePx: 20, weight: 400, tracking: '0em' },
} as const

/** Physics-driven motion constants with 25–35% exit asymmetry. */
export const MOTION_PHYSICS = {
  instantEnterMs: 75,
  instantExitMs: 55,
  fastEnterMs: 150,
  fastExitMs: 105,
  structuralEnterMs: 240,
  structuralExitMs: 165,
  easeTactile: 'cubic-bezier(0.2, 0, 0, 1)',
  easeFast: 'cubic-bezier(0.16, 1, 0.3, 1)',
  easeStructural: 'cubic-bezier(0.22, 1, 0.36, 1)',
  easeExit: 'cubic-bezier(0.4, 0, 1, 1)',
} as const

/** Base radii (before --skin-radius-scalar multiplication) and concentric floor. */
export const BASE_RADII_PX = {
  floor: 2,
  xs: 4,
  sm: 6,
  control: 10,
  card: 16,
  overlay: 16,
  composer: 20,
  pill: 999,
} as const

/** Font stacks shipped offline with Dovo Studio. */
export const FONT_STACKS = {
  sans: "Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  mono: "'JetBrains Mono Nerd Font', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  serif: "Georgia, 'Iowan Old Style', 'Palatino Linotype', Cambria, serif",
  rounded: "ui-rounded, 'SF Pro Rounded', Inter, ui-sans-serif, sans-serif",
} as const

export const TOUCH_TARGET_MIN_PX = 44
export const FOCUS_RING_WIDTH_PX = 2
