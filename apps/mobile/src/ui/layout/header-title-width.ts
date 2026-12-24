/** Leave room for the back button, bar actions and the bar's insets. */
export function headerTitleWidth(width: number, directActions: number) {
  return Math.max(0, Math.min(420, width - 144 - directActions * 48))
}
