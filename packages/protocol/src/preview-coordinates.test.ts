import { it, expect } from 'vite-plus/test'
import { fitPreview, previewPoint } from './preview-coordinates'
it.each([0.67, 0.9, 1.25])(
  'maps the four corners through the same fitted rectangle at %s',
  (zoom) => {
    for (const page of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ]) {
      const rect = {
        ...fitPreview({ width: page.width * zoom + 45, height: page.height * zoom }, page),
        left: 22.5,
        top: 2.75,
      }
      expect(rect.width / rect.height).toBeCloseTo(page.width / page.height, 10)
      for (const x of [0, page.width - 1])
        for (const y of [0, page.height - 1]) {
          const point = previewPoint(rect, page, {
            clientX: rect.left + x * zoom,
            clientY: rect.top + y * zoom,
          })
          expect(point.x).toBeCloseTo(x, 8)
          expect(point.y).toBeCloseTo(y, 8)
        }
    }
  },
)
