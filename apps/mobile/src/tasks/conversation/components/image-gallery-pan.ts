/**
 * Screen-coordinate pan, pinch-zoom, and edge-handoff logic for Android & JS image galleries.
 * Applying translate before scale (`[{ translateX }, { translateY }, { scale }]`) ensures a
 * 100 px screen drag moves an image feature by 100 screen pixels at every zoom factor.
 */

export interface PanBounds {
  maxTx: number
  maxTy: number
}

export function computePanBounds({
  viewportWidth,
  viewportHeight,
  scale,
}: {
  viewportWidth: number
  viewportHeight: number
  scale: number
}): PanBounds {
  const safeScale = Math.max(1, scale)
  return {
    maxTx: Math.max(0, (Math.max(0, viewportWidth) * (safeScale - 1)) / 2),
    maxTy: Math.max(0, (Math.max(0, viewportHeight) * (safeScale - 1)) / 2),
  }
}

export function applyScreenPanDelta({
  tx,
  ty,
  dx,
  dy,
  viewportWidth,
  viewportHeight,
  scale,
}: {
  tx: number
  ty: number
  dx: number
  dy: number
  viewportWidth: number
  viewportHeight: number
  scale: number
}) {
  const { maxTx, maxTy } = computePanBounds({ viewportWidth, viewportHeight, scale })
  const rawTx = tx + dx
  const rawTy = ty + dy
  const clampedTx = Math.max(-maxTx, Math.min(maxTx, rawTx))
  const clampedTy = Math.max(-maxTy, Math.min(maxTy, rawTy))
  const overscrollX = rawTx - clampedTx
  return {
    tx: clampedTx,
    ty: clampedTy,
    overscrollX,
    atLeftEdge: maxTx <= 0 || clampedTx >= maxTx - 1,
    atRightEdge: maxTx <= 0 || clampedTx <= -maxTx + 1,
  }
}

export function computePinchScale({
  initialScale,
  initialDistance,
  currentDistance,
  minScale = 1,
  maxScale = 4,
}: {
  initialScale: number
  initialDistance: number
  currentDistance: number
  minScale?: number
  maxScale?: number
}): number {
  if (
    !Number.isFinite(initialDistance) ||
    initialDistance <= 0 ||
    !Number.isFinite(currentDistance)
  ) {
    return Math.max(minScale, Math.min(maxScale, initialScale))
  }
  const ratio = currentDistance / initialDistance
  return Math.max(minScale, Math.min(maxScale, initialScale * ratio))
}

/**
 * Decide whether a gesture release advances the gallery by at most one image or stays on the
 * current image. When zoomed, panning takes priority and gallery navigation only triggers at
 * a clear edge with sufficient horizontal overscroll.
 */
export function resolveGallerySwipeHandoff({
  scale,
  startedAtLeftEdge,
  startedAtRightEdge,
  dx,
  dy,
  vx = 0,
  overscrollX = 0,
  viewportWidth,
  currentIndex,
  itemCount,
}: {
  scale: number
  startedAtLeftEdge: boolean
  startedAtRightEdge: boolean
  dx: number
  dy: number
  vx?: number
  overscrollX?: number
  viewportWidth: number
  currentIndex: number
  itemCount: number
}): { action: 'pan' | 'next' | 'prev' | 'stay'; nextIndex: number } {
  const safeCount = Math.max(0, itemCount)
  if (safeCount <= 1) return { action: scale > 1.01 ? 'pan' : 'stay', nextIndex: currentIndex }
  const isHorizontal = Math.abs(dx) > Math.abs(dy) * 1.35

  if (scale > 1.01) {
    const edgeThreshold = Math.max(48, Math.round(viewportWidth * 0.14))
    if (isHorizontal && startedAtLeftEdge && overscrollX >= edgeThreshold && currentIndex > 0) {
      return { action: 'prev', nextIndex: currentIndex - 1 }
    }
    if (
      isHorizontal &&
      startedAtRightEdge &&
      overscrollX <= -edgeThreshold &&
      currentIndex < safeCount - 1
    ) {
      return { action: 'next', nextIndex: currentIndex + 1 }
    }
    return { action: 'pan', nextIndex: currentIndex }
  }

  const swipeThreshold = Math.max(40, Math.round(viewportWidth * 0.12))
  const velocityThreshold = 0.35
  if (
    isHorizontal &&
    (dx <= -swipeThreshold || vx <= -velocityThreshold) &&
    currentIndex < safeCount - 1
  ) {
    return { action: 'next', nextIndex: currentIndex + 1 }
  }
  if (isHorizontal && (dx >= swipeThreshold || vx >= velocityThreshold) && currentIndex > 0) {
    return { action: 'prev', nextIndex: currentIndex - 1 }
  }
  return { action: 'stay', nextIndex: currentIndex }
}

/** Screen-space transform order: scale around center, then translate in screen pixels. */
export function imagePanTransform({
  tx,
  ty,
  scale,
}: {
  tx: number
  ty: number
  scale: number
}): [{ translateX: number }, { translateY: number }, { scale: number }] {
  return [{ translateX: tx }, { translateY: ty }, { scale }]
}
