import { expect, it } from 'vite-plus/test'
import { decodeResult } from '../../shared/schema.js'
import { snapshotSchema } from '../connection/runtime.js'
import {
  browserProfilesSchema,
  browserProfileEmojiSchema,
  browserLinkProfile,
  normalizeBrowserLinkDomain,
  browserLanguageSchema,
  browserLanguages,
  isPrivateBrowserProfile,
} from './browser-profiles'
it('requires a default profile, unique safe IDs, and meaningful names', () => {
  const valid = (profiles: unknown) => decodeResult(browserProfilesSchema, profiles).success
  const base = { id: 'default', name: 'Default' }
  expect(valid([base, { id: 'work', name: 'Work' }])).toBe(true)
  for (const profiles of [
    [],
    [{ id: 'work', name: 'Work' }],
    [base, base],
    [base, { id: '../outside', name: 'Work' }],
    [base, { id: 'work', name: '   ' }],
  ])
    expect(valid(profiles)).toBe(false)
})

it('preserves profile emojis and accepts a single emoji grapheme', () => {
  for (const emoji of ['💼', '👩🏽‍💻', '🇳🇱', '1️⃣', '👨‍👩‍👧‍👦']) {
    expect(decodeResult(browserProfileEmojiSchema, emoji).success).toBe(true)
    expect(
      decodeResult(browserProfilesSchema, [{ id: 'default', name: 'Default', emoji }]),
    ).toMatchObject({ success: true, data: [{ emoji }] })
  }
  for (const value of ['', 'work', '1', 'ab', '💼🏠', ' 💼', '\n💼'])
    expect(decodeResult(browserProfileEmojiSchema, value).success).toBe(false)
})

it('decodes profile emojis and snapshots without throwing when Intl.Segmenter is unavailable (Hermes)', () => {
  const originalSegmenter = Intl.Segmenter
  Object.defineProperty(Intl, 'Segmenter', {
    value: undefined,
    configurable: true,
    writable: true,
  })
  try {
    for (const emoji of ['💼', '👩🏽‍💻', '🇳🇱', '1️⃣', '👨‍👩‍👧‍👦', '🤦🏽‍♂️', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '❤️‍🔥']) {
      expect(decodeResult(browserProfileEmojiSchema, emoji).success).toBe(true)
    }
    for (const value of ['', 'work', '1', 'ab', '💼🏠', ' 💼', '\n💼', '🇳🇱🇺🇸']) {
      expect(decodeResult(browserProfileEmojiSchema, value).success).toBe(false)
    }
    const snapshot = decodeResult(snapshotSchema, {
      revision: 1,
      owner: true,
      workspace: {
        version: 1,
        runtimeAddress: '',
        repositories: [],
        tasks: [],
        agents: [],
        automations: [],
      },
      approvals: [],
      questions: [],
      terminals: [],
      runs: [],
      devices: [],
      pendingDevices: [],
      defaults: {
        sharedBrowserProfiles: {
          entries: [
            {
              id: 'work',
              profile: { id: 'work', name: 'Work', emoji: '💼' },
              updatedAt: 1,
              changeId: 'c1',
            },
          ],
        },
      },
    })
    expect(snapshot.success).toBe(true)
  } finally {
    Object.defineProperty(Intl, 'Segmenter', {
      value: originalSegmenter,
      configurable: true,
      writable: true,
    })
  }
})

it('defaults to English, validates BCP47 and preserves locale/base preferences', () => {
  expect(browserLanguages()).toEqual(['en-US', 'en'])
  expect(browserLanguages('nl-nl')).toEqual(['nl-NL', 'nl'])
  expect(browserLanguages('de')).toEqual(['de'])
  for (const value of ['', 'en_US', '../../outside', 'english!'])
    expect(decodeResult(browserLanguageSchema, value).success).toBe(false)
  expect(
    decodeResult(browserProfilesSchema, [{ id: 'default', name: 'Default', language: 'nl-NL' }])
      .success,
  ).toBe(true)
  expect(isPrivateBrowserProfile('private-00000000-0000-4000-8000-000000000001')).toBe(true)
  expect(isPrivateBrowserProfile('private-work')).toBe(false)
})

