import { expect, it } from 'vite-plus/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { defaultTaskHarness, type ModelCatalog } from '@dovo/protocol'
import {
  ComposerEffortColumn,
  ComposerPickerDaybreak,
  ComposerPickerSpeed,
} from './composer-model-options'

const value = {
  ...defaultTaskHarness('codex'),
  reasoning: 'high',
  serviceTier: 'fast',
  cyberAccessProgram: 'daybreakBlue' as const,
}
const controls = { value, disabled: false, onChange: async () => true }
const empty = { models: [], reasoning: [] }

it('only reports missing effort after discovery succeeds', () => {
  const render = (catalog: ModelCatalog | null, loading = false, error = '') =>
    renderToStaticMarkup(
      createElement(ComposerEffortColumn, {
        ...controls,
        catalog,
        automatic: false,
        loading,
        error,
      }),
    )
  const message = 'No effort levels advertised.'
  expect(render(null)).not.toContain(message)
  expect(render(empty, true)).not.toContain(message)
  expect(render(empty, false, 'Disconnected')).not.toContain(message)
  expect(render(empty)).toContain(message)
  expect(render(null)).toContain('high')
})

it('keeps saved speed and Daybreak neutral while capabilities are unknown', () => {
  const speed = renderToStaticMarkup(
    createElement(ComposerPickerSpeed, { ...controls, catalog: null }),
  )
  expect(speed).toContain('fast (saved)')
  expect(speed).not.toContain('Not advertised')
  const daybreak = renderToStaticMarkup(
    createElement(ComposerPickerDaybreak, { ...controls, catalog: empty }),
  )
  expect(daybreak).toContain('Daybreak Blue (saved)')
  expect(daybreak).not.toContain('unavailable')
})
