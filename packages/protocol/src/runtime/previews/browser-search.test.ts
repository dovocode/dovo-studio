import { expect, it } from 'vite-plus/test'
import { decodeResult } from '../../shared/schema.js'
import { browserProfilesSchema } from './browser-profiles.js'
import {
  browserSearchBangHomeUrl,
  browserSearchBangs,
  browserSearchEngineSchema,
  browserSearchUrl,
  customBrowserSearchBangsSchema,
  matchBrowserSearchBangs,
  parseBrowserSearchBang,
  validBrowserSearchTemplate,
} from './browser-search.js'

it('encodes search terms for built-in providers and custom path/query templates', () => {
  expect(browserSearchUrl('react hooks')).toBe('https://www.google.com/search?q=react%20hooks')
  expect(browserSearchUrl('a&b #c', { engine: 'duckduckgo' })).toBe(
    'https://duckduckgo.com/?q=a%26b%20%23c',
  )
  expect(browserSearchUrl('café + tea', { engine: 'kagi' })).toBe(
    'https://kagi.com/search?q=caf%C3%A9%20%2B%20tea',
  )
  expect(
    browserSearchUrl('a/b?x=1', { engine: 'custom', url: 'http://search.lan/find/%s?q=%s' }),
  ).toBe('http://search.lan/find/a%2Fb%3Fx%3D1?q=a%2Fb%3Fx%3D1')
})

it('validates templates at the profile boundary and rejects unsafe or incomplete searches', () => {
  for (const url of [
    '',
    'https://example.com/search',
    'javascript:search(%s)',
    'file:///tmp/%s',
    '//example.com/?q=%s',
    'https://user:password@example.com/?q=%s',
    'https://%s.example.com/',
    'https://example.com/?q=%S',
  ]) {
    const search = { engine: 'custom', url }
    expect(decodeResult(browserSearchEngineSchema, search).success).toBe(false)
    expect(
      decodeResult(browserProfilesSchema, [{ id: 'default', name: 'Default', search }]).success,
    ).toBe(false)
    expect(() => browserSearchUrl('term', { engine: 'custom', url })).toThrow(
      'search URL containing %s',
    )
  }
  expect(decodeResult(browserProfilesSchema, [{ id: 'default', name: 'Default' }]).success).toBe(
    true,
  )
  const profiles = [
    {
      id: 'default',
      name: 'Default',
      search: { engine: 'custom', url: 'http://search.lan/?q=%s' },
    },
  ]
  expect(decodeResult(browserProfilesSchema, profiles)).toMatchObject({
    success: true,
    data: profiles,
  })
  expect(() => browserSearchUrl('é'.repeat(1000))).toThrow('4096')
})

it('keeps built-in search bangs unique and valid', () => {
  const seen = new Set<string>()
  for (const bang of browserSearchBangs) {
    expect(validBrowserSearchTemplate(bang.url), `invalid url for !${bang.trigger}`).toBe(true)
    expect(browserSearchBangHomeUrl(bang)).toMatch(/^https?:\/\//)
    expect(seen.has(bang.trigger), `duplicate trigger !${bang.trigger}`).toBe(false)
    seen.add(bang.trigger)
    for (const alias of bang.aliases ?? []) {
      expect(seen.has(alias), `duplicate alias !${alias}`).toBe(false)
      seen.add(alias)
    }
  }
})

it('parses DuckDuckGo-style search bangs at start, middle, end, solo, and via aliases', () => {
  expect(parseBrowserSearchBang('!gh react hooks')).toMatchObject({
    trigger: 'gh',
    query: 'react hooks',
    url: 'https://github.com/search?q=react%20hooks',
    custom: false,
  })
  expect(parseBrowserSearchBang('react hooks !GH')).toMatchObject({
    trigger: 'gh',
    query: 'react hooks',
    url: 'https://github.com/search?q=react%20hooks',
  })
  expect(parseBrowserSearchBang('react !mdn useEffect')).toMatchObject({
    trigger: 'mdn',
    query: 'react useEffect',
    url: 'https://developer.mozilla.org/en-US/search?q=react%20useEffect',
  })
  expect(parseBrowserSearchBang('!wiki TypeScript')).toMatchObject({
    trigger: 'wiki',
    query: 'TypeScript',
    url: 'https://en.wikipedia.org/w/index.php?search=TypeScript',
  })
  expect(parseBrowserSearchBang('!gh')).toMatchObject({
    trigger: 'gh',
    query: '',
    url: 'https://github.com/',
  })
  expect(parseBrowserSearchBang('!notabang !so promise')).toMatchObject({
    trigger: 'so',
    query: '!notabang promise',
    url: 'https://stackoverflow.com/search?q=!notabang%20promise',
  })
  expect(parseBrowserSearchBang('!important css')).toBeUndefined()
  expect(parseBrowserSearchBang('foo!gh bar')).toBeUndefined()
  expect(parseBrowserSearchBang('!gh/repo')).toBeUndefined()
  expect(() => parseBrowserSearchBang(`!g ${'é'.repeat(1000)}`)).toThrow('4096')
})

it('supports validated custom bangs including HTTP LAN targets and built-in overrides', () => {
  const custom = [
    { trigger: 'docs', name: 'LAN Docs', url: 'http://docs.lan/search?q=%s' },
    { trigger: 'g', name: 'Internal Search', url: 'http://search.lan/?q=%s' },
  ]
  expect(decodeResult(customBrowserSearchBangsSchema, custom).success).toBe(true)
  expect(
    decodeResult(customBrowserSearchBangsSchema, [
      { trigger: 'bad space', name: 'Bad', url: 'https://example.com/?q=%s' },
    ]).success,
  ).toBe(false)
  expect(
    decodeResult(customBrowserSearchBangsSchema, [
      { trigger: 'dup', name: 'A', url: 'https://a.example/?q=%s' },
      { trigger: 'dup', name: 'B', url: 'https://b.example/?q=%s' },
    ]).success,
  ).toBe(false)
  expect(
    decodeResult(customBrowserSearchBangsSchema, [
      { trigger: 'badurl', name: 'Bad', url: 'https://user:pass@example.com/?q=%s' },
    ]).success,
  ).toBe(false)

  expect(parseBrowserSearchBang('!docs routing', custom)).toMatchObject({
    trigger: 'docs',
    query: 'routing',
    url: 'http://docs.lan/search?q=routing',
    custom: true,
  })
  expect(parseBrowserSearchBang('!docs', custom)).toMatchObject({
    trigger: 'docs',
    query: '',
    url: 'http://docs.lan/',
    custom: true,
  })
  expect(parseBrowserSearchBang('!g release notes', custom)).toMatchObject({
    trigger: 'g',
    query: 'release notes',
    url: 'http://search.lan/?q=release%20notes',
    custom: true,
  })

  const emptyPrefix = matchBrowserSearchBangs('!', custom, 4)
  expect(emptyPrefix.slice(0, 2).map((item) => item.bang.trigger)).toEqual(['docs', 'g'])
  expect(emptyPrefix.filter((item) => item.bang.trigger === 'g')).toHaveLength(1)

  const ghPrefix = matchBrowserSearchBangs('!gh', custom, 5)
  expect(ghPrefix[0]?.bang.trigger).toBe('gh')
  expect(ghPrefix.map((item) => item.bang.trigger)).toContain('ghr')

  const namePrefix = matchBrowserSearchBangs('!stack', custom, 3)
  expect(namePrefix[0]?.bang.trigger).toBe('so')
})
