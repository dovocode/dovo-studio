import { updateAppPreferences, useAppPreferences } from '@dovo/studio-core'
import { SettingRow, SettingsGroup, Toggle } from '@dovo/studio-ui'

export function DesktopSettings() {
  const preferences = useAppPreferences()
  return (
    <SettingsGroup title="Desktop">
      <SettingRow
        label="Skip routine finished turns"
        description="Keep enabled alerts for questions, approvals, mentions and failures."
      >
        <Toggle
          label="Skip routine finished turns"
          checked={preferences.notifySkipFinishedTurns}
          onChange={(notifySkipFinishedTurns) => updateAppPreferences({ notifySkipFinishedTurns })}
        />
      </SettingRow>
    </SettingsGroup>
  )
}
