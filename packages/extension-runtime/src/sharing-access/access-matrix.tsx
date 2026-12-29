import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeComputerName } from '@dovo/protocol'
import { useConfirmation } from '@dovo/studio-core'
import { SettingsGroup, Switch } from '@dovo/studio-ui'
import { useEffect, useEffectEvent, useState } from 'react'
import { applyChanges, type ComputerChange } from '../computer-settings/apply-to-computers'
import {
  useComputerPreferences,
  type PreferencesByComputer,
} from '../computer-settings/use-computer-preferences'
import {
  accessChanges,
  accessEnabled,
  accessSummary,
  accessSwitches,
  type AccessField,
} from './sharing-model'

/** One row per computer and one switch per kind of access. The first row changes all of them. */
export function AccessMatrix({ shown }: { shown: readonly string[] }) {
  const uiText = useInterfaceText()
  const { computers, readAll, write } = useComputerPreferences()
  const [stored, setStored] = useState<PreferencesByComputer>({})
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<readonly string[]>([])
  const rows = computers.filter(({ profile }) => shown.includes(profile.id))
  const readable = rows.flatMap(({ profile, name }) => {
    const preferences = stored[profile.id]
    return preferences && !('error' in preferences) ? [{ id: profile.id, name, preferences }] : []
  })
  const confirm = useConfirmation(JSON.stringify([shown, busy]))
  const connectedIds = rows
    .filter(({ connected }) => connected)
    .map(({ profile }) => profile.id)
    .join()
  const load = useEffectEvent(async () => setStored(await readAll()))
  useEffect(() => {
    void load()
  }, [connectedIds])
  const save = async (field: AccessField, changes: readonly ComputerChange[]) => {
    setBusy(true)
    const receipt = await applyChanges(changes, (change) => write(field, change))
    setErrors(receipt.failed.map(({ name, error }) => `${name}: ${error}`))
    setStored(await readAll())
    setBusy(false)
  }
  const saveAll = async (field: AccessField, label: string, enabled: boolean) => {
    const changes = accessChanges(readable, field, enabled)
    const accepted = await confirm({
      title: enabled
        ? uiText('Turn on “{value0}” on {value1} computers?', {
            value0: label,
            value1: changes.length,
          })
        : uiText('Turn off “{value0}” on {value1} computers?', {
            value0: label,
            value1: changes.length,
          }),
      description: changes.map(({ name }) => name).join(', '),
      confirmLabel: enabled ? uiText('Turn on') : uiText('Turn off'),
    })
    if (accepted) await save(field, changes)
  }
  return (
    <SettingsGroup
      title={uiText('What paired computers and devices may do')}
      description={uiText('Changes apply immediately. You can turn each switch back at any time.')}
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-xs">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th scope="col" className="px-4 py-2.5 font-normal">
                {uiText('Computer')}
              </th>
              {accessSwitches.map(({ field, label, description }) => (
                <th key={field} scope="col" className="px-3 py-2.5 align-top font-normal">
                  <span className="block font-medium text-foreground">{uiText(label)}</span>
                  {uiText(description)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50 border-t border-border/50">
            {rows.length > 1 && (
              <tr className="bg-muted/30">
                <th scope="row" className="px-4 py-2.5 text-left font-medium">
                  {uiText('All computers shown')}
                </th>
                {accessSwitches.map(({ field, label }) => {
                  const { on, total, allOn } = accessSummary(readable, field)
                  return (
                    <td key={field} className="px-3 py-2.5">
                      <span className="flex items-center gap-2">
                        <Switch
                          aria-label={uiText('{value0} on all computers shown', {
                            value0: uiText(label),
                          })}
                          checked={allOn}
                          disabled={busy || !total}
                          onCheckedChange={(enabled) => void saveAll(field, uiText(label), enabled)}
                        />
                        <span className="text-muted-foreground tabular-nums">
                          {uiText('{value0} of {value1} on', { value0: on, value1: total })}
                        </span>
                      </span>
                    </td>
                  )
                })}
              </tr>
            )}
            {rows.map((entry) => {
              const name = runtimeComputerName(entry)
              const preferences = stored[entry.profile.id]
              return (
                <tr key={entry.profile.id}>
                  <th scope="row" className="px-4 py-2.5 text-left font-medium break-words">
                    {name}
                  </th>
                  {!entry.connected || !preferences || 'error' in preferences ? (
                    <td
                      colSpan={accessSwitches.length}
                      className="px-3 py-2.5 text-muted-foreground"
                    >
                      {!entry.connected
                        ? uiText('Offline. Reconnect to see and change access.')
                        : preferences && 'error' in preferences
                          ? preferences.error
                          : uiText('Loading…')}
                    </td>
                  ) : (
                    accessSwitches.map(({ field, label }) => (
                      <td key={field} className="px-3 py-2.5">
                        <Switch
                          aria-label={uiText('{value0} on {value1}', {
                            value0: uiText(label),
                            value1: name,
                          })}
                          checked={accessEnabled(preferences, field)}
                          disabled={busy}
                          onCheckedChange={(enabled) =>
                            void save(
                              field,
                              accessChanges(
                                [{ id: entry.profile.id, name, preferences }],
                                field,
                                enabled,
                              ),
                            )
                          }
                        />
                      </td>
                    ))
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {errors.map((error) => (
        <p key={error} role="alert" className="px-4 py-2.5 text-xs text-destructive">
          {error}
        </p>
      ))}
    </SettingsGroup>
  )
}
