import { decodeResult } from '../../shared/schema.js'
import { expect, it } from 'vite-plus/test'
import {
  remoteBrowserInputSchema,
  remoteBrowserViewportSchema,
  remoteBrowserOpenSchema,
  remoteBrowserFrameAckSchema,
  remoteBrowserInteractionSchema,
} from './remote-browser'
import { previewUrl } from './previews'
it('bounds native mouse metadata and only accepts safe page cursor values', () => {
  const pointer = { type: 'pointer', phase: 'down', x: 20, y: 30 }
  expect(
    decodeResult(remoteBrowserInputSchema, { ...pointer, clickCount: 2, modifiers: ['Shift'] })
      .success,
  ).toBe(true)
  for (const clickCount of [0, 4, 1.5, '2'])
    expect(decodeResult(remoteBrowserInputSchema, { ...pointer, clickCount }).success).toBe(false)
  expect(decodeResult(remoteBrowserInputSchema, { ...pointer, modifiers: ['Super'] }).success).toBe(
    false,
  )
  const interaction = {
    type: 'interaction',
    editable: false,
    href: 'http://localhost:3000',
    cursor: 'pointer',
  }
  expect(decodeResult(remoteBrowserInteractionSchema, interaction).success).toBe(true)
  expect(
    decodeResult(remoteBrowserInteractionSchema, {
      ...interaction,
      cursor: 'url(https://example.com/track)',
    }).success,
  ).toBe(false)
  expect(
    decodeResult(remoteBrowserInteractionSchema, { ...interaction, href: 'x'.repeat(4097) })
      .success,
  ).toBe(false)
})
it('accepts optional decoder timing without permitting unbounded or invalid feedback', () => {
  const ack = { type: 'frameAck', sequence: 1 }
  for (const extra of [{}, { decodeMs: 0 }, { decodeMs: 17.25 }, { decodeMs: 10000 }])
    expect(decodeResult(remoteBrowserFrameAckSchema, { ...ack, ...extra }).success).toBe(true)
  for (const decodeMs of [-1, Infinity, NaN, 10001, '10'])
    expect(decodeResult(remoteBrowserFrameAckSchema, { ...ack, decodeMs }).success).toBe(false)
})
it('keeps host-local URLs on the host and only allows HTTP navigation', () => {
  expect(previewUrl('localhost:3000/path')).toBe('http://localhost:3000/path')
  for (const value of [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,hello',
    'https://user:pass@example.com',
  ]) {
    expect(() => previewUrl(value)).toThrow(/HTTP or HTTPS/)
  }
})
it('bounds frames, pointer coordinates, scroll bursts and typed text', () => {
  expect(
    decodeResult(remoteBrowserViewportSchema, {
      width: 390,
      height: 844,
    }).success,
  ).toBe(true)
  expect(
    decodeResult(remoteBrowserViewportSchema, {
      width: 9000,
      height: 844,
    }).success,
  ).toBe(false)
  expect(
    decodeResult(remoteBrowserInputSchema, {
      type: 'pointer',
      phase: 'down',
      x: -10,
      y: 10,
    }).success,
  ).toBe(false)
  expect(
    decodeResult(remoteBrowserInputSchema, {
      type: 'scroll',
      x: 1,
      y: 2,
      deltaX: 0,
      deltaY: Infinity,
    }).success,
  ).toBe(false)
  expect(
    decodeResult(remoteBrowserInputSchema, {
      type: 'text',
      text: 'x'.repeat(16001),
    }).success,
  ).toBe(false)
  expect(
    decodeResult(remoteBrowserInputSchema, {
      type: 'evaluate',
      expression: 'process.env',
    }).success,
  ).toBe(false)
})
it('accepts keyboard shortcuts without exposing arbitrary protocol commands', () => {
  for (const key of [
    'Backspace',
    'Enter',
    'Control+a',
    'Meta+Shift+z',
    'Shift+ArrowLeft',
    'Meta+/',
  ]) {
    expect(
      decodeResult(remoteBrowserInputSchema, {
        type: 'key',
        key,
      }).success,
    ).toBe(true)
  }
  for (const key of ['', '\n', 'Control+unknown', 'Runtime.evaluate']) {
    expect(
      decodeResult(remoteBrowserInputSchema, {
        type: 'key',
        key,
      }).success,
    ).toBe(false)
  }
})
it('round-trips binary frames and rejects malformed dimensions and headers', async () => {
  const { encodeBrowserFrame, decodeBrowserFrame } = await import('./browser-frames')
  const data = Uint8Array.from([255, 216, 255, 217])
  const packet = encodeBrowserFrame(
    {
      data,
      width: 390,
      height: 844,
    },
    7,
  )
  expect(decodeBrowserFrame(packet.buffer)).toEqual({
    sequence: 7,
    width: 390,
    height: 844,
    data,
  })
  expect(() => decodeBrowserFrame(new ArrayBuffer(12))).toThrow('size')
  new DataView(packet.buffer).setUint32(4, 9000)
  expect(() => decodeBrowserFrame(packet.buffer)).toThrow('dimensions')
})

it('accepts optional remote tab IDs and validates stream visibility', () => {
  expect(decodeResult(remoteBrowserOpenSchema, { taskId: 'task' }).success).toBe(true)
  expect(decodeResult(remoteBrowserOpenSchema, { taskId: 'task', tabId: 'tab' }).success).toBe(true)
  expect(decodeResult(remoteBrowserOpenSchema, { taskId: 'task', tabId: '' }).success).toBe(false)
  expect(
    decodeResult(remoteBrowserOpenSchema, { taskId: 'task', tabId: 'x'.repeat(201) }).success,
  ).toBe(false)
  expect(
    decodeResult(remoteBrowserInputSchema, { type: 'visibility', visible: false }).success,
  ).toBe(true)
  expect(
    decodeResult(remoteBrowserInputSchema, { type: 'visibility', visible: 'false' }).success,
  ).toBe(false)
  expect(
    decodeResult(remoteBrowserInputSchema, {
      type: 'resize',
      width: 390,
      height: 844,
      safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
    }).success,
  ).toBe(true)
  expect(
    decodeResult(remoteBrowserInputSchema, {
      type: 'resize',
      width: 390,
      height: 844,
      safeAreaInsets: { top: 59, right: 0, bottom: -5, left: 0 },
    }).success,
  ).toBe(false)
})
