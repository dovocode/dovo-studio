import { describe, expect, it } from 'vite-plus/test'
import {
  botComputerGaugeWarning,
  filterBotComputerErrorLogs,
  type BotComputerStatus,
} from './model'

describe('bot-computer model refinements', () => {
  it('flags elevated and critical gauge thresholds', () => {
    const ok: BotComputerStatus = {
      running: true,
      status: 'running',
      pidCount: 120,
      memoryMb: 512,
      diskMb: 1024,
    }
    expect(botComputerGaugeWarning(ok).level).toBe('normal')

    const warn: BotComputerStatus = {
      running: true,
      status: 'running',
      pidCount: 2800,
      memoryMb: 3500,
      diskMb: 1024,
    }
    const warnResult = botComputerGaugeWarning(warn)
    expect(warnResult.level).toBe('warning')
    expect(warnResult.highIds).toEqual(['processes', 'memory'])

    const crit: BotComputerStatus = {
      running: true,
      status: 'running',
      pidCount: 200,
      memoryMb: 7000,
      diskMb: 17000,
    }
    const critResult = botComputerGaugeWarning(crit)
    expect(critResult.level).toBe('critical')
    expect(critResult.highIds).toEqual(['memory', 'disk'])
  })

  it('filters build log lines for errors only', () => {
    const lines = [
      'Step 1/5 : FROM ubuntu:24.04',
      'E: Failed to fetch archive',
      'Installing packages...',
      'Permission denied writing /tmp/out',
    ]
    expect(filterBotComputerErrorLogs(lines)).toEqual([
      'E: Failed to fetch archive',
      'Permission denied writing /tmp/out',
    ])
  })
})
