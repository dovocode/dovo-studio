import { expect, it } from 'vite-plus/test'
import { browserCopy } from './browser-copy'
import {
  BROWSER_FIND_CHANNEL,
  DESKTOP_WEBVIEW_USER_AGENT,
  MAX_FIND_MATCHES,
  browserPageCapabilities,
  buildFindInPageScript,
  buildSharePagePayload,
  certificateNotice,
  parseBrowserFindMessage,
  shareBrowserPage,
  shareablePageUrl,
  webViewDesktopSiteProps,
} from './browser-page-tools'

it('validates shareable HTTP(S) URLs without upgrading HTTP', () => {
  expect(shareablePageUrl('http://192.168.1.5:3000/docs?q=1')).toBe(
    'http://192.168.1.5:3000/docs?q=1',
  )
  expect(shareablePageUrl('http://dev.tailnet.ts.net:8080/')).toBe(
    'http://dev.tailnet.ts.net:8080/',
  )
  expect(shareablePageUrl('https://example.com/path')).toBe('https://example.com/path')
  for (const invalid of [
    '',
    '   ',
    'about:blank',
    'javascript:alert(1)',
    'file:///etc/hosts',
    'data:text/html,hi',
    'https://user:secret@example.com/',
    `https://example.com/${'a'.repeat(4100)}`,
  ]) {
    expect(shareablePageUrl(invalid)).toBeNull()
  }
})

it('reports engine capabilities accurately across WebView, native iOS WebKit, private, and remote tabs', () => {
  const webViewIos = browserPageCapabilities({
    kind: 'local',
    profileId: 'device',
    url: 'http://localhost:3000/',
    nativeAvailable: false,
    platform: 'ios',
  })
  expect(webViewIos).toEqual({
    shareUrl: 'http://localhost:3000/',
    canShare: true,
    findInPage: { supported: true },
    desktopSite: { supported: true, mode: 'contentMode' },
  })

  const webViewAndroid = browserPageCapabilities({
    kind: 'local',
    profileId: 'device',
    url: 'https://example.com/',
    nativeAvailable: false,
    platform: 'android',
  })
  expect(webViewAndroid.desktopSite).toEqual({ supported: true, mode: 'userAgent' })
  expect(webViewAndroid.findInPage).toEqual({ supported: true })

  const blankWebView = browserPageCapabilities({
    kind: 'local',
    profileId: 'device',
    url: '',
    nativeAvailable: false,
    platform: 'android',
  })
  expect(blankWebView.canShare).toBe(false)
  expect(blankWebView.findInPage).toEqual({
    supported: false,
    reason: browserCopy.findUnavailableBlank,
  })
  expect(blankWebView.desktopSite).toEqual({ supported: true, mode: 'userAgent' })

  const nativeIos = browserPageCapabilities({
    kind: 'local',
    profileId: 'private-11111111-1111-4111-8111-111111111111',
    url: 'https://private.example/',
    nativeAvailable: true,
    platform: 'ios',
  })
  expect(nativeIos).toEqual({
    shareUrl: 'https://private.example/',
    canShare: true,
    findInPage: { supported: false, reason: browserCopy.findUnavailableNativeIos },
    desktopSite: { supported: false, reason: browserCopy.desktopSiteUnavailableNativeIos },
  })

  const nativeOpening = browserPageCapabilities({
    kind: 'local',
    profileId: 'device',
    url: 'https://example.com/',
    nativeAvailable: true,
    nativeOpening: true,
    platform: 'ios',
  })
  expect(nativeOpening.canShare).toBe(false)

  const missingNativeProfile = browserPageCapabilities({
    kind: 'local',
    profileId: 'Work_1',
    url: 'https://example.com/',
    nativeAvailable: false,
    platform: 'ios',
  })
  expect(missingNativeProfile.findInPage).toEqual({
    supported: false,
    reason: browserCopy.findUnavailableProfile,
  })
  expect(missingNativeProfile.desktopSite).toEqual({
    supported: false,
    reason: browserCopy.desktopSiteUnavailableProfile,
  })

  const remoteTab = browserPageCapabilities({
    kind: 'remote',
    profileId: 'work',
    url: 'http://localhost:4000/',
    nativeAvailable: true,
    platform: 'ios',
  })
  expect(remoteTab).toEqual({
    shareUrl: 'http://localhost:4000/',
    canShare: true,
    findInPage: { supported: false, reason: browserCopy.findUnavailableRemote },
    desktopSite: { supported: false, reason: browserCopy.desktopSiteUnavailableRemote },
  })
})

