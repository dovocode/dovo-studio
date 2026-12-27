import { Pressable, View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  containerSandboxNetworkWarning as sandboxNetworkWarning,
  containerSandboxEnabled,
  resolveScopedSettings,
  taskContainerSandbox,
  type ContainerSandbox,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { Text } from '../../ui/content/text'
import { Icon } from '../../ui/controls/icon'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

function useThreadSandbox(task: Task) {
  const { supported, defaults, repository, status, thread } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => {
      const snap = runtime.snapshot
      const containerSandbox = snap?.containerSandbox
      return {
        supported: snap?.containerSandboxSupported === true,
        defaults: snap?.defaults,
        repository: snap?.workspace.repositories.find((item) => item.id === task.repositoryId),
        status: containerSandbox,
        thread: containerSandbox?.threads.find((item) => item.taskId === task.id),
      }
    },
  )
  const sandbox = supported ? taskContainerSandbox(task, defaults, repository) : undefined
  return {
    supported,
    sandbox,
    projectDefault: resolveScopedSettings(defaults, repository).taskDefaults?.containerSandbox,
    status,
    thread,
  }
}

/** Shows that a started thread runs in a container sandbox, with its current state. */
export function ThreadSandboxBadge({ task }: { task: Task }) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { sandbox, thread } = useThreadSandbox(task)
  if (!containerSandboxEnabled(sandbox)) return null
  const state = thread && thread.state !== 'running' ? ` · ${uiText(thread.state)}` : ''
  return (
    <View
      accessibilityLabel={uiText('Container sandbox')}
      accessibilityValue={{ text: thread?.detail ?? thread?.state ?? '' }}
      style={{ gap: 4 }}
    >
      <View style={[styles.row, { gap: 8 }]}>
        <Icon
          name="stack"
          size={14}
          color={thread?.state === 'failed' ? colors.error : colors.muted}
        />
        <Text style={styles.muted}>
          {uiText('Mise sandbox')}
          {sandbox?.network === 'none' ? ` · ${uiText('no network')}` : ''}
          {state}
        </Text>
      </View>
      {!!thread?.detail && thread.state !== 'running' && (
        <Text style={[styles.muted, { fontSize: 12 }]} numberOfLines={6}>
          {thread.detail}
        </Text>
      )}
    </View>
  )
}

/** Host or sandbox, before the first message. Pressing switches between them. */
export function ThreadSandboxChoice({
  task,
  disabled,
  onChange,
}: {
  task: Task
  disabled: boolean
  onChange: (value: ContainerSandbox) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { supported, sandbox, projectDefault, status } = useThreadSandbox(task)
  if (!supported) return null
  const enabled = containerSandboxEnabled(sandbox)
  const label = enabled ? uiText('Mise sandbox') : uiText('Host')
  return (
    <View style={{ gap: 4 }}>
      <Pressable
        testID="Container sandbox"
        accessibilityRole="switch"
        accessibilityLabel={uiText('Container sandbox')}
        accessibilityState={{ checked: enabled, disabled }}
        disabled={disabled}
        onPress={() =>
          onChange({
            ...(task.containerSandbox ?? projectDefault ?? { mode: 'off' }),
            mode: enabled ? 'off' : 'mise',
          })
        }
        style={({ pressed }) => ({
          minHeight: 44,
          borderRadius: 12,
          backgroundColor: pressed ? colors.selection : colors.surface,
          paddingHorizontal: 12,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          opacity: disabled ? 0.5 : 1,
        })}
      >
        <Icon name={enabled ? 'stack' : 'device'} size={14} color={colors.muted} />
        <Text style={[styles.muted, { flex: 1 }]}>{label}</Text>
      </Pressable>
      {enabled && sandbox?.network === 'none' && (
        <Text style={[styles.muted, { fontSize: 12 }]}>{uiText(sandboxNetworkWarning)}</Text>
      )}
      {enabled && status && !status.available && !!status.message && (
        <Text accessibilityRole="alert" style={{ color: colors.error, fontSize: 12 }}>
          {status.message}
        </Text>
      )}
    </View>
  )
}

/** Bottom-sheet picker for Host vs Mise sandbox on Start Thread. */
export function ThreadSandboxSheet({
  task,
  disabled,
  onChange,
  onClose,
}: {
  task: Task
  disabled: boolean
  onChange: (value: ContainerSandbox) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { supported, sandbox, projectDefault, status } = useThreadSandbox(task)
  if (!supported) return null
  const enabled = containerSandboxEnabled(sandbox)
  const choose = (mode: ContainerSandbox['mode']) => {
    onChange({
      ...(task.containerSandbox ?? projectDefault ?? { mode: 'off' }),
      mode,
    })
    onClose()
  }
  return (
    <Sheet title={uiText('Environment')} onClose={onClose}>
      <View style={{ gap: 8 }}>
        {(
          [
            [
              'off',
              uiText('Host'),
              uiText('The agent runs on this computer with your user account.'),
            ],
            [
              'mise',
              uiText('Mise sandbox'),
              uiText(
                'The agent, its commands and its terminals run in a container. Only this checkout and the harness login are mounted.',
              ),
            ],
          ] as const
        ).map(([mode, label, description]) => {
          const selected = mode === 'mise' ? enabled : !enabled
          return (
            <Pressable
              key={mode}
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityState={{ checked: selected, disabled }}
              disabled={disabled}
              onPress={() => choose(mode)}
              style={({ pressed }) => ({
                minHeight: 56,
                borderRadius: 12,
                padding: 12,
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 10,
                backgroundColor: pressed || selected ? colors.selection : colors.surface,
                opacity: disabled ? 0.5 : 1,
              })}
            >
              <Icon
                name={mode === 'mise' ? 'stack' : 'device'}
                size={16}
                color={selected ? colors.accent : colors.muted}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.text, { fontWeight: '500' }]}>{label}</Text>
                <Text style={[styles.muted, { fontSize: 12 }]}>{description}</Text>
              </View>
              {selected && <Icon name="check" size={16} color={colors.accent} />}
            </Pressable>
          )
        })}
        {enabled && sandbox?.network === 'none' && (
          <Text style={[styles.muted, { fontSize: 12 }]}>{uiText(sandboxNetworkWarning)}</Text>
        )}
        {enabled && status && !status.available && !!status.message && (
          <Text accessibilityRole="alert" style={{ color: colors.error, fontSize: 12 }}>
            {status.message}
          </Text>
        )}
      </View>
    </Sheet>
  )
}
