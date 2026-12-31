import { expect, it } from 'vite-plus/test'
import { ClickCounter, WheelLines } from './gestures'

const grid = { cellHeight: 16, rows: 20 }
const pixels = (deltaY: number) => ({ deltaY, deltaMode: 0 })

it('adds up trackpad deltas smaller than a line', () => {
  const wheel = new WheelLines()
  expect([4, 4, 4, 4, 4, 4, 4, 4].map((delta) => wheel.take(pixels(delta), grid) || 0)).toEqual([
    0, 0, 0, 1, 0, 0, 0, 1,
  ])
})

it('scrolls the exact distance over many events', () => {
  const wheel = new WheelLines()
  let lines = 0
  for (let index = 0; index < 100; index++) lines += wheel.take(pixels(-25), grid)
  expect(lines).toBe(-156)
})

it('answers a reversed gesture without first paying back the old direction', () => {
  const wheel = new WheelLines()
  wheel.take(pixels(15), grid)
  expect(wheel.take(pixels(-16), grid)).toBe(-1)
})

it('reads line and page deltas from mouse wheels', () => {
  const wheel = new WheelLines()
  expect(wheel.take({ deltaY: 3, deltaMode: 1 }, grid)).toBe(3)
  expect(wheel.take({ deltaY: -1, deltaMode: 2 }, grid)).toBe(-20)
})

it('counts presses that land together and starts over after the third', () => {
  const clicks = new ClickCounter()
  const press = (timeStamp: number, clientX = 10) =>
    clicks.press({ timeStamp, clientX, clientY: 10 })
  expect([press(0), press(200), press(400, 12), press(600)]).toEqual([1, 2, 3, 1])
  expect(press(1100)).toBe(1)
  expect(press(1200, 40)).toBe(1)
  clicks.reset()
  expect(press(1300, 40)).toBe(1)
})
