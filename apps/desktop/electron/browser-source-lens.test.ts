import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vite-plus/test'
import { observeSourceLens, type SourceLens } from './browser-source-lens'

const origin = 'http://localhost:5173'
const point = {
  url: origin + '/assets/bundle.js?token=sample',
  scriptId: '5',
  lineNumber: 1,
  columnNumber: 0,
}
const stackTrace = { callFrames: [point] }
const error = { type: 'error', executionContextId: 7, stackTrace, args: [{ value: 'private' }] }

function preview(url = origin, profile = 'work') {
  const ready = Promise.withResolvers<void>()
  let attached = false
  const api = Object.assign(new EventEmitter(), {
    isAttached: () => attached,
    attach: vi.fn<() => void>(() => {
      attached = true
    }),
    detach: vi.fn<() => void>(() => {
      attached = false
    }),
    sendCommand: vi.fn<(method: string) => Promise<unknown>>(async (method) => {
      if (method === 'Target.getTargetInfo') return { targetInfo: { targetId: 'page' } }
      if (method === 'Target.attachToTarget') return { sessionId: 'lens' }
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', url } } }
      if (method === 'Debugger.enable') ready.resolve()
      return {}
    }),
  })
  const contents = Object.assign(new EventEmitter(), {
    debugger: api,
    getURL: () => url,
    isDestroyed: () => false,
  })
  const publish = vi.fn<(lens: SourceLens) => void>()
  const stop = observeSourceLens(contents as unknown as Electron.WebContents, profile, publish)
  const send = (method: string, value: unknown, session = 'lens') =>
    api.emit('message', {}, method, value, session)
  return {
    api,
    contents,
    send,
    publish,
    stop,
    ready: ready.promise.then(() => {
      send('Runtime.executionContextCreated', {
        context: { id: 7, origin: url, auxData: { frameId: 'main', isDefault: true } },
      })
    }),
  }
}

it('attaches only to non-private HTTP(S) loopback documents', () => {
  for (const url of [
    'https://localhost.example',
    'http://192.168.0.5',
    'file:///src/app.ts',
    'http://localhost@evil.example',
    'http://user@localhost',
    'data:text/plain,x',
    'invalid',
  ]) {
    expect(preview(url).api.attach).not.toHaveBeenCalled()
  }
  expect(
    preview(origin, 'private-00000000-0000-4000-8000-000000000001').api.attach,
  ).not.toHaveBeenCalled()
})

it('maps CDP errors to one-based source lines without exposing arguments or query strings', async () => {
  const p = preview()
  await p.ready
  const script = (source: string) =>
    p.send('Debugger.scriptParsed', {
      ...point,
      executionContextId: 7,
      sourceMapURL:
        'data:application/json;base64,' +
        Buffer.from(
          JSON.stringify({
            version: 3,
            sources: [source],
            mappings: ';AAIE',
          }),
        ).toString('base64'),
    })
  script('../src/editor.tsx')
  p.send('Runtime.consoleAPICalled', error)
  expect(p.publish).toHaveBeenCalledWith({
    kind: 'console',
    file: '/src/editor.tsx',
    line: 5,
    column: 3,
  })
  script('https://outside.example/private.ts')
  p.send('Runtime.exceptionThrown', { exceptionDetails: { ...point, executionContextId: 7 } })
  expect(p.publish).toHaveBeenLastCalledWith({
    kind: 'console',
    file: '/assets/bundle.js',
    line: 2,
    column: 1,
  })
  p.stop?.()
})

it('drops foreign frames, sessions and ports and stops across navigation', async () => {
  const p = preview()
  await p.ready
  p.send('Runtime.consoleAPICalled', error, 'another')
  p.send('Runtime.consoleAPICalled', { ...error, executionContextId: 8 })
  p.send('Runtime.consoleAPICalled', {
    ...error,
    stackTrace: { callFrames: [{ ...point, url: 'http://localhost:4000/a.js' }] },
  })
  p.send('Runtime.consoleAPICalled', { ...error, type: 'log' })
  p.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  p.send('Runtime.consoleAPICalled', error)
  expect(p.publish).not.toHaveBeenCalled()
  expect(p.api.listenerCount('message')).toBe(0)
  expect(p.api.sendCommand).toHaveBeenCalledWith('Target.detachFromTarget', { sessionId: 'lens' })
})

it('links only same-origin failed requests to their initiator, forgetting redirects and completions', async () => {
  const p = preview()
  await p.ready
  const requestId = 'r1'
  const start = (url = origin + '/api') =>
    p.send('Network.requestWillBeSent', {
      requestId,
      documentURL: origin,
      request: { url },
      frameId: 'main',
      initiator: { stack: stackTrace },
    })
  const failed = () => p.send('Network.loadingFailed', { requestId })
  start()
  start('https://outside.example')
  failed()
  start()
  p.send('Network.loadingFinished', { requestId })
  failed()
  expect(p.publish).not.toHaveBeenCalled()
  start()
  p.send('Network.responseReceived', { requestId, response: { status: 503, url: origin + '/api' } })
  failed()
  start()
  failed()
  const source = { kind: 'network', file: '/assets/bundle.js', line: 2, column: 1 }
  expect(p.publish.mock.calls).toEqual([[{ ...source, status: 503 }], [source]])
  p.stop?.()
})
