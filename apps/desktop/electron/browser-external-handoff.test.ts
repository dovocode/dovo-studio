import type { BrowserWindow } from 'electron'
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  ExternalAppHandoffController,
  type ExternalHandoffPrompt,
} from './browser-external-handoff.js'

function mockWindow(): BrowserWindow {
  return {
    isDestroyed: () => false,
  } as unknown as BrowserWindow
}

describe('ExternalAppHandoffController', () => {
  it('opens user-initiated external app links directly and blocks dangerous schemes', async () => {
    const openExternal = vi.fn<(url: string) => Promise<void>>(async () => {})
    const showMessageBox = vi.fn<ExternalHandoffPrompt>()
    const controller = new ExternalAppHandoffController({ openExternal, showMessageBox })
    const win = mockWindow()

    expect(
      await controller.handle({
        window: win,
        url: 'slack://open?team=T123',
        userInitiated: true,
      }),
    ).toBe(true)
    expect(openExternal).toHaveBeenCalledWith('slack://open?team=T123')
    expect(showMessageBox).not.toHaveBeenCalled()

    for (const blocked of [
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///etc/passwd',
      'ftp://example.com',
      'smb://nas/share',
      'ms-msdt:/id',
    ]) {
      expect(await controller.handle({ window: win, url: blocked, userInitiated: true })).toBe(
        false,
      )
    }
    expect(openExternal).toHaveBeenCalledTimes(1)
  })

  it('prompts on website-triggered app handoffs, honors Cancel, and remembers per-site Always allow', async () => {
    const openExternal = vi.fn<(url: string) => Promise<void>>(async () => {})
    const showMessageBox = vi
      .fn<ExternalHandoffPrompt>()
      .mockResolvedValueOnce({ response: 2, checkboxChecked: false }) // Cancel
      .mockResolvedValueOnce({ response: 1, checkboxChecked: false }) // Always allow
    const controller = new ExternalAppHandoffController({ openExternal, showMessageBox })
    const win = mockWindow()

    // First attempt canceled
    expect(
      await controller.handle({
        window: win,
        url: 'zoommtg://zoom.us/join?confno=123',
        sourceUrl: 'https://calendar.example.com/event/1',
      }),
    ).toBe(false)
    expect(openExternal).not.toHaveBeenCalled()

    // Second attempt approved with "Always allow zoommtg here"
    expect(
      await controller.handle({
        window: win,
        url: 'zoommtg://zoom.us/join?confno=123',
        sourceUrl: 'https://calendar.example.com/event/1',
      }),
    ).toBe(true)
    expect(openExternal).toHaveBeenCalledTimes(1)

    // Third attempt from same origin & scheme skips prompt
    expect(
      await controller.handle({
        window: win,
        url: 'zoommtg://zoom.us/join?confno=456',
        sourceUrl: 'https://calendar.example.com/event/2',
      }),
    ).toBe(true)
    expect(showMessageBox).toHaveBeenCalledTimes(2)
    expect(openExternal).toHaveBeenCalledTimes(2)
  })
})
