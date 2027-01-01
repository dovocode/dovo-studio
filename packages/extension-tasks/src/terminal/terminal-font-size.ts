/** The same range and default as Settings → Appearance → Terminal font size. */
export const TERMINAL_FONT_SIZE = { min: 8, max: 32, default: 12 } as const

export const zoomedFontSize = (size: number, step: 1 | -1) =>
  Math.min(TERMINAL_FONT_SIZE.max, Math.max(TERMINAL_FONT_SIZE.min, size + step))
