/**
 * Axis D — Spatial Density Matrix.
 * Deterministically scales control heights, module padding, gaps, and table row heights
 * while maintaining horizontal 0.0px control alignment and 4px baseline rhythm.
 */

export const densityIds = ['compact', 'comfortable', 'spacious'] as const
export type DensityId = (typeof densityIds)[number]

export const defaultDensity: DensityId = 'comfortable'

export type DensityMetrics = {
  readonly id: DensityId
  readonly label: string
  readonly multiplier: number
  readonly controlHeight: {
    readonly xs: number
    readonly sm: number
    readonly md: number
    readonly lg: number
    readonly xl: number
  }
  readonly modulePad: number
  readonly modulePadCompact: number
  readonly gapXs: number
  readonly gapSm: number
  readonly gapMd: number
  readonly gapLg: number
  readonly tableRowHeight: number
  readonly tableHeaderHeight: number
  readonly headerHeight: number
  readonly paneGap: number
}

export const densityMatrix: Record<DensityId, DensityMetrics> = {
  compact: {
    id: 'compact',
    label: 'Compact',
    multiplier: 0.875,
    controlHeight: { xs: 20, sm: 24, md: 28, lg: 32, xl: 36 },
    modulePad: 12,
    modulePadCompact: 8,
    gapXs: 4,
    gapSm: 6,
    gapMd: 8,
    gapLg: 12,
    tableRowHeight: 32,
    tableHeaderHeight: 32,
    headerHeight: 44,
    paneGap: 4,
  },
  comfortable: {
    id: 'comfortable',
    label: 'Comfortable',
    multiplier: 1,
    controlHeight: { xs: 24, sm: 28, md: 32, lg: 36, xl: 42 },
    modulePad: 16,
    modulePadCompact: 12,
    gapXs: 4,
    gapSm: 8,
    gapMd: 12,
    gapLg: 16,
    tableRowHeight: 36,
    tableHeaderHeight: 36,
    headerHeight: 52,
    paneGap: 6,
  },
  spacious: {
    id: 'spacious',
    label: 'Spacious',
    multiplier: 1.125,
    controlHeight: { xs: 28, sm: 32, md: 36, lg: 40, xl: 48 },
    modulePad: 20,
    modulePadCompact: 16,
    gapXs: 6,
    gapSm: 10,
    gapMd: 16,
    gapLg: 20,
    tableRowHeight: 44,
    tableHeaderHeight: 40,
    headerHeight: 56,
    paneGap: 8,
  },
}
