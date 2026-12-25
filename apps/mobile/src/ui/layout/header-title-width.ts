const barEdgeInset = 20
const barButtonWidth = 44
const barGroupGap = 12
const singleButtonSpan = barEdgeInset + barButtonWidth + barGroupGap
const extraButtonWidth = 48
const separateGroupExtra = barButtonWidth + barGroupGap - extraButtonWidth

/**
 * Keep the title centered with the same 12pt gap beside both Back and the right toolbar
 * buttons. `extraRightActions` counts every right-side button beyond the first one.
 */
export function headerTitleWidth(width: number, extraRightActions: number, separateMenu = false) {
  return Math.max(
    0,
    Math.min(
      420,
      width -
        singleButtonSpan * 2 -
        extraRightActions * extraButtonWidth -
        (separateMenu ? separateGroupExtra : 0),
    ),
  )
}

/**
 * Size an in-bar SearchField on iOS so it clears Back and every right toolbar group with
 * UIKit's 20pt bar margin and 12pt inter-group gap.
 */
export function headerSearchWidth(
  width: number,
  options: { hasBack?: boolean; directActions?: number; hasOverflow?: boolean } = {},
) {
  const left = options.hasBack ? singleButtonSpan : barEdgeInset
  const directActions = options.directActions ?? 0
  const hasOverflow = Boolean(options.hasOverflow)
  const rightCount = directActions + Number(hasOverflow)
  const separateMenu = directActions > 0 && hasOverflow
  const right =
    rightCount === 0
      ? barEdgeInset
      : singleButtonSpan +
        (rightCount - 1) * extraButtonWidth +
        (separateMenu ? separateGroupExtra : 0)
  return Math.max(0, Math.min(600, width - left - right))
}

/** UIKit keeps bar text near its default size. The Thread actions sheet shows the title in full. */
export const barTextScale = 1.2
