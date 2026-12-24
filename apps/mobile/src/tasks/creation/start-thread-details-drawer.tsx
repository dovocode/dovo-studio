import { useEffect, useState, type ReactNode } from 'react'
import { Image, Pressable, ScrollView, View } from 'react-native'
import { designTokens } from '@dovo/design'
import {
  containerSandboxEnabled,
  projectIcon,
  projectIconColor,
  projectIconInitials,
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
import { useTheme } from '../../ui/theme'
import { ThreadSandboxChoice } from '../detail/thread-sandbox'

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
  onOpenLinkProjects: () => void
  onOpenCheckout: () => void
  onOpenPermissions?: () => void
  onChangeAutoExecution: (value: Task['autoProjectExecution']) => void
  onChangeSandbox: (value: ContainerSandbox) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const [expanded, setExpanded] = useState(false)

  // Auto-collapse when the keyboard rises so composing always gets full vertical space.
  useEffect(() => {
    if (focused) setExpanded(false)
  }, [focused])

  const isScratch = repository?.kind === 'scratch'
  const isAuto = Boolean(task.autoProject)
  const scopeTitle = isAuto
    ? snapshot?.autoProjectSelectionEnabled === true
      ? uiText('Auto Scope')
      : uiText('Scope (disabled)')
    : isScratch
      ? uiText('No Project')
      : (repository?.name ?? uiText('Choose project'))
  const branchSummary =
    !isAuto && hasGit ? (task.checkoutBranch ?? repository?.branch ?? '').trim() : ''
  const sandboxSupported = snapshot?.containerSandboxSupported === true
  const sandbox = taskContainerSandbox(task, snapshot?.defaults, repository)
  const sandboxOn = sandboxSupported && containerSandboxEnabled(sandbox)
  const iconUri = !isAuto && !isScratch && repository ? projectIcon(repository) : undefined

  const rightSummaryParts: string[] = []
  if (multipleMachines && machineName) rightSummaryParts.push(machineName)
  if (sandboxSupported) rightSummaryParts.push(sandboxOn ? uiText('Sandbox') : uiText('Host'))
  else if (!multipleMachines && machineName && !isScratch && !isAuto)
    rightSummaryParts.push(machineName)
  if (isScratch && !isAuto && (task.linkedCheckouts?.length ?? 0) > 0)
    rightSummaryParts.push(uiText('{value0} linked', { value0: task.linkedCheckouts?.length ?? 0 }))
  const rightSummary = rightSummaryParts.join(' · ')

  return (
    <View
      testID="Start thread details drawer"
      style={
        expanded
          ? {
              borderRadius: 16,
              borderWidth: highContrast ? 1 : 0.5,
              borderColor: colors.border,
              backgroundColor: colors.surface,
              overflow: 'hidden',
            }
          : {
              borderRadius: 14,
            }
      }
    >
      <Pressable
        testID="Start thread details toggle"
        accessibilityRole="button"
        accessibilityLabel={uiText('Thread setup details')}
        accessibilityValue={{
          text: [scopeTitle, branchSummary, rightSummary].filter(Boolean).join(' · '),
        }}
        accessibilityState={{ expanded, disabled: busy }}
        disabled={busy}
        onPress={() => setExpanded((prev) => !prev)}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          minHeight: 40,
          paddingHorizontal: expanded ? 12 : 8,
          paddingVertical: 6,
          opacity: pressed ? 0.65 : 1,
        })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1, minWidth: 0 }}>
          {isAuto ? (
            <Icon name="scope" size={14} color={colors.accent} />
          ) : isScratch || !repository ? (
            <Icon name="noProject" size={14} color={colors.muted} />
          ) : (
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{
                width: 18,
                height: 18,
                borderRadius: 5,
                overflow: 'hidden',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: iconUri ? 'transparent' : projectIconColor(repository),
              }}
            >
              {iconUri ? (
                <Image source={{ uri: iconUri }} style={{ width: 18, height: 18 }} />
              ) : (
                <Text style={{ fontSize: 8.5, color: colors.onSaturated, fontWeight: '700' }}>
                  {projectIconInitials(repository)}
                </Text>
              )}
            </View>
          )}
          <Text
            numberOfLines={1}
            style={{
              fontSize: 12.5,
              fontWeight: '500',
              color: colors.text,
              flexShrink: 1,
            }}
          >
            {scopeTitle}
          </Text>
          {!!branchSummary && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 1 }}>
              <Text style={[styles.muted, { fontSize: 11.5 }]}>·</Text>
              <Icon name="changes" size={11} color={colors.muted} />
              <Text numberOfLines={1} style={[styles.muted, { fontSize: 11.5, flexShrink: 1 }]}>
                {branchSummary}
              </Text>
            </View>
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {!!rightSummary && (
            <Text
              numberOfLines={1}
              style={[
                styles.muted,
                {
                  fontSize: 11.5,
                  color: sandboxOn ? colors.accent : colors.muted,
                  maxWidth: 130,
                },
              ]}
            >
              {rightSummary}
            </Text>
          )}
          <Icon name={expanded ? 'down' : 'next'} size={13} color={colors.muted} />
        </View>
      </Pressable>

      {expanded && (
        <ScrollView
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          style={{
            maxHeight: 280,
            borderTopWidth: 0.5,
            borderTopColor: colors.border,
          }}
          contentContainerStyle={{
            paddingHorizontal: 12,
            paddingTop: 10,
            paddingBottom: 12,
            gap: 12,
          }}
        >
          {/* Section 1: Scope & Checkout */}
          <View style={{ gap: 8 }}>
            <Text
              style={[
                styles.muted,
                {
                  fontSize: 10.5,
                  fontWeight: '600',
                  letterSpacing: 0.4,
                  textTransform: 'uppercase',
                },
              ]}
            >
              <InterfaceText>{'Scope & checkout'}</InterfaceText>
            </Text>
            <View style={{ gap: 8 }}>
              {projectControl}
              {isScratch && !isAuto && (
                <Action
                  secondary
                  label={
                    task.linkedCheckouts?.length
                      ? uiText('Link projects ({value0})', { value0: task.linkedCheckouts.length })
                      : uiText('Link projects')
                  }
                  disabled={busy || !connected}
                  onPress={onOpenLinkProjects}
                />
              )}
              {isAuto && snapshot?.autoProjectSelectionEnabled === true && (
                <View
                  accessibilityLabel={uiText('Scope checkout')}
                  style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}
                >
                  {(
                    [
                      { label: uiText('Project defaults'), value: undefined },
                      { label: uiText('New worktrees'), value: 'worktree' },
                      { label: uiText('Local checkouts'), value: 'main' },
                    ] as const
                  ).map(({ label, value }) => {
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
                          gap: 5,
                          paddingHorizontal: 10,
                          paddingVertical: 7,
                          borderRadius: designTokens.radius.control,
                          borderWidth: selected ? 1 : 0.5,
                          borderColor: selected ? colors.accent : colors.border,
                          backgroundColor: selected ? colors.selection : colors.surface,
                        }}
                      >
                        <Icon
                          name={selected ? 'check' : 'folder'}
                          size={13}
                          color={selected ? colors.accent : colors.muted}
                        />
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: selected ? '600' : '500',
                            color: selected ? colors.accent : colors.text,
                          }}
                        >
                          {label}
                        </Text>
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
                    minHeight: 44,
                    borderRadius: 12,
                    backgroundColor: colors.surface,
                    paddingHorizontal: 12,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    opacity: pressed || busy ? 0.55 : 1,
                  })}
                >
                  <Icon
                    name={task.execution === 'worktree' ? 'changes' : 'folder'}
                    size={15}
                    color={colors.muted}
                  />
                  <Text numberOfLines={1} style={[styles.text, { flex: 1, fontSize: 13 }]}>
                    {checkoutLabel}
                  </Text>
                  <Icon name="down" size={12} color={colors.muted} />
                </Pressable>
              )}
            </View>
          </View>

          {/* Section 2: Computer & Environment */}
          {(serverControl || sandboxSupported) && (
            <View
              style={{
                borderTopWidth: 0.5,
                borderTopColor: colors.border,
                paddingTop: 10,
                gap: 8,
              }}
            >
              <Text
                style={[
                  styles.muted,
                  {
                    fontSize: 10.5,
                    fontWeight: '600',
                    letterSpacing: 0.4,
                    textTransform: 'uppercase',
                  },
                ]}
              >
                <InterfaceText>{'Computer & environment'}</InterfaceText>
              </Text>
              {serverControl}
              {sandboxSupported && (
                <ThreadSandboxChoice
                  task={task}
                  disabled={busy || !connected}
                  onChange={onChangeSandbox}
                />
              )}
            </View>
          )}

          {/* Section 3: Permissions peek */}
          {permissionLabel && onOpenPermissions && (
            <View
              style={{
                borderTopWidth: 0.5,
                borderTopColor: colors.border,
                paddingTop: 10,
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={uiText('Configure thread permissions')}
                accessibilityValue={{ text: permissionLabel }}
                disabled={busy}
                onPress={onOpenPermissions}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  minHeight: 36,
                  opacity: pressed || busy ? 0.55 : 1,
                })}
              >
                <Text style={[styles.muted, { fontSize: 12 }]}>
                  <InterfaceText>{'Permissions'}</InterfaceText>
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '500', color: colors.text }}>
                    {permissionLabel}
                  </Text>
                  <Icon name="next" size={12} color={colors.muted} />
                </View>
              </Pressable>
            </View>
          )}
        </ScrollView>
      )}
    </View>
  )
}
