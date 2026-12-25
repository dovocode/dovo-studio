import { afterEach, expect, it, vi } from 'vite-plus/test'

const mocks = vi.hoisted(() => ({
  ensure: vi.fn<() => Promise<string>>(),
  dispose: vi.fn<() => Promise<void>>(),
  launch: vi.fn<() => Promise<ReturnType<typeof browser>>>(),
}))
vi.mock('./chromium-installation.js', () => ({
  ChromiumInstallation: class {
    ensure = mocks.ensure
    dispose = mocks.dispose
  },
}))
vi.mock('playwright', () => ({ chromium: { launch: mocks.launch } }))
import { RemoteBrowsers } from './browser.js'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
function browser() {
  return {
    once: vi.fn<(event: string, listener: () => void) => void>(),
    close: vi.fn<() => Promise<void>>(async () => {}),
    newContext: vi.fn<() => Promise<ReturnType<typeof context>>>(async () => context()),
  }
}
function context() {
  let onClose: (() => void) | undefined
  let closed = false
  return {
    once: vi.fn<(event: string, listener: () => void) => void>((event, listener) => {
      if (event === 'close') onClose = listener
    }),
    close: vi.fn<() => Promise<void>>(async () => {
      closed = true
      onClose?.()
    }),
    isClosed: () => closed,
    route: vi.fn<() => Promise<void>>(async () => {}),
  }
}
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

it('reopens a profile when its context closes before the close command rejects', async () => {
  mocks.ensure.mockResolvedValue('/managed/chromium')
  const instance = browser()
  const original = context()
  instance.newContext.mockResolvedValueOnce(original)
  mocks.launch.mockResolvedValue(instance)
  const browsers = new RemoteBrowsers()
  const profile = await browsers['profile']('default')
  const finishClose = original.close.getMockImplementation()
  if (!finishClose) throw new Error('Missing native context close fixture')
  // The close starts while open, observes closure, then loses its command reply.
  original.close.mockImplementationOnce(async () => {
    await finishClose()
    throw new Error('Target page, context or browser has been closed')
  })
  await expect(profile.release()).resolves.toBeUndefined()
  const reopened = await browsers['profile']('default')
  expect(reopened.context).not.toBe(original)
  await reopened.release()
  await browsers.dispose()
})

it('reports a failed profile close when the context remains open', async () => {
  mocks.ensure.mockResolvedValue('/managed/chromium')
  const instance = browser()
  const original = context()
  instance.newContext.mockResolvedValueOnce(original)
  mocks.launch.mockResolvedValue(instance)
  const browsers = new RemoteBrowsers()
  const profile = await browsers['profile']('default')
  const failure = new Error('Context shutdown failed')
  original.close.mockRejectedValueOnce(failure)
  await expect(profile.release()).rejects.toBe(failure)
  expect(original.isClosed()).toBe(false)
  await original.close()
  await browsers.dispose()
})

it('shares startup before installation and Chromium launch finish', async () => {
  const executable = deferred<string>()
  const launched = deferred<ReturnType<typeof browser>>()
  mocks.ensure.mockReturnValue(executable.promise)
  mocks.launch.mockReturnValue(launched.promise)
  const browsers = new RemoteBrowsers()
  const first = browsers['launch']()
  const second = browsers['launch']()
  expect(first).toBe(second)
  await vi.waitFor(() => expect(mocks.ensure).toHaveBeenCalledTimes(1))
  executable.resolve('/managed/chromium')
  await vi.waitFor(() => expect(mocks.launch).toHaveBeenCalledTimes(1))
  expect(browsers['launch']()).toBe(first)
  const instance = browser()
  launched.resolve(instance)
  expect(await first).toBe(instance)
  expect(await second).toBe(instance)
  expect(mocks.launch).toHaveBeenCalledWith({
    executablePath: '/managed/chromium',
    headless: true,
    chromiumSandbox: true,
  })
  await browsers.dispose()
  expect(instance.close).toHaveBeenCalledTimes(1)
})

it('retries explicit requests after installation and launch failures', async () => {
  mocks.ensure
    .mockRejectedValueOnce(new Error('Download failed'))
    .mockResolvedValue('/managed/chromium')
  mocks.launch.mockRejectedValueOnce(new Error('Launch failed')).mockResolvedValue(browser())
  const browsers = new RemoteBrowsers()
  const first = browsers['launch']()
  expect(browsers['launch']()).toBe(first)
  await expect(first).rejects.toThrow('Chromium installation failed: Download failed')
  expect(mocks.launch).not.toHaveBeenCalled()
  await expect(browsers['launch']()).rejects.toThrow('Launch failed')
  await expect(browsers['launch']()).resolves.toBeDefined()
  expect(mocks.ensure).toHaveBeenCalledTimes(3)
  expect(mocks.launch).toHaveBeenCalledTimes(2)
  await browsers.dispose()
})

