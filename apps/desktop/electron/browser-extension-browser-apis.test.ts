import { beforeEach, afterEach, expect, it, vi } from 'vite-plus/test'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, mkdir, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const f = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => f.root },
  dialog: {},
  BrowserWindow: class {},
  shell: {},
}))
import {
  attachExtensionBrowserAPIs,
  clearLocalBrowserHistory,
} from './browser-extension-browser-apis'
import { downloadFilename } from './browser-downloads'
import { extensionRedirectURL, isExtensionAuthRedirect } from './browser-identity'
type Extension = { id: string; name: string }
type Handler = (event: { extension: Extension }, ...args: unknown[]) => unknown
function fixture(profileId: string) {
  const handlers = new Map<string, Handler>()
  const grants = new Map([
    ['allowed', ['history', 'downloads']],
    ['active-tab', ['activeTab']],
    ['host-scoped', [] as string[]],
    ['denied', [] as string[]],
  ])
  const origins = new Map<string, string[]>([
    ['allowed', ['<all_urls>']],
    ['active-tab', []],
    ['host-scoped', ['https://github.com/*']],
    ['denied', []],
  ])
  const extensions = [...grants.keys()].map((id) => ({ id, name: id }))
  const sendEvent = vi.fn<(...args: unknown[]) => void>()
  const session = Object.assign(new EventEmitter(), {
    extensions: { getAllExtensions: () => extensions },
  })
  const makeTab = (url: string, options?: { empty?: boolean; destroyed?: boolean }) => ({
    isDestroyed: () => options?.destroyed === true,
    getURL: () => url,
    capturePage: vi.fn(async () => ({
      isEmpty: () => options?.empty === true,
      toDataURL: () => `data:image/png;base64,PNG(${url})`,
      toJPEG: (quality: number) => Buffer.from(`JPEG(${url},q=${quality})`),
    })),
  })
  let activeTab: ReturnType<typeof makeTab> | undefined = makeTab(
    'https://github.com/settings/two_factor_authentication',
  )
  const windows = new Map<number, { id: number; tab: ReturnType<typeof makeTab> }>()
  const library = {
    ctx: {
      router: {
        apiHandler: () => (name: string, fn: Handler) => handlers.set(name, fn),
        sendEvent,
      },
      store: {
        getActiveTabOfCurrentWindow: () => activeTab,
        getWindowById: (id: number) => windows.get(id),
        getActiveTabFromWindow: (win: { tab: ReturnType<typeof makeTab> }) => win.tab,
      },
    },
    api: {
      permissions: {
        getAll: ({ extension }: { extension: Extension }) => ({
          permissions: grants.get(extension.id),
          origins: origins.get(extension.id),
        }),
      },
    },
  }
  const adapter = attachExtensionBrowserAPIs(library, {
    session: session as never,
    profileId,
    window: () => undefined,
  })
  const call = (name: string, raw?: unknown, id = 'allowed') =>
    handlers.get(name)!({ extension: { id, name: id } }, raw)
  const callArgs = (name: string, args: unknown[], id = 'allowed') =>
    handlers.get(name)!({ extension: { id, name: id } }, ...args)
  return {
    call,
    callArgs,
    sendEvent,
    grants,
    origins,
    adapter,
    makeTab,
    setActiveTab: (tab: ReturnType<typeof makeTab> | undefined) => {
      activeTab = tab
    },
    windows,
  }
}
beforeEach(async () => {
  f.root = await mkdtemp(join(tmpdir(), 'extension-browser-apis-'))
})
afterEach(async () => {
  await rm(f.root, { recursive: true, force: true })
})
it('isolates profiles and targets events only to currently authorized extensions', () => {
  const work = fixture('work'),
    personal = fixture('personal')
  work.call('history.addUrl', { url: 'https://example.com/work' })
  expect(work.sendEvent).toHaveBeenCalledExactlyOnceWith(
    'allowed',
    'history.onVisited',
    expect.objectContaining({ url: 'https://example.com/work' }),
  )
  expect(personal.call('history.search', { text: '', startTime: 0 })).toEqual([])
  expect(() => work.call('history.search', { text: '' }, 'denied')).toThrow('permission')
  work.grants.set('allowed', [])
  expect(() => work.call('history.search', { text: '' })).toThrow('permission')
  expect(() => work.call('downloads.search', {})).toThrow('permission')
  work.adapter.dispose()
  personal.adapter.dispose()
})
it('validates API input and rejects unsupported download options instead of changing their meaning', () => {
  const { call, adapter } = fixture('work')
  expect(() => call('history.search', { text: '', maxResults: -1 })).toThrow(Error)
  expect(() => call('history.addUrl', { url: 'file:///etc/passwd' })).toThrow('web URLs')
  expect(() =>
    call('downloads.download', { url: 'https://example.com', method: 'POST', body: 'test' }),
  ).toThrow(Error)
  expect(() =>
    call('downloads.download', {
      url: 'https://example.com',
      headers: [{ name: 'x-test', value: 'ok\r\nCookie: injected' }],
    }),
  ).toThrow('header')
  expect(() => call('downloads.pause', 99)).toThrow('Invalid download ID')
  adapter.dispose()
})
it('clears extension-visible visits in open and inactive local profiles from the library', () => {
  const work = fixture('work')
  const inactive = fixture('personal')
  const page = { url: 'https://example.com/private-work' }
  work.call('history.addUrl', page)
  inactive.call('history.addUrl', page)
  inactive.adapter.dispose()
  clearLocalBrowserHistory()
  expect(work.call('history.getVisits', page)).toEqual([])
  expect(work.sendEvent).toHaveBeenCalledWith('allowed', 'history.onVisitRemoved', {
    allHistory: true,
    urls: [],
  })
  const reopened = fixture('personal')
  expect(reopened.call('history.search', { text: '', startTime: 0 })).toEqual([])
  work.call('history.addUrl', { url: 'https://example.com/after-clear' })
  expect(work.call('history.search', { text: '', startTime: 0 })).toHaveLength(1)
  work.adapter.dispose()
  reopened.adapter.dispose()
})
it('confines download names to Downloads, including existing symlinks', async () => {
  const root = join(f.root, 'Downloads'),
    outside = join(f.root, 'outside')
  await mkdir(root)
  await mkdir(outside)
  await symlink(outside, join(root, 'escape'), 'junction')
  expect(downloadFilename(root, 'nested/file.txt')).toBe(join(root, 'nested/file.txt'))
  for (const name of [
    '../escape.txt',
    '/absolute',
    'C:/windows',
    'nested\\escape',
    'a/../escape',
    'escape/file.txt',
  ])
    expect(() => downloadFilename(root, name)).toThrow(Error)
})
it('matches only the calling extension OAuth origin and treats redirect input as a path', () => {
  const id = 'a'.repeat(32)
  expect(extensionRedirectURL(id, '//other.example/path')).toBe(
    `https://${id}.chromiumapp.org/other.example/path`,
  )
  expect(isExtensionAuthRedirect(id, `https://${id}.chromiumapp.org/callback#token=test`)).toBe(
    true,
  )
  expect(isExtensionAuthRedirect(id, `https://${id}.chromiumapp.org.attacker.test/callback`)).toBe(
    false,
  )
  expect(isExtensionAuthRedirect(id, `http://${id}.chromiumapp.org/callback`)).toBe(false)
  expect(isExtensionAuthRedirect(id, `https://${'b'.repeat(32)}.chromiumapp.org/callback`)).toBe(
    false,
  )
})
it('captures the active web tab for extensions with host access or activeTab (1Password QR/OTP)', async () => {
  const { callArgs, makeTab, setActiveTab, windows, adapter } = fixture('work')
  try {
    // Default JPEG capture with no args (using <all_urls> host access)
    const defaultJpeg = await callArgs('tabs.captureVisibleTab', [])
    expect(defaultJpeg).toBe(
      `data:image/jpeg;base64,${Buffer.from('JPEG(https://github.com/settings/two_factor_authentication,q=92)').toString('base64')}`,
    )

    // PNG capture with (options) overload (1Password QR scanner style)
    const png = await callArgs('tabs.captureVisibleTab', [{ format: 'png' }], 'active-tab')
    expect(png).toBe(
      'data:image/png;base64,PNG(https://github.com/settings/two_factor_authentication)',
    )

    // PNG capture with (null, options) and (WINDOW_ID_CURRENT, options)
    expect(await callArgs('tabs.captureVisibleTab', [null, { format: 'png' }], 'host-scoped')).toBe(
      'data:image/png;base64,PNG(https://github.com/settings/two_factor_authentication)',
    )
    expect(await callArgs('tabs.captureVisibleTab', [-2, { format: 'jpeg', quality: 80 }])).toBe(
      `data:image/jpeg;base64,${Buffer.from('JPEG(https://github.com/settings/two_factor_authentication,q=80)').toString('base64')}`,
    )

    // Explicit windowId lookup
    const otherTab = makeTab('https://example.com/2fa')
    windows.set(42, { id: 42, tab: otherTab })
    expect(await callArgs('tabs.captureVisibleTab', [42, { format: 'png' }])).toBe(
      'data:image/png;base64,PNG(https://example.com/2fa)',
    )
    expect(otherTab.capturePage).toHaveBeenCalledWith(undefined, { stayHidden: true })

    // Host-scoped extension is blocked on uncovered origins
    await expect(
      callArgs('tabs.captureVisibleTab', [42, { format: 'png' }], 'host-scoped'),
    ).rejects.toThrow('activeTab permission or host access')

    // Denied extension is blocked
    await expect(callArgs('tabs.captureVisibleTab', [], 'denied')).rejects.toThrow(
      'activeTab permission or host access',
    )

    // Restricted non-web URLs are always blocked
    for (const restricted of [
      'file:///etc/passwd',
      'chrome://settings',
      'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/popup.html',
      'about:blank',
    ]) {
      setActiveTab(makeTab(restricted))
      await expect(callArgs('tabs.captureVisibleTab', [])).rejects.toThrow(
        'Only web pages can be captured.',
      )
    }

    // Empty / destroyed / missing tabs and invalid options are rejected
    setActiveTab(makeTab('https://example.com/2fa', { empty: true }))
    await expect(callArgs('tabs.captureVisibleTab', [])).rejects.toThrow('no image to capture')
    setActiveTab(makeTab('https://example.com/2fa', { destroyed: true }))
    await expect(callArgs('tabs.captureVisibleTab', [])).rejects.toThrow('No active browser tab')
    setActiveTab(undefined)
    await expect(callArgs('tabs.captureVisibleTab', [])).rejects.toThrow('No active browser tab')
    await expect(callArgs('tabs.captureVisibleTab', [-1])).rejects.toThrow('No active browser tab')
    await expect(callArgs('tabs.captureVisibleTab', [1.5])).rejects.toThrow('Invalid window ID')
    await expect(callArgs('tabs.captureVisibleTab', [{ format: 'webp' }])).rejects.toThrow(Error)
    await expect(callArgs('tabs.captureVisibleTab', [{ quality: 101 }])).rejects.toThrow(Error)
  } finally {
    adapter.dispose()
  }
})
