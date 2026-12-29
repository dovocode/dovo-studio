import { hexContrastRatio } from '@dovo/studio-core/code-themes'
import { createContext, useContext } from 'react'

export type AccentColors = Readonly<Record<string, string>>

export const providerAccentKey = (provider: string) => `provider:${provider}`
export const botAccentKey = (botId: string) => `bot:${botId}`

export const accentPalette = [
  { name: 'Red', color: '#d92d3a' },
  { name: 'Orange', color: '#e8590c' },
  { name: 'Yellow', color: '#f2b705' },
  { name: 'Green', color: '#2b8a3e' },
  { name: 'Teal', color: '#0c8599' },
  { name: 'Blue', color: '#2f6fed' },
  { name: 'Purple', color: '#7048e8' },
  { name: 'Pink', color: '#d6336c' },
  { name: 'Brown', color: '#8a5a33' },
  { name: 'Gray', color: '#5c6470' },
] as const

/** Accepts what people type and what the system picker returns, with or without opacity. */
export function parseAccentColor(text: string): string | undefined {
  const digits = text.trim().replace(/^#/, '').toLowerCase()
  if (/^[\da-f]{3}$/.test(digits)) return `#${[...digits].map((digit) => digit + digit).join('')}`
  return /^[\da-f]{6}(?:[\da-f]{2})?$/.test(digits) ? `#${digits.slice(0, 6)}` : undefined
}

/** Black or white, whichever reads better. One of them always reaches the WCAG AA ratio of 4.5. */
export function readableOn(background: string) {
  return hexContrastRatio('#ffffff', background) >= hexContrastRatio('#000000', background)
    ? '#ffffff'
    : '#000000'
}

export function withAccentColor(colors: AccentColors, key: string, color: string | undefined) {
  const { [key]: _previous, ...rest } = colors
  return color ? { ...rest, [key]: color } : rest
}

const AccentColorContext = createContext<AccentColors>({})
export const AccentColorProvider = AccentColorContext.Provider

/** The chosen color with a foreground that stays readable on it, or nothing for the default. */
export function useAccentColor(key: string | undefined) {
  const colors = useContext(AccentColorContext)
  const background = key ? parseAccentColor(colors[key] ?? '') : undefined
  return background ? { background, foreground: readableOn(background) } : undefined
}
