const buttonWidth = 44
const buttonGap = 12

/** UIKit's bar margin: 16pt on standard iPhones, 20pt from 414pt wide. */
const barMargin = (width: number) => (width >= 414 ? 20 : 16)

/** Each button takes the same room whether it shares a glass group or has its own. */
const buttonsWidth = (count: number) => count * (buttonWidth + buttonGap)

/** Fill the space between Back and the right buttons, with the same gap on both sides. */
export function headerTitleWidth(width: number, rightButtons: number) {
  // UIKit centers the title, so a bar without right buttons mirrors the space Back takes.
  const buttons = 1 + Math.max(1, rightButtons)
  return Math.max(0, Math.min(420, width - 2 * barMargin(width) - buttonsWidth(buttons)))
}

/** Search replaces the title and starts at the bar margin when there is no Back button. */
export function headerSearchWidth(width: number, buttons: number) {
  return Math.max(0, Math.min(600, width - 2 * barMargin(width) - buttonsWidth(buttons)))
}

/** UIKit keeps bar text near its default size. The Thread actions sheet shows the title in full. */
export const barTextScale = 1.2

/** The name pill overlaps the bottom of the avatar and extends below the toolbar. */
export const avatarTitleInset = 34
