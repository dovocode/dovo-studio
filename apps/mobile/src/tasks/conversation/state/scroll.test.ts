import { describe, expect, it } from 'vite-plus/test'
import {
  createConversationScroll,
  createKeptOpenTurnGroupsState,
  invertedReadingAnchorMinIndex,
  nextKeptOpenTurnGroups,
} from './scroll'

describe('conversation following', () => {
  it('uses the full measured height through Markdown, footer and final timestamp growth', () => {
    const scroll = createConversationScroll()
    expect(scroll.content(800)).toBeUndefined()
    expect(scroll.viewport(600)).toBe(200)
    expect(scroll.content(980)).toBe(380)
    expect(scroll.content(1016)).toBe(416)
  })

  it('keeps following through keyboard resizing and upward native layout echoes', () => {
    const scroll = createConversationScroll()
    scroll.content(1000)
    scroll.viewport(700)
    expect(scroll.viewport(400)).toBe(600)
    scroll.scroll(600)
    expect(scroll.viewport(700)).toBe(300)
    scroll.scroll(300)
    scroll.scroll(0)
    expect(scroll.content(1120)).toBe(420)
    expect(scroll.following).toBe(true)
  })

  it('preserves a reader position through streaming completion and keyboard changes', () => {
    const scroll = createConversationScroll()
    scroll.content(1000)
    scroll.viewport(600)
    scroll.beginInteraction()
    scroll.scroll(160)
    scroll.endInteraction(160)
    expect(scroll.following).toBe(false)
    expect(scroll.content(1240)).toBeUndefined()
    expect(scroll.viewport(350)).toBeUndefined()
    expect(scroll.viewport(600)).toBeUndefined()
    scroll.scroll(640)
    expect(scroll.content(1280)).toBeUndefined()
  })

  it('does not command a scroll while the user is dragging or decelerating', () => {
    const scroll = createConversationScroll()
    scroll.content(900)
    scroll.viewport(600)
    scroll.beginInteraction()
    expect(scroll.content(940)).toBeUndefined()
    scroll.endInteraction(140)
    scroll.beginInteraction()
    scroll.scroll(80)
    expect(scroll.content(1000)).toBeUndefined()
    scroll.endInteraction(60)
    expect(scroll.content(1080)).toBeUndefined()
  })

  it('resumes when the user reaches the bottom or explicitly sends/jumps to latest', () => {
    const scroll = createConversationScroll()
    scroll.content(1000)
    scroll.viewport(600)
    scroll.beginInteraction()
    scroll.endInteraction(0)
    expect(scroll.latest()).toBe(400)
    expect(scroll.content(1200)).toBe(600)
    scroll.beginInteraction()
    scroll.scroll(0)
    scroll.scroll(590)
    scroll.endInteraction(590)
    expect(scroll.content(1280)).toBe(680)
  })

  it('does not interrupt a short upward flick before momentum begins', () => {
    const scroll = createConversationScroll()
    scroll.content(1000)
    scroll.viewport(600)
    scroll.beginInteraction()
    scroll.endDrag(390, -1, 160)
    expect(scroll.content(1040)).toBeUndefined()
    scroll.beginMomentum()
    scroll.scroll(240)
    scroll.endInteraction(160)
    expect(scroll.content(1080)).toBeUndefined()
  })

  it('ignores late momentum echoes after an explicit send or jump to latest', () => {
    const scroll = createConversationScroll()
    scroll.content(1000)
    scroll.viewport(600)
    scroll.beginInteraction()
    scroll.endDrag(200, -1, 0)
    expect(scroll.latest()).toBe(400)
    scroll.beginMomentum()
    scroll.scroll(0)
    scroll.endInteraction(0)
    expect(scroll.following).toBe(true)
    expect(scroll.content(1080)).toBe(480)
  })
})

it('allows a small near-bottom tolerance but leaves a bookmarked reader position alone', () => {
  const scroll = createConversationScroll()
  scroll.content(1000)
  scroll.viewport(600)
  scroll.beginInteraction()
  scroll.endInteraction(340)
  expect(scroll.content(1080)).toBe(480)
  scroll.pause()
  scroll.scroll(0)
  expect(scroll.content(1160)).toBeUndefined()
  expect(scroll.viewport(300)).toBeUndefined()
  expect(scroll.latest()).toBe(860)
})

