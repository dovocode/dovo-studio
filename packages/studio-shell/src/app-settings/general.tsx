import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  turnAnnouncementsSchema,
  interfaceLanguages,
  decode,
  interfaceLanguageSchema,
} from '@dovo/protocol'
import { useEffect, useState } from 'react'
import { taskLauncherShortcuts } from '@dovo/protocol'
import {
  formatDateTime,
  updateAppPreferences,
  useAppPreferences,
  useStudioHost,
} from '@dovo/studio-core'
import { SettingRow, SettingsGroup, SettingsPage, Toggle } from './layout'
import { Button } from '@dovo/studio-ui'
import { SettingsSelect } from './settings-select'

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const mod = mac ? '⌘' : 'Ctrl'

export default function GeneralSettings() {
  const uiText = useInterfaceText()

  const host = useStudioHost()
  const { taskLauncher } = host
  const preferences = useAppPreferences()
  const [shortcutError, setShortcutError] = useState('')
  useEffect(() => {
    if (!taskLauncher) return
    let current = true
    void taskLauncher.configure(preferences.taskLauncherShortcut).then(
      (result) => {
        if (current) setShortcutError(result.error ?? '')
      },
      (cause: unknown) => {
        if (current) setShortcutError(String(cause))
      },
    )
    return () => {
      current = false
    }
  }, [taskLauncher, preferences.taskLauncherShortcut])
  return (
    <SettingsPage
      local
      title={uiText('General')}
      description="Navigation, date and time, and everyday app behavior on this device."
    >
      <SettingsGroup title={uiText('Language & accessibility')}>
        <SettingRow
          label={uiText('Interface language')}
          description="Language for navigation, settings labels, and common controls. Other copy falls back to English. Speech recognition keeps its own language."
        >
          <SettingsSelect
            label={uiText('Interface language')}
            value={preferences.interfaceLanguage}
            options={interfaceLanguages.map((item) => [item.id, item.name])}
            onChange={(value) =>
              updateAppPreferences({ interfaceLanguage: decode(interfaceLanguageSchema, value) })
            }
          />
        </SettingRow>
        <SettingRow
          label={uiText('Screen reader turn updates')}
          description={uiText(
            'Announce new work in the open thread. Messages and steps include conversation content.',
          )}
        >
          <SettingsSelect
            label={uiText('Screen reader turn updates')}
            value={preferences.turnAnnouncements}
            options={[
              ['off', uiText('Off')],
              ['status', uiText('Status')],
              ['messages', uiText('Status and messages')],
              ['steps', uiText('Status, messages and steps')],
            ]}
            onChange={(value) =>
              updateAppPreferences({ turnAnnouncements: decode(turnAnnouncementsSchema, value) })
            }
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Navigation & shortcuts')}>
        {taskLauncher && (
          <SettingRow
            label={uiText('System command palette')}
            description="Open Quick AI, apps, links and prompts. Set global shortcuts and manage clipboard history on this computer."
          >
            <Button
              variant="outline"
              onClick={() => host.navigate({ viewId: 'launcher-settings' })}
            >
              Configure palette
            </Button>
          </SettingRow>
        )}
        {taskLauncher && (
          <SettingRow
            label={uiText('Global new thread shortcut')}
            description={
              shortcutError ? (
                <span role="alert" className="text-destructive">
                  {shortcutError}
                </span>
              ) : (
                'Open the thread launcher from any app.'
              )
            }
          >
            <SettingsSelect
              label={uiText('Global new thread shortcut')}
              value={preferences.taskLauncherShortcut || 'disabled'}
              options={[
                ['CommandOrControl+Shift+Space', `${mod} + Shift + Space`],
                ['CommandOrControl+Alt+N', `${mod} + Alt + N`],
                ['disabled', 'Disabled'],
              ]}
              onChange={(value) => {
                const shortcut = taskLauncherShortcuts.find(
                  (entry) => entry === (value === 'disabled' ? '' : value),
                )
                if (shortcut !== undefined) updateAppPreferences({ taskLauncherShortcut: shortcut })
              }}
            />
          </SettingRow>
        )}
        <SettingRow label={uiText('Issues')} description="Show code-host issues in the sidebar.">
          <Toggle
            label="Show Issues"
            checked={preferences.showIssues}
            onChange={(showIssues) => updateAppPreferences({ showIssues })}
          />
        </SettingRow>
        <SettingRow label="Jira" description="Show Jira issues in a separate sidebar view.">
          <Toggle
            label="Show Jira"
            checked={preferences.showJira}
            onChange={(showJira) => updateAppPreferences({ showJira })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Experimental')}>
        <SettingRow
          label={uiText('Unified workspace')}
          description="Work with browser pages, threads and terminals in mixed tabs across paired computers. Experimental and off by default."
        >
          <Toggle
            label="Enable experimental unified workspace"
            checked={preferences.unifiedWorkspaceEnabled}
            onChange={(unifiedWorkspaceEnabled) =>
              updateAppPreferences({ unifiedWorkspaceEnabled })
            }
          />
        </SettingRow>
        <SettingRow
          label={uiText('Hide normal modes')}
          description="Hide Threads, Browser and Terminals from the sidebar while the unified workspace is on. Turning off the unified workspace shows them again."
        >
          <Toggle
            label="Hide normal modes while the unified workspace is on"
            checked={preferences.unifiedWorkspaceHideNormalModes}
            disabled={!preferences.unifiedWorkspaceEnabled}
            onChange={(unifiedWorkspaceHideNormalModes) =>
              updateAppPreferences({ unifiedWorkspaceHideNormalModes })
            }
          />
        </SettingRow>
        <SettingRow
          label={uiText('Browser workspace')}
          description="A shared browser with vertical tabs, profiles, bookmarks and page-to-thread actions. On by default; turn off to hide it while keeping thread previews available."
        >
          <Toggle
            label={uiText('Enable experimental Browser')}
            checked={preferences.browserWorkspaceEnabled}
            onChange={(browserWorkspaceEnabled) =>
              updateAppPreferences({ browserWorkspaceEnabled })
            }
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Date & time')}>
        <SettingRow
          label={uiText('Time format')}
          description={`Example: ${formatDateTime(new Date(2026, 8, 25, 21, 30))}`}
        >
          <SettingsSelect
            label={uiText('Time format')}
            value={preferences.timeFormat}
            options={[
              ['auto', 'Automatic'],
              ['12h', '12-hour'],
              ['24h', '24-hour'],
            ]}
            onChange={(timeFormat) => updateAppPreferences({ timeFormat })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Application')}>
        <SettingRow
          label={uiText('Background activity')}
          description="Balanced pauses refreshes in hidden windows. Reduced also refreshes less often in visible windows."
        >
          <SettingsSelect
            label={uiText('Background activity')}
            value={preferences.backgroundActivity}
            options={[
              ['balanced', 'Balanced'],
              ['reduced', 'Reduced'],
            ]}
            onChange={(backgroundActivity) => updateAppPreferences({ backgroundActivity })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Fold earlier worker updates')}
          description={uiText(
            'Show only the newest background update from a worker thread. Earlier ones stay behind one line you can open.',
          )}
        >
          <Toggle
            label={uiText('Fold earlier worker updates')}
            checked={preferences.foldSupersededBackgroundUpdates}
            onChange={(foldSupersededBackgroundUpdates) =>
              updateAppPreferences({ foldSupersededBackgroundUpdates })
            }
          />
        </SettingRow>
        {host.appInfo && (
          <SettingRow
            label={uiText('Keep running in system tray when closing window')}
            description={uiText(
              'Threads and Bot computers on this computer keep running. Choose Quit in the tray menu to exit.',
            )}
          >
            <Toggle
              label={uiText('Keep running in system tray when closing window')}
              checked={preferences.closeToTray}
              onChange={(closeToTray) => updateAppPreferences({ closeToTray })}
            />
          </SettingRow>
        )}
        {host.appInfo && (
          <SettingRow
            label={uiText('Quit shortcut')}
            description="In Hold mode, hold the quit shortcut for 600 ms to quit."
          >
            <SettingsSelect
              label={uiText('Quit shortcut')}
              value={preferences.quitShortcut}
              options={[
                ['immediate', 'Immediate'],
                ['hold', 'Hold'],
                ['disabled', 'Disabled'],
              ]}
              onChange={(quitShortcut) => updateAppPreferences({ quitShortcut })}
            />
          </SettingRow>
        )}
      </SettingsGroup>
    </SettingsPage>
  )
}
