import { Children, useEffect, useState, type ReactNode, type Ref } from 'react'
import { runtimeIconName } from '../../runtime/connection/runtime-icon-name'
import { Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import type { Agent, Repository, RuntimeSnapshot, Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { AccessModeList } from '../../agents/access-mode-list'
import {
  PermissionPolicyControls,
  permissionPolicyUIIssue,
} from '../../agents/permission-policy-controls'
import { useHarnessAvailability } from '../../agents/use-harness-availability'
import { Text } from '../../ui/content/text'
import { Icon, type IconName } from '../../ui/controls/icon'
import { Switch } from '../../ui/controls/switch'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'
import { ProjectMark, type FolderPickerHost, type FolderPickerPage } from './folder-picker'

/** What a thread works on: a project, automatic selection, or no project. */
export function ThreadScopeMark({
  auto = false,
  repository,
  size = 18,
}: {
  auto?: boolean
  repository?: Repository
  size?: number
}) {
  const { colors } = useTheme()
  if (auto) return <Icon name="scope" size={size - 4} color={colors.accent} />
  if (!repository || repository.kind === 'scratch')
    return <Icon name="noProject" size={size - 4} color={colors.muted} />
  return <ProjectMark repository={repository} size={size} />
}

/** One quiet line above a composer: what the thread works on, then where and how it runs.
 * Pressing it opens the setup sheet. */
export function ThreadContextRow({
  label,
  mark,
  title,
  details,
  expanded,
  disabled,
  onPress,
}: {
  label: string
  mark: ReactNode
  title: string
  /** Computer, checkout and sandbox, in that order. Empty entries are left out. */
  details: ReadonlyArray<string | false | undefined>
  expanded: boolean
  disabled: boolean
  onPress: () => void
}) {
  const { colors, styles } = useTheme()
  const shown = details.filter((detail): detail is string => !!detail)
  return (
    <Pressable
      testID="Start thread details toggle"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={{ text: [title, ...shown].join(' · ') }}
      accessibilityState={{ expanded, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minHeight: designTokens.touchTarget,
        paddingHorizontal: 12,
        borderRadius: designTokens.radius.control,
        backgroundColor: pressed ? colors.selection : 'transparent',
        opacity: disabled ? 0.45 : 1,
      })}
    >
      {mark}
      <Text
        numberOfLines={1}
        style={{ fontSize: 13, fontWeight: '500', color: colors.text, flexShrink: 1 }}
      >
        {title}
      </Text>
      {!!shown.length && (
        <Text numberOfLines={1} style={[styles.muted, { fontSize: 12, flexShrink: 2 }]}>
          {shown.join(' · ')}
        </Text>
      )}
      <View style={{ flex: 1 }} />
      <Icon name="down" size={10} color={colors.muted} />
    </Pressable>
  )
}

/** The page a setup row opens inside the setup sheet. */
export type SetupPage = Omit<FolderPickerPage, 'busy'> & { busy?: boolean }

/** The one sheet for thread setup. A row opens its list as a page of this sheet, so changing a
 * value never closes one sheet to open another. */
export function SetupSheet({
  title,
  page,
  sheetRef,
  onClose,
  children,
}: {
  title: string
  page?: SetupPage
  sheetRef?: Ref<SheetHandle>
  onClose: () => void
  children: ReactNode
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const rows = Children.toArray(children)
  return (
    <Sheet
      ref={sheetRef}
      title={page?.title ?? title}
      size="half"
      busy={page?.busy}
      headerAction={page?.headerAction}
      onClose={onClose}
    >
      {page ? (
        <>
          <Pressable
            testID="Back to setup"
            accessibilityRole="button"
            accessibilityLabel={uiText('Back')}
            accessibilityState={{ disabled: !!page.busy }}
            disabled={page.busy}
            onPress={page.close}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              alignSelf: 'flex-start',
              gap: 4,
              minHeight: designTokens.touchTarget,
              paddingRight: 12,
              borderRadius: designTokens.radius.control,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <Icon name="back" size={14} color={colors.accent} />
            <Text style={{ fontSize: 15, color: colors.accent }}>{title}</Text>
          </Pressable>
          {page.body}
        </>
      ) : (
        <View>
          {rows.map((row, index) => (
            <View key={index}>
              {index > 0 && <View style={styles.separator} />}
              {row}
            </View>
          ))}
        </View>
      )}
    </Sheet>
  )
}

/** One flat line of the setup sheet: what it sets, its value, and how to change it. */
export function SetupRow({
  icon,
  label,
  accessibilityLabel = label,
  value,
  note,
  alert,
  control,
  disabled = false,
  onPress,
}: {
  icon: IconName
  label: string
  accessibilityLabel?: string
  value?: string
  /** A consequence of the current value, under the row. */
  note?: string
  /** Why the current value cannot run. */
  alert?: string
  /** A switch in place of the chevron. The row itself is then not a button. */
  control?: ReactNode
  disabled?: boolean
  onPress?: () => void
}) {
  const { colors, styles } = useTheme()
  const line = (
    <>
      <Icon name={icon} size={16} color={colors.muted} />
      <Text numberOfLines={1} style={[styles.text, { flexShrink: 0 }]}>
        {label}
      </Text>
      <Text
        numberOfLines={1}
        style={[styles.muted, { flex: 1, minWidth: 0, textAlign: 'right', fontSize: 15 }]}
      >
        {value}
      </Text>
      {control ?? <Icon name="next" size={12} color={colors.muted} />}
    </>
  )
  const layout = {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    opacity: disabled ? 0.45 : 1,
  } as const
  return (
    <View>
      {control ? (
        <View style={layout}>{line}</View>
      ) : (
        <Pressable
          testID={accessibilityLabel}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          accessibilityValue={value ? { text: value } : undefined}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={onPress}
          style={({ pressed }) => ({
            ...layout,
            backgroundColor: pressed ? colors.selection : 'transparent',
          })}
        >
          {line}
        </Pressable>
      )}
      {!!note && <Text style={[styles.muted, { fontSize: 12, paddingBottom: 10 }]}>{note}</Text>}
      {!!alert && (
        <Text accessibilityRole="alert" style={[styles.error, { fontSize: 12, paddingBottom: 10 }]}>
          {alert}
        </Text>
      )}
    </View>
  )
}

/** A short list of values as a setup page. */
export function SetupOptions<Id extends string>({
  label,
  value,
  options,
  disabled = false,
  onChange,
}: {
  label: string
  value: Id
  options: ReadonlyArray<{
    id: Id
    name: string
    detail?: string
    icon?: ReactNode
    disabled?: boolean
  }>
  disabled?: boolean
  onChange: (value: Id) => void
}) {
  const { colors, styles } = useTheme()
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((option, index) => {
        const selected = option.id === value
        const locked = disabled || !!option.disabled
        return (
          <View key={option.id}>
            {index > 0 && <View style={styles.separator} />}
            <Pressable
              testID={option.name}
              accessibilityRole="radio"
              accessibilityLabel={option.name}
              accessibilityHint={option.detail}
              accessibilityState={{ checked: selected, disabled: locked }}
              disabled={locked}
              onPress={() => onChange(option.id)}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                minHeight: 48,
                paddingVertical: 8,
                backgroundColor: pressed ? colors.selection : 'transparent',
                opacity: locked ? 0.45 : 1,
              })}
            >
              {option.icon}
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={styles.text}>{option.name}</Text>
                {!!option.detail && <Text style={styles.muted}>{option.detail}</Text>}
              </View>
              {selected && <Icon name="check" size={16} color={colors.accent} />}
            </Pressable>
          </View>
        )
      })}
    </View>
  )
}

