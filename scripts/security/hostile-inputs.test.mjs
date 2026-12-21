import test from 'node:test'
import assert from 'node:assert/strict'
import { HOSTILE_INPUTS, POSITIVE_CONTROLS } from './hostile-inputs.mjs'

test('hostile-input corpus covers every required attack class with non-empty positive controls', () => {
  for (const [category, values] of Object.entries(HOSTILE_INPUTS)) {
    assert.ok(Array.isArray(values) && values.length > 0, `Category ${category} must be non-empty`)
  }
  assert.ok(HOSTILE_INPUTS.prototypeKeys.includes('__proto__'))
  assert.ok(HOSTILE_INPUTS.dangerousUrlSchemes.some((u) => u.startsWith('javascript:')))
  assert.ok(POSITIVE_CONTROLS.urls.some((u) => u.startsWith('http://100.64.')))
  assert.ok(POSITIVE_CONTROLS.urls.some((u) => u.startsWith('http://127.0.0.1')))
})