it('builds platform-appropriate native Share payloads and falls back to clipboard on failure', async () => {
  expect(
    buildSharePagePayload({ url: 'http://192.168.1.9:3000/app', title: 'Local Dev' }, 'ios'),
  ).toEqual({
    url: 'http://192.168.1.9:3000/app',
    content: { url: 'http://192.168.1.9:3000/app', title: 'Local Dev' },
    options: { subject: 'Local Dev' },
  })
  expect(
    buildSharePagePayload({ url: 'https://example.com/', title: 'https://example.com/' }, 'ios'),
  ).toEqual({
    url: 'https://example.com/',
    content: { url: 'https://example.com/' },
    options: undefined,
  })
  expect(
    buildSharePagePayload({ url: 'http://192.168.1.9:3000/app', title: 'Local Dev' }, 'android'),
  ).toEqual({
    url: 'http://192.168.1.9:3000/app',
    content: { message: 'http://192.168.1.9:3000/app', title: 'Local Dev' },
    options: { dialogTitle: 'Local Dev' },
  })
  expect(() => buildSharePagePayload({ url: 'about:blank', title: 'Blank' }, 'ios')).toThrow(
    browserCopy.shareUnavailableBlank,
  )

  const copied: string[] = []
  expect(
    await shareBrowserPage({
      url: 'https://example.com/article',
      title: 'Article',
      platform: 'ios',
      share: async () => ({ action: 'sharedAction' }),
      copyToClipboard: async (value) => {
        copied.push(value)
      },
    }),
  ).toEqual({ outcome: 'shared', url: 'https://example.com/article' })
  expect(copied).toEqual([])

  expect(
    await shareBrowserPage({
      url: 'https://example.com/article',
      title: 'Article',
      platform: 'ios',
      share: async () => ({ action: 'dismissedAction' }),
      copyToClipboard: async (value) => {
        copied.push(value)
      },
    }),
  ).toEqual({ outcome: 'dismissed', url: 'https://example.com/article' })
  expect(copied).toEqual([])

  const fallback = await shareBrowserPage({
    url: 'http://10.0.0.4:8080/',
    title: 'LAN Tool',
    platform: 'android',
    share: async () => {
      throw new Error('Activity unavailable')
    },
    copyToClipboard: async (value) => {
      copied.push(value)
    },
  })
  expect(fallback).toMatchObject({
    outcome: 'copied-fallback',
    url: 'http://10.0.0.4:8080/',
  })
  expect(copied).toEqual(['http://10.0.0.4:8080/'])

  await expect(
    shareBrowserPage({
      url: 'https://example.com/',
      platform: 'ios',
      share: async () => {
        throw new Error('Share failed')
      },
      copyToClipboard: async () => {
        throw new Error('Clipboard failed')
      },
    }),
  ).rejects.toThrow(/Share failed.*Clipboard failed/)
})

it('maps reversible desktop site props cleanly for iOS and Android WebView', () => {
  expect(webViewDesktopSiteProps(true, 'ios')).toEqual({
    contentMode: 'desktop',
    userAgent: undefined,
  })
  expect(webViewDesktopSiteProps(false, 'ios')).toEqual({
    contentMode: 'recommended',
    userAgent: undefined,
  })
  expect(webViewDesktopSiteProps(true, 'android')).toEqual({
    contentMode: undefined,
    userAgent: DESKTOP_WEBVIEW_USER_AGENT,
  })
  expect(webViewDesktopSiteProps(false, 'android')).toEqual({
    contentMode: undefined,
    userAgent: undefined,
  })
})

