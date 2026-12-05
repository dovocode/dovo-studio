import { expect, it } from 'vite-plus/test'
import { withSecurityHeaders } from './security-headers.mjs'

it('adds baseline security headers without forcing HTTPS or overwriting existing headers', async () => {
  const request = new Request('http://192.168.1.20:4173/')
  const response = await withSecurityHeaders(
    request,
    async () =>
      new Response('ok', {
        status: 200,
        headers: { 'Referrer-Policy': 'no-referrer' },
      }),
  )
  expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
  expect(response.headers.get('X-Frame-Options')).toBe('DENY')
  expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
  expect(response.headers.get('Strict-Transport-Security')).toBeNull()
})
