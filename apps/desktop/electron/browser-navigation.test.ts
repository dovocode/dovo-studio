import { expect, it } from 'vite-plus/test'
import {
  isAborted,
  openableLocalFileUrl,
  openableUrl,
  postNavigation,
} from './browser-navigation.js'

it('accepts HTTP and HTTPS URLs without embedded credentials and rejects other schemes', () => {
  expect(openableUrl('http://100.64.0.10:3000/app')).toBe('http://100.64.0.10:3000/app')
  expect(openableUrl('https://example.com/path?a=1')).toBe('https://example.com/path?a=1')
  expect(openableUrl('https://user:pass@example.com/')).toBeUndefined()
  expect(openableUrl('file:///etc/passwd')).toBeUndefined()
  expect(openableUrl('javascript:alert(1)')).toBeUndefined()
  expect(openableUrl(`https://example.com/${'a'.repeat(4100)}`)).toBeUndefined()
})

it('allows local HTML, PDF, and image file URLs while rejecting other local files', () => {
  expect(openableLocalFileUrl('file:///Users/dominic/report.pdf')).toBe(
    'file:///Users/dominic/report.pdf',
  )
  expect(openableLocalFileUrl('file:///tmp/preview.HTML')).toBe('file:///tmp/preview.HTML')
  expect(openableLocalFileUrl('file:///tmp/diagram.png')).toBe('file:///tmp/diagram.png')
  expect(openableLocalFileUrl('file:///tmp/photo.webp')).toBe('file:///tmp/photo.webp')
  expect(openableLocalFileUrl('file:///etc/passwd')).toBeUndefined()
  expect(openableLocalFileUrl('file:///tmp/script.sh')).toBeUndefined()
  expect(openableLocalFileUrl('https://example.com/report.pdf')).toBeUndefined()
})

it('recognizes Chromium ERR_ABORTED navigation errors', () => {
  expect(isAborted(Object.assign(new Error('aborted'), { code: 'ERR_ABORTED' }))).toBe(true)
  expect(isAborted(Object.assign(new Error('aborted'), { errno: -3 }))).toBe(true)
  expect(isAborted(new Error("(-3) loading 'https://example.com/'"))).toBe(true)
  expect(isAborted(new Error('ERR_CONNECTION_REFUSED'))).toBe(false)
})

it('validates form POST bodies and rejects unsupported content types or oversized payloads', () => {
  const valid = postNavigation({
    url: 'https://example.com/submit',
    frameName: '',
    features: '',
    disposition: 'foreground-tab',
    referrer: { url: 'https://example.com/form', policy: 'strict-origin-when-cross-origin' },
    postBody: {
      contentType: 'application/x-www-form-urlencoded',
      data: [{ type: 'rawData', bytes: Buffer.from('a=1&b=2') }],
    },
  })
  expect(valid?.extraHeaders).toBe('Content-Type: application/x-www-form-urlencoded\n')
  expect(valid?.httpReferrer).toEqual({
    url: 'https://example.com/form',
    policy: 'strict-origin-when-cross-origin',
  })

  const rejectedType = postNavigation({
    url: 'https://example.com/submit',
    frameName: '',
    features: '',
    disposition: 'foreground-tab',
    referrer: { url: 'https://example.com/form', policy: 'no-referrer' },
    postBody: {
      contentType: 'application/json',
      data: [{ type: 'rawData', bytes: Buffer.from('{}') }],
    },
  })
  expect(rejectedType).toBeUndefined()
})
