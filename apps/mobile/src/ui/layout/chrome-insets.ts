import { createContext, useContext } from 'react'

export type ChromeInsets = { top: number; bottom: number }

export const clearOfChrome: ChromeInsets = { top: 0, bottom: 0 }

/** How far the floating header and tab bar cover this screen. Zero below solid bars. */
export const ChromeInsetsContext = createContext(clearOfChrome)

export const useChromeInsets = () => useContext(ChromeInsetsContext)

/** Fill the area between floating bars, so short content neither scrolls nor sits off-center. */
export function visibleFill({ top, bottom }: ChromeInsets) {
  return { flexGrow: 1, marginBottom: top + bottom }
}
