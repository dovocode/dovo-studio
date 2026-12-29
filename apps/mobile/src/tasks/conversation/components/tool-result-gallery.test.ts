import { describe, expect, it } from 'vite-plus/test'
import {
  buildToolResultGalleryItems,
  clampGalleryIndex,
  galleryPreloadIndices,
} from './tool-result-gallery'

describe('ToolResultImages gallery ordering and neighbor loading (#90)', () => {
  it('preserves ordered images from one tool result and loads active + neighboring previews on demand', () => {
    const items = buildToolResultGalleryItems({
      taskId: 'task-1',
      title: 'Screenshot',
      references: [
        { eventId: 'evt-1', index: 0 },
        { eventId: 'evt-1', index: 1 },
        { eventId: 'evt-1', index: 2 },
        { eventId: 'evt-1', index: 3 },
      ],
      images: [],
      formatLabel: (title, n) => `${title} image ${n}`,
    })
    expect(items.map((item) => item.label)).toEqual([
      'Screenshot image 1',
      'Screenshot image 2',
      'Screenshot image 3',
      'Screenshot image 4',
    ])
    // Opening image 2 of 4 (index 1) loads index 1 and immediate neighbors 0 and 2, not 3
    expect(galleryPreloadIndices(1, items.length)).toEqual([1, 0, 2])
    // Swiping forward to index 2 loads 2, 1, 3
    expect(galleryPreloadIndices(2, items.length)).toEqual([2, 1, 3])
    // Edge clamping works in both directions
    expect(clampGalleryIndex(-1, items.length)).toBe(0)
    expect(clampGalleryIndex(99, items.length)).toBe(3)
  })
})
