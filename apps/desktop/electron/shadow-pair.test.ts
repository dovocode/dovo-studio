import { afterEach, expect, it, vi } from 'vite-plus/test'
import { shadowPair, type ShadowState } from './shadow-pair'
import { readStudioAlert } from './shadow-pair-ocr'

const request = vi.hoisted(() => vi.fn<(path: string) => Promise<unknown>>())
vi.mock('@dovo/protocol', () => ({ createRuntimeClient: () => ({ request }), snapshotSchema: {} }))

afterEach(() => {
  vi.useRealTimers()
  request.mockReset()
})

function fixture() {
  vi.useFakeTimers()
  const states: ShadowState[] = []
  const safeToRecord = vi.fn<() => boolean>(() => true)
  const speech = {
    start: vi.fn<() => Promise<void>>(async () => {}),
    feed: vi.fn<() => Promise<void>>(async () => {}),
    finish: vi.fn<() => Promise<string>>(async () => 'Clicking Save failed.'),
    cancel: vi.fn<() => Promise<void>>(async () => {}),
  }
  const readAlert = vi.fn<() => Promise<string | undefined>>(async () => 'Timeout in save.ts:7')
  const stop = vi.fn<() => Promise<void>>(async () => {})
  const record = vi.fn<Parameters<typeof shadowPair>[0]['record']>(async () => ({
    stop,
    cancel: () => {},
  }))
  const coordinator = shadowPair({
    speech,
    record,
    readAlert,
    safeToRecord,
    publish: (state) => states.push(state),
  })
  return { states, speech, safeToRecord, readAlert, record, ...coordinator }
}

it('starts only on request, badges before recording and stops at 60 seconds with read-only evidence', async () => {
  const f = fixture()
  expect(f.speech.start).not.toHaveBeenCalled()
  expect(f.readAlert).not.toHaveBeenCalled()
  await f.start()
  await f.start()
  expect(f.states).toEqual([{ phase: 'starting' }, { phase: 'recording' }])
  expect(f.speech.start).toHaveBeenCalledWith(
    expect.any(String),
    'auto',
    'nemotron',
    'whisper-v3-turbo',
  )
  expect(f.speech.start).toHaveBeenCalledOnce()
  f.record.mock.calls[0][3](new ArrayBuffer(16))
  await vi.advanceTimersByTimeAsync(59_999)
  expect(f.speech.feed).toHaveBeenCalledOnce()
  expect(f.speech.finish).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(f.states.at(-1)).toEqual({
    phase: 'review',
    investigation: {
      intent: 'root-cause',
      access: 'read-only',
      narration: 'Clicking Save failed.',
      observations: ['Timeout in save.ts:7'],
    },
  })
  expect(f.record.mock.calls[0][0].aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
  await f.start()
  await f.stop()
  expect(f.speech.finish).toHaveBeenCalledTimes(2)
})

it('blocks sensitive windows and discards both inputs if a password field appears mid-session', async () => {
  const f = fixture()
  f.safeToRecord.mockReturnValue(false)
  await f.start()
  expect(f.speech.start).not.toHaveBeenCalled()
  expect(f.record).not.toHaveBeenCalled()
  expect(f.readAlert).not.toHaveBeenCalled()
  f.safeToRecord.mockReturnValue(true)
  await f.start()
  f.safeToRecord.mockReturnValue(false)
  f.record.mock.calls[0][3](new ArrayBuffer(8))
  await f.stop()
  expect(f.record.mock.calls[0][0].aborted).toBe(true)
  expect(f.speech.feed).not.toHaveBeenCalled()
  expect(f.speech.finish).not.toHaveBeenCalled()
  expect(f.states.at(-1)?.phase).toBe('error')
})

it('drops sensitive text and ignores OCR from a discarded generation', async () => {
  const f = fixture()
  const late = Promise.withResolvers<string>()
  f.readAlert.mockReturnValueOnce(late.promise).mockResolvedValue('Password: sample')
  f.speech.finish.mockResolvedValue('The passphrase is a sample')
  await f.start()
  f.cancel()
  await f.start()
  late.resolve('Previous window')
  await f.stop()
  expect(f.states.at(-1)).toMatchObject({
    phase: 'review',
    investigation: { narration: '', observations: [] },
  })
})

it('cancels while Whisper starts and ignores a late finish after discard', async () => {
  const f = fixture()
  const ready = Promise.withResolvers<void>()
  f.speech.start.mockReturnValueOnce(ready.promise)
  const starting = f.start()
  await f.stop()
  ready.resolve()
  await starting
  expect(f.record).not.toHaveBeenCalled()
  const result = Promise.withResolvers<string>()
  f.speech.finish.mockReturnValueOnce(result.promise)
  await f.start()
  const finishing = f.stop()
  await vi.advanceTimersByTimeAsync(0)
  expect(f.speech.finish).toHaveBeenCalledOnce()
  f.cancel()
  result.resolve('Stale narration')
  await finishing
  expect(f.states.at(-1)).toEqual({ phase: 'idle' })
})

it('only submits a stable visible error crop to a capable loopback runtime', async () => {
  const region = { x: 4, y: 7, width: 120, height: 24 }
  const read = vi.fn<() => Promise<unknown>>(async () => ({ ...region, text: 'Timed out' }))
  const capturePage = vi.fn<() => Promise<unknown>>(async () => ({
    isEmpty: () => false,
    toPNG: () => Buffer.from('image'),
  }))
  const contents = {
    isDestroyed: () => false,
    isFocused: () => true,
    getZoomFactor: () => 1,
    executeJavaScriptInIsolatedWorld: read,
    capturePage,
  } as unknown as Electron.WebContents
  const capture = (address = 'http://127.0.0.1:8080') =>
    readStudioAlert(
      contents,
      async () => ({ address, token: 'paired-test-fixture-only' }),
      new AbortController().signal,
    )
  read.mockResolvedValueOnce(undefined)
  expect(await capture()).toBeUndefined()
  read.mockResolvedValueOnce({ ...region, text: 'Password prompt' })
  expect(await capture()).toBeUndefined()
  await expect(capture('https://localhost.example')).rejects.toThrow('local runtime')
  expect(request).not.toHaveBeenCalled()
  request.mockResolvedValueOnce({})
  await expect(capture()).rejects.toThrow('Update')
  expect(capturePage).not.toHaveBeenCalled()
  request
    .mockResolvedValueOnce({ launcherOcrSupported: true })
    .mockResolvedValueOnce({ text: 'Timed out' })
  expect(await capture()).toBe('Timed out')
  expect(capturePage).toHaveBeenCalledWith(region)
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    '/api/snapshot?scope=overview',
    '/api/snapshot?scope=overview',
    '/api/desktop/ocr',
  ])
})
