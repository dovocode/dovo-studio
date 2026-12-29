import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRef, useState } from 'react'
import {
  evaluateBulkSettingTargets,
  executeBulkSettingChange,
  undoBulkSettingForHost,
  type BulkSettingReceipt,
} from './bulk-setting-preview'
import { useRuntime } from '../connection/provider'
import { isComputerSetting, managedSettingReason } from './apply-setting-to-computers'
import { ApplySettingToComputers } from './apply-setting-to-computers-panel'
import { useOptionalSettingsTarget } from './settings-target'
import {
  scopedSettingsResultSchema,
  settingBaseLabel,
  settingLayers,
  settingOverrides,
  settingValueLabel,
  settingSourceName,
  settingInheritanceIsCurrent,
  settingValueDescription,
  settingValuePreview,
  runtimeComputerName,
  type SettingSourceSetting,
  type SettingOverride,
} from '@dovo/protocol'
import { Pressable, View } from 'react-native'
import { Icon } from '../../ui/controls/icon'
import { settingsScopeLabels, type SettingsScope } from '@dovo/protocol'
import { Text } from '../../ui/content/text'
import { SettingsAction as Action } from '../../screens/settings-controls'
import { useTheme } from '../../ui/theme'

const sourceButtonStyle = {
  width: 44,
  height: 44,
  alignItems: 'center',
  justifyContent: 'center',
} as const

const overrideKey = (entry: SettingOverride) =>
  JSON.stringify([entry.scope, entry.environmentId, entry.repositoryId])
const overrideName = (entry: SettingOverride) =>
  [entry.project, entry.computer].filter(Boolean).join(' on ')

