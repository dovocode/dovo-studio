import { describe, expect, it } from 'vite-plus/test'
import { computeSidebarLayout } from './resizable-sidebar'

describe('ResizableSidebar layout (#26)', () => {
  it('protects a 640 px chat minimum on narrow displays and remembers the narrowed pane when widened again', () => {
    // Start with an 850 px tools pane at 1920 px
    const wide = computeSidebarLayout({
      preferredWidth: 850,
      rememberedNarrowWidth: null,
      containerWidth: 1920,
      maxFraction: 0.6,
      maxWidth: 960,
      minPrimaryWidth: 640,
    })
    expect(wide.visibleWidth).toBe(850)
    expect(1920 - wide.visibleWidth).toBeGreaterThanOrEqual(640)
    expect(wide.rememberedNarrowWidth).toBeNull()
    expect(wide.shouldCollapse).toBe(false)

    // Narrow to 1100 px: cap pane to 460 px so chat keeps 640 px minimum
    const narrowed = computeSidebarLayout({
      preferredWidth: 850,
      rememberedNarrowWidth: wide.rememberedNarrowWidth,
      containerWidth: 1100,
      maxFraction: 0.6,
      maxWidth: 960,
      minPrimaryWidth: 640,
    })
    expect(narrowed.visibleWidth).toBe(460)
    expect(1100 - narrowed.visibleWidth).toBe(640)
    expect(narrowed.rememberedNarrowWidth).toBe(460)
    expect(narrowed.shouldCollapse).toBe(false)

    // Widen back to 1920 px: pane stays put at the remembered narrower width until resized/restored
    const widenedAgain = computeSidebarLayout({
      preferredWidth: 850,
      rememberedNarrowWidth: narrowed.rememberedNarrowWidth,
      containerWidth: 1920,
      maxFraction: 0.6,
      maxWidth: 960,
      minPrimaryWidth: 640,
    })
    expect(widenedAgain.visibleWidth).toBe(460)
    expect(widenedAgain.maximum).toBe(960)
    expect(widenedAgain.shouldCollapse).toBe(false)

    // Explicit resize (e.g. keyboard arrow +10 px) clears remembered width and updates cleanly
    const resized = computeSidebarLayout({
      preferredWidth: 470,
      rememberedNarrowWidth: null,
      containerWidth: 1920,
      maxFraction: 0.6,
      maxWidth: 960,
      minPrimaryWidth: 640,
    })
    expect(resized.visibleWidth).toBe(470)
    expect(resized.rememberedNarrowWidth).toBeNull()
  })

  it('requests collapse when container cannot fit both chat minimum and minimum tools pane', () => {
    const tight = computeSidebarLayout({
      preferredWidth: 510,
      rememberedNarrowWidth: null,
      containerWidth: 780,
      maxFraction: 0.6,
      maxWidth: 960,
      minPrimaryWidth: 640,
    })
    expect(tight.shouldCollapse).toBe(true)
  })

  it('preserves default width recovery behavior when minPrimaryWidth is not configured', () => {
    const narrow = computeSidebarLayout({
      preferredWidth: 510,
      rememberedNarrowWidth: null,
      containerWidth: 600,
      maxFraction: 0.48,
      maxWidth: 960,
    })
    expect(narrow.visibleWidth).toBe(288)
    expect(narrow.rememberedNarrowWidth).toBeNull()
    expect(narrow.shouldCollapse).toBe(false)

    const restored = computeSidebarLayout({
      preferredWidth: 510,
      rememberedNarrowWidth: narrow.rememberedNarrowWidth,
      containerWidth: 1600,
      maxFraction: 0.48,
      maxWidth: 960,
    })
    expect(restored.visibleWidth).toBe(510)
  })
})
