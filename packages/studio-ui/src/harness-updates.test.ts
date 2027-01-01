import { expect, it } from 'vite-plus/test'
import { diagnosticVersion } from './harness-updates'

it('separates executable availability from version detection', () => {
  expect(diagnosticVersion({ available: true, installedVersion: null })).toBe('Version unknown')
  expect(diagnosticVersion({ available: true, installedVersion: '1.0' })).toBe('1.0')
  expect(diagnosticVersion({ available: false, installedVersion: '1.0' })).toBe('Unavailable')
})
