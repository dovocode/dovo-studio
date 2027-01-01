import { InterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeIconName } from './runtime-icon-name'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeComputerName } from '@dovo/protocol'
import { useApplicationState } from '../state/application-state'
import type { ReactNode } from 'react'
import type { RuntimeProfile } from '@dovo/protocol'
import { View } from 'react-native'
import { RuntimeScope, useRuntime } from './provider'
import { connectionStatusText } from './runtime-support'
import { Sheet } from '../../ui/layout/sheet'
import { Action } from '../../ui/controls/action'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'

/** Explicit execution targeting belongs to creation, not collection navigation. */
export function CreationTarget({
  title,
  onClose,
  children,
  alwaysChoose = false,
  initialRuntimeId,
}: {
  title: string
  alwaysChoose?: boolean
  initialRuntimeId?: string
  onClose: () => void
  children: (runtimeId: string) => ReactNode
}) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()

  const { overviews } = useRuntime()
  const available = overviews.filter((entry) => entry.connected && entry.snapshot)
  const [target, setTarget] = useApplicationState<RuntimeProfile | null>(() =>
    initialRuntimeId
      ? (available.find((entry) => entry.profile.id === initialRuntimeId)?.profile ?? null)
      : !alwaysChoose && available.length === 1
        ? available[0].profile
        : null,
  )
  const current = overviews.find((entry) => entry.profile.id === target?.id)?.profile
  if (
    target &&
    (!current ||
      current.connection.address !== target.connection.address ||
      current.connection.token !== target.connection.token)
  )
    return (
      <Sheet title={title} onClose={onClose}>
        <Text style={styles.muted}>
          <InterfaceText>
            {'This computer connection changed. Choose where to create this work again.'}
          </InterfaceText>
        </Text>
        <Action label={uiText('Choose another computer')} onPress={() => setTarget(null)} />
      </Sheet>
    )
  return target ? (
    <RuntimeScope runtimeId={target.id}>{children(target.id)}</RuntimeScope>
  ) : (
    <Sheet title={title} onClose={onClose}>
      <Text style={styles.muted}>
        <InterfaceText>{'Choose where this work should run.'}</InterfaceText>
      </Text>
      {overviews.map((entry) => (
        <View key={entry.profile.id}>
          <Action
            icon={runtimeIconName(entry.snapshot?.runtimeIcon)}
            label={runtimeComputerName(entry)}
            secondary
            disabled={!entry.connected || !entry.snapshot}
            onPress={() => setTarget(entry.profile)}
          />
          {!entry.connected && (
            <Text style={styles.muted}>{connectionStatusText(entry, uiText)}</Text>
          )}
        </View>
      ))}
    </Sheet>
  )
}
