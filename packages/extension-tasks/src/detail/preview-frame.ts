export type Frame = { x: number; y: number; width: number; height: number }
export type Viewport = { width: number; height: number; top: number }

const margin = 8
const snapDistance = 96

/** Keep a floating preview inside the window at a usable size. */
export function boundFrame(frame: Frame, viewport: Viewport): Frame {
  const { width: availableWidth, height: availableHeight, top } = viewport
  const width = Math.min(Math.max(280, frame.width), Math.max(0, availableWidth - 16))
  const height = Math.min(Math.max(220, frame.height), Math.max(0, availableHeight - top - margin))
  return {
    width,
    height,
    x: Math.max(margin, Math.min(availableWidth - width - margin, frame.x)),
    y: Math.max(top, Math.min(availableHeight - height - margin, frame.y)),
  }
}

/** Pull a dropped preview to a near edge. Close to two edges, it lands in that corner. */
export function snapFrame(frame: Frame, viewport: Viewport): Frame {
  const bounded = boundFrame(frame, viewport)
  const snap = (value: number, start: number, end: number) =>
    value - start <= snapDistance && value - start <= end - value
      ? start
      : end - value <= snapDistance
        ? end
        : value
  return {
    ...bounded,
    x: snap(bounded.x, margin, Math.max(margin, viewport.width - bounded.width - margin)),
    y: snap(
      bounded.y,
      viewport.top,
      Math.max(viewport.top, viewport.height - bounded.height - margin),
    ),
  }
}
