import { describe, expect, it } from 'vite-plus/test'
import {
  applyScreenPanDelta,
  computePanBounds,
  imagePanTransform,
  resolveGallerySwipeHandoff,
} from './image-gallery-pan'

describe('Android image gallery screen-coordinate panning and edge handoff (#91)', () => {
  it('moves an image feature 1:1 in screen pixels at 2.5x zoom away from bounds', () => {
    const viewportWidth = 400
    const viewportHeight = 700
    const scale = 2.5
    // At 2.5x zoom on 400 px width, scaled width = 1000 -> maxTx = 300 screen pixels
    expect(computePanBounds({ viewportWidth, viewportHeight, scale })).toEqual({
      maxTx: 300,
      maxTy: 525,
    })

    // Drag a feature 100 screen pixels right and 40 pixels down
    const panned = applyScreenPanDelta({
      tx: 0,
      ty: 0,
      dx: 100,
      dy: 40,
      viewportWidth,
      viewportHeight,
      scale,
    })
    expect(panned.tx).toBe(100)
    expect(panned.ty).toBe(40)
    expect(panned.overscrollX).toBe(0)

    // Verify translate precedes scale so screen position delta equals tx exactly (100 px, not 250 px)
    const transform = imagePanTransform({ tx: panned.tx, ty: panned.ty, scale })
    expect(transform).toEqual([{ translateX: 100 }, { translateY: 40 }, { scale: 2.5 }])

    // Mid-image horizontal drag while zoomed stays in pan mode and does NOT advance the gallery
    const handoff = resolveGallerySwipeHandoff({
      scale,
      startedAtLeftEdge: false,
      startedAtRightEdge: false,
      dx: -120,
      dy: 10,
      overscrollX: 0,
      viewportWidth,
      currentIndex: 1,
      itemCount: 3,
    })
    expect(handoff).toEqual({ action: 'pan', nextIndex: 1 })
  })

  it('hands off to gallery navigation at a clear edge when zoomed or by one image when zoomed out', () => {
    const viewportWidth = 400
    // At right edge (tx = -300) pulling left by another 80 px hands off to next image
    const atEdge = applyScreenPanDelta({
      tx: -300,
      ty: 0,
      dx: -80,
      dy: 0,
      viewportWidth,
      viewportHeight: 700,
      scale: 2.5,
    })
    expect(atEdge.atRightEdge).toBe(true)
    expect(atEdge.overscrollX).toBe(-80)
    expect(
      resolveGallerySwipeHandoff({
        scale: 2.5,
        startedAtLeftEdge: false,
        startedAtRightEdge: true,
        dx: -80,
        dy: 5,
        overscrollX: atEdge.overscrollX,
        viewportWidth,
        currentIndex: 0,
        itemCount: 3,
      }),
    ).toEqual({ action: 'next', nextIndex: 1 })

    // Zoomed out (1x): single swipe advances exactly one image
    expect(
      resolveGallerySwipeHandoff({
        scale: 1,
        startedAtLeftEdge: true,
        startedAtRightEdge: true,
        dx: -180,
        dy: 12,
        vx: -1.5,
        viewportWidth,
        currentIndex: 0,
        itemCount: 3,
      }),
    ).toEqual({ action: 'next', nextIndex: 1 })
  })
})
