/** Leave room for Back, More, the bar's insets and the gap UIKit puts between glass groups. */
export function headerTitleWidth(width: number, directActions: number, separateMenu = false) {
  return Math.max(0, Math.min(420, width - 144 - directActions * 48 - (separateMenu ? 12 : 0)))
}

/** UIKit keeps bar text near its default size. The Thread actions sheet shows the title in full. */
export const barTextScale = 1.2