type ThreadPermissions = {
  agent: Agent
  agents: readonly Agent[]
  label: string
  sandboxed: boolean
  disabled: boolean
  error?: string
  onChange: (next: Agent) => void
}

function SetupPermissions({
  task,
  supported,
  permissions,
}: {
  task: Task
  supported: boolean
  permissions: ThreadPermissions
}) {
  const { styles } = useTheme()
  const { agent, agents, sandboxed, disabled, error, onChange } = permissions
  const availability = useHarnessAvailability(
    task.bot ? undefined : task.repositoryId,
    agents,
    sandboxed,
    { taskId: task.id },
  )
  const autoLimit =
    agent.provider === 'claude'
      ? availability.claudeAutoLimits.get(task.agentId ? `agent:${task.agentId}` : 'harness:claude')
      : undefined
  const issue = permissionPolicyUIIssue(agent, supported)
  return (
    <View style={{ gap: 14 }}>
      <AccessModeList agent={agent} autoLimit={autoLimit} disabled={disabled} onChange={onChange} />
      <PermissionPolicyControls
        value={agent}
        supported={supported}
        disabled={disabled}
        initiallyExpanded={Boolean(agent.approvalPolicy || agent.sandboxMode)}
        onChange={(policy) => onChange({ ...agent, ...policy })}
      />
      {(issue || error) && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error || issue}
        </Text>
      )}
    </View>
  )
}

