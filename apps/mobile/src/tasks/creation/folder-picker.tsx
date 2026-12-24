import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { projectIcon, projectIconColor, projectIconInitials } from '@dovo/protocol'
import { RuntimeIcon } from '../../ui/content/runtime-icon'
import type { ReactNode } from 'react'
import { useMemo } from 'react'
import {
  computeProjectUsageMap,
  runtimeComputerName,
  taskProjectGroups,
  projectOrganizationSections,
  preferredProjectEntry,
  projectDefaultServer,
  sortProjectGroupsByUsage,
  type Repository,
} from '@dovo/protocol'
import { designTokens } from '@dovo/design'
import { Image, Pressable, ScrollView, View } from 'react-native'
import { useApplicationState } from '../../runtime/state/application-state'
import { Sheet } from '../../ui/layout/sheet'
import { SearchField } from '../../ui/controls/field'
import { Icon } from '../../ui/controls/icon'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import { RuntimeScope, useRuntime } from '../../runtime/connection/provider'
import { Action } from '../../ui/controls/action'
import { ProjectTransferDialog } from '../../scm/connections/project-transfer'
import { AddProject } from '../../screens/repositories'
import { dismissComposerKeyboard } from '../composer/native-composer-input'

export function FolderPicker({
  repositories,
  value,
  disabled = false,
  onChange,
  onAdded,
  allowMachineChange = true,
  allowOffline = false,
  chatOnly = false,
  onMoving,
  stacked = false,
  autoProject = false,
  onAuto,
  prominent = false,
  renderControls,
}: {
  prominent?: boolean
  renderControls?: (project: ReactNode, server: ReactNode, projectList?: ReactNode) => ReactNode
  autoProject?: boolean
  onAuto?: () => Promise<void>
  stacked?: boolean
  repositories: readonly Repository[]
  value: string
  disabled?: boolean
  onChange: (
    id: string,
    repository: Repository,
    runtimeId: string,
    preserveAuto?: boolean,
  ) => void | Promise<void>
  onAdded?: (repository: Repository, runtimeId: string) => void
  chatOnly?: boolean
  allowMachineChange?: boolean
  /** Only for local draft configuration; remote mutations still need a connection. */
  allowOffline?: boolean
  onMoving?: (moving: boolean) => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()
  const runtime = useRuntime()
  const [open, setOpen] = useApplicationState(false)
  const [transferring, setTransferring] = useApplicationState(false)
  const [mode, setMode] = useApplicationState<'projects' | 'servers' | 'add-runtime'>('projects')
  const [query, setQuery] = useApplicationState('')
  const [sortBy, setSortBy] = useApplicationState<'usage' | 'name'>('usage')
  const [sortExplicit, setSortExplicit] = useApplicationState(false)
  const [adding, setAdding] = useApplicationState<string | null>(null)
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const selected = repositories.find((repository) => repository.id === value)
  const label = (repository: Repository) =>
    repository.kind === 'scratch' ? 'No Project' : repository.name
  const sources = runtime.overviews.filter(
    (entry) => allowMachineChange || entry.profile.id === runtime.activeId,
  )
  const multipleMachines = sources.length > 1
  const available = (source: (typeof sources)[number]) =>
    source.connected || (allowOffline && !!source.snapshot)
  const groups = taskProjectGroups(
    sources.flatMap((source) =>
      (source.profile.id === runtime.activeId
        ? repositories
        : (source.snapshot?.workspace.repositories ?? [])
      ).map((repository) => ({
        repository,
        source,
        runtimeId: source.profile.id,
        online: available(source),
        defaults: source.snapshot?.defaults,
      })),
    ),
  )
  const scratch = groups.find((group) => group.key === 'scratch')
  const allProjectGroups = groups.filter((group) => !chatOnly && group.key !== 'scratch')
  const usageMap = useMemo(
    () =>
      computeProjectUsageMap(
        sources.map((source) => ({
          runtimeId: source.profile.id,
          tasks:
            source.profile.id === runtime.activeId
              ? (runtime.snapshot?.workspace.tasks ?? source.snapshot?.workspace.tasks)
              : source.snapshot?.workspace.tasks,
        })),
      ),
    [sources, runtime.activeId, runtime.snapshot?.workspace.tasks],
  )
  const filteredMatches = allProjectGroups.filter((group) =>
    group.entries.some(({ repository, source }) =>
      `${group.name} ${group.organization ?? ''} ${repository.path} ${repository.branch ?? ''} ${repository.gitIdentity ?? ''} ${runtimeComputerName(source)}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    ),
  )
  const matches =
    sortBy === 'usage'
      ? sortProjectGroupsByUsage(filteredMatches, usageMap, (group) =>
          Boolean(preferredProjectEntry(group.entries, runtime.activeId)),
        )
      : [...filteredMatches].sort((left, right) => {
          const leftReady = preferredProjectEntry(left.entries, runtime.activeId) ? 0 : 1
          const rightReady = preferredProjectEntry(right.entries, runtime.activeId) ? 0 : 1
          return leftReady - rightReady
        })
  const locked = disabled || busy
  const choose = async (repository: Repository, runtimeId: string, preserveAuto = false) => {
    const source = sources.find((source) => source.profile.id === runtimeId)
    if (locked || repository.gitIdentityError || !source || !available(source)) return
    setBusy(true)
    onMoving?.(true)
    setError('')
    try {
      await onChange(repository.id, repository, runtimeId, preserveAuto)
      setOpen(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
      onMoving?.(false)
    }
  }
  const projectRow = (group: (typeof groups)[number]) => {
    const preferred = preferredProjectEntry(group.entries, runtime.activeId)
    const defaultId = projectDefaultServer(group.entries)
    const defaultSource = sources.find((entry) => entry.profile.id === defaultId)
    const identityError =
      !preferred &&
      group.entries.find((entry) => entry.repository.gitIdentityError)?.repository.gitIdentityError
    const selected =
      !autoProject &&
      group.entries.some(
        (entry) => entry.runtimeId === runtime.activeId && entry.repository.id === value,
      )
    const serverCount = new Set(group.entries.map((entry) => entry.runtimeId)).size
    return (
      <Pressable
        key={group.key}
        accessibilityRole="button"
        accessibilityLabel={group.name}
        accessibilityState={{ selected, disabled: locked || !preferred }}
        disabled={locked || !preferred}
        onPress={() => {
          if (preferred) void choose(preferred.repository, preferred.runtimeId)
        }}
        style={[
          styles.row,
          {
            padding: 12,
            minHeight: 48,
            borderRadius: 10,
            opacity: locked || !preferred ? 0.45 : 1,
          },
        ]}
      >
        <Icon name={group.key === 'scratch' ? 'noProject' : 'folder'} size={18} />
        <View style={{ flex: 1 }}>
          <Text style={styles.text}>{group.name}</Text>
          {!!identityError && <Text style={styles.error}>{identityError}</Text>}
          {multipleMachines && (
            <Text style={styles.muted}>
              {serverCount > 1
                ? uiText('{value0} servers', { value0: serverCount })
                : runtimeComputerName(group.entries[0].source)}
              {defaultSource
                ? uiText(' · Default: {value0}', { value0: runtimeComputerName(defaultSource) })
                : ''}
              {!preferred ? uiText(' · Unavailable') : ''}
            </Text>
          )}
        </View>
        {selected && <Icon name="check" size={17} />}
      </Pressable>
    )
  }
  const show = (mode: 'projects' | 'servers') => {
    dismissComposerKeyboard()
    setMode(mode)
    setQuery('')
    setError('')
    setOpen(true)
  }
  const chooseAuto = async () => {
    if (locked || !onAuto) return
    dismissComposerKeyboard()
    if (autoProject) {
      setOpen(false)
      return
    }
    setBusy(true)
    onMoving?.(true)
    setError('')
    try {
      await onAuto()
      setOpen(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
      onMoving?.(false)
    }
  }
  const scopeDisabled = locked || !onAuto
  const projectLabel = autoProject
    ? onAuto
      ? 'Scope'
      : 'Scope (disabled)'
    : selected
      ? label(selected)
      : 'Choose project'
  const projectControl = prominent ? (
    onAuto ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Start in Scope')}
        accessibilityState={{ selected: autoProject, disabled: scopeDisabled }}
        accessibilityHint={uiText('Find the right projects for your task')}
        disabled={scopeDisabled}
        onPress={() => void chooseAuto()}
        style={{
          flex: 1,
          flexDirection: 'row',
          gap: 6,
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: 44,
          paddingHorizontal: 14,
          paddingVertical: 8,
          borderRadius: designTokens.radius.control,
          borderWidth: autoProject ? 1 : highContrast ? 1 : 0.5,
          borderColor: autoProject ? colors.accent : colors.border,
          backgroundColor: autoProject ? colors.selection : colors.surface,
          opacity: scopeDisabled ? 0.45 : 1,
        }}
      >
        <Icon name="scope" size={15} color={autoProject ? colors.accent : colors.muted} />
        <Text
          numberOfLines={1}
          style={{
            color: autoProject ? colors.accent : colors.text,
            fontSize: 13,
            lineHeight: 18,
            fontWeight: autoProject ? '600' : '500',
          }}
        >
          {uiText('Scope')}
        </Text>
      </Pressable>
    ) : null
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={uiText('Folder')}
      accessibilityValue={{ text: projectLabel }}
      accessibilityState={{
        disabled: locked,
        expanded: open && mode === 'projects',
      }}
      disabled={locked}
      onPress={() => show('projects')}
      style={[
        styles.row,
        {
          flex: stacked ? undefined : 1,
          flexWrap: 'nowrap',
          padding: 12,
          minHeight: 44,
          borderWidth: 0,
          borderRadius: 12,
          backgroundColor: colors.surface,
          opacity: locked ? 0.45 : 1,
        },
      ]}
    >
      <Icon
        name={autoProject ? 'scope' : selected?.kind === 'scratch' ? 'noProject' : 'folder'}
        size={18}
      />
      <Text numberOfLines={1} style={[styles.text, { flex: 1 }]}>
        {projectLabel}
      </Text>
      <Icon name="down" size={14} />
    </Pressable>
  )
  const serverControl =
    multipleMachines || (stacked && !!runtime.profile) ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Task server')}
        accessibilityValue={{ text: runtimeComputerName(runtime) }}
        accessibilityState={{ disabled: locked, expanded: open && mode === 'servers' }}
        disabled={locked}
        onPress={() => show('servers')}
        style={[
          styles.row,
          {
            flex: prominent || stacked ? undefined : 1,
            minWidth: prominent ? 0 : undefined,
            maxWidth: prominent ? 220 : undefined,
            flexWrap: 'nowrap',
            alignItems: 'center',
            justifyContent: 'center',
            padding: prominent ? 6 : 12,
            gap: prominent ? 5 : 6,
            minHeight: 44,
            borderWidth: 0,
            borderColor: colors.border,
            borderRadius: prominent ? designTokens.radius.control : 12,
            backgroundColor: prominent ? 'transparent' : colors.surface,
            opacity: locked ? 0.45 : 1,
          },
        ]}
      >
        <RuntimeIcon icon={runtime.snapshot?.runtimeIcon} size={prominent ? 13 : 18} />
        <Text
          numberOfLines={1}
          style={
            prominent
              ? {
                  color: colors.muted,
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: '500',
                  flexShrink: 1,
                }
              : [styles.text, { flex: 1 }]
          }
        >
          {runtimeComputerName(runtime)}
        </Text>
        <Icon name="down" size={prominent ? 12 : 14} color={prominent ? colors.muted : undefined} />
      </Pressable>
    ) : null
  const prominentProjectRow = (group: (typeof groups)[number], showBorder: boolean) => {
    const preferred = preferredProjectEntry(group.entries, runtime.activeId)
    const defaultId = projectDefaultServer(group.entries)
    const defaultSource = sources.find((entry) => entry.profile.id === defaultId)
    const identityError =
      !preferred &&
      group.entries.find((entry) => entry.repository.gitIdentityError)?.repository.gitIdentityError
    const isSelected =
      !autoProject &&
      group.entries.some(
        (entry) => entry.runtimeId === runtime.activeId && entry.repository.id === value,
      )
    const serverCount = new Set(group.entries.map((entry) => entry.runtimeId)).size
    const displayRepo = preferred?.repository ?? group.entries[0]?.repository
    const machineSource = defaultSource ?? preferred?.source ?? group.entries[0]?.source
    const iconUri = projectIcon(displayRepo)
    const branch = displayRepo?.branch?.trim()
    const machineText = preferred
      ? serverCount > 1
        ? `${runtimeComputerName(machineSource)} · +${serverCount - 1}`
        : runtimeComputerName(machineSource)
      : `${runtimeComputerName(machineSource)}${uiText(' · Unavailable')}`
    return (
      <View key={group.key}>
        {showBorder && (
          <View
            style={{
              height: 0.5,
              marginLeft: 50,
              backgroundColor: colors.border,
            }}
          />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={group.name}
          accessibilityState={{ selected: isSelected, disabled: locked || !preferred }}
          disabled={locked || !preferred}
          onPress={() => {
            dismissComposerKeyboard()
            if (preferred) void choose(preferred.repository, preferred.runtimeId)
          }}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingHorizontal: 14,
            paddingVertical: 9,
            minHeight: 46,
            backgroundColor: isSelected ? colors.selection : 'transparent',
            opacity: locked || !preferred ? 0.45 : 1,
          }}
        >
          <View
            testID={isSelected ? 'Selected project icon' : undefined}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{
              width: 26,
              height: 26,
              borderRadius: 7,
              overflow: 'hidden',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: iconUri ? 'transparent' : projectIconColor(displayRepo),
            }}
          >
            {iconUri ? (
              <Image source={{ uri: iconUri }} style={{ width: 26, height: 26 }} />
            ) : (
              <Text style={{ fontSize: 10, color: colors.onSaturated, fontWeight: '700' }}>
                {projectIconInitials(displayRepo)}
              </Text>
            )}
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2, alignItems: 'flex-start' }}>
            <Text
              numberOfLines={1}
              style={{
                color: isSelected ? colors.accent : colors.text,
                fontSize: 15,
                lineHeight: 20,
                fontWeight: isSelected ? '600' : '500',
                textAlign: 'left',
              }}
            >
              {group.name}
            </Text>
            {identityError ? (
              <Text numberOfLines={1} style={[styles.error, { fontSize: 12, lineHeight: 16 }]}>
                {identityError}
              </Text>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                {!!branch && (
                  <Text
                    numberOfLines={1}
                    style={[styles.muted, { fontSize: 12, lineHeight: 16, flexShrink: 1 }]}
                  >
                    {branch}
                  </Text>
                )}
                {!!branch && (multipleMachines || !preferred) && (
                  <Text style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>·</Text>
                )}
                {(multipleMachines || !preferred) && (
                  <>
                    <RuntimeIcon icon={machineSource?.snapshot?.runtimeIcon} size={11} />
                    <Text
                      numberOfLines={1}
                      style={[styles.muted, { fontSize: 12, lineHeight: 16, flexShrink: 1 }]}
                    >
                      {machineText}
                    </Text>
                  </>
                )}
              </View>
            )}
          </View>
          {isSelected && <Icon name="check" size={16} color={colors.accent} />}
        </Pressable>
      </View>
    )
  }
  const projectListControl = prominent ? (
    <View style={{ width: '100%', gap: 6 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          minHeight: 36,
          paddingLeft: 14,
          paddingRight: 2,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text
            accessibilityRole="header"
            style={[
              styles.muted,
              {
                fontSize: 12,
                lineHeight: 16,
                fontWeight: '600',
                letterSpacing: 0.4,
                textTransform: 'uppercase',
                color: colors.muted,
              },
            ]}
          >
            {uiText('Projects')}
          </Text>
          {!chatOnly && allProjectGroups.length > 1 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText('Sort projects')}
              onPress={() => setSortBy((prev) => (prev === 'usage' ? 'name' : 'usage'))}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                minHeight: 32,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: designTokens.radius.control,
              }}
            >
              <Text
                style={{
                  color: colors.muted,
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: '500',
                }}
              >
                {sortBy === 'usage' ? uiText('Popular') : uiText('A–Z')}
              </Text>
            </Pressable>
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 1 }}>
          {serverControl}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Add project')}
            accessibilityState={{
              disabled: locked || !sources.some((source) => source.connected && source.snapshot),
            }}
            disabled={locked || !sources.some((source) => source.connected && source.snapshot)}
            onPress={() => {
              dismissComposerKeyboard()
              setMode('add-runtime')
              setQuery('')
              setError('')
              setOpen(true)
            }}
            style={{
              minWidth: 44,
              minHeight: 44,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: designTokens.radius.control,
              opacity:
                locked || !sources.some((source) => source.connected && source.snapshot) ? 0.45 : 1,
            }}
          >
            <Icon name="add" size={16} color={colors.muted} />
          </Pressable>
        </View>
      </View>
      <View
        style={{
          width: '100%',
          borderRadius: designTokens.radius.card,
          borderWidth: highContrast ? 1 : 0.5,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          overflow: 'hidden',
        }}
      >
        {!chatOnly && (allProjectGroups.length > 5 || query.length > 0) && (
          <View
            style={{
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderBottomWidth: 0.5,
              borderBottomColor: colors.border,
            }}
          >
            <SearchField
              label={uiText('Search projects')}
              placeholder={uiText('Search projects')}
              value={query}
              onChangeText={setQuery}
            />
          </View>
        )}
        <ScrollView
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          accessibilityLabel={uiText('Projects')}
          style={{ maxHeight: 220 }}
        >
          {(() => {
            if (sortBy === 'usage') {
              return matches.map((group, index) => prominentProjectRow(group, index > 0))
            }
            let rowIndex = 0
            return projectOrganizationSections(matches).map(({ name, projects }) => (
              <View key={name ?? ''}>
                {name && (
                  <Text
                    accessibilityRole="header"
                    style={[
                      styles.muted,
                      {
                        fontSize: 11,
                        fontWeight: '600',
                        paddingHorizontal: 12,
                        paddingTop: 10,
                        paddingBottom: 4,
                      },
                    ]}
                  >
                    {name}
                  </Text>
                )}
                {projects.map((group) => {
                  const showBorder = rowIndex > 0
                  rowIndex += 1
                  return prominentProjectRow(group, showBorder)
                })}
              </View>
            ))
          })()}
          {!chatOnly && !matches.length && (
            <View style={{ padding: 16, alignItems: 'center' }}>
              <Text style={styles.muted}>
                {query.trim() ? uiText('No matching projects.') : uiText('No projects yet.')}
              </Text>
            </View>
          )}
        </ScrollView>
        {busy && (
          <View
            style={{
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderTopWidth: 1,
              borderTopColor: colors.border,
            }}
          >
            <Text style={[styles.muted, { fontSize: 12 }]}>
              <InterfaceText>{'Selecting project…'}</InterfaceText>
            </Text>
          </View>
        )}
      </View>
    </View>
  ) : undefined
  return (
    <>
      {renderControls ? (
        renderControls(projectControl, serverControl, projectListControl)
      ) : (
        <View style={stacked ? { gap: 8 } : [styles.row, { gap: 8 }]}>
          {projectControl}
          {serverControl}
        </View>
      )}
      {open && !adding && !transferring && (
        <Sheet
          title={
            mode === 'projects'
              ? uiText('Project')
              : mode === 'add-runtime'
                ? uiText('Select runtime')
                : uiText('Server')
          }
          headerAction={
            mode === 'projects'
              ? {
                  label: uiText('Add project'),
                  icon: 'add',
                  disabled:
                    locked || !sources.some((source) => source.connected && source.snapshot),
                  onPress: () => setMode('add-runtime'),
                }
              : undefined
          }
          busy={busy}
          onClose={() => setOpen(false)}
        >
          {mode === 'projects' ? (
            <>
              {!prominent && scratch && projectRow(scratch)}
              {onAuto && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Scope mode')}
                  accessibilityState={{ selected: autoProject, disabled: locked || !onAuto }}
                  accessibilityHint={
                    !onAuto
                      ? uiText('Enable Scope on this computer to select projects automatically.')
                      : undefined
                  }
                  disabled={locked || !onAuto}
                  onPress={() => void chooseAuto()}
                  style={[styles.row, { padding: 12, minHeight: 48 }]}
                >
                  <Icon name="scope" size={18} />
                  <Text style={[styles.text, { flex: 1 }]}>{uiText('Scope')}</Text>
                  {autoProject && <Icon name="check" size={17} />}
                </Pressable>
              )}
              {!chatOnly && (
                <View style={[styles.row, { gap: 8 }]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <SearchField
                      label={uiText('Search projects')}
                      placeholder={uiText('Search projects')}
                      value={query}
                      onChangeText={setQuery}
                    />
                  </View>
                  {allProjectGroups.length > 1 && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={uiText('Sort projects')}
                      onPress={() => {
                        setSortExplicit(true)
                        setSortBy((prev) => (prev === 'usage' ? 'name' : 'usage'))
                      }}
                      style={{
                        minHeight: 44,
                        paddingHorizontal: 10,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: 10,
                        backgroundColor: colors.surface,
                      }}
                    >
                      <Text style={[styles.muted, { fontSize: 12, fontWeight: '500' }]}>
                        {sortBy === 'usage' ? uiText('Popular') : uiText('A–Z')}
                      </Text>
                    </Pressable>
                  )}
                </View>
              )}
              {sortBy === 'usage' && (sortExplicit || usageMap.size > 1)
                ? matches.map(projectRow)
                : projectOrganizationSections(matches).map(({ name, projects }) => (
                    <View key={name ?? ''}>
                      {name && (
                        <Text accessibilityRole="header" style={styles.muted}>
                          {name}
                        </Text>
                      )}
                      {projects.map(projectRow)}
                    </View>
                  ))}
              {!chatOnly && !matches.length && (
                <Text style={styles.muted}>
                  {query.trim() ? uiText('No matching projects.') : uiText('No projects yet.')}
                </Text>
              )}
            </>
          ) : mode === 'add-runtime' ? (
            <>
              <Text style={styles.muted}>
                <InterfaceText>{'Choose where to add the project.'}</InterfaceText>
              </Text>
              {sources.map((source) => (
                <Pressable
                  key={source.profile.id}
                  accessibilityRole="button"
                  accessibilityLabel={runtimeComputerName(source)}
                  accessibilityState={{ disabled: locked || !source.connected || !source.snapshot }}
                  disabled={locked || !source.connected || !source.snapshot}
                  onPress={() => setAdding(source.profile.id)}
                  style={[
                    styles.row,
                    {
                      padding: 12,
                      minHeight: 48,
                      borderRadius: 10,
                      opacity: source.connected && source.snapshot ? 1 : 0.45,
                    },
                  ]}
                >
                  <RuntimeIcon icon={source.snapshot?.runtimeIcon} size={18} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.text}>{runtimeComputerName(source)}</Text>
                    {!source.connected && <Text style={styles.muted}>{uiText('Offline')}</Text>}
                  </View>
                  <Icon name="down" size={14} />
                </Pressable>
              ))}
            </>
          ) : (
            <>
              <Text style={styles.muted}>
                {autoProject
                  ? uiText('Select projects automatically on')
                  : uiText('Run {value0} on', {
                      value0: selected?.kind === 'scratch' ? 'No Project' : selected?.name,
                    })}
              </Text>
              {sources.map((source) => {
                const target = (
                  source.profile.id === runtime.activeId
                    ? repositories
                    : (source.snapshot?.workspace.repositories ?? [])
                ).find((item) =>
                  autoProject || selected?.kind === 'scratch'
                    ? item.kind === 'scratch'
                    : selected?.gitIdentity
                      ? item.gitIdentity === selected.gitIdentity
                      : source.profile.id === runtime.activeId && item.id === value,
                )
                if (!target) return null
                const unavailable = !available(source) || !!target.gitIdentityError
                return (
                  <Pressable
                    key={source.profile.id}
                    accessibilityRole="button"
                    accessibilityLabel={runtimeComputerName(source)}
                    accessibilityState={{
                      selected: source.profile.id === runtime.activeId,
                      disabled: locked || unavailable,
                    }}
                    disabled={locked || unavailable}
                    onPress={() => void choose(target, source.profile.id, true)}
                    style={[
                      styles.row,
                      {
                        padding: 12,
                        minHeight: 48,
                        borderRadius: 10,
                        opacity: unavailable ? 0.45 : 1,
                      },
                    ]}
                  >
                    <RuntimeIcon icon={source.snapshot?.runtimeIcon} size={18} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.text}>{runtimeComputerName(source)}</Text>
                      {unavailable && (
                        <Text style={styles.muted}>
                          {!source.connected ? uiText('Offline') : target.gitIdentityError}
                        </Text>
                      )}
                    </View>
                    {source.profile.id === runtime.activeId && <Icon name="check" size={17} />}
                  </Pressable>
                )
              })}
            </>
          )}
          {mode === 'servers' && !autoProject && selected && selected.kind !== 'scratch' && (
            <Action
              secondary
              label={uiText('Add to another machine')}
              disabled={locked || !runtime.connected}
              onPress={() => setTransferring(true)}
            />
          )}
          {busy && (
            <Text style={styles.muted}>
              <InterfaceText>{'Selecting project…'}</InterfaceText>
            </Text>
          )}
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
        </Sheet>
      )}
      {transferring && selected && (
        <ProjectTransferDialog
          repository={selected}
          onClose={() => {
            setTransferring(false)
            setOpen(false)
          }}
        />
      )}
      {adding && (
        <RuntimeScope runtimeId={adding}>
          <AddProject
            onAdded={(repository) => {
              onAdded?.(repository, adding)
              void choose(repository, adding)
            }}
            onClose={() => {
              setAdding(null)
              setOpen(false)
            }}
          />
        </RuntimeScope>
      )}
      {!!error && !open && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </>
  )
}