it('does not launch Chromium after disposal during executable preparation', async () => {
  const executable = deferred<string>()
  mocks.ensure.mockReturnValue(executable.promise)
  const browsers = new RemoteBrowsers()
  const startup = browsers['launch']().catch((error: unknown) => error)
  await vi.waitFor(() => expect(mocks.ensure).toHaveBeenCalledTimes(1))
  const disposed = browsers.dispose()
  executable.resolve('/managed/chromium')
  expect(await startup).toMatchObject({ message: 'Runtime is shutting down' })
  await disposed
  expect(mocks.launch).not.toHaveBeenCalled()
  await expect(browsers['launch']()).rejects.toThrow('shutting down')
})

it('closes Chromium that finishes launching during disposal', async () => {
  mocks.ensure.mockResolvedValue('/managed/chromium')
  const launched = deferred<ReturnType<typeof browser>>()
  mocks.launch.mockReturnValue(launched.promise)
  const browsers = new RemoteBrowsers()
  const startup = browsers['launch']().catch((error: unknown) => error)
  await vi.waitFor(() => expect(mocks.launch).toHaveBeenCalledTimes(1))
  const disposed = browsers.dispose()
  const instance = browser()
  launched.resolve(instance)
  expect(await startup).toMatchObject({ message: 'Runtime is shutting down' })
  await disposed
  expect(instance.close).toHaveBeenCalledTimes(1)
})

it('completes disposal when an in-flight launch fails', async () => {
  mocks.ensure.mockResolvedValue('/managed/chromium')
  let rejectLaunch!: (error: Error) => void
  mocks.launch.mockReturnValue(
    new Promise((_resolve, reject) => {
      rejectLaunch = reject
    }),
  )
  const browsers = new RemoteBrowsers()
  const startup = browsers['launch']().catch((error: unknown) => error)
  await vi.waitFor(() => expect(mocks.launch).toHaveBeenCalledTimes(1))
  const disposed = browsers.dispose()
  rejectLaunch(new Error('Launch failed'))
  expect(await startup).toEqual(new Error('Launch failed'))
  await disposed
})

it('does not let an old disconnected callback clear a replacement browser', async () => {
  mocks.ensure.mockResolvedValue('/managed/chromium')
  const first = browser()
  const second = browser()
  mocks.launch.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
  const browsers = new RemoteBrowsers()
  await browsers['launch']()
  const disconnect = first.once.mock.calls[0]![1]
  disconnect()
  const replacement = browsers['launch']()
  await replacement
  disconnect()
  expect(browsers['launch']()).toBe(replacement)
  expect(mocks.launch).toHaveBeenCalledTimes(2)
  await browsers.dispose()
})

it('retires an unused shared browser and relaunches after the next context request', async () => {
  vi.useFakeTimers()
  mocks.ensure.mockResolvedValue('/managed/chromium')
  const first = browser()
  const second = browser()
  mocks.launch.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
  const browsers = new RemoteBrowsers()
  const firstContext = await browsers['sharedContext']({})
  await vi.advanceTimersByTimeAsync(120_000)
  expect(first.close).not.toHaveBeenCalled()
  await firstContext.close()
  await vi.advanceTimersByTimeAsync(59_999)
  expect(first.close).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(first.close).toHaveBeenCalledTimes(1)
  const replacement = await browsers['sharedContext']({})
  expect(mocks.launch).toHaveBeenCalledTimes(2)
  // A retired browser's delayed notification cannot remove the new instance.
  first.once.mock.calls[0]![1]()
  expect(await browsers['launch']()).toBe(second)
  await replacement.close()
  await browsers.dispose()
  expect(second.close).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(120_000)
  expect(second.close).toHaveBeenCalledTimes(1)
})

it('protects pending context acquisition and restarts the idle window on release', async () => {
  vi.useFakeTimers()
  mocks.ensure.mockResolvedValue('/managed/chromium')
  const instance = browser()
  mocks.launch.mockResolvedValue(instance)
  const browsers = new RemoteBrowsers()
  const first = await browsers['sharedContext']({})
  await first.close()
  await vi.advanceTimersByTimeAsync(59_000)
  const opening = deferred<ReturnType<typeof context>>()
  instance.newContext.mockReturnValueOnce(opening.promise)
  const pending = browsers['sharedContext']({})
  await vi.advanceTimersByTimeAsync(120_000)
  expect(instance.close).not.toHaveBeenCalled()
  const next = context()
  opening.resolve(next)
  await pending
  await next.close()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(instance.close).toHaveBeenCalledTimes(1)
  await browsers.dispose()
})

it('waits for retirement before acquiring a replacement context', async () => {
  vi.useFakeTimers()
  mocks.ensure.mockResolvedValue('/managed/chromium')
  const first = browser()
  const second = browser()
  const closing = deferred<void>()
  first.close.mockReturnValue(closing.promise)
  mocks.launch.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
  const browsers = new RemoteBrowsers()
  const initial = await browsers['sharedContext']({})
  await initial.close()
  await vi.advanceTimersByTimeAsync(60_000)
  const pending = browsers['sharedContext']({})
  await vi.advanceTimersByTimeAsync(120_000)
  expect(mocks.launch).toHaveBeenCalledTimes(1)
  closing.resolve()
  const replacement = await pending
  expect(mocks.launch).toHaveBeenCalledTimes(2)
  await replacement.close()
  await browsers.dispose()
})