it('routes by exact host and most-specific wildcard without crossing private sessions', () => {
  const profiles = [
    { id: 'default', name: 'Default', linkDomains: ['*.example.com'] },
    { id: 'work', name: 'Work', linkDomains: ['teams.microsoft.com', '*.work.example.com'] },
    { id: 'personal', name: 'Personal', linkDomains: ['private.work.example.com'] },
  ]
  expect(browserLinkProfile('https://teams.microsoft.com/call', profiles)).toBe('work')
  expect(browserLinkProfile('http://TEAM.WORK.EXAMPLE.COM:3000/path', profiles)).toBe('work')
  expect(browserLinkProfile('http://private.work.example.com/', profiles)).toBe('personal')
  for (const url of [
    'https://example.com/',
    'https://teams.microsoft.com.evil.test/',
    'https://evil.test/?next=https://teams.microsoft.com/',
    'javascript:alert(1)',
  ])
    expect(browserLinkProfile(url, profiles)).toBeUndefined()
  expect(
    browserLinkProfile(
      'https://teams.microsoft.com/',
      profiles,
      'private-00000000-0000-4000-8000-000000000001',
    ),
  ).toBeUndefined()
  expect(normalizeBrowserLinkDomain('  *.EXAMPLE.com  ')).toBe('*.example.com')
  expect(normalizeBrowserLinkDomain('münich.example')).toBe('xn--mnich-kva.example')
  for (const value of [
    'example.com/path?token=value',
    'example.com/path#fragment',
    'example.com/path*',
    'example.com:443',
    'user@example.com',
    'https://example.com',
    '*',
    '*.',
  ])
    expect(normalizeBrowserLinkDomain(value)).toBeUndefined()
  expect(
    decodeResult(browserProfilesSchema, [
      ...profiles,
      { id: 'duplicate', name: 'Duplicate', linkDomains: ['teams.microsoft.com'] },
    ]).success,
  ).toBe(false)
})

it('routes by longest case-sensitive path at segment boundaries, then domain specificity', () => {
  const profiles = [
    { id: 'default', name: 'Default', linkDomains: ['example.com'] },
    { id: 'work', name: 'Work', linkDomains: ['example.com/work', '*.example.com/work'] },
    { id: 'project', name: 'Project', linkDomains: ['example.com/work/Project'] },
    { id: 'host', name: 'Host', linkDomains: ['team.example.com/work'] },
  ]
  expect(normalizeBrowserLinkDomain(' EXAMPLE.com/work/Project/ ')).toBe('example.com/work/Project')
  expect(normalizeBrowserLinkDomain('example.com/a/../work')).toBe('example.com/work')
  expect(normalizeBrowserLinkDomain('münich.example/über')).toBe('xn--mnich-kva.example/%C3%BCber')
  for (const path of ['/work', '/work/', '/work/a?x=1#anchor'])
    expect(browserLinkProfile('http://example.com' + path, profiles)).toBe('work')
  expect(browserLinkProfile('https://example.com/workshop', profiles)).toBe('default')
  expect(browserLinkProfile('https://example.com/Work', profiles)).toBe('default')
  expect(browserLinkProfile('https://example.com/work/Project/a', profiles)).toBe('project')
  expect(browserLinkProfile('https://example.com/work/project/a', profiles)).toBe('work')
  expect(browserLinkProfile('https://team.example.com/work/a', profiles)).toBe('host')
  expect(browserLinkProfile('https://other.example.com/work/a', profiles)).toBe('work')
  expect(browserLinkProfile('https://example.com/work%2FProject', profiles)).toBe('default')
  expect(browserLinkProfile('https://evil.example/?url=example.com/work', profiles)).toBeUndefined()
  expect(decodeResult(browserProfilesSchema, profiles).success).toBe(true)
  expect(
    decodeResult(browserProfilesSchema, [
      ...profiles,
      { id: 'duplicate', name: 'Duplicate', linkDomains: ['example.com/work'] },
    ]).success,
  ).toBe(false)
})

it('preserves an optional per-profile Do Not Track flag and rejects invalid values', () => {
  for (const doNotTrack of [true, false])
    expect(
      decodeResult(browserProfilesSchema, [{ id: 'default', name: 'Default', doNotTrack }]),
    ).toMatchObject({ success: true, data: [{ doNotTrack }] })
  expect(
    decodeResult(browserProfilesSchema, [{ id: 'default', name: 'Default', doNotTrack: '1' }])
      .success,
  ).toBe(false)
})

it('validates optional IANA profile time zones and allows removing the override', () => {
  for (const timezone of [undefined, 'Europe/Amsterdam', 'Pacific/Auckland', 'UTC'])
    expect(
      decodeResult(browserProfilesSchema, [{ id: 'default', name: 'Default', timezone }]).success,
    ).toBe(true)
  for (const timezone of ['', 'Invalid/Zone', ' ', '+01:00', '-05:00', 'x'.repeat(101)])
    expect(
      decodeResult(browserProfilesSchema, [{ id: 'default', name: 'Default', timezone }]).success,
    ).toBe(false)
})
