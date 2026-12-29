import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  runtimeComputerName,
  scopedSettingsResultSchema,
  type Repository,
  type SettingField,
  type SettingsScope,
} from '@dovo/protocol'
import { Button, Disclosure } from '@dovo/studio-ui'
import { useState } from 'react'
import { useSelectedWorkspace } from '../workspace-selector'
import type { ComputerChange, ComputerValue } from './apply-to-computers'
import { ApplyToComputersDialog } from './apply-to-computers-dialog'
import {
  copyableSettings,
  isComputerScope,
  replaceScopedSetting,
  sameProject,
  scopedComputerValues,
  scopedValueLabel,
  type CopyableSetting,
} from './scoped-copy'

/** Lists what this computer sets itself and copies one value to the other computers. */
export function ScopedCopyPanel({
  group,
  scope,
  repository,
}: {
  group: SettingField['group']
  scope: SettingsScope
  repository?: Repository
}) {
  const uiText = useInterfaceText()
  const { snapshot, runtimes, activeRuntimeId, readRuntime, refreshRuntime } = useSelectedWorkspace(
    (store) => ({
      snapshot: store.snapshot,
      runtimes: store.runtimes,
      activeRuntimeId: store.activeRuntimeId,
      readRuntime: store.readRuntime,
      refreshRuntime: store.refreshRuntime,
    }),
  )
  const [copying, setCopying] = useState<{
    setting: CopyableSetting
    /** Frozen while the dialog is open, so a finished write does not empty the preview. */
    values: readonly ComputerValue[]
  }>()
  if (!isComputerScope(scope) || runtimes.length < 2) return null
  const settings = copyableSettings(snapshot?.defaults, repository, scope, group)
  const others = runtimes.filter((entry) => entry.profile.id !== activeRuntimeId)
  const preview = (setting: CopyableSetting) =>
    setCopying({
      setting,
      values: scopedComputerValues(
        others.map((entry) => ({
          id: entry.profile.id,
          name: runtimeComputerName(entry),
          connected: entry.connected,
          snapshot: entry.snapshot,
        })),
        setting,
        scope,
        repository,
      ),
    })
  const write = async ({ id, current, next }: ComputerChange) => {
    const target = others.find((entry) => entry.profile.id === id)
    if (!copying || !target?.connected || !target.snapshot)
      throw new Error('Reconnect this computer first.')
    await replaceScopedSetting(
      (path, input) => readRuntime(target.profile, path, input, scopedSettingsResultSchema, 'POST'),
      {
        scope,
        repositoryId: sameProject(target.snapshot.workspace.repositories, repository)?.id,
        field: copying.setting.field,
      },
      { current, next },
    )
    await refreshRuntime(target.profile).catch(() => undefined)
  }
  return (
    <Disclosure title={uiText('Apply these settings to every computer')}>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        {settings.length
          ? uiText(
              'These saved values belong to this computer only. Copy one to your other computers.',
            )
          : uiText('This computer sets no values of its own here. It inherits everything.')}
      </p>
      {!!settings.length && (
        <ul className="mt-2 divide-y divide-border/50">
          {settings.map((setting) => (
            <li
              key={setting.field.key}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
            >
              <span className="min-w-0 flex-1 break-words">
                <span className="font-medium">{uiText(setting.label)}</span>
                <span className="block text-muted-foreground [overflow-wrap:anywhere]">
                  {scopedValueLabel(setting.field, setting.value)}
                </span>
              </span>
              <Button
                size="sm"
                variant="outline"
                aria-label={uiText('Apply {value0} to every computer', {
                  value0: uiText(setting.label),
                })}
                onClick={() => preview(setting)}
              >
                {uiText('Apply to every computer…')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {copying && (
        <ApplyToComputersDialog
          label={uiText(copying.setting.label)}
          values={copying.values}
          describe={(value) => scopedValueLabel(copying.setting.field, value)}
          write={write}
          onClose={() => setCopying(undefined)}
        />
      )}
    </Disclosure>
  )
}
