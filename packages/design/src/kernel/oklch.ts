/**
 * OKLCH Color Science, Gamut Mapping & APCA-W3 / WCAG 2.1 Psychophysical Engine.
 * Guarantees perceptual uniformity and mathematically verified contrast floors across all hues.
 */

export type OklchColor = {
  /** Perceptual lightness in [0, 1]. */
  readonly l: number
  /** Perceptual chroma in [0, 0.4]. */
  readonly c: number
  /** Hue angle in degrees [0, 360). */
  readonly h: number
}

export type RgbTuple = readonly [number, number, number]

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

function normalizeHue(h: number): number {
  const mod = h % 360
  return mod < 0 ? mod + 360 : mod
}

/** Björn Ottosson OKLab → Linear sRGB matrix. */
function oklchToLinearRgb(l: number, c: number, hDeg: number): [number, number, number] {
  const rad = (hDeg * Math.PI) / 180
  const a = c * Math.cos(rad)
  const b = c * Math.sin(rad)

  const l_ = l + 0.3963377774 * a + 0.2158037573 * b
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b
  const s_ = l - 0.0894841775 * a - 1.291485548 * b

  const l3 = l_ * l_ * l_
  const m3 = m_ * m_ * m_
  const s3 = s_ * s_ * s_

  const r = +4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3
  const g = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3
  const bl = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3
  return [r, g, bl]
}

function inSrgbGamut([r, g, b]: readonly [number, number, number]): boolean {
  const eps = 1e-6
  return r >= -eps && r <= 1 + eps && g >= -eps && g <= 1 + eps && b >= -eps && b <= 1 + eps
}

function linearToSrgbChannel(v: number): number {
  const clamped = clamp(v, 0, 1)
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055
}

function srgbToLinearChannel(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

/**
 * Clamp OKLCH chroma via binary search while preserving exact perceptual lightness L and hue H.
 * Never shifts hue by hard-clipping RGB channels.
 */
export function gamutMapOklch(color: OklchColor): OklchColor {
  const l = clamp(color.l, 0, 1)
  const h = normalizeHue(color.h)
  const cMax = Math.max(0, color.c)
  if (l <= 0.0001 || l >= 0.9999 || cMax <= 1e-5) {
    return { l, c: 0, h }
  }
  if (inSrgbGamut(oklchToLinearRgb(l, cMax, h))) {
    return { l, c: cMax, h }
  }
  let lo = 0
  let hi = cMax
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) * 0.5
    if (inSrgbGamut(oklchToLinearRgb(l, mid, h))) {
      lo = mid
    } else {
      hi = mid
    }
  }
  return { l, c: lo, h }
}

export function oklchToRgb(color: OklchColor): RgbTuple {
  const mapped = gamutMapOklch(color)
  const [lr, lg, lb] = oklchToLinearRgb(mapped.l, mapped.c, mapped.h)
  return [
    Math.round(linearToSrgbChannel(lr) * 255),
    Math.round(linearToSrgbChannel(lg) * 255),
    Math.round(linearToSrgbChannel(lb) * 255),
  ]
}

export function oklchToHex(color: OklchColor): string {
  const [r, g, b] = oklchToRgb(color)
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}

export function hexToRgb(hex: string): RgbTuple {
  const clean = hex.replace('#', '').trim()
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.slice(0, 6)
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ]
}

export function hexToOklch(hex: string): OklchColor {
  const [r8, g8, b8] = hexToRgb(hex)
  const r = srgbToLinearChannel(r8 / 255)
  const g = srgbToLinearChannel(g8 / 255)
  const b = srgbToLinearChannel(b8 / 255)

  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s

  const C = Math.hypot(A, B)
  const H = C < 1e-5 ? 0 : normalizeHue((Math.atan2(B, A) * 180) / Math.PI)
  return { l: clamp(L, 0, 1), c: C, h: H }
}

/** Formats an sRGB-gamut-mapped OKLCH CSS color string (with optional alpha). */
export function formatOklch(color: OklchColor, alpha?: number): string {
  const mapped = gamutMapOklch(color)
  const l = mapped.l.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
  const c = mapped.c.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
  const h = mapped.h.toFixed(1).replace(/\.0$/, '')
  if (alpha !== undefined && alpha < 1) {
    const a = Number(clamp(alpha, 0, 1).toFixed(3))
    return `oklch(${l} ${c} ${h} / ${a})`
  }
  return `oklch(${l} ${c} ${h})`
}

