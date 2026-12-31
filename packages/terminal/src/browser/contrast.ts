/** Program colors below this WCAG ratio are close to invisible. */
export const MINIMUM_CONTRAST = 2

const WHITE = 0xffffff
const BLACK = 0x000000
const MIX_STEPS = 255
const CACHE_LIMIT = 4096

/** Colors are packed as 0xRRGGBB. */
export function contrastRatio(a: number, b: number) {
  const first = luminance(a)
  const second = luminance(b)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

/** Box drawing, block elements, Powerline and legacy computing symbols blend in on purpose. */
export function isGraphicsCodepoint(codepoint: number) {
  return (
    (codepoint >= 0x2500 && codepoint <= 0x259f) ||
    (codepoint >= 0xe0b0 && codepoint <= 0xe0d7) ||
    (codepoint >= 0x1cc00 && codepoint <= 0x1cebf) ||
    (codepoint >= 0x1fb00 && codepoint <= 0x1fbff)
  )
}

const readableColors = new Map<number, number>()

/**
 * `foreground`, or the nearest tint or shade of it that stays legible on `background`.
 * Mixing with white or black keeps the hue. The result meets the minimum exactly, so
 * colors on either side of the threshold do not jump apart.
 */
export function readableForeground(foreground: number, background: number): number {
  const key = foreground * 0x1000000 + background
  const cached = readableColors.get(key)
  if (cached !== undefined) return cached
  if (readableColors.size >= CACHE_LIMIT) readableColors.clear()
  const readable =
    contrastRatio(foreground, background) >= MINIMUM_CONTRAST
      ? foreground
      : nearestReadable(foreground, background)
  readableColors.set(key, readable)
  return readable
}

function nearestReadable(foreground: number, background: number) {
  const lighter = luminance(foreground) >= luminance(background)
  const preferred = lighter ? WHITE : BLACK
  const target =
    contrastRatio(preferred, background) >= MINIMUM_CONTRAST ? preferred : preferred ^ WHITE
  const backgroundLuminance = luminance(background)
  const reaches = (step: number) => {
    const color = mix(foreground, target, step / MIX_STEPS)
    const onTargetSide =
      target === WHITE
        ? luminance(color) >= backgroundLuminance
        : luminance(color) <= backgroundLuminance
    return onTargetSide && contrastRatio(color, background) >= MINIMUM_CONTRAST
  }
  let low = 0
  let high = MIX_STEPS
  while (low < high) {
    const middle = (low + high) >> 1
    if (reaches(middle)) high = middle
    else low = middle + 1
  }
  return mix(foreground, target, low / MIX_STEPS)
}

function mix(from: number, to: number, amount: number) {
  const channel = (shift: number) => {
    const start = (from >> shift) & 255
    return Math.round(start + (((to >> shift) & 255) - start) * amount) << shift
  }
  return channel(16) | channel(8) | channel(0)
}

function luminance(color: number) {
  const channel = (shift: number) => {
    const value = ((color >> shift) & 255) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
}