export function SettingSource({
  source,
  overridden,
  label,
  disabled = false,
  onReset,
  setting,
}: {
  setting?: SettingSourceSetting
  source: SettingsScope | 'built-in' | 'computer-default'
  overridden: boolean
  label: string
  disabled?: boolean
  onReset?: () => void
}) {
  const uiText = useInterfaceText()

  const [open, setOpen] = useState(false)
  const [showOverrides, setShowOverrides] = useState(false)
  const [showBulkPreview, setShowBulkPreview] = useState(false)
  const [selectedHosts, setSelectedHosts] = useState<ReadonlySet<string>>(new Set())
  const receiptEntries = useRef(new Map<string, SettingOverride>())
  const [bulkReceipt, setBulkReceipt] = useState<BulkSettingReceipt<unknown> | null>(null)
  const [resetState, setResetState] = useState({ busy: false, message: '' })
  const { overviews, activeId, snapshot, connected, call, readRuntime, refreshRuntime } =
    useRuntime()
  const settingsTarget = useOptionalSettingsTarget()
  const { colors, styles } = useTheme()

  const computers = overviews.map((entry) => ({
    id: entry.profile.id,
    name: runtimeComputerName(entry),
  }))
  const computer = overviews.find((entry) => entry.profile.id === activeId)
  const name = settingSourceName(source, {
    project: setting?.repository?.name,
    computer: computer ? runtimeComputerName(computer) : undefined,
  })
  const sourceCurrent =
    !setting || overridden || settingInheritanceIsCurrent(snapshot?.defaults, setting, source)
  const inheritedLabel = setting
    ? settingValueDescription(setting.field, setting.inheritedValue, computers)
    : undefined
  const valueLabel = setting
    ? settingValueDescription(
        setting.field,
        setting.value === undefined ? setting.inheritedValue : setting.value,
        computers,
      )
    : undefined
  const sourceLabel = overridden
    ? `Set here · ${name}`
    : sourceCurrent
      ? `Inherited from ${name}`
      : 'Inherited · source snapshot outdated'
  // Origin-only badges render outside scoped pages; only field badges read the fleet.
  const sources = setting
    ? overviews.map((entry) => ({
        profile: entry.profile,
        name: runtimeComputerName(entry),
        connected: entry.profile.id === activeId ? connected : entry.connected,
        snapshot: entry.profile.id === activeId ? snapshot : entry.snapshot,
      }))
    : []
  const overrides = setting
    ? settingOverrides(sources, setting.field, {
        scope: setting.scope,
        repository: setting.repository,
        environmentId:
          setting.scope === 'environment' || setting.scope === 'environment-project'
            ? (activeId ?? undefined)
            : undefined,
      })
    : []
  const bulkPreviewTargets = !setting
    ? []
    : evaluateBulkSettingTargets(
        overrides.map((entry) => {
          const owner = sources.find((candidate) => candidate.profile.id === entry.environmentId)
          const hostName = `${settingsScopeLabels[entry.scope]} · ${overrideName(entry)}`
          const managedReason = managedSettingReason(owner?.snapshot?.managedPolicy, setting.field)
          const repository = owner?.snapshot?.workspace.repositories.find(
            (repo) => repo.id === entry.repositoryId,
          )
          const rows = settingLayers(owner?.snapshot?.defaults, repository, setting.field)
          const inherited = rows
            .slice(rows.findIndex((row) => row.scope === entry.scope) + 1)
            .find((row) => row.value !== undefined)
          const proposedValue = inherited?.value
          return {
            computerId: overrideKey(entry),
            supported: owner?.snapshot?.settingsScopesSupported === true,
            managedReason,
            computerName: hostName,
            connected: Boolean(owner?.connected),
            managedByPolicy: !!managedReason,
            currentEffectiveValue: entry.value,
            currentEffectiveLabel: settingValueLabel(entry.value),
            proposedValue,
            proposedLabel: inherited
              ? settingValueDescription(setting.field, proposedValue, computers)
              : settingBaseLabel(setting.field),
            hasOverride: true,
          }
        }),
      )

  async function applyBulkReset() {
    if (!setting) return
    setResetState({ busy: true, message: '' })
    const selectedIds = selectedHosts
    const entryByKey = new Map(overrides.map((entry) => [overrideKey(entry), entry]))
    const receipt = await executeBulkSettingChange(
      bulkPreviewTargets,
      selectedIds,
      async (target) => {
        const entry = entryByKey.get(target.computerId)
        if (!entry) throw new Error('Review this override again before applying.')
        const owner = sources.find((candidate) => candidate.profile.id === entry.environmentId)
        if (!owner?.connected) throw new Error(`${owner?.name ?? 'computer'} is offline`)
        const request = (path: string, input: unknown) =>
          owner.profile.id === activeId
            ? call(path, input, scopedSettingsResultSchema)
            : readRuntime(owner.profile, path, input, scopedSettingsResultSchema, 'POST')
        const scoped = { scope: entry.scope, repositoryId: entry.repositoryId }
        const current = await request('/api/agents/settings/read', scoped)
        const currentField = Object.entries(current.value[setting.field.group] ?? {}).find(
          ([key]) => key === setting.field.key,
        )
        if (
          !currentField ||
          JSON.stringify(currentField[1]) !== JSON.stringify(target.currentEffectiveValue)
        )
          throw new Error('The override changed. Review it again before applying.')
        const kept = Object.fromEntries(
          Object.entries(current.value[setting.field.group] ?? {}).filter(
            ([key]) => key !== setting.field.key,
          ),
        )
        await request('/api/agents/settings/save', {
          ...scoped,
          projectKey: current.projectKey,
          before: current.value,
          after: { ...current.value, [setting.field.group]: kept },
        })
        if (typeof refreshRuntime === 'function')
          await Promise.resolve(refreshRuntime(owner.profile)).catch(() => undefined)
      },
    )
    receiptEntries.current = entryByKey
    setBulkReceipt(receipt)
    setShowBulkPreview(false)
    const parts: string[] = []
    if (receipt.applied.length) {
      parts.push(
        `Updated ${receipt.applied.length} ${receipt.applied.length === 1 ? 'target' : 'targets'}.`,
      )
    }
    if (receipt.skipped.length) {
      parts.push(
        `Skipped ${receipt.skipped.length}: ${receipt.skipped.map((item) => `${item.computerName} (${item.reason})`).join('; ')}.`,
      )
    }
    if (receipt.failed.length) {
      parts.push(receipt.failed.map((item) => `${item.computerName}: ${item.error}`).join(' '))
    }
    setResetState({
      busy: false,
      message: parts.join(' '),
    })
  }

  async function undoHostReset(computerId: string) {
    if (!setting || !bulkReceipt) return
    const entry = receiptEntries.current.get(computerId)
    if (!entry || resetState.busy) return
    const owner = sources.find((candidate) => candidate.profile.id === entry.environmentId)
    if (!owner?.connected) {
      setResetState({
        busy: false,
        message: 'Reconnect this computer before restoring the override.',
      })
      return
    }
    setResetState({ busy: true, message: '' })
    try {
      const nextReceipt = await undoBulkSettingForHost(bulkReceipt, computerId, async (change) => {
        const request = (path: string, input: unknown) =>
          owner.profile.id === activeId
            ? call(path, input, scopedSettingsResultSchema)
            : readRuntime(owner.profile, path, input, scopedSettingsResultSchema, 'POST')
        const scoped = {
          scope: entry.scope,
          repositoryId: entry.repositoryId,
        }
        const current = await request('/api/agents/settings/read', scoped)
        if (Object.hasOwn(current.value[setting.field.group] ?? {}, setting.field.key))
          throw new Error('The override changed after this reset. Open settings to review it.')
        await request('/api/agents/settings/save', {
          ...scoped,
          projectKey: current.projectKey,
          before: current.value,
          after: {
            ...current.value,
            [setting.field.group]: {
              ...(current.value[setting.field.group] ?? {}),
              [setting.field.key]: change.previousValue,
            },
          },
        })
        if (typeof refreshRuntime === 'function')
          await Promise.resolve(refreshRuntime(owner.profile)).catch(() => undefined)
      })
      setBulkReceipt(nextReceipt)
      setResetState({ busy: false, message: '' })
    } catch (error) {
      setResetState({
        busy: false,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const confirmReset = () => {
    setSelectedHosts(
      new Set(bulkPreviewTargets.filter((t) => t.selectable).map((t) => t.computerId)),
    )
    setShowBulkPreview((value) => !value)
  }
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 4,
      }}
    >
      {setting ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            open
              ? uiText('Hide inheritance')
              : uiText('View inheritance for {value0}', { value0: label.toLowerCase() })
          }
          accessibilityHint={sourceLabel}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={({ pressed }) => [
            sourceButtonStyle,
            {
              borderRadius: 10,
              backgroundColor: pressed || overridden ? colors.selection : 'transparent',
            },
          ]}
        >
          <Icon
            name={overridden ? 'settings' : 'stack'}
            size={16}
            color={overridden ? colors.accent : colors.muted}
          />
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={sourceLabel}>
          <Icon
            name={overridden ? 'settings' : 'stack'}
            size={16}
            color={overridden ? colors.accent : colors.muted}
          />
        </View>
      )}
      {setting && (overrides.length > 0 || !!bulkReceipt) && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            showOverrides
              ? uiText('Hide later overrides')
              : uiText('{value0} {value1} for {value2}', {
                  value0: overrides.length,
                  value1:
                    overrides.length === 1
                      ? 'override keeps its own value'
                      : 'overrides keep their own values',
                  value2: label.toLowerCase(),
                })
          }
          accessibilityState={{ expanded: showOverrides }}
          onPress={() => setShowOverrides(!showOverrides)}
          style={({ pressed }) => [
            sourceButtonStyle,
            { borderRadius: 8, backgroundColor: pressed ? colors.selection : 'transparent' },
          ]}
        >
          <Icon name="stack" size={16} color={colors.warning} />
        </Pressable>
      )}
      {open && setting && (
        <View style={{ width: '100%', gap: 12 }}>
          <Text style={styles.muted}>{sourceLabel}</Text>
          <Text style={[styles.text, { fontSize: 14, fontWeight: '600' }]}>
            <InterfaceText values={{ value0: valueLabel && settingValuePreview(valueLabel) }}>
              {'At this level: {value0}'}
            </InterfaceText>
          </Text>
          <Text style={[styles.muted, { fontSize: 13 }]}>
            <InterfaceText>
              {
                'Project overrides Computer; Project on computer wins over both. The check marks the effective value for each computer, including later overrides.'
              }
            </InterfaceText>
          </Text>
          {!sourceCurrent && (
            <Text style={styles.muted}>
              <InterfaceText>
                {
                  'The value above comes from the latest settings read. Source details below use saved snapshots.'
                }
              </InterfaceText>
            </Text>
          )}
          <Text style={styles.text}>
            <InterfaceText values={{ value0: inheritedLabel }}>
              {'Use inherited value: {value0}'}
            </InterfaceText>
          </Text>
          {overviews.map((entry) => {
            const active = entry.profile.id === activeId
            const state = active ? snapshot : entry.snapshot
            const repository = active
              ? setting.repository
              : setting.repository?.gitIdentity
                ? state?.workspace.repositories.find(
                    (repo) => !repo.kind && repo.gitIdentity === setting.repository?.gitIdentity,
                  )
                : undefined
            if (setting.repository && !repository && state) return null
            const rows = settingLayers(
              state?.defaults,
              repository,
              setting.field,
              active ? { scope: setting.scope, value: setting.value } : undefined,
            )
            return (
              <View key={entry.profile.id} style={{ gap: 6 }}>
                <Text style={styles.text}>
                  {runtimeComputerName(entry)}
                  {active ? uiText(' · editing') : ''}
                  {!entry.connected ? uiText(' · offline, saved snapshot') : ''}
                </Text>
                {!state ? (
                  <Text style={styles.muted}>
                    <InterfaceText>{'No snapshot available'}</InterfaceText>
                  </Text>
                ) : (
                  <>
                    {rows.map((row) => (
                      <Text
                        key={row.scope}
                        style={[
                          styles.muted,
                          {
                            borderLeftWidth: 1,
                            borderLeftColor: colors.border,
                            paddingLeft: 10,
                            paddingVertical: 4,
                          },
                          row.effective && {
                            color: colors.text,
                            backgroundColor: colors.selection,
                            borderRadius: 8,
                            padding: 8,
                            fontWeight: '600',
                          },
                        ]}
                      >
                        {row.effective ? '✓ ' : ''}
                        {row.value === undefined
                          ? uiText('Inherit')
                          : settingValueDescription(setting.field, row.value, computers)}{' '}
                        ·{' '}
                        {settingSourceName(row.scope, {
                          project: repository?.name,
                          computer: runtimeComputerName(entry),
                        })}
                        {row.effective ? uiText(' · effective') : ''}
                        {active && row.scope === setting.scope ? uiText(' · current draft') : ''}
                      </Text>
                    ))}
                    <Text style={styles.muted}>
                      {!rows.some((row) => row.effective) ? '✓ ' : ''}
                      {settingBaseLabel(setting.field)}
                    </Text>
                  </>
                )}
              </View>
            )
          })}
          {isComputerSetting(setting) && (
            <ApplySettingToComputers setting={setting} disabled={disabled} />
          )}
        </View>
      )}
      {showOverrides && setting && (overrides.length > 0 || !!bulkReceipt) && (
        <View style={{ width: '100%', gap: 8 }}>
          <Text style={[styles.muted, { fontSize: 13, lineHeight: 17 }]}>
            <InterfaceText values={{ value0: settingsScopeLabels[setting.scope] }}>
              {
                'These levels keep their own value when {value0} changes. Open one to edit it, or reset them all to inherit again.'
              }
            </InterfaceText>
          </Text>
          {overrides.map((entry) => (
            <View
              key={`${entry.scope}:${entry.environmentId}:${entry.repositoryId ?? ''}`}
              style={{ gap: 8 }}
            >
              <View style={{ minWidth: 0 }}>
                <Text style={styles.text}>{settingValueLabel(entry.value)}</Text>
                <Text style={styles.muted}>
                  {settingsScopeLabels[entry.scope]} · {overrideName(entry)}
                </Text>
              </View>
              {settingsTarget && (
                <Action
                  secondary
                  label={uiText('Open {value0} settings for {value1}', {
                    value0: settingsScopeLabels[entry.scope],
                    value1: overrideName(entry),
                  })}
                  onPress={() => settingsTarget.setTarget(entry.target)}
                />
              )}
            </View>
          ))}
          <Action
            secondary
            label={
              resetState.busy
                ? uiText('Resetting…')
                : showBulkPreview
                  ? uiText('Hide bulk change preview')
                  : uiText('Preview bulk reset for {value0}', { value0: label.toLowerCase() })
            }
            disabled={disabled || resetState.busy || !overrides.length}
            onPress={confirmReset}
          />
          {showBulkPreview && (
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
              {bulkPreviewTargets.map((target) => {
                const selected = target.selectable && selectedHosts.has(target.computerId)
                return (
                  <View key={target.computerId} style={{ gap: 2 }}>
                    <Text style={styles.text}>
                      {target.computerName} · {target.currentEffectiveLabel} →{' '}
                      {target.proposedLabel}
                    </Text>
                    <Text style={styles.muted}>{target.reason}</Text>
                    {target.selectable && (
                      <Action
                        secondary
                        label={
                          selected
                            ? uiText('Selected (tap to skip)')
                            : uiText('Skipped (tap to include)')
                        }
                        onPress={() => {
                          setSelectedHosts((prev) => {
                            const next = new Set(prev)
                            if (next.has(target.computerId)) next.delete(target.computerId)
                            else next.add(target.computerId)
                            return next
                          })
                        }}
                      />
                    )}
                  </View>
                )
              })}
              <Action
                label={uiText('Apply to selected computers')}
                disabled={
                  disabled ||
                  resetState.busy ||
                  !bulkPreviewTargets.some(
                    (target) => target.selectable && selectedHosts.has(target.computerId),
                  )
                }
                onPress={() => void applyBulkReset()}
              />
            </View>
          )}
          {bulkReceipt && bulkReceipt.applied.length > 0 && (
            <View style={{ gap: 6 }}>
              {bulkReceipt.applied.map((change) => (
                <View
                  key={change.computerId}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <Text style={[styles.muted, { flex: 1 }]}>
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
                      disabled={resetState.busy || disabled}
                      onPress={() => void undoHostReset(change.computerId)}
                    />
                  )}
                </View>
              ))}
            </View>
          )}
          {!!resetState.message && (
            <Text accessibilityRole="text" style={styles.muted}>
              {resetState.message}
            </Text>
          )}
        </View>
      )}
      {setting && !showOverrides && !!resetState.message && (
        <Text accessibilityRole="text" style={styles.muted}>
          {resetState.message}
        </Text>
      )}
      {overridden && onReset && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Use inherited {value0}{value1}', {
            value0: label.toLowerCase(),
            value1: inheritedLabel ? `: ${settingValuePreview(inheritedLabel)}` : '',
          })}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={onReset}
          style={({ pressed }) => [
            sourceButtonStyle,
            {
              borderRadius: 10,
              backgroundColor: pressed ? colors.selection : 'transparent',
              opacity: disabled ? 0.4 : 1,
            },
          ]}
        >
          <Icon name="reopen" size={16} color={colors.muted} />
        </Pressable>
      )}
    </View>
  )
}
