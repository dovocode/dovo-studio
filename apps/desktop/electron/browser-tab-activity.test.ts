import { expect, it, vi } from 'vite-plus/test'
import { createBrowserTabActivity } from './browser-tab-activity'

function createFakeContents() {
  const events = new Map<string, Array<(...args: unknown[]) => void>>()
  const ipcEvents = new Map<string, Array<(...args: unknown[]) => void>>()
  const childFrame = { detached: false }
  const mainFrame = { detached: false, framesInSubtree: [childFrame] }
  const contents = {
    mainFrame,
    getTitle: () => 'Example',
    on(name: string, listener: (...args: unknown[]) => void) {
      const list = events.get(name) ?? []
      list.push(listener)
      events.set(name, list)
    },
    ipc: {
      on(name: string, listener: (...args: unknown[]) => void) {
        const list = ipcEvents.get(name) ?? []
        list.push(listener)
        ipcEvents.set(name, list)
      },
    },
  }
  return {
    contents,
    mainFrame,
    childFrame,
    emit: (name: string, ...args: unknown[]) => {
      for (const listener of events.get(name) ?? []) listener(...args)
    },
    ipc: (name: string, senderFrame: unknown, value: unknown) => {
      for (const listener of ipcEvents.get(name) ?? []) listener({ senderFrame }, value)
    },
  }
}

it('tracks media playback across frames, detached iframes, native events, and navigation resets', () => {
  const { contents, mainFrame, childFrame, emit, ipc } = createFakeContents()
  const onChange = vi.fn<() => void>()
  const read = createBrowserTabActivity(contents as never, onChange)

  expect(read().mediaPlaying).toBe(false)

  // Native Chromium media event marks the page playing even without a DOM report.
  emit('media-started-playing')
  expect(read().mediaPlaying).toBe(true)
  expect(onChange).toHaveBeenCalledTimes(1)

  // A child iframe also reports active playback; native pause alone must not drop mediaPlaying.
  ipc('browser:tab-media', childFrame, true)
  expect(onChange).toHaveBeenCalledTimes(2)
  emit('media-paused')
  expect(read().mediaPlaying).toBe(true)
  expect(onChange).toHaveBeenCalledTimes(3)

  // Detaching the child iframe automatically clears its stale media flag.
  childFrame.detached = true
  expect(read().mediaPlaying).toBe(false)

  // Foreign frames outside the page subtree are ignored.
  ipc('browser:tab-media', { detached: false }, true)
  expect(read().mediaPlaying).toBe(false)

  // Main frame playback clears on top-level navigation and render-process crash.
  ipc('browser:tab-media', mainFrame, true)
  expect(read().mediaPlaying).toBe(true)
  emit('did-navigate')
  expect(read().mediaPlaying).toBe(false)

  emit('media-started-playing')
  expect(read().mediaPlaying).toBe(true)
  emit('render-process-gone')
  expect(read().mediaPlaying).toBe(false)
})
