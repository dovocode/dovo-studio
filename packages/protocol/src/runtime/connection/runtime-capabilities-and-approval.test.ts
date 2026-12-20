import { describe, expect, it } from 'vite-plus/test'
import {
  RUNTIME_CAPABILITY_CATALOG,
  approvalRemainingMs,
  formatApprovalCountdown,
  missingCapabilities,
  summarizeMissingCapabilities,
  type RuntimeSnapshot,
} from './runtime'

describe('approval countdown helpers', () => {
  it('computes remaining milliseconds and human-readable countdown from expiresAt', () => {
    const now = Date.parse('2026-12-20T12:00:00.000Z')
    const future = { expiresAt: '2026-12-20T12:04:30.000Z' }
    expect(approvalRemainingMs(future, now)).toBe(270_000)
    expect(formatApprovalCountdown(future, now)).toEqual({
      label: 'Expires in 5m',
      urgent: false,
      expired: false,
    })

    const soon = { expiresAt: '2026-12-20T12:00:42.000Z' }
    expect(formatApprovalCountdown(soon, now)).toEqual({
      label: 'Expires in 42s',
      urgent: true,
      expired: false,
    })

    const expired = { expiresAt: '2026-12-20T11:59:59.000Z' }
    expect(approvalRemainingMs(expired, now)).toBe(0)
    expect(formatApprovalCountdown(expired, now)).toEqual({
      label: 'Expired',
      urgent: true,
      expired: true,
    })

    expect(approvalRemainingMs({}, now)).toBeUndefined()
    expect(formatApprovalCountdown({}, now)).toBeUndefined()
  })
})

describe('runtime capability catalog helpers', () => {
  it('lists missing capabilities for older snapshots and summarizes them concisely', () => {
    const partial = {
      draftTextSyncSupported: true,
      encryptedClipboardSupported: false,
    } as unknown as RuntimeSnapshot
    const missing = missingCapabilities(partial)
    expect(missing.some((item) => item.flag === 'draftTextSyncSupported')).toBe(false)
    expect(missing.some((item) => item.flag === 'encryptedClipboardSupported')).toBe(true)

    const summary = summarizeMissingCapabilities(partial, 'Mac Studio')
    expect(summary.count).toBe(RUNTIME_CAPABILITY_CATALOG.length - 1)
    expect(summary.headline).toContain('Mac Studio is missing')
  })

  it('reports zero missing capabilities when snapshot is absent or all catalog flags are true', () => {
    expect(summarizeMissingCapabilities(undefined, 'Mac Studio').count).toBe(0)
    const allPresent = Object.fromEntries(
      RUNTIME_CAPABILITY_CATALOG.map((item) => [item.flag, true]),
    ) as unknown as RuntimeSnapshot
    expect(missingCapabilities(allPresent)).toEqual([])
    expect(summarizeMissingCapabilities(allPresent, 'Mac Studio').count).toBe(0)
  })
})