it('does not repeat scroll commands for unchanged native measurements', () => {
  const scroll = createConversationScroll()
  scroll.content(1000)
  expect(scroll.viewport(600)).toBe(400)
  expect(scroll.viewport(600)).toBeUndefined()
  expect(scroll.content(1000)).toBeUndefined()
  expect(scroll.content(1040)).toBe(440)
  expect(scroll.content(1040)).toBeUndefined()
  expect(scroll.latest()).toBe(440)
})

it('leaves incremental older-cell measurements to the native bottom anchor', () => {
  const scroll = createConversationScroll({ inverted: true })
  scroll.content(1000)
  expect(scroll.viewport(600)).toBe(0)
  expect(scroll.content(12000)).toBeUndefined()
  scroll.beginInteraction()
  scroll.endInteraction(500)
  expect(scroll.following).toBe(false)
  expect(scroll.content(15000)).toBeUndefined()
  expect(scroll.viewport(350)).toBeUndefined()
  expect(scroll.latest()).toBe(0)
  scroll.beginInteraction()
  scroll.endInteraction(30)
  expect(scroll.content(16000)).toBeUndefined()
})

it('reports active drag and momentum interaction so MVCP stays off while decelerating', () => {
  const scroll = createConversationScroll({ inverted: true })
  scroll.content(12000)
  scroll.viewport(700)
  expect(scroll.interacting).toBe(false)
  scroll.beginInteraction()
  expect(scroll.interacting).toBe(true)
  scroll.scroll(180)
  expect(scroll.following).toBe(false)
  expect(scroll.interacting).toBe(true)
  scroll.endDrag(180, 2.4, 900)
  expect(scroll.interacting).toBe(true)
  scroll.beginMomentum()
  expect(scroll.interacting).toBe(true)
  scroll.scroll(600)
  expect(scroll.interacting).toBe(true)
  scroll.endInteraction(900)
  expect(scroll.interacting).toBe(false)
  expect(scroll.following).toBe(false)
  // Releasing without velocity settles interaction immediately.
  scroll.beginInteraction()
  scroll.scroll(940)
  scroll.endDrag(940, 0, 940)
  expect(scroll.interacting).toBe(false)
})

it('restores auto-scroll when late downward momentum reaches bottom after the drag fallback', () => {
  const inverted = createConversationScroll({ inverted: true })
  inverted.content(12000)
  inverted.viewport(700)
  inverted.beginInteraction()
  inverted.scroll(500)
  inverted.endDrag(500, 0, 500)
  expect(inverted.following).toBe(false)
  expect(inverted.anchored).toBe(false)

  // User flicks back down toward the bottom; 150ms drag fallback settles MVCP before arrival.
  inverted.beginInteraction()
  inverted.scroll(260)
  inverted.endDrag(260, -1.6, 0)
  expect(inverted.interacting).toBe(true)
  inverted.settleDragFallback(240)
  expect(inverted.interacting).toBe(false)
  expect(inverted.following).toBe(false)
  expect(inverted.anchored).toBe(false)
  // Coasting down to the live end re-attaches even without an explicit onMomentumScrollEnd.
  inverted.scroll(40)
  expect(inverted.following).toBe(true)
  expect(inverted.anchored).toBe(false)
  inverted.endInteraction(0)
  expect(inverted.following).toBe(true)
  expect(inverted.anchored).toBe(true)

  // Non-inverted lists (e.g. NativeAgentThread) keep position while streaming and re-attach at bottom.
  const linear = createConversationScroll()
  linear.content(1000)
  linear.viewport(600)
  linear.beginInteraction()
  linear.scroll(120)
  linear.endDrag(120, 0, 120)
  expect(linear.following).toBe(false)
  expect(linear.content(1400)).toBeUndefined()
  linear.beginInteraction()
  linear.scroll(500)
  linear.endDrag(500, 1.8, 800)
  linear.settleDragFallback(620)
  expect(linear.interacting).toBe(false)
  expect(linear.following).toBe(false)
  linear.scroll(780)
  expect(linear.following).toBe(true)
  expect(linear.content(1600)).toBe(1000)
  // Pressing Latest message restores anchored auto-scroll immediately.
  linear.beginInteraction()
  linear.scroll(120)
  linear.endDrag(120, 0, 120)
  expect(linear.latest()).toBe(1000)
  expect(linear.following).toBe(true)
  expect(linear.anchored).toBe(true)
  expect(linear.content(1800)).toBe(1200)
})

