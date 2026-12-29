import { updateAppPreferences, useAppPreferences } from '@dovo/studio-core'
import { SettingRow, SettingsGroup, Toggle } from '@dovo/studio-ui'
import { useSyncExternalStore } from 'react'

const shortcutKey = 'dovo.desktop.globalShortcuts'
const listen = (refresh: () => void) => {
  window.addEventListener('storage', refresh)
  return () => window.removeEventListener('storage', refresh)
}
export function useGlobalShortcuts() {
  return useSyncExternalStore(listen, () => {
    const saved = localStorage.getItem(shortcutKey)
    return saved === null ? window.dovo.platform === 'darwin' : saved === 'true'
  })
}

export function DesktopSettings() {
  const preferences = useAppPreferences()
  const globalShortcuts = useGlobalShortcuts()
  const modifier = window.dovo.platform === 'darwin' ? 'Cmd' : 'Ctrl'
  return (
    <SettingsGroup title="Desktop">
      <SettingRow
        label="Global Studio shortcuts"
        description={`Open Report a problem with ${modifier}+Shift+. and the Decision Deck with ${modifier}+Alt+A from any app.`}
      >
        <Toggle
          label="Global Studio shortcuts"
          checked={globalShortcuts}
          onChange={(enabled) => {
            localStorage.setItem(shortcutKey, String(enabled))
            window.dispatchEvent(
              new StorageEvent('storage', { key: shortcutKey, newValue: String(enabled) }),
            )
          }}
        />
      </SettingRow>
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