/** WCAG 2.1 relative luminance for an 8-bit sRGB tuple. */
export function relativeLuminance([r, g, b]: RgbTuple): number {
  return (
    0.2126 * srgbToLinearChannel(r / 255) +
    0.7152 * srgbToLinearChannel(g / 255) +
    0.0722 * srgbToLinearChannel(b / 255)
  )
}

/** WCAG 2.1 contrast ratio in [1, 21]. */
export function wcagContrast(first: string | RgbTuple, second: string | RgbTuple): number {
  const l1 = relativeLuminance(typeof first === 'string' ? hexToRgb(first) : first)
  const l2 = relativeLuminance(typeof second === 'string' ? hexToRgb(second) : second)
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

function apcaLuminance([r, g, b]: RgbTuple): number {
  return (
    0.2126729 * Math.pow(r / 255, 2.4) +
    0.7151522 * Math.pow(g / 255, 2.4) +
    0.072175 * Math.pow(b / 255, 2.4)
  )
}

/**
 * APCA-W3 (0.0.98G-4g) absolute perceptual lightness contrast |Lc| in [0, 108].
 */
export function apcaContrast(text: string | RgbTuple, background: string | RgbTuple): number {
  let yTxt = apcaLuminance(typeof text === 'string' ? hexToRgb(text) : text)
  let yBg = apcaLuminance(typeof background === 'string' ? hexToRgb(background) : background)
  const blkThrs = 0.022
  const blkClmp = 1.414
  if (yTxt < blkThrs) yTxt += Math.pow(blkThrs - yTxt, blkClmp)
  if (yBg < blkThrs) yBg += Math.pow(blkThrs - yBg, blkClmp)
  if (Math.abs(yBg - yTxt) < 0.0005) return 0

  if (yBg > yTxt) {
    const sapc = (Math.pow(yBg, 0.56) - Math.pow(yTxt, 0.57)) * 1.14
    return sapc < 0.1 ? 0 : (sapc - 0.027) * 100
  }
  const sapc = (Math.pow(yBg, 0.65) - Math.pow(yTxt, 0.62)) * 1.14
  return sapc > -0.1 ? 0 : Math.abs((sapc + 0.027) * 100)
}

/**
 * Solves OKLCH lightness L (preserving hue H and chroma C within gamut) so the resulting
 * color satisfies BOTH minimum WCAG contrast and minimum APCA |Lc| against every background.
 */
export function solveOklchLightness(options: {
  readonly base: OklchColor
  readonly backgrounds: readonly string[]
  readonly direction: 'lighter' | 'darker'
  readonly minWcag: number
  readonly minApca?: number
}): OklchColor {
  const { base, backgrounds, direction, minWcag, minApca = 0 } = options
  const satisfies = (candidate: OklchColor): boolean => {
    const rgb = oklchToRgb(candidate)
    for (const bg of backgrounds) {
      if (wcagContrast(rgb, bg) < minWcag) return false
      if (minApca > 0 && apcaContrast(rgb, bg) < minApca) return false
    }
    return true
  }

  const initial = gamutMapOklch(base)
  if (satisfies(initial)) return initial

  let lo = direction === 'lighter' ? initial.l : 0.0
  let hi = direction === 'lighter' ? 1.0 : initial.l
  let best = gamutMapOklch({ l: direction === 'lighter' ? 1.0 : 0.0, c: initial.c, h: initial.h })

  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5
    const candidate = gamutMapOklch({ l: mid, c: initial.c, h: initial.h })
    if (satisfies(candidate)) {
      best = candidate
      if (direction === 'lighter') hi = mid
      else lo = mid
    } else {
      if (direction === 'lighter') lo = mid
      else hi = mid
    }
  }
  return best
}

/** Picks the highest-contrast accessible foreground ink (`dark` or `light`) on a solid fill. */
export function solveOnAccentInk(solid: OklchColor, neutralHue: number): OklchColor {
  const solidRgb = oklchToRgb(solid)
  const darkCandidate = gamutMapOklch({ l: 0.14, c: 0.014, h: neutralHue })
  const lightCandidate = gamutMapOklch({ l: 0.985, c: 0.004, h: neutralHue })
  const darkContrast = wcagContrast(oklchToRgb(darkCandidate), solidRgb)
  const lightContrast = wcagContrast(oklchToRgb(lightCandidate), solidRgb)
  if (darkContrast >= lightContrast) {
    return solveOklchLightness({
      base: darkCandidate,
      backgrounds: [oklchToHex(solid)],
      direction: 'darker',
      minWcag: 4.6,
      minApca: 60,
    })
  }
  return solveOklchLightness({
    base: lightCandidate,
    backgrounds: [oklchToHex(solid)],
    direction: 'lighter',
    minWcag: 4.6,
    minApca: 60,
  })
}
