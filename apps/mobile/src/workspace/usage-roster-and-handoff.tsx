import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { View } from 'react-native'
import type { ThreadExecutionOwner, UsageRosterEntry } from '@dovo/protocol'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'

export function MobileUsageRoster({
  entries,
  onActivateAccount,
}: {
  entries: readonly UsageRosterEntry[]
  onActivateAccount?: (accountId: string) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ fontWeight: '600', fontSize: 15 }}>
        {`${uiText('Usage Roster')} (${entries.length})`}
      </Text>
      {entries.map((entry) => (
        <View
          key={entry.accountId}
          style={[styles.card, entry.isActiveAccount && { backgroundColor: colors.selection }]}
        >
          <Text style={{ fontWeight: '600' }}>{`${entry.provider} · ${entry.label}`}</Text>
          <Text style={styles.muted}>
            {entry.usedPercent !== undefined ? `${Math.round(entry.usedPercent)}%` : '-'}
            {entry.resetsAt ? ` · ${entry.resetsAt}` : ''}
          </Text>
          {!entry.isActiveAccount && !!onActivateAccount && (
            <Action
              secondary
              label={uiText('Use for next turn')}
              onPress={() => onActivateAccount(entry.accountId)}
            />
          )}
        </View>
      ))}
    </View>
  )
}

export function MobileTerminalHandoffBanner({
  owner,
  computerName,
  onOpenTerminal,
  onReturnToChat,
}: {
  owner: ThreadExecutionOwner
  computerName: string
  onOpenTerminal: (terminalId: string) => void
  onReturnToChat: () => void
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  if (owner.kind !== 'interactive-pty') return null
  return (
    <View style={[styles.card, { margin: 12 }]}>
      <Text style={{ fontWeight: '600' }}>
        {uiText('Active in interactive terminal on {value0}', { value0: computerName })}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
        <Action
          secondary
          label={uiText('Open terminal')}
          onPress={() => onOpenTerminal(owner.terminalId)}
        />
        <Action label={uiText('Return to chat')} onPress={onReturnToChat} />
      </View>
    </View>
  )
}
