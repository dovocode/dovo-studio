import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { useApplicationState } from '@dovo/studio-core/state'
import { updateAppPreferences, useAppPreferences } from '@dovo/studio-core'
import { SettingRow, SettingsGroup, SettingsPage, Toggle } from './layout'

function NotificationSettingsRows() {
  const uiText = useInterfaceText()
  // The desktop app adds its own switch for this preference below these rows.
  const desktopApp = 'dovo' in window

  const preferences = useAppPreferences()
  const [notice, setNotice] = useApplicationState('')
  const [requesting, setRequesting] = useState(false)
  // Turning on a notification asks the OS for permission once.
  const notify = async (
    key: 'notifyInput' | 'notifyDone' | 'notifyAutomations',
    enabled: boolean,
  ) => {
    setNotice('')
    if (enabled) {
      if (typeof Notification === 'undefined') {
        setNotice('Notifications are unavailable on this device.')
        return
      }
      if (Notification.permission !== 'granted') {
        setRequesting(true)
        try {
          const permission = await Notification.requestPermission()
          if (permission !== 'granted') {
            setNotice(
              'Notifications are blocked. Allow Dovo Studio in your system notification settings.',
            )
            return
          }
        } catch {
          setNotice('Could not request notification permission. Try again in your system settings.')
          return
        } finally {
          setRequesting(false)
        }
      }
    }
    updateAppPreferences({ [key]: enabled })
  }
  return (
    <>
      <SettingsGroup title={uiText('Inside Dovo')}>
        <SettingRow
          label={uiText('In-app notifications')}
          description="Show an alert when another thread finishes, fails or needs input while Dovo has focus."
        >
          <Toggle
            label={uiText('In-app notifications')}
            checked={preferences.inAppNotifications}
            onChange={(inAppNotifications) => updateAppPreferences({ inAppNotifications })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup
        title={uiText('System notifications')}
        description="Alerts while Dovo is in the background. Enabling an alert requests permission from your device."
      >
        <SettingRow
          label={uiText('When a thread needs your input')}
          description="A question or approval is waiting while Dovo is in the background."
        >
          <Toggle
            label="Notify when a thread needs your input"
            disabled={requesting}
            checked={preferences.notifyInput}
            onChange={(enabled) => void notify('notifyInput', enabled)}
          />
        </SettingRow>
        <SettingRow
          label={uiText('When a thread finishes')}
          description="Includes threads that stop with an error."
        >
          <Toggle
            label="Notify when a thread finishes"
            disabled={requesting}
            checked={preferences.notifyDone}
            onChange={(enabled) => void notify('notifyDone', enabled)}
          />
        </SettingRow>
        <SettingRow
          label={uiText('When an automation finishes')}
          description="Also when a run fails or reaches a review step. Cancelled runs stay quiet."
        >
          <Toggle
            label="Notify when an automation finishes"
            disabled={requesting}
            checked={preferences.notifyAutomations}
            onChange={(enabled) => void notify('notifyAutomations', enabled)}
          />
        </SettingRow>
        {!desktopApp && (
          <SettingRow
            label={uiText('Only notify when input is needed or a turn fails')}
            description={uiText(
              'Skips finished turns and passed checks. Questions, approvals and failures still follow the switches above.',
            )}
          >
            <Toggle
              label={uiText('Only notify when input is needed or a turn fails')}
              checked={preferences.notifySkipFinishedTurns}
              onChange={(notifySkipFinishedTurns) =>
                updateAppPreferences({ notifySkipFinishedTurns })
              }
            />
          </SettingRow>
        )}
      </SettingsGroup>
      {requesting && (
        <p role="status" className="text-xs text-muted-foreground">
          Waiting for notification permission…
        </p>
      )}
      {notice && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"
        >
          {notice}
        </p>
      )}
      <SettingsGroup title={uiText('Preview & sound')}>
        <SettingRow
          label={uiText('Quick input preview')}
          description="On desktop, show questions and approvals over other apps while Dovo is inactive. Includes connected computers. Input requests also open while using Browser, regardless of this setting."
        >
          <Toggle
            label="Show quick input preview"
            checked={preferences.inputPreview}
            onChange={(inputPreview) => updateAppPreferences({ inputPreview })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Play a sound')}
          description="Play a sound when Dovo sends a notification."
        >
          <Toggle
            label="Play a sound with notifications"
            checked={preferences.notifySound}
            onChange={(notifySound) => updateAppPreferences({ notifySound })}
          />
        </SettingRow>
      </SettingsGroup>
    </>
  )
}

export default function NotificationSettings() {
  const uiText = useInterfaceText()

  return (
    <SettingsPage
      local
      title={uiText('Notifications')}
      description="Choose which thread events need your attention."
    >
      <NotificationSettingsRows />
    </SettingsPage>
  )
}
