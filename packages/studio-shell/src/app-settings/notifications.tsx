import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  resetPreferenceSection,
  updateAppPreferences,
  useAppPreferences,
  type AppPreferences,
} from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { SettingRow, SettingsGroup, SettingsPage, Toggle } from './layout'
import { SettingsSelect } from './settings-select'
import { useSelectedWorkspace } from '../workspace-selector'

const notificationResetKeys: readonly (keyof AppPreferences)[] = [
  'inAppNotifications',
  'notifyInput',
  'notifyDone',
  'notifyAutomations',
  'notifySkipFinishedTurns',
  'inputPreview',
  'notifySound',
  'notificationQuietHours',
  'mutedProjectIds',
]

const hourOptions: Array<[string, string]> = Array.from({ length: 24 }, (_, h) => [
  String(h),
  `${String(h).padStart(2, '0')}:00`,
])

const EMPTY_REPOSITORIES: readonly { readonly id: string; readonly name: string }[] = []

function NotificationSettingsRows() {
  const uiText = useInterfaceText()
  // The desktop app adds its own switch for this preference below these rows.
  const desktopApp = 'dovo' in window

  const preferences = useAppPreferences()
  const repositories = useSelectedWorkspace(
    (store) => store.workspace?.repositories ?? EMPTY_REPOSITORIES,
    (a, b) => a === b,
  )
  const [notice, setNotice] = useApplicationState('')
  const [requesting, setRequesting] = useState(false)
  const [undoSnapshot, setUndoSnapshot] = useState<Partial<AppPreferences> | null>(null)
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
      <SettingsGroup
        title="Quiet hours & muted projects"
        description="Pause system notifications and sounds during scheduled quiet hours or for noisy repositories."
      >
        <SettingRow
          label="Enable quiet hours"
          description="Suppress background OS notifications and alert sounds during this daily window."
        >
          <Toggle
            label="Enable notification quiet hours"
            checked={preferences.notificationQuietHours.enabled}
            onChange={(enabled) =>
              updateAppPreferences({
                notificationQuietHours: { ...preferences.notificationQuietHours, enabled },
              })
            }
          />
        </SettingRow>
        {preferences.notificationQuietHours.enabled && (
          <SettingRow
            label="Quiet hours window"
            description="Overnight windows (such as 22:00 to 08:00) are supported."
          >
            <div className="flex items-center gap-2">
              <SettingsSelect
                label="Quiet hours start"
                value={String(preferences.notificationQuietHours.startHour)}
                options={hourOptions}
                onChange={(val) =>
                  updateAppPreferences({
                    notificationQuietHours: {
                      ...preferences.notificationQuietHours,
                      startHour: Number.parseInt(val, 10),
                    },
                  })
                }
              />
              <span className="text-xs text-muted-foreground">to</span>
              <SettingsSelect
                label="Quiet hours end"
                value={String(preferences.notificationQuietHours.endHour)}
                options={hourOptions}
                onChange={(val) =>
                  updateAppPreferences({
                    notificationQuietHours: {
                      ...preferences.notificationQuietHours,
                      endHour: Number.parseInt(val, 10),
                    },
                  })
                }
              />
            </div>
          </SettingRow>
        )}
        <SettingRow
          label="Muted projects"
          description="Toggle repositories to silence background notifications from their threads."
        >
          {repositories.length === 0 ? (
            <span className="text-xs text-muted-foreground">No connected projects yet.</span>
          ) : (
            <div className="flex flex-wrap justify-end gap-1.5">
              {repositories.map((repo) => {
                const muted = preferences.mutedProjectIds.includes(repo.id)
                return (
                  <button
                    key={repo.id}
                    type="button"
                    aria-pressed={muted}
                    className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                      muted
                        ? 'border-destructive/50 bg-destructive/10 text-destructive'
                        : 'border-border-hairline bg-surface-l2 text-ink-secondary hover:text-ink-primary'
                    }`}
                    onClick={() => {
                      const next = muted
                        ? preferences.mutedProjectIds.filter((id) => id !== repo.id)
                        : [...preferences.mutedProjectIds, repo.id]
                      updateAppPreferences({ mutedProjectIds: next })
                    }}
                  >
                    {muted ? `Muted: ${repo.name}` : repo.name}
                  </button>
                )
              })}
            </div>
          )}
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Reset')}>
        <SettingRow
          label={uiText('Reset Notification settings')}
          description="Restore notification toggles, quiet hours, and muted projects to defaults on this device."
        >
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setUndoSnapshot(resetPreferenceSection(notificationResetKeys))}
            >
              {uiText('Reset section')}
            </Button>
            {undoSnapshot && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  updateAppPreferences(undoSnapshot)
                  setUndoSnapshot(null)
                }}
              >
                {uiText('Undo')}
              </Button>
            )}
          </div>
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