type OwnPage = 'links' | 'checkout' | 'permissions'

/** The context row of a new thread and its setup sheet: project, computer, checkout, sandbox
 * and permissions. */
export function StartThreadDetailsDrawer({
  task,
  repository,
  snapshot,
  connected,
  focused,
  busy,
  hasGit,
  computerName,
  checkoutLabel,
  picker,
  checkout,
  linkedProjects,
  sandbox,
  permissions,
  onChangeAutoExecution,
}: {
  task: Task
  repository?: Repository
  snapshot?: RuntimeSnapshot | null
  connected: boolean
  focused: boolean
  busy: boolean
  hasGit: boolean
  computerName?: string
  checkoutLabel: string
  /** The project and computer lists, shown as pages of the setup sheet. */
  picker: FolderPickerHost
  checkout: ReactNode
  linkedProjects: ReactNode
  /** Missing when this computer cannot run a container sandbox. */
  sandbox?: {
    enabled: boolean
    disabled: boolean
    note?: string
    alert?: string
    onChange: (enabled: boolean) => void
  }
  /** Missing when the composer cannot change access for this thread. */
  permissions?: ThreadPermissions
  onChangeAutoExecution: (value: Task['autoProjectExecution']) => void
}) {
  const uiText = useInterfaceText()
  const [expanded, setExpanded] = useState(false)
  const [ownPage, setOwnPage] = useState<OwnPage>()

  useEffect(() => {
    if (focused) setExpanded(false)
  }, [focused])
  // Add project and Move project present their own sheet. This one does not come back after it.
  useEffect(() => {
    if (picker.away) setExpanded(false)
  }, [picker.away])
  useEffect(() => {
    if (!expanded) setOwnPage(undefined)
  }, [expanded])

  const isAuto = Boolean(task.autoProject)
  const autoEnabled = snapshot?.autoProjectSelectionEnabled === true
  const isScratch = !isAuto && repository?.kind === 'scratch'
  const autoExecutions = [
    { id: 'default', name: uiText('Project defaults'), value: undefined },
    { id: 'worktree', name: uiText('New worktrees'), value: 'worktree' },
    { id: 'main', name: uiText('Local checkouts'), value: 'main' },
  ] as const
  const autoExecution =
    autoExecutions.find(({ value }) => value === task.autoProjectExecution) ?? autoExecutions[0]
  const scopeTitle = isAuto
    ? autoEnabled
      ? uiText('Auto')
      : uiText('Scope (disabled)')
    : isScratch
      ? uiText('No project')
      : (repository?.name ?? uiText('Choose project'))
  const linkedCount = isScratch ? (task.linkedCheckouts?.length ?? 0) : 0
  const execution = isAuto
    ? autoExecution.name
    : hasGit
      ? checkoutLabel
      : linkedCount
        ? uiText('{value0} linked', { value0: linkedCount })
        : undefined
  const closeOwnPage = () => setOwnPage(undefined)
  const page: SetupPage | undefined =
    picker.page ??
    (ownPage === 'links'
      ? { title: uiText('Linked projects'), body: linkedProjects, close: closeOwnPage }
      : ownPage === 'checkout'
        ? {
            title: isAuto ? uiText('Checkout') : uiText('Checkout & branch'),
            body: isAuto ? (
              <SetupOptions
                label={uiText('Scope checkout')}
                value={autoExecution.id}
                options={autoExecutions}
                disabled={busy}
                onChange={(id) => {
                  onChangeAutoExecution(autoExecutions.find((item) => item.id === id)?.value)
                  closeOwnPage()
                }}
              />
            ) : (
              checkout
            ),
            close: closeOwnPage,
          }
        : ownPage === 'permissions' && permissions
          ? {
              title: uiText('Permissions'),
              body: (
                <SetupPermissions
                  task={task}
                  supported={snapshot?.permissionPolicySupported === true}
                  permissions={permissions}
                />
              ),
              close: closeOwnPage,
            }
          : undefined)

  return (
    <View testID="Start thread details drawer">
      <ThreadContextRow
        label={uiText('Thread setup details')}
        mark={<ThreadScopeMark auto={isAuto} repository={repository} />}
        title={scopeTitle}
        details={[computerName, execution, sandbox?.enabled && uiText('Sandbox')]}
        expanded={expanded}
        disabled={busy}
        onPress={() => setExpanded(true)}
      />
      {expanded && !picker.away && (
        <SetupSheet
          title={uiText('Setup')}
          page={page}
          onClose={() => {
            picker.page?.close()
            setExpanded(false)
          }}
        >
          <SetupRow
            icon={isAuto ? 'scope' : isScratch ? 'noProject' : 'folder'}
            label={uiText('Project')}
            value={scopeTitle}
            disabled={busy}
            onPress={() => picker.show('projects')}
          />
          {isScratch && (
            <SetupRow
              icon="link"
              label={uiText('Link projects')}
              accessibilityLabel={
                linkedCount
                  ? uiText('Link projects ({value0})', { value0: linkedCount })
                  : uiText('Link projects')
              }
              value={linkedCount ? uiText('{value0} linked', { value0: linkedCount }) : undefined}
              disabled={busy || !connected}
              onPress={() => setOwnPage('links')}
            />
          )}
          {!!computerName && (
            <SetupRow
              icon={runtimeIconName(snapshot?.runtimeIcon)}
              label={uiText('Computer')}
              value={computerName}
              disabled={busy}
              onPress={() => picker.show('servers')}
            />
          )}
          {(isAuto ? autoEnabled : hasGit) && (
            <SetupRow
              icon={!isAuto && task.execution !== 'worktree' ? 'folder' : 'changes'}
              label={uiText('Checkout')}
              accessibilityLabel={isAuto ? uiText('Scope checkout') : uiText('Checkout & branch')}
              value={isAuto ? autoExecution.name : checkoutLabel}
              disabled={busy}
              onPress={() => setOwnPage('checkout')}
            />
          )}
          {sandbox && (
            <SetupRow
              icon="sandbox"
              label={uiText('Sandbox')}
              value={sandbox.enabled ? uiText('Mise sandbox') : uiText('Host')}
              note={sandbox.note}
              alert={sandbox.alert}
              disabled={sandbox.disabled}
              control={
                <Switch
                  testID="Container sandbox"
                  accessibilityLabel={uiText('Container sandbox')}
                  value={sandbox.enabled}
                  disabled={sandbox.disabled}
                  onValueChange={sandbox.onChange}
                />
              }
            />
          )}
          {permissions && (
            <SetupRow
              icon="lock"
              label={uiText('Permissions')}
              accessibilityLabel={uiText('Configure thread permissions')}
              value={permissions.label}
              disabled={busy}
              onPress={() => setOwnPage('permissions')}
            />
          )}
        </SetupSheet>
      )}
    </View>
  )
}
