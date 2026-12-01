import { expect, it } from 'vite-plus/test'
import { deviceUiNodes } from './device-ui.js'

it('returns actionable identifiers and omits secure and hidden controls', () => {
  expect(
    deviceUiNodes({
      children: [
        { attributes: { text: 'Open settings', resourceId: 'Settings' } },
        { attributes: { accessibilityText: 'Retry', enabled: 'false' } },
        { attributes: { text: 'private value', password: 'true' } },
        { attributes: { text: 'Invisible', visible: 'false' } },
      ],
    }),
  ).toEqual([
    { label: 'Open settings', identifier: 'Settings', enabled: true },
    { label: 'Retry', identifier: undefined, enabled: false },
  ])
})
