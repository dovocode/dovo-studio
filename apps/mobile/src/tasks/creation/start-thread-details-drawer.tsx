import { useEffect, useState, type ReactNode, type Ref } from 'react'
import { Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import {
  containerSandboxEnabled,
  taskContainerSandbox,
  type ContainerSandbox,
  type Repository,
  type RuntimeSnapshot,
  type Task,
} from '@dovo/protocol'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Icon } from '../../ui/controls/icon'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import { ThreadSandboxChoice } from '../detail/thread-sandbox'
import { ProjectMark } from './folder-picker'

function SetupSection({ title, children }: { title: string; children: ReactNode }) {
  const { styles } = useTheme()
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={[styles.muted, { fontSize: 13, fontWeight: '600' }]}>
        {title}
      </Text>
      {children}
    </View>
  )
}

/** One line above the composer says what will run. Its sheet holds the deeper thread setup. */
export function StartThreadDetailsDrawer({
  task,
  repository,
  machineName,
  multipleMachines,
  snapshot,
  connected,
  focused,
  busy,
  hasGit,
  checkoutLabel,
  permissionLabel,
  projectControl,
  serverControl,
  sheetRef,
  onOpenLinkProjects,
  onOpenCheckout,
  onOpenPermissions,
  onChangeAutoExecution,
  onChangeSandbox,
}: {
  task: Task
  repository?: Repository
  machineName?: string
  multipleMachines: boolean
  snapshot?: RuntimeSnapshot | null
  connected: boolean
  focused: boolean
  busy: boolean
  hasGit: boolean
  checkoutLabel: string
  permissionLabel?: string
  projectControl: ReactNode
  serverControl: ReactNode
  /** Lets a row close this sheet before it opens another one. */
  sheetRef?: Ref<SheetHandle>
  onOpenLinkProjects: () => void
  onOpenCheckout: () => void
  onOpenPermissions?: () => void
  onChangeAutoExecution: (value: Task['autoProjectExecution']) => void
  onChangeSandbox: (value: ContainerSandbox) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    if (focused) setExpanded(false)
  }, [focused])

  const isAuto = Boolean(task.autoProject)
  const autoEnabled = snapshot?.autoProjectSelectionEnabled === true
  const isScratch = !isAuto && repository?.kind === 'scratch'
  const autoExecutions = [
    { label: uiText('Project defaults'), value: undefined },
    { label: uiText('New worktrees'), value: 'worktree' },
    { label: uiText('Local checkouts'), value: 'main' },
  ] as const
  const scopeTitle = isAuto
    ? autoEnabled
      ? uiText('Auto')
      : uiText('Scope (disabled)')
    : isScratch
      ? uiText('No project')
      : (repository?.name ?? uiText('Choose project'))
  const linkedCount = isScratch ? (task.linkedCheckouts?.length ?? 0) : 0
  const execution = isAuto
    ? autoExecutions.find(({ value }) => value === task.autoProjectExecution)?.label
    : hasGit
      ? checkoutLabel
      : linkedCount
        ? uiText('{value0} linked', { value0: linkedCount })
        : undefined
  const sandboxSupported = snapshot?.containerSandboxSupported === true
  const sandboxOn =
    sandboxSupported &&
    containerSandboxEnabled(taskContainerSandbox(task, snapshot?.defaults, repository))
  const environment = [
    multipleMachines || !isScratch ? machineName : undefined,
    sandboxOn ? uiText('Sandbox') : undefined,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <View testID="Start thread details drawer">
      <Pressable
        testID="Start thread details toggle"
        accessibilityRole="button"
        accessibilityLabel={uiText('Thread setup details')}
        accessibilityValue={{
          text: [scopeTitle, execution, environment].filter(Boolean).join(' · '),
        }}
        accessibilityState={{ expanded, disabled: busy }}
        disabled={busy}
        onPress={() => setExpanded(true)}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          minHeight: designTokens.touchTarget,
          paddingHorizontal: 12,
          borderRadius: 10,
          backgroundColor: pressed ? colors.selection : 'transparent',
          opacity: busy ? 0.45 : 1,
        })}
      >
        {isAuto ? (
          <Icon name="scope" size={14} color={colors.accent} />
        ) : isScratch || !repository ? (
          <Icon name="noProject" size={14} color={colors.muted} />
        ) : (
          <ProjectMark repository={repository} size={18} />
        )}
        <Text
          numberOfLines={1}
          style={{ fontSize: 13, fontWeight: '500', color: colors.text, flexShrink: 1 }}
        >
          {scopeTitle}
        </Text>
        {!!execution && (
          <Text numberOfLines={1} style={[styles.muted, { fontSize: 12, flexShrink: 2 }]}>
            {execution}
          </Text>
        )}
        <View style={{ flex: 1 }} />
        {!!environment && (
          <Text
            numberOfLines={1}
            style={[
              styles.muted,
              {
                fontSize: 12,
                maxWidth: 130,
                flexShrink: 1,
                color: sandboxOn ? colors.accent : colors.muted,
              },
            ]}
          >
            {environment}
          </Text>
        )}
        <Icon name="tune" size={14} color={colors.muted} />
      </Pressable>

      {expanded && (
        <Sheet
          ref={sheetRef}
          title={uiText('Setup')}
          size="half"
          onClose={() => setExpanded(false)}
        >
          <View style={{ gap: 20 }}>
            <SetupSection title={uiText('Scope & checkout')}>
              {projectControl}
              {isScratch && (
                <Action
                  secondary
                  label={
                    linkedCount
                      ? uiText('Link projects ({value0})', { value0: linkedCount })
                      : uiText('Link projects')
                  }
                  disabled={busy || !connected}
                  onPress={onOpenLinkProjects}
                />
              )}
              {isAuto && autoEnabled && (
                <View
                  accessibilityLabel={uiText('Scope checkout')}
                  style={{
                    borderRadius: 12,
                    backgroundColor: colors.surface,
                    borderWidth: highContrast ? 1 : 0,
                    borderColor: colors.border,
                  }}
                >
                  {autoExecutions.map(({ label, value }) => {
                    const selected = task.autoProjectExecution === value
                    return (
                      <Pressable
                        key={label}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                        accessibilityState={{ selected, disabled: busy }}
                        disabled={busy}
                        onPress={() => onChangeAutoExecution(value)}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          minHeight: designTokens.touchTarget,
                          paddingHorizontal: 12,
                          gap: 8,
                          opacity: busy ? 0.45 : 1,
                        }}
                      >
                        <Text style={[styles.text, { flex: 1 }]}>{label}</Text>
                        {selected && <Icon name="check" size={16} color={colors.accent} />}
                      </Pressable>
                    )
                  })}
                </View>
              )}
              {hasGit && !isAuto && (
                <Pressable
                  testID="Checkout & branch"
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Checkout & branch')}
                  accessibilityValue={{ text: checkoutLabel }}
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  onPress={onOpenCheckout}
                  style={({ pressed }) => ({
                    minHeight: designTokens.touchTarget,
                    borderRadius: 12,
                    backgroundColor: pressed ? colors.selection : colors.surface,
                    padding: 12,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    opacity: busy ? 0.55 : 1,
                  })}
                >
                  <Icon
                    name={task.execution === 'worktree' ? 'changes' : 'folder'}
                    size={18}
                    color={colors.muted}
                  />
                  <Text numberOfLines={1} style={[styles.text, { flex: 1 }]}>
                    {checkoutLabel}
                  </Text>
                  <Icon name="down" size={14} color={colors.muted} />
                </Pressable>
              )}
            </SetupSection>

            {(serverControl || sandboxSupported) && (
              <SetupSection title={uiText('Computer & environment')}>
                {serverControl}
                {sandboxSupported && (
                  <ThreadSandboxChoice
                    task={task}
                    disabled={busy || !connected}
                    onChange={onChangeSandbox}
                  />
                )}
              </SetupSection>
            )}

            {permissionLabel && onOpenPermissions && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={uiText('Configure thread permissions')}
                accessibilityValue={{ text: permissionLabel }}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={onOpenPermissions}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  minHeight: designTokens.touchTarget,
                  borderRadius: 12,
                  backgroundColor: pressed ? colors.selection : colors.surface,
                  padding: 12,
                  opacity: busy ? 0.55 : 1,
                })}
              >
                <Text style={[styles.text, { flex: 1 }]}>
                  <InterfaceText>{'Permissions'}</InterfaceText>
                </Text>
                <Text numberOfLines={1} style={[styles.muted, { flexShrink: 1 }]}>
                  {permissionLabel}
                </Text>
                <Icon name="next" size={12} color={colors.muted} />
              </Pressable>
            )}
          </View>
        </Sheet>
      )}
    </View>
  )
}
