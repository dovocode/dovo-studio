import { expect, it, vi } from 'vite-plus/test'
import {
  beginMobileResumeTiming,
  cancelMobileResumeTiming,
  markMobileResume,
} from './resume-timing'

it('separates the first history frame from a confirmed snapshot and cancels an interrupted resume', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const now = vi.spyOn(performance, 'now').mockReturnValue(100)
  try {
    beginMobileResumeTiming()
    now.mockReturnValue(115)
    markMobileResume('history-ready')
    markMobileResume('history-ready')
    now.mockReturnValue(180)
    markMobileResume('fresh-snapshot', 'websocket')
    cancelMobileResumeTiming()
    markMobileResume('composer-ready')
    expect(log.mock.calls.map((args) => args[1])).toEqual([
      { milestone: 'history-ready', durationMs: 15 },
      { milestone: 'fresh-snapshot', durationMs: 80, transport: 'websocket' },
    ])
  } finally {
    now.mockRestore()
    log.mockRestore()
    cancelMobileResumeTiming()
  }
})
