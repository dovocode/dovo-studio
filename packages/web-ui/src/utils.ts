import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// Without this, tailwind-merge reads the type scale names as text colors and drops one of the two.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ['glyph', 'micro', 'control'] } },
})
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
