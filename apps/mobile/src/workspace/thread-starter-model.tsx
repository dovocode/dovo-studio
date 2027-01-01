import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Pressable } from 'react-native'
import {
  decode,
  defaultTaskHarness,
  resolveScopedAgents,
  resolveTaskAgent,
  taskHarnessSchema,
  type Task,
} from '@dovo/protocol'
import { useRuntime } from '../runtime/connection/provider'
import { HarnessIcon } from '../agents/harness-icon'
import { HarnessModelPicker } from '../agents/harness-model-picker'
import { harnessAvailabilityText } from '../agents/harness-availability-text'
import { useHarnessAvailability } from '../agents/use-harness-availability'
import {
  taskHarnessChoices,
  taskHarnessLabel,
  taskHarnessSelection,
} from '../tasks/creation/harness-choices'
import { Text } from '../ui/content/text'
import { Icon } from '../ui/controls/icon'
import { flushPressFill } from '../ui/controls/press-fill'
import { Sheet } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'

export type StarterModel = Pick<
  Task,
  'agentId' | 'harness' | 'harnessCustomized' | 'agentOverrides' | 'modelSelection'
>
export function ThreadStarterModel({
  task,
  disabled,
  onChange,
}: {
  task: Task
  disabled: boolean
  onChange: (fields: StarterModel) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()

  const { snapshot } = useRuntime()
  const [open, setOpen] = useState(false)
  const repository = snapshot?.workspace.repositories.find((item) => item.id === task.repositoryId)
  const agents = resolveScopedAgents(
    snapshot?.defaults,
    repository,
    snapshot?.workspace.agents ?? [],
  )
  const agent = resolveTaskAgent(task, agents) ?? {
    ...defaultTaskHarness('codex'),
    id: 'task',
    name: 'Codex',
  }
  const availability = useHarnessAvailability(task.repositoryId, agents)
  const availabilityText = harnessAvailabilityText(availability, uiText)
  const label = taskHarnessLabel(task, agent, snapshot?.acpInstallations)
  const automatic = task.modelSelection === 'auto' || task.modelSelection === 'smart'
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Model · {value0}', { value0: label })}
        accessibilityState={{ expanded: open, disabled }}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          maxWidth: '100%',
          gap: 5,
          minHeight: 44,
          borderRadius: 8,
          opacity: disabled ? 0.4 : 1,
          ...(pressed ? flushPressFill(colors.selection, 6) : {}),
        })}
      >
        {automatic ? (
          <Icon
            name={task.modelSelection === 'auto' ? 'tune' : 'maestro'}
            size={15}
            color={colors.muted}
          />
        ) : (
          <HarnessIcon provider={agent.provider} harness={agent} size={15} />
        )}
        <Text
          numberOfLines={1}
          style={{ flexShrink: 1, color: colors.muted, fontSize: 13, fontWeight: '500' }}
        >
          {label}
        </Text>
        <Icon name="down" size={10} color={colors.muted} />
      </Pressable>
      {open && (
        <Sheet title={uiText('Choose a model')} onClose={() => setOpen(false)}>
          <HarnessModelPicker
            task={task}
            agent={agent}
            agents={agents}
            selection={taskHarnessSelection(task)}
            choices={taskHarnessChoices(
              task,
              agents,
              snapshot?.acpInstallations,
              snapshot?.defaults?.modelPreferences,
              availability.available,
              true,
            )}
            disabled={disabled}
            onChange={(selection, next) => {
              onChange({
                agentId: selection.startsWith('agent:') ? selection.slice(6) : '',
                harness: decode(taskHarnessSchema, next),
                harnessCustomized: true,
                modelSelection: undefined,
                agentOverrides: undefined,
              })
              setOpen(false)
            }}
          />
          {!!availabilityText && <Text style={styles.muted}>{availabilityText}</Text>}
        </Sheet>
      )}
    </>
  )
}
