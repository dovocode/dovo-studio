import { expect, it } from 'vite-plus/test'
import { extensionOptionsPage } from './browser-options-page'
const id = 'a'.repeat(32)
it('accepts both options formats and keeps options inside the same extension', () => {
  const expected = 'chrome-extension://' + id + '/settings.html'
  expect(extensionOptionsPage(id, { options_ui: { page: '/settings.html' } })).toBe(expected)
  expect(extensionOptionsPage(id, { options_page: 'settings.html' })).toBe(expected)
  for (const path of [
    '//other/page',
    'https://example.test/',
    'javascript:alert(1)',
    'file:///settings.html',
    'chrome-extension://' + 'b'.repeat(32) + '/settings.html',
    'data:text/html,test',
  ]) {
    expect(extensionOptionsPage(id, { options_ui: { page: path } })).toBeUndefined()
  }
})
