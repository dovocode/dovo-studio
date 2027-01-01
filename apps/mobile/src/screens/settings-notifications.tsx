import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Linking, View } from 'react-native'
import { responses, diagnosticMessage } from '@dovo/protocol'
import { SettingsAction as Action, SettingsChoice as Choice } from './settings-controls'
import { useAction } from '../ui/controls/use-action'
import { useApplicationState } from '../runtime/state/application-state'
import { SettingsScrollView } from './settings-search'
import { runtimeComputerName } from '@dovo/protocol'
import { useRuntime } from '../runtime/connection/provider'
import { usePushNotifications } from '../notifications/provider'
import { useLiveActivities } from '../live-activities/provider'
import { ScreenHeader } from '../ui/layout/screen-header'
import { Text } from '../ui/content/text'
import { SettingsPage, useSettingsTheme } from './settings-theme'
import { SettingsGroup, SettingsNote, SettingsRow, SettingsSwitchRow } from './settings-group'
import {
  useMobilePreferences,
  updateMobilePreferences,
} from '../runtime/preferences/app-preferences'

export default function NotificationsSettingsScreen() {
  const uiText = useInterfaceText()

  const { styles } = useSettingsTheme()
  const { inAppNotifications, pushNotifyMode, notificationQuietHours, mutedProjectIds } =
    useMobilePreferences()
  const notifications = usePushNotifications()
  const activity = useLiveActivities()
  const { overviews, readRuntime } = useRuntime()
  const uniqueProjects = [
    ...new Map(
      overviews.flatMap((entry) =>
        (entry.snapshot?.workspace.repositories ?? []).map((repo) => [repo.id, repo] as const),
      ),
    ).values(),
  ]
  const hourChoices = Array.from({ length: 24 }, (_, hour) => ({
    id: String(hour),
    name: `${String(hour).padStart(2, '0')}:00`,
  }))
  const anyPushFilterUnsupported = overviews.some(
    (entry) => entry.connected && entry.snapshot?.pushFilterSupported !== true,
  )
  const { busy, error, act } = useAction()
  const [message, setMessage] = useApplicationState('')
  return (
    <SettingsPage>
      <ScreenHeader title={uiText('Notifications')} scrollUnder />
      <SettingsScrollView contentContainerStyle={styles.content}>
        <Text style={styles.muted}>
          <InterfaceText>
            {'This device only · choose which paired computers can send alerts to this phone'}
          </InterfaceText>
        </Text>
        <SettingsGroup
          title={uiText('Inside Dovo')}
          footer={uiText(
            'Show requests from other threads while Dovo is open. No system permission is needed.',
          )}
        >
          <SettingsSwitchRow
            first
            label={uiText('In-app notifications')}
            value={inAppNotifications}
            onValueChange={(value) => updateMobilePreferences({ inAppNotifications: value })}
          />
        </SettingsGroup>
        <SettingsGroup title={uiText('Pause')}>
          <SettingsSwitchRow
            first
            label={uiText('Pause')}
            value={notificationQuietHours.enabled}
            onValueChange={(enabled) =>
              updateMobilePreferences({
                notificationQuietHours: { ...notificationQuietHours, enabled },
              })
            }
          />
          {notificationQuietHours.enabled && (
            <>
              <Choice
                label={uiText('Start')}
                value={String(notificationQuietHours.startHour)}
                items={hourChoices}
                onChange={(value) => {
                  const startHour = Number(value)
                  if (Number.isInteger(startHour) && startHour >= 0 && startHour <= 23) {
                    updateMobilePreferences({
                      notificationQuietHours: { ...notificationQuietHours, startHour },
                    })
                  }
                }}
              />
              <Choice
                label={uiText('Stop')}
                value={String(notificationQuietHours.endHour)}
                items={hourChoices}
                onChange={(value) => {
                  const endHour = Number(value)
                  if (Number.isInteger(endHour) && endHour >= 0 && endHour <= 23) {
                    updateMobilePreferences({
                      notificationQuietHours: { ...notificationQuietHours, endHour },
                    })
                  }
                }}
              />
            </>
          )}
        </SettingsGroup>
        {uniqueProjects.length > 0 && (
          <SettingsGroup title={uiText('Mute')}>
            {uniqueProjects.map((repo, index) => {
              const muted = mutedProjectIds.includes(repo.id)
              return (
                <SettingsSwitchRow
                  key={repo.id}
                  first={index === 0}
                  label={repo.name}
                  value={muted}
                  onValueChange={(nextMuted) =>
                    updateMobilePreferences({
                      mutedProjectIds: nextMuted
                        ? [...new Set([...mutedProjectIds, repo.id])]
                        : mutedProjectIds.filter((id) => id !== repo.id),
                    })
                  }
                />
              )
            })}
          </SettingsGroup>
        )}
        <SettingsGroup
          title={uiText('Push notifications')}
          footer={uiText(
            'Get task completion, failures and input requests when Dovo is in the background. Sign in on this phone for managed delivery, or use a standalone relay. Choose which paired computers can notify you.',
          )}
        >
          <SettingsSwitchRow
            first
            label={uiText('Task notifications')}
            disabled={!notifications.supported || notifications.busy}
            value={notifications.enabled}
            onValueChange={notifications.setEnabled}
          />
          <SettingsSwitchRow
            label={uiText('Only when a thread needs you')}
            disabled={!notifications.supported || notifications.busy || !notifications.enabled}
            value={pushNotifyMode === 'needs-you'}
            onValueChange={(onlyNeedsYou) =>
              updateMobilePreferences({ pushNotifyMode: onlyNeedsYou ? 'needs-you' : 'all' })
            }
          />
          {anyPushFilterUnsupported && pushNotifyMode === 'needs-you' && (
            <SettingsNote>
              {uiText(
                'Computers on an older runtime still send finished-turn notifications until updated.',
              )}
            </SettingsNote>
          )}
          {overviews.map((entry) => (
            <View key={entry.profile.id}>
              <SettingsSwitchRow
                label={runtimeComputerName(entry)}
                disabled={!notifications.supported || notifications.busy || !notifications.enabled}
                value={notifications.serverEnabled(entry.profile.id)}
                onValueChange={(value) => notifications.setServerEnabled(entry.profile.id, value)}
              />
              <Text style={styles.muted}>
                {!notifications.enabled || !notifications.serverEnabled(entry.profile.id)
                  ? uiText('Disabled')
                  : !entry.connected
                    ? uiText('Computer offline')
                    : notifications.permission === 'denied'
                      ? uiText('Blocked by system settings')
                      : (notifications.registrations[entry.profile.id]?.error ??
                        (notifications.registrations[entry.profile.id]?.registered
                          ? uiText('Registered · delivery can be tested')
                          : uiText('Registering…')))}
              </Text>
              <Action
                secondary
                label={uiText('Test notification from {value0}', {
                  value0: runtimeComputerName(entry),
                })}
                disabled={
                  busy ||
                  !entry.connected ||
                  !notifications.enabled ||
                  !notifications.serverEnabled(entry.profile.id) ||
                  !notifications.registrations[entry.profile.id]?.registered ||
                  notifications.permission !== 'granted'
                }
                onPress={() =>
                  act(async () => {
                    setMessage('')
                    await readRuntime(entry.profile, '/api/notifications/test', {}, responses.ok)
                    setMessage(
                      'Test accepted by the notification service. Confirm it appears on this device. If it does not, check Focus and system notification settings.',
                    )
                  })
                }
              />
            </View>
          ))}
        </SettingsGroup>
        <SettingsGroup
          footer={uiText('System permission: {value0}', { value0: notifications.permission })}
        >
          <SettingsRow
            title={uiText('Open system notification settings')}
            icon="external"
            onPress={() => act(() => Linking.openSettings())}
          />
        </SettingsGroup>
        {!!message && (
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {message}
          </Text>
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {diagnosticMessage(error)}
          </Text>
        )}
        {!notifications.supported && (
          <Text style={styles.muted}>
            <InterfaceText>{'Push notifications require a new native app build.'}</InterfaceText>
          </Text>
        )}
        {!!notifications.error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {notifications.error}
          </Text>
        )}
        <SettingsGroup
          title={uiText('Live Activities')}
          footer={uiText(
            'Shows task progress on your Lock Screen and Dynamic Island. Activities start when you open Dovo and keep updating in the background through Connect or your computer’s notification relay.',
          )}
        >
          <SettingsSwitchRow
            first
            label={uiText('Show task Live Activities')}
            disabled={!activity.supported}
            value={activity.enabled && activity.supported}
            onValueChange={activity.setEnabled}
          />
        </SettingsGroup>
        {!activity.supported && (
          <Text style={styles.muted}>
            <InterfaceText>
              {
                'Live Activities require the new native iOS build, not Expo Go or a JavaScript reload.'
              }
            </InterfaceText>
          </Text>
        )}
        {!!activity.error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {activity.error}
          </Text>
        )}
      </SettingsScrollView>
    </SettingsPage>
  )
}