it('releases a failed acquisition and keeps queued artifact renders from retiring Chromium', async () => {
  vi.useFakeTimers()
  mocks.ensure.mockResolvedValue('/managed/chromium')
  const instance = browser()
  mocks.launch.mockResolvedValue(instance)
  const browsers = new RemoteBrowsers()
  instance.newContext.mockRejectedValueOnce(new Error('Context failed'))
  await expect(browsers['sharedContext']({})).rejects.toThrow('Context failed')
  browsers['pendingArtifactRenders'] = 1
  await vi.advanceTimersByTimeAsync(60_000)
  expect(instance.close).not.toHaveBeenCalled()
  browsers['pendingArtifactRenders'] = 0
  browsers['scheduleBrowserClose']()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(instance.close).toHaveBeenCalledTimes(1)
  await browsers.dispose()
})

it('delivers initial state before attach resolves when a state refresh is already in flight or superseded', async () => {
  const browsers = new RemoteBrowsers()
  const history = deferred<{
    currentIndex: number
    entries: { id: number; url: string; title: string }[]
  }>()
  let currentUrl = 'http://127.0.0.1/same-tab'
  const cdpSend = vi.fn<(method: string) => Promise<unknown>>(async (method) => {
    if (method === 'Page.getNavigationHistory') return await history.promise
    return {}
  })
  const page = {
    isClosed: () => false,
    url: () => currentUrl,
    bringToFront: vi.fn<() => Promise<void>>(async () => {}),
    viewportSize: () => null,
    evaluate: vi.fn<() => Promise<{ title: string; editable: boolean; inIframe: boolean }>>(
      async () => ({ title: 'Same tab', editable: false, inIframe: false }),
    ),
  }
  const session = {
    id: 'session-1',
    uploads: { message: () => undefined },
    logs: [],
    release: async () => {},
    page,
    cdp: { send: cdpSend },
    state: {
      type: 'state' as const,
      sessionId: 'session-1',
      url: currentUrl,
      title: '',
      editable: false,
      back: false,
      forward: false,
      loading: false,
      touch: true,
      primaryModifier: 'Control' as const,
    },
    touching: false,
    sharpVersion: 0,
    mouseButtons: 0,
    listeners: new Set(),
    visibleListeners: new Set(),
    queue: Promise.resolve(),
    queued: 0,
    loading: false,
    streaming: false,
    stream: Promise.resolve(),
    stateTimer: undefined as ReturnType<typeof setTimeout> | undefined,
    idle: undefined as ReturnType<typeof setTimeout> | undefined,
    sharpTimer: undefined as ReturnType<typeof setTimeout> | undefined,
    captureIdle: undefined as ReturnType<typeof setTimeout> | undefined,
  }
  browsers['sessions'].set('context-recovery', Promise.resolve(session as never))
  vi.spyOn(
    browsers as unknown as { syncStream: () => Promise<void> },
    'syncStream',
  ).mockResolvedValue(undefined)

  // Start an earlier state refresh so attach() encounters statePending already set.
  const backgroundState = browsers['state'](session as never)
  const received: { type: string; sessionId?: string; title?: string }[] = []
  let attached = false
  const attaching = browsers.attach('context-recovery', (message) => {
    received.push(message as { type: string; sessionId?: string; title?: string })
  })
  void attaching.then(() => {
    attached = true
  })
  await vi.waitFor(() => expect(page.bringToFront).toHaveBeenCalledTimes(1))
  await Promise.resolve()
  expect(attached).toBe(false)

  history.resolve({
    currentIndex: 0,
    entries: [{ id: 1, url: currentUrl, title: 'Same tab' }],
  })
  const detachFirst = await attaching
  await backgroundState
  expect(received.find((message) => message.type === 'state')).toMatchObject({
    type: 'state',
    sessionId: 'session-1',
    title: 'Same tab',
  })
  detachFirst()

  // If the URL changes while state() is reading, attach() still delivers the known state.
  cdpSend.mockImplementationOnce(async () => {
    currentUrl = 'http://127.0.0.1/next-tab'
    return { currentIndex: 0, entries: [{ id: 1, url: currentUrl, title: 'Next tab' }] }
  })
  const secondReceived: { type: string; sessionId?: string }[] = []
  const detachSecond = await browsers.attach('context-recovery', (message) => {
    secondReceived.push(message as { type: string; sessionId?: string })
  })
  expect(secondReceived.find((message) => message.type === 'state')).toMatchObject({
    type: 'state',
    sessionId: 'session-1',
  })
  detachSecond()
  clearTimeout(session.stateTimer)
  clearTimeout(session.idle)
  clearTimeout(session.sharpTimer)
  clearTimeout(session.captureIdle)
  browsers['sessions'].clear()
  await browsers.dispose()
})
