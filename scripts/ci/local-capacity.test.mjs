import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freeCores } from './local-capacity.mjs'

await test('checks use every core on an idle computer and step back while other work runs', () => {
  assert.equal(freeCores(16, 0), 16)
  assert.equal(freeCores(16, 6.4), 9)
  assert.equal(freeCores(16, 12), 4)
})

await test('an overloaded computer keeps a quarter of its cores for the check', () => {
  assert.equal(freeCores(16, 73), 4)
  assert.equal(freeCores(4, 40), 1)
  assert.equal(freeCores(2, 40), 1)
})
