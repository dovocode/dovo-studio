import { describe, expect, it } from 'vite-plus/test'
import { computeSidebarLayout, paneSpaceChange, sidebarMaxWidth } from './resizable-sidebar'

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
    expect(wide.fits).toBe(true)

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
    expect(narrowed.fits).toBe(true)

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
    expect(widenedAgain.fits).toBe(true)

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

  const tools = {
    preferredWidth: 510,
    rememberedNarrowWidth: null,
    maxFraction: 0.6,
    maxWidth: 960,
    minPrimaryWidth: 640,
    minPaneWidth: 260,
  }
  const space = (containerWidth: number, open: boolean) => {
    const { fits } = computeSidebarLayout({ ...tools, containerWidth })
    if (fits === null) throw new Error('The container has no size')
    return { open, fits }
  }

  it('hides an open pane only when it loses the space for both minimum widths', () => {
    expect(paneSpaceChange(space(900, true), space(899, true))).toBe('collapse')
    expect(paneSpaceChange(space(1200, true), space(900, true))).toBeNull()
  })

  it('keeps a pane that opens in a narrow window', () => {
    expect(paneSpaceChange(null, space(780, true))).toBeNull()
    expect(paneSpaceChange(space(780, false), space(780, true))).toBeNull()
    expect(paneSpaceChange(space(780, true), space(700, true))).toBeNull()
  })

  it('reports when a hidden pane has space again', () => {
    expect(paneSpaceChange(space(899, false), space(900, false))).toBe('restore')
    expect(paneSpaceChange(space(780, false), space(899, false))).toBeNull()
    expect(paneSpaceChange(space(1200, false), space(1300, false))).toBeNull()
  })

  it('ignores a container without a size', () => {
    expect(computeSidebarLayout({ ...tools, containerWidth: 0 }).fits).toBeNull()
    expect(computeSidebarLayout({ ...tools, containerWidth: null }).fits).toBeNull()
  })

  it('gives a pane its share of a narrow window instead of its minimum width', () => {
    const narrow = computeSidebarLayout({ ...tools, containerWidth: 780 })
    expect(narrow.visibleWidth).toBe(468)
    expect(sidebarMaxWidth({ ...tools, ...narrow })).toBe('min(960px, calc(60% - 0px))')
    const afterNarrowing = { ...tools, rememberedNarrowWidth: 260, containerWidth: 780 }
    expect(computeSidebarLayout(afterNarrowing).visibleWidth).toBe(468)
    const wide = computeSidebarLayout({ ...tools, containerWidth: 1200 })
    expect(sidebarMaxWidth({ ...tools, ...wide })).toBe(
      'min(960px, calc(60% - 0px), max(260px, calc(100% - 640px)))',
    )
  })

  it('keeps the 180 px minimum for a pane that does not set one', () => {
    const { minPaneWidth: _, ...withoutMinimum } = tools
    expect(computeSidebarLayout({ ...withoutMinimum, containerWidth: 820 }).fits).toBe(true)
    expect(computeSidebarLayout({ ...withoutMinimum, containerWidth: 819 }).fits).toBe(false)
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
    expect(narrow.fits).toBe(true)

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