it('uses directional hysteresis on inverted lists and ignores upward fallback drift', () => {
  const scroll = createConversationScroll({ inverted: true })
  scroll.content(4000)
  scroll.viewport(700)
  // Dragging upward past 32pt from the live bottom pauses immediately without oscillating back.
  scroll.beginInteraction()
  scroll.scroll(40)
  expect(scroll.following).toBe(false)
  scroll.scroll(60)
  expect(scroll.following).toBe(false)
  scroll.scroll(75)
  expect(scroll.following).toBe(false)
  scroll.endDrag(75, 0, 75)
  expect(scroll.following).toBe(false)
  expect(scroll.interacting).toBe(false)

  // Returning to the bottom from an already-scrolled position keeps the wider 80pt re-attach band.
  scroll.beginInteraction()
  scroll.scroll(65)
  expect(scroll.following).toBe(true)
  scroll.endDrag(65, 0, 65)
  expect(scroll.following).toBe(true)

  // Flicking upward from near the bottom pauses immediately using targetOffset even when the
  // drag ends inside the 32pt band, and its fallback does not re-attach on minor downward MVCP shifts.
  scroll.latest()
  scroll.beginInteraction()
  scroll.scroll(20)
  scroll.endDrag(20, 2.2, 650)
  expect(scroll.following).toBe(false)
  expect(scroll.interacting).toBe(true)
  scroll.settleDragFallback(88)
  expect(scroll.interacting).toBe(false)
  expect(scroll.following).toBe(false)
  scroll.scroll(72)
  expect(scroll.following).toBe(false)
})

it('anchors inverted MVCP past the live streaming tail', () => {
  expect(invertedReadingAnchorMinIndex([])).toBe(0)
  expect(invertedReadingAnchorMinIndex(['a1'])).toBe(1)
  expect(invertedReadingAnchorMinIndex(['a1', 'u1'])).toBe(1)
  expect(invertedReadingAnchorMinIndex(['a1', 'u1'], new Set(['a1']))).toBe(1)
  // When a pending/steered message sits ahead of the actively streaming reply, skip both.
  expect(invertedReadingAnchorMinIndex(['pending-u2', 'a1', 'u1'], new Set(['a1']))).toBe(2)
})

it('synchronously keeps turns open when they complete while reading earlier messages', () => {
  const running = new Map([
    ['m1', { groupId: 'g1', groupTurn: { status: 'running' } }],
    ['m2', { groupId: 'g1', groupTurn: { status: 'running' } }],
  ])
  const completed = new Map([
    ['m1', { groupId: 'g1', groupTurn: { status: 'completed' } }],
    ['m2', { groupId: 'g1', groupTurn: { status: 'completed' } }],
  ])

  let state = createKeptOpenTurnGroupsState('thread-a')
  state = nextKeptOpenTurnGroups(state, 'thread-a', running, false)
  expect(state.kept.has('g1')).toBe(false)
  // Unchanged statuses return the exact same state object to avoid render loops.
  expect(nextKeptOpenTurnGroups(state, 'thread-a', running, false)).toBe(state)
  // Completing while paused records the group synchronously on the same render.
  state = nextKeptOpenTurnGroups(state, 'thread-a', completed, false)
  expect(state.kept.has('g1')).toBe(true)

  // Completing while following collapses normally instead of keeping open.
  let followingState = createKeptOpenTurnGroupsState('thread-b')
  followingState = nextKeptOpenTurnGroups(followingState, 'thread-b', running, true)
  followingState = nextKeptOpenTurnGroups(followingState, 'thread-b', completed, true)
  expect(followingState.kept.has('g1')).toBe(false)

  // Switching thread scope resets kept-open groups.
  const reset = nextKeptOpenTurnGroups(state, 'thread-c', completed, false)
  expect(reset.kept.size).toBe(0)
})
