import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Alert, View } from 'react-native'
import { Action } from '../../ui/controls/action'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import type { MenuAction } from '../../ui/controls/action-menu'
import type { useDraftSync } from '../draft/use-draft-sync'

type Sync = ReturnType<typeof useDraftSync>

export function draftSyncMenuActions(
  sync: Sync,
  uiText: ReturnType<typeof useInterfaceText>,
): MenuAction[] {
  if (!sync?.supported) return []
  const label = sync.enabled ? uiText('Stop draft sync') : uiText('Sync draft text')
  return [
    {
      title: label,
      label,
      icon: 'refresh',
      disabled: !sync.enabled && !sync.canStart,
      onPress: () => {
        if (sync.enabled) return sync.stop()
        Alert.alert(
          uiText('Sync draft text?'),
          uiText(
            'Share unsent text with this computer and its paired devices until you send, stop sync or leave the thread.',
          ),
          [
            { text: uiText('Cancel'), style: 'cancel' },
            { text: uiText('Sync draft text'), onPress: sync.start },
          ],
        )
      },
    },
  ]
}

export function DraftSyncNotice({ sync }: { sync: Sync }) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const [expanded, setExpanded] = useState(false)
  if (!sync.enabled) return null
  const computerText = sync.computerText || uiText('Empty draft')
  const showFullAction = (sync.computerText?.length ?? 0) > 140
  return (
    <View style={{ gap: 6 }}>
      {sync.status === 'conflict' ? (
        <>
          <Text accessibilityRole="alert">
            {uiText('Both drafts changed. Choose which text to keep.')}
          </Text>
          <Text style={styles.muted}>{uiText('Computer draft')}</Text>
          <Text selectable numberOfLines={expanded ? undefined : 3}>
            {computerText}
          </Text>
          {showFullAction && (
            <Action
              compact
              secondary
              label={expanded ? uiText('Show less') : uiText('Show full draft')}
              onPress={() => setExpanded((value) => !value)}
            />
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Action
              compact
              secondary
              disabled={!sync.canResolve}
              label={uiText('Keep phone text')}
              onPress={() => sync.resolve(false)}
            />
            <Action
              compact
              secondary
              disabled={!sync.canResolve}
              label={uiText('Use computer text')}
              onPress={() => sync.resolve(true)}
            />
          </View>
        </>
      ) : (
        <Text style={styles.muted}>
          {!sync.connected
            ? uiText('Offline. Draft sync will resume on reconnect.')
            : sync.status === 'error'
              ? uiText('Draft sync failed. Your text is still on this device.')
              : sync.status === 'syncing'
                ? uiText('Syncing draft text…')
                : uiText('Draft sync is on')}
        </Text>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {sync.status === 'error' && (
          <Action
            compact
            secondary
            label={uiText('Retry')}
            disabled={!sync.canResolve}
            onPress={sync.retry}
          />
        )}
        <Text style={styles.muted}>
          {uiText(
            'Stopping keeps future edits on this phone. The computer keeps its last synced copy.',
          )}
        </Text>
        <Action compact secondary label={uiText('Stop draft sync')} onPress={sync.stop} />
      </View>
    </View>
  )
}
