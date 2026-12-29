import { describe, expect, it } from 'vite-plus/test'
import {
  evaluateBulkSettingTargets,
  executeBulkSettingChange,
  handleSkippedHostReconnect,
  undoBulkSettingForHost,
} from './bulk-setting-preview'

describe('Preview which computers accept a bulk setting change (#97)', () => {
  it('previews allowed, managed, and offline computers, updates only allowed, provides per-host undo, and never silently applies skipped edits on reconnect', async () => {
    const preview = evaluateBulkSettingTargets([
      {
        computerId: 'mac-allowed',
        computerName: 'Mac Studio',
        connected: true,
        managedByPolicy: false,
        currentEffectiveValue: 'ask',
        currentEffectiveLabel: 'Ask before edits',
        proposedValue: 'auto',
        proposedLabel: 'Auto-approve',
        hasOverride: true,
      },
      {
        computerId: 'corp-managed',
        computerName: 'Corp MacBook',
        connected: true,
        managedByPolicy: true,
        managedReason: 'Locked by organization MDM policy',
        currentEffectiveValue: 'strict',
        currentEffectiveLabel: 'Strict review',
        proposedValue: 'auto',
        proposedLabel: 'Auto-approve',
        hasOverride: true,
      },
      {
        computerId: 'linux-offline',
        computerName: 'Linux Home',
        connected: false,
        managedByPolicy: false,
        currentEffectiveValue: 'ask',
        currentEffectiveLabel: 'Ask before edits',
        proposedValue: 'auto',
        proposedLabel: 'Auto-approve',
        hasOverride: true,
      },
    ])

    expect(preview.map((item) => [item.computerId, item.eligibility, item.selectable])).toEqual([
      ['mac-allowed', 'eligible', true],
      ['corp-managed', 'managed', false],
      ['linux-offline', 'offline', false],
    ])

    const appliedHosts: string[] = []
    // Even if all IDs were passed in selectedComputerIds, only eligible targets may be changed
    const receipt = await executeBulkSettingChange(
      preview,
      new Set(['mac-allowed', 'corp-managed', 'linux-offline']),
      async (target) => {
        appliedHosts.push(target.computerId)
      },
    )

    expect(appliedHosts).toEqual(['mac-allowed'])
    expect(receipt.applied).toHaveLength(1)
    expect(receipt.applied[0]?.computerId).toBe('mac-allowed')
    expect(
      receipt.skipped.map((item) => [item.computerId, item.eligibility, item.queuedForReconnect]),
    ).toEqual([
      ['corp-managed', 'managed', false],
      ['linux-offline', 'offline', false],
    ])

    // Reconnecting the skipped offline computer MUST NOT silently apply the skipped edit
    const reconnect = handleSkippedHostReconnect(receipt, 'linux-offline')
    expect(reconnect).toEqual({ wasSkipped: true, shouldApplySkippedEdit: false })

    // Per-host undo restores Mac Studio to its previous value
    const restored: Array<{ host: string; value: unknown }> = []
    const afterUndo = await undoBulkSettingForHost(receipt, 'mac-allowed', async (change) => {
      restored.push({ host: change.computerId, value: change.previousValue })
    })
    expect(restored).toEqual([{ host: 'mac-allowed', value: 'ask' }])
    expect(afterUndo.applied[0]?.undone).toBe(true)
  })
})
