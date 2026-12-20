import { designTokens } from '@dovo/design'

/** Mobile corner radii derived directly from the shared `@dovo/design` token scale (#34). */
export const mobileRadii = {
  control: designTokens.radius.control,
  card: designTokens.radius.card,
  composer: designTokens.radius.composer,
  overlay: designTokens.radius.overlay,
  touchTarget: designTokens.touchTarget,
} as const

/** Scaled mobile typography roles derived from `@dovo/design` `designTokens.typography` (#34). */
export function mobileTypeScale(scale = 1) {
  const s = (value: number) => Math.round(value * scale * 10) / 10
  return {
    page: {
      fontSize: s(designTokens.typography.page.size),
      lineHeight: s(designTokens.typography.page.line),
    },
    section: {
      fontSize: s(designTokens.typography.section.size),
      lineHeight: s(designTokens.typography.section.line),
    },
    row: {
      fontSize: s(designTokens.typography.row.size),
      lineHeight: s(designTokens.typography.row.line),
    },
    meta: {
      fontSize: s(designTokens.typography.meta.size),
      lineHeight: s(designTokens.typography.meta.line),
    },
    machine: {
      fontSize: s(designTokens.typography.machine.size),
      lineHeight: s(designTokens.typography.machine.line),
    },
  }
}
