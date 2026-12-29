import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeComputerName } from '@dovo/protocol'
import { useOptionalSettingsTarget, type WorkspaceContextValue } from '@dovo/studio-core'
import { ChoicePicker, SettingsPage } from '@dovo/studio-ui'
import { useSelectedWorkspaceExact } from '../workspace-selector'
import { AccessMatrix } from './access-matrix'
import { PairedClients } from './paired-clients'
import { SharedThreads } from './shared-threads'

const selectRuntimes = (store: WorkspaceContextValue) => store.runtimes

/** Settings → Sharing & access. Follows the computer chosen for the other settings pages. */
export default function SharingAccessView() {
  const uiText = useInterfaceText()
  const runtimes = useSelectedWorkspaceExact(selectRuntimes)
  const settingsTarget = useOptionalSettingsTarget()
  const chosen = settingsTarget?.target.environmentId ?? ''
  const shown = runtimes.some((entry) => entry.profile.id === chosen)
    ? runtimes.filter((entry) => entry.profile.id === chosen)
    : runtimes
  return (
    <SettingsPage
      title={uiText('Sharing & access')}
      description={uiText(
        'See who can reach your computers and threads, and stop access in one place.',
      )}
      toolbar={
        runtimes.length > 1 &&
        settingsTarget && (
          <div className="studio-settings-target">
            <div className="studio-settings-target-inner flex flex-wrap items-center justify-between gap-3 text-control">
              <span>
                {shown.length === 1
                  ? uiText('Computer: {value0}', { value0: runtimeComputerName(shown[0]!) })
                  : uiText('{value0} computers', { value0: shown.length })}
              </span>
              <ChoicePicker
                aria-label={uiText('Computer')}
                className="w-48 min-w-0 max-w-full shrink-0"
                value={shown.length === 1 ? chosen : 'all'}
                onValueChange={(value) =>
                  void settingsTarget.setTarget({
                    environmentId: value === 'all' ? '' : value,
                    projectId: '',
                  })
                }
              >
                <option value="all">{uiText('All computers')}</option>
                {runtimes.map((entry) => (
                  <option key={entry.profile.id} value={entry.profile.id}>
                    {runtimeComputerName(entry)}
                    {entry.connected ? '' : uiText(' · Offline')}
                  </option>
                ))}
              </ChoicePicker>
            </div>
          </div>
        )
      }
      wide
    >
      <AccessMatrix shown={shown.map((entry) => entry.profile.id)} />
      <PairedClients runtimes={shown} />
      <SharedThreads runtimes={shown} />
    </SettingsPage>
  )
}
