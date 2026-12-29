import { expect, it } from 'vite-plus/test'
import { boundFrame, snapFrame } from './preview-frame'

const viewport = { width: 1200, height: 800, top: 40 }
const frame = (x: number, y: number) => ({ x, y, width: 400, height: 300 })

it('drops into the nearest corner', () => {
  expect(snapFrame(frame(60, 90), viewport)).toEqual(frame(8, 40))
  expect(snapFrame(frame(760, 90), viewport)).toEqual(frame(792, 40))
  expect(snapFrame(frame(60, 420), viewport)).toEqual(frame(8, 492))
  expect(snapFrame(frame(2000, 2000), viewport)).toEqual(frame(792, 492))
})

it('follows one near edge and stays free in the middle', () => {
  expect(snapFrame(frame(20, 250), viewport)).toEqual(frame(8, 250))
  expect(snapFrame(frame(400, 250), viewport)).toEqual(frame(400, 250))
})

it('keeps the whole preview visible when the window becomes small', () => {
  const small = { width: 320, height: 300, top: 40 }
  const bounded = boundFrame(frame(900, 700), small)
  expect(bounded).toEqual({ x: 8, y: 40, width: 304, height: 252 })
  expect(snapFrame(bounded, small)).toEqual(bounded)
})
