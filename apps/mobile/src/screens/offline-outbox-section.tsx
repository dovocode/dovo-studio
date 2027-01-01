import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeComputerName } from '@dovo/protocol'
import { View } from 'react-native'
import { useRuntime } from '../runtime/connection/provider'
import {
  confirmDiscardAllSavedActions,
  confirmDiscardSavedAction,
  retryAllSavedActions,
  retrySavedAction,
} from '../runtime/connection/saved-action-prompts'
import { SavedUploads } from '../runtime/connection/connection-status'
import { useAction } from '../ui/controls/use-action'
import { Text } from '../ui/content/text'
import { SettingsAction as Action } from './settings-controls'
import { SettingsGroup, settingsInset } from './settings-group'
import { useSettingsTheme as useTheme } from './settings-theme'

/** Inspect, retry, or discard queued offline mutations across all paired computers (#74). */
export function OfflineOutboxSection() {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { act, busy, error } = useAction()
  const { overviews, attachmentUploads, mutationStatus, retryMutations, discardMutations } =
    useRuntime()

  if (!mutationStatus || !overviews?.length) return null

  const entries = overviews
    .map((entry) => ({
      entry,
      name: runtimeComputerName(entry),
      status: mutationStatus(entry.profile),
    }))
    .filter(
      ({ status }) => status.pending > 0 || !!status.error || (status.actions?.length ?? 0) > 0,
    )

  if (!entries.length) return null

  return (
    <SettingsGroup title={uiText('Pending')}>
      <View style={{ paddingHorizontal: settingsInset, paddingVertical: 12, gap: 12 }}>
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        {entries.map(({ entry, name, status }) => {
          const actions = status.actions ?? []
          const uploads = attachmentUploads(entry.profile)
          return (
            <View
              key={entry.profile.id}
              style={{
                gap: 8,
                padding: 12,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.background,
              }}
            >
              <View style={[styles.row, { justifyContent: 'space-between', gap: 8 }]}>
                <Text style={[styles.text, { fontWeight: '600', flex: 1 }]} numberOfLines={1}>
                  {name}
                  {!entry.connected ? ` · ${uiText('Offline')}` : ''}
                </Text>
                <Text style={[styles.muted, { fontVariant: ['tabular-nums'] }]}>
                  {String(status.pending)}
                </Text>
              </View>
              {!!status.error && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {status.error}
                </Text>
              )}
              {actions.map((item) => (
                <View
                  key={item.id}
                  style={{
                    gap: 4,
                    paddingTop: 8,
                    borderTopWidth: 0.5,
                    borderTopColor: colors.border,
                  }}
                >
                  <Text style={styles.text} numberOfLines={2}>
                    {item.label}
                  </Text>
                  {!!item.preview && (
                    <Text style={styles.muted} numberOfLines={2}>
                      {item.preview}
                    </Text>
                  )}
                  <View style={[styles.row, { gap: 10 }]}>
                    <Action
                      secondary
                      label={uiText('Retry')}
                      disabled={!entry.connected}
                      onPress={() =>
                        retrySavedAction(uiText, {
                          reviewRequired: item.reviewRequired,
                          retry: () => retryMutations(entry.profile, item.reviewRequired, item.id),
                        })
                      }
                    />
                    <Action
                      secondary
                      destructive
                      label={uiText('Discard')}
                      onPress={() =>
                        confirmDiscardSavedAction(uiText, () =>
                          discardMutations(entry.profile, item.id),
                        )
                      }
                    />
                  </View>
                </View>
              ))}
              <SavedUploads entry={entry} act={act} busy={busy} uploads={uploads} />
              {actions.length > 0 && (
                <View style={[styles.row, { gap: 10, paddingTop: 4 }]}>
                  <Action
                    label={uiText('Retry')}
                    disabled={!entry.connected}
                    onPress={() =>
                      retryAllSavedActions(uiText, {
                        computerName: name,
                        reviewRequired: status.reviewRequired,
                        retry: () => retryMutations(entry.profile, !!status.reviewRequired),
                      })
                    }
                  />
                  <Action
                    secondary
                    destructive
                    label={uiText('Clear')}
                    onPress={() =>
                      confirmDiscardAllSavedActions(uiText, () => discardMutations(entry.profile))
                    }
                  />
                </View>
              )}
            </View>
          )
        })}
      </View>
    </SettingsGroup>
  )
}
