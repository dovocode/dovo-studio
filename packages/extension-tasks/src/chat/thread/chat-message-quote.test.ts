import { describe, expect, it } from 'vite-plus/test'
import { computeSelectionQuotePosition } from './chat-message'

describe('ChatMessage quote menu positioning (#33)', () => {
  const viewportRect = { top: 60, bottom: 700, left: 0, right: 900, width: 900, height: 640 }
  const containerRect = { top: 60, bottom: 560, left: 80, right: 820, width: 740, height: 500 }

  it('places the quote menu below the first visible line when it does not fit above', () => {
    const firstLine = { top: 66, bottom: 86, left: 100, right: 320, width: 220, height: 20 }
    const pos = computeSelectionQuotePosition({
      selectionRect: firstLine,
      containerRect,
      viewportRect,
    })
    expect(pos).not.toBeNull()
    expect(pos?.placement).toBe('below')
    // Must stay below the selection bottom without covering selected text
    const menuTopViewport = containerRect.top + pos!.top
    expect(menuTopViewport).toBeGreaterThanOrEqual(firstLine.bottom)
  })

  it('places the quote menu above the last visible line without overflowing the bottom', () => {
    const lastLine = { top: 672, bottom: 692, left: 120, right: 360, width: 240, height: 20 }
    const tallContainer = { ...containerRect, bottom: 720, height: 660 }
    const pos = computeSelectionQuotePosition({
      selectionRect: lastLine,
      containerRect: tallContainer,
      viewportRect,
    })
    expect(pos).not.toBeNull()
    expect(pos?.placement).toBe('above')
    const menuBottomViewport = tallContainer.top + pos!.top + 28
    expect(menuBottomViewport).toBeLessThanOrEqual(lastLine.top)
  })

  it('recalculates cleanly after scrolling and hides when selection leaves viewport', () => {
    const scrolledContainer = {
      top: -200,
      bottom: 300,
      left: 80,
      right: 820,
      width: 740,
      height: 500,
    }
    const nearViewportTop = { top: 68, bottom: 88, left: 790, right: 815, width: 25, height: 20 }
    const pos = computeSelectionQuotePosition({
      selectionRect: nearViewportTop,
      containerRect: scrolledContainer,
      viewportRect,
    })
    expect(pos?.placement).toBe('below')
    // Clamped horizontally inside container right edge
    expect(pos!.left).toBeLessThanOrEqual(scrolledContainer.width - 84)

    const offscreen = { top: 10, bottom: 30, left: 100, right: 200, width: 100, height: 20 }
    expect(
      computeSelectionQuotePosition({
        selectionRect: offscreen,
        containerRect: scrolledContainer,
        viewportRect,
      }),
    ).toBeNull()
  })
})
