import { afterEach, expect, it, vi } from 'vite-plus/test'
import { dictationSession } from './dictation-session'
import type { DesktopDictationBridge } from '@dovo/protocol'
afterEach(async () => {
  await dictationSession.cancel()
  dictationSession.clear()
})
function fixture() {
  const bridge: DesktopDictationBridge = {
    status: async () => ({ engine: true, model: true, downloading: false, downloaded: 0 }),
    install: async () => {},
    start: vi.fn<DesktopDictationBridge['start']>(async () => {}),
    feed: vi.fn<DesktopDictationBridge['feed']>(async () => {}),
    finish: vi.fn<DesktopDictationBridge['finish']>(async () => 'Original transcript'),
    cancel: vi.fn<DesktopDictationBridge['cancel']>(async () => {}),
    subscribe: () => () => {},
  }
  const recorder = { stop: vi.fn<() => Promise<void>>(async () => {}), cancel: vi.fn<() => void>() }
  const accept = vi.fn<(text: string) => boolean>(() => false)
  return {
    bridge,
    recorder,
    accept,
    options: {
      scope: 'computer-a:thread-a',
      taskId: 'thread-a',
      runtimeId: 'computer-a',
      title: 'Original',
      bridge,
      language: 'auto' as const,
      capture: async () => recorder,
      accept,
    },
  }
}
it('points to Speech & dictation before starting capture without a model', async () => {
  const f = fixture()
  f.bridge.status = async () => ({ engine: true, model: false, downloading: false, downloaded: 0 })
  await dictationSession.start(f.options)
  expect(dictationSession.read()).toMatchObject({
    phase: 'error',
    error: expect.stringContaining('Settings → Conversation & input → Speech & dictation'),
  })
  expect(f.bridge.start).not.toHaveBeenCalled()
})
it('keeps the original destination through navigation and retains text when its draft is no longer mounted', async () => {
  const f = fixture()
  await dictationSession.start(f.options)
  expect(dictationSession.read()?.phase).toBe('recording')
  await dictationSession.start({ ...f.options, scope: 'computer-b:thread-b', taskId: 'thread-b' })
  expect(f.bridge.start).toHaveBeenCalledTimes(1)
  await dictationSession.finish()
  expect(f.accept).toHaveBeenCalledWith('Original transcript')
  expect(dictationSession.read()).toMatchObject({
    scope: 'computer-a:thread-a',
    taskId: 'thread-a',
    phase: 'review',
    transcript: 'Original transcript',
  })
})
it('inserts only when the original draft accepts the transcript', async () => {
  const f = fixture()
  f.accept.mockReturnValue(true)
  await dictationSession.start(f.options)
  await dictationSession.finish()
  expect(dictationSession.read()).toBeUndefined()
  expect(f.recorder.stop).toHaveBeenCalledTimes(1)
})
it('hands feedback between the background notice and a visible composer for the same scope', async () => {
  const f = fixture()
  const other = dictationSession.showInComposer('computer-b:thread-a')
  const primary = dictationSession.showInComposer(f.options.scope)
  const secondary = dictationSession.showInComposer(f.options.scope)
  try {
    await dictationSession.start(f.options)
    expect(dictationSession.readBackground()).toBeUndefined()
    primary()
    expect(dictationSession.readBackground()).toBeUndefined()
    secondary()
    expect(dictationSession.readBackground()).toBe(dictationSession.read())
    await dictationSession.finish()
    expect(dictationSession.readBackground()?.transcript).toBe('Original transcript')
  } finally {
    other()
  }
})
it('ignores a late transcription after explicit cancellation', async () => {
  const f = fixture()
  let resolve!: (text: string) => void
  f.bridge.finish = vi.fn<DesktopDictationBridge['finish']>(
    () =>
      new Promise<string>((done) => {
        resolve = done
      }),
  )
  await dictationSession.start(f.options)
  const finishing = dictationSession.finish()
  await vi.waitFor(() => expect(f.bridge.finish).toHaveBeenCalledTimes(1))
  await dictationSession.cancel()
  resolve('Late text')
  await finishing
  expect(f.accept).not.toHaveBeenCalled()
  expect(dictationSession.read()).toBeUndefined()
})
it('stops capture and cancels the speech session when finishing fails', async () => {
  const f = fixture()
  f.recorder.stop.mockRejectedValue(new Error('Microphone disconnected'))
  await dictationSession.start(f.options)
  await dictationSession.finish()
  expect(f.recorder.cancel).toHaveBeenCalledTimes(1)
  expect(f.bridge.cancel).toHaveBeenCalledTimes(1)
  expect(f.accept).not.toHaveBeenCalled()
  expect(dictationSession.read()).toMatchObject({
    phase: 'error',
    error: 'Microphone disconnected',
  })
})

it('publishes live audio levels while recording and resets to zero on finish or cancel', async () => {
  const f = fixture()
  const levels: number[] = []
  const unsub = dictationSession.subscribeLevel(() => levels.push(dictationSession.readLevel()))
  let reportLevel: ((level: number) => void) | undefined
  try {
    await dictationSession.start({
      ...f.options,
      capture: async (_signal, _stop, _fail, _feed, onLevel) => {
        reportLevel = onLevel
        return f.recorder
      },
    })
    reportLevel?.(0.65)
    expect(dictationSession.readLevel()).toBe(0.65)
    reportLevel?.(1.8)
    expect(dictationSession.readLevel()).toBe(1)
    await dictationSession.finish()
    expect(dictationSession.readLevel()).toBe(0)
    expect(levels).toEqual([0.65, 1, 0])
  } finally {
    unsub()
  }
})
