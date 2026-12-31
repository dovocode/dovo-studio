import { describe, expect, it } from 'vite-plus/test'
import { browserHostLabel, browserInputForRuntime } from './browser-liveliness'

describe('mobile browser controls', () => {
  it('keeps the HTTP scheme and port visible on private and public hosts', () => {
    expect(browserHostLabel('http://100.64.0.2:3000/a?q=b')).toBe('http://100.64.0.2:3000')
    expect(browserHostLabel('http://studio.lan/path')).toBe('http://studio.lan')
    expect(browserHostLabel('http://example.org')).toBe('http://example.org')
    expect(browserHostLabel('https://www.example.org/docs')).toBe('example.org')
    expect(browserHostLabel('unfinished search')).toBe('unfinished search')
    expect(browserHostLabel('about:blank')).toBe('')
  })

  it('sends Stop only to a runtime that advertised support', () => {
    expect(browserInputForRuntime({ type: 'stop' }, undefined)).toEqual({ type: 'reload' })
    expect(browserInputForRuntime({ type: 'stop' }, false)).toEqual({ type: 'reload' })
    expect(browserInputForRuntime({ type: 'stop' }, true)).toEqual({ type: 'stop' })
    const navigation = { type: 'navigate', url: 'http://100.64.0.2:3000/' } as const
    expect(browserInputForRuntime(navigation, false)).toEqual(navigation)
  })
})
