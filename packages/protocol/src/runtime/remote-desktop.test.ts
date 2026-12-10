import { expect, it } from 'vite-plus/test'
import {
  decode,
  decodeRemoteDesktopFrame,
  encodeRemoteDesktopFrame,
  remoteDesktopRequestSchema,
  remoteDesktopStreamClientMessageSchema,
  snapshotSchema,
} from '../index.js'

it('encodes and decodes binary remote desktop frames for WebP and JPEG without corruption', () => {
  const payload = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x20, 0x30, 0x40])
  const webp = encodeRemoteDesktopFrame({
    sequence: 42,
    frameId: '550e8400-e29b-41d4-a716-446655440000',
    width: 1920,
    height: 1080,
    mimeType: 'image/webp',
    detail: true,
    data: payload,
  })
  expect(decodeRemoteDesktopFrame(webp)).toEqual({
    sequence: 42,
    frameId: '550e8400-e29b-41d4-a716-446655440000',
    width: 1920,
    height: 1080,
    mimeType: 'image/webp',
    detail: true,
    data: payload,
  })

  const jpeg = encodeRemoteDesktopFrame({
    sequence: 1,
    frameId: 'frame-1',
    width: 800,
    height: 600,
    mimeType: 'image/jpeg',
    data: new Uint8Array([0xff, 0xd8, 0xff]),
  })
  const decodedJpeg = decodeRemoteDesktopFrame(jpeg.buffer)
  expect(decodedJpeg.mimeType).toBe('image/jpeg')
  expect(decodedJpeg.detail).toBe(false)
  expect(Array.from(decodedJpeg.data)).toEqual([0xff, 0xd8, 0xff])
})

it('rejects malformed or truncated binary remote desktop frame packets', () => {
  expect(() => decodeRemoteDesktopFrame(new Uint8Array(10))).toThrow('frame size')
  const bad = encodeRemoteDesktopFrame({
    sequence: 1,
    frameId: 'abc',
    width: 100,
    height: 100,
    mimeType: 'image/webp',
    data: new Uint8Array([1, 2, 3]),
  })
  bad[12] = 99 // invalid codec
  expect(() => decodeRemoteDesktopFrame(bad)).toThrow('frame header')
  expect(() =>
    encodeRemoteDesktopFrame({
      sequence: 1,
      frameId: '',
      width: 100,
      height: 100,
      mimeType: 'image/webp',
      data: new Uint8Array([1]),
    }),
  ).toThrow('frame ID')
})

it('decodes extended remote desktop actions, stream messages, and optional stream capability', () => {
  const id = '550e8400-e29b-41d4-a716-446655440000'
  const requestId = '550e8400-e29b-41d4-a716-446655440001'
  expect(
    decode(remoteDesktopRequestSchema, {
      action: 'input',
      id,
      requestId,
      frameId: id,
      input: { type: 'hotkey', keys: ['cmd', 'shift', 'p'] },
    }),
  ).toMatchObject({ action: 'input', input: { type: 'hotkey', keys: ['cmd', 'shift', 'p'] } })

  expect(
    decode(remoteDesktopStreamClientMessageSchema, {
      type: 'focus-window',
      requestId,
      pid: 4242,
      windowId: 7,
    }),
  ).toEqual({ type: 'focus-window', requestId, pid: 4242, windowId: 7 })

  const workspace = {
    version: 1,
    runtimeAddress: 'http://127.0.0.1:4242',
    repositories: [],
    tasks: [],
    agents: [],
    groups: [],
    automations: [],
    jobs: [],
    bots: [],
  }
  const legacySnapshot = decode(snapshotSchema, {
    revision: 1,
    workspace,
    approvals: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
    owner: true,
  })
  expect(legacySnapshot.remoteDesktopStreamSupported).toBeUndefined()
  const modernSnapshot = decode(snapshotSchema, {
    revision: 1,
    workspace,
    approvals: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
    owner: true,
    remoteDesktopStreamSupported: true,
  })
  expect(modernSnapshot.remoteDesktopStreamSupported).toBe(true)
})
