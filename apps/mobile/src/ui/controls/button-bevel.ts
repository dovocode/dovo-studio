import type { StudioThemeMode } from '@dovo/studio-core/themes'

const raised = (edge: number, drop: number) =>
  `inset 0 1px 0 0 rgba(255, 255, 255, ${edge}), 0 1px 0 rgba(0, 0, 0, ${drop}), 0 2px 3px -1px rgba(0, 0, 0, ${drop / 2})`

const shadows = {
  dark: { solid: raised(0.34, 0.5), neutral: raised(0.1, 0.36) },
  light: { solid: raised(0.28, 0.24), neutral: raised(0.9, 0.07) },
}

/** The desktop button edge: a light line on top and a hairline shadow below. */
export const buttonBevel = (mode: StudioThemeMode, fill: 'solid' | 'neutral') => shadows[mode][fill]
