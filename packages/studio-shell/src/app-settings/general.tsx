import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  turnAnnouncementsSchema,
  interfaceLanguages,
  decode,
  interfaceLanguageSchema,
} from '@dovo/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import { taskLauncherShortcuts } from '@dovo/protocol'
import {
  exportAppPreferencesJson,
  formatDateTime,
  importAppPreferencesJson,
  modifiedPreferenceKeys,
  resetPreferenceSection,
  updateAppPreferences,
  useAppPreferences,
  useStudioHost,
  type AppPreferences,
} from '@dovo/studio-core'
import { SettingRow, SettingsGroup, SettingsPage, Toggle } from './layout'
import { Badge, Button } from '@dovo/studio-ui'
import { SettingsSelect } from './settings-select'

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const mod = mac ? '⌘' : 'Ctrl'

export default function GeneralSettings() {
  const uiText = useInterfaceText()

  const host = useStudioHost()
  const { taskLauncher } = host
  const preferences = useAppPreferences()
  const [shortcutError, setShortcutError] = useState('')
  const [settingsNotice, setSettingsNotice] = useState('')
  const [undoSnapshot, setUndoSnapshot] = useState<Partial<AppPreferences> | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const modifiedKeys = useMemo(() => modifiedPreferenceKeys(preferences), [preferences])
  const generalResetKeys: readonly (keyof AppPreferences)[] = [
    'interfaceLanguage',
    'turnAnnouncements',
    'unifiedWorkspaceEnabled',
    'browserWorkspaceEnabled',
    'showIssues',
    'showJira',
    'timeFormat',
    'backgroundActivity',
    'foldSupersededBackgroundUpdates',
    'closeToTray',
    'quitShortcut',
  ]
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
        <SettingRow
          label={uiText('Workspace layout')}
          description="Choose one Workspace for threads, browser tabs, and terminals, or separate Threads, Browser, and Terminals sections in the sidebar. Switching back keeps every open item and draft."
        >
          <SettingsSelect
            label={uiText('Workspace layout')}
            value={preferences.unifiedWorkspaceEnabled ? 'unified' : 'separate'}
            options={[
              ['separate', uiText('Separate sections')],
              ['unified', uiText('Unified workspace')],
            ]}
            onChange={(value) => {
              const unified = value === 'unified'
              updateAppPreferences({
                unifiedWorkspaceEnabled: unified,
                unifiedWorkspaceHideNormalModes: unified,
              })
            }}
          />
        </SettingRow>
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
        <SettingRow
          label={uiText('Browser workspace')}
          description={
            preferences.unifiedWorkspaceEnabled
              ? 'Unified workspace includes browser tabs. Switch to Separate sections to show or hide the standalone Browser section.'
              : 'Show Browser in the sidebar for vertical tabs, profiles, bookmarks, and page-to-thread actions. Turn off to hide it while keeping thread previews available.'
          }
        >
          <Toggle
            label={uiText('Show Browser')}
            checked={preferences.browserWorkspaceEnabled}
            disabled={preferences.unifiedWorkspaceEnabled}
            onChange={(browserWorkspaceEnabled) =>
              updateAppPreferences({ browserWorkspaceEnabled })
            }
          />
        </SettingRow>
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
      <SettingsGroup
        title="Settings backup & reset"
        description="Export or import local device preferences as JSON, or reset this section to defaults."
      >
        <SettingRow
          label="Export & import settings"
          description={
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span>Local preferences only (never includes pairing tokens or secrets).</span>
              {modifiedKeys.length > 0 && (
                <Badge variant="secondary" className="text-micro">
                  {modifiedKeys.length} modified from default
                </Badge>
              )}
            </span>
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const json = exportAppPreferencesJson(preferences)
                const url = URL.createObjectURL(
                  new Blob([json + '\n'], { type: 'application/json' }),
                )
                const link = document.createElement('a')
                link.href = url
                link.download = `dovo-studio-settings-${new Date().toISOString().slice(0, 10)}.json`
                link.click()
                setTimeout(() => URL.revokeObjectURL(url), 1000)
                setSettingsNotice('Settings exported as JSON.')
              }}
            >
              Export JSON
            </Button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (!file) return
                void file.text().then((raw) => {
                  const result = importAppPreferencesJson(raw)
                  if (!result.ok) {
                    setSettingsNotice(result.error ?? 'Could not import settings file.')
                  } else {
                    setSettingsNotice(
                      `Imported ${result.appliedKeys.length} setting${result.appliedKeys.length === 1 ? '' : 's'}${result.ignoredKeys.length ? ` (${result.ignoredKeys.length} ignored)` : ''}.`,
                    )
                  }
                })
              }}
            />
            <Button variant="outline" size="sm" onClick={() => importInputRef.current?.click()}>
              Import JSON
            </Button>
          </div>
        </SettingRow>
        <SettingRow
          label="Reset General settings"
          description="Restore General preferences on this device back to factory defaults."
        >
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const previous = resetPreferenceSection(generalResetKeys)
                setUndoSnapshot(previous)
                setSettingsNotice('General settings restored to defaults.')
              }}
            >
              Reset section
            </Button>
            {undoSnapshot && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  updateAppPreferences(undoSnapshot)
                  setUndoSnapshot(null)
                  setSettingsNotice('Previous General settings restored.')
                }}
              >
                Undo reset
              </Button>
            )}
          </div>
        </SettingRow>
        {settingsNotice && (
          <p role="status" className="text-xs text-muted-foreground">
            {settingsNotice}
          </p>
        )}
      </SettingsGroup>
    </SettingsPage>
  )
}