it('validates find-in-page messages against expected token and match bounds', () => {
  const token = 'tok-1'
  expect(
    parseBrowserFindMessage(
      JSON.stringify({
        channel: BROWSER_FIND_CHANNEL,
        token,
        active: 2,
        total: 5,
        truncated: false,
      }),
      token,
    ),
  ).toEqual({
    channel: BROWSER_FIND_CHANNEL,
    token,
    active: 2,
    total: 5,
    truncated: false,
  })
  expect(
    parseBrowserFindMessage(
      JSON.stringify({
        channel: BROWSER_FIND_CHANNEL,
        token,
        active: 0,
        total: 0,
        truncated: false,
      }),
      token,
    ),
  ).toEqual({
    channel: BROWSER_FIND_CHANNEL,
    token,
    active: 0,
    total: 0,
    truncated: false,
  })
  for (const bad of [
    'not-json',
    JSON.stringify({
      channel: 'other',
      token,
      active: 1,
      total: 1,
      truncated: false,
    }),
    JSON.stringify({
      channel: BROWSER_FIND_CHANNEL,
      token: 'stale-token',
      active: 1,
      total: 1,
      truncated: false,
    }),
    JSON.stringify({
      channel: BROWSER_FIND_CHANNEL,
      token,
      active: 1,
      total: 0,
      truncated: false,
    }),
    JSON.stringify({
      channel: BROWSER_FIND_CHANNEL,
      token,
      active: 0,
      total: 2,
      truncated: false,
    }),
    JSON.stringify({
      channel: BROWSER_FIND_CHANNEL,
      token,
      active: 3,
      total: 2,
      truncated: false,
    }),
    JSON.stringify({
      channel: BROWSER_FIND_CHANNEL,
      token,
      active: 1,
      total: MAX_FIND_MATCHES + 1,
      truncated: true,
    }),
  ]) {
    expect(parseBrowserFindMessage(bad, token)).toBeNull()
  }
  expect(parseBrowserFindMessage('{}', '')).toBeNull()
  expect(
    buildFindInPageScript({ action: 'find', query: '</script><img x=1>', token }),
  ).not.toContain('</script>')
})

it('says that a native tab is opening or failed instead of blaming the app version', () => {
  const tab = {
    kind: 'local',
    profileId: 'device',
    url: 'https://example.com/',
    nativeAvailable: true,
    nativeOpening: true,
    platform: 'ios',
  } as const
  const updated = { ...tab, nativeFind: true, nativeDesktop: true }
  for (const [input, reason] of [
    [updated, browserCopy.nativeTabOpening],
    [{ ...updated, nativeOpenFailed: true }, browserCopy.nativeTabOpenFailed],
  ] as const) {
    const capabilities = browserPageCapabilities(input)
    expect(capabilities.findInPage).toEqual({ supported: false, reason })
    expect(capabilities.desktopSite).toEqual({ supported: false, reason })
  }
  expect(browserPageCapabilities(tab)).toMatchObject({
    findInPage: { reason: browserCopy.findUnavailableNativeIos },
    desktopSite: { reason: browserCopy.desktopSiteUnavailableNativeIos },
  })
})

it('asks for an app update only where an update can read certificates', () => {
  const page = {
    http: false,
    nativeAvailable: true,
    canRead: false,
    documentLoaded: true,
    platform: 'ios',
  }
  expect(certificateNotice(page)).toContain('Update Dovo Studio')
  expect(certificateNotice({ ...page, platform: 'android' })).toBe(
    'This device browser does not expose website certificates.',
  )
  expect(certificateNotice({ ...page, canRead: true })).toBe('Reading the website certificate…')
})
