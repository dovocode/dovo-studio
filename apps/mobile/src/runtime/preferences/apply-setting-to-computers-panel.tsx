import {
  runtimeComputerName,
  scopedSettingsResultSchema,
  type SettingSourceSetting,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { View } from 'react-native'
import { SettingsAction as Action } from '../../screens/settings-controls'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import { useRuntime } from '../connection/provider'
import { replaceScopedSetting, settingCopyTargets } from './apply-setting-to-computers'
import {
  evaluateBulkSettingTargets,
  executeBulkSettingChange,
  undoBulkSettingForHost,
  type BulkSettingReceipt,
  type BulkSettingTargetPreview,
} from './bulk-setting-preview'

type Applied = { receipt: BulkSettingReceipt; repositories: Map<string, string | undefined> }

/** Copies the value of this computer to the other computers, after a preview of each change. */
export function ApplySettingToComputers({
  setting,
  disabled,
}: {
  setting: SettingSourceSetting
  disabled: boolean
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { overviews, activeId, readRuntime, refreshRuntime } = useRuntime()
  const [open, setOpen] = useState(false)
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [applied, setApplied] = useState<Applied>()
  const others = overviews.filter((entry) => entry.profile.id !== activeId)
  if (!others.length) return null

  const copies = settingCopyTargets(
    others.map((entry) => ({
      id: entry.profile.id,
      name: runtimeComputerName(entry),
      connected: entry.connected,
      snapshot: entry.snapshot,
    })),
    setting,
  )
  const targets = evaluateBulkSettingTargets(copies)
  const selected = new Set(
    targets
      .filter((target) => target.selectable && !skipped.has(target.computerId))
      .map((target) => target.computerId),
  )
  const write = async (
    computerId: string,
    repositoryId: string | undefined,
    expected: unknown,
    next: unknown,
  ) => {
    const owner = others.find((entry) => entry.profile.id === computerId)
    if (!owner?.connected) throw new Error('Reconnect this computer first.')
    await replaceScopedSetting(
      (path, input) => readRuntime(owner.profile, path, input, scopedSettingsResultSchema, 'POST'),
      { scope: setting.scope, repositoryId, field: setting.field },
      expected,
      next,
    )
    await refreshRuntime(owner.profile).catch(() => undefined)
  }
  const apply = async () => {
    setBusy(true)
    setError('')
    const repositories = new Map(copies.map((copy) => [copy.computerId, copy.repositoryId]))
    const receipt = await executeBulkSettingChange(targets, selected, (target) =>
      write(
        target.computerId,
        repositories.get(target.computerId),
        target.currentEffectiveValue,
        target.proposedValue,
      ),
    )
    setApplied({ receipt, repositories })
    setOpen(false)
    setBusy(false)
  }
  const undo = async (computerId: string) => {
    if (!applied) return
    setBusy(true)
    setError('')
    try {
      const receipt = await undoBulkSettingForHost(applied.receipt, computerId, (change) =>
        write(
          computerId,
          applied.repositories.get(computerId),
          change.appliedValue,
          change.previousValue,
        ),
      )
      setApplied({ ...applied, receipt })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const toggle = ({ computerId }: BulkSettingTargetPreview) => {
    const next = new Set(skipped)
    if (!next.delete(computerId)) next.add(computerId)
    setSkipped(next)
  }

  return (
    <View style={{ gap: 8 }}>
      <Action
        secondary
        label={open ? uiText('Hide bulk change preview') : uiText('Apply to all computers')}
        disabled={disabled || busy}
        onPress={() => setOpen(!open)}
      />
      {open && (
        <View
          style={{
            gap: 8,
            padding: 10,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <Text style={[styles.text, { fontWeight: '600' }]}>
            {uiText('Preview target computers')}
          </Text>
          {!targets.length && (
            <Text style={styles.muted}>{uiText('No other computer has this project.')}</Text>
          )}
          {targets.map((target) => (
            <View key={target.computerId} style={{ gap: 2 }}>
              <Text style={styles.text}>
                {target.computerName} · {target.currentEffectiveLabel} → {target.proposedLabel}
              </Text>
              <Text style={styles.muted}>{uiText(target.reason)}</Text>
              {target.selectable && (
                <Action
                  secondary
                  label={
                    selected.has(target.computerId)
                      ? uiText('Selected (tap to skip)')
                      : uiText('Skipped (tap to include)')
                  }
                  disabled={busy}
                  onPress={() => toggle(target)}
                />
              )}
            </View>
          ))}
          <Action
            label={uiText('Apply to selected computers')}
            disabled={disabled || busy || !selected.size}
            onPress={() => void apply()}
          />
        </View>
      )}
      {applied?.receipt.applied.map((change) => (
        <View
          key={change.computerId}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
        >
          <Text accessibilityLiveRegion="polite" style={[styles.muted, { flex: 1 }]}>
            {change.undone
              ? uiText('{value0}: restored to {value1}', {
                  value0: change.computerName,
                  value1: change.previousLabel,
                })
              : uiText('{value0}: updated to {value1}', {
                  value0: change.computerName,
                  value1: change.appliedLabel,
                })}
          </Text>
          {!change.undone && (
            <Action
              secondary
              label={uiText('Undo')}
              disabled={disabled || busy}
              onPress={() => void undo(change.computerId)}
            />
          )}
        </View>
      ))}
      {applied?.receipt.failed.map((failure) => (
        <Text key={failure.computerId} accessibilityRole="alert" style={styles.error}>
          {failure.computerName}: {failure.error}
        </Text>
      ))}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  )
}
