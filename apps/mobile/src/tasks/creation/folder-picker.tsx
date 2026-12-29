import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { projectIcon, projectIconColor, projectIconInitials } from '@dovo/protocol'
import { RuntimeIcon } from '../../ui/content/runtime-icon'
import type { ReactNode } from 'react'
import { useEffect, useMemo } from 'react'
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
import { Image, Pressable, View } from 'react-native'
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
import { ThreadScopeBar, type ThreadScope } from './thread-scope-bar'
import {
  diagnoseComputerStartBlocker,
  recommendEligibleComputer,
  computerCandidate,
  type ComputerSelectionRequirements,
} from './computer-eligibility'

/** The project's own icon, or its initials on its color. */
export function ProjectMark({ repository, size = 22 }: { repository: Repository; size?: number }) {
  const { colors } = useTheme()
  const icon = projectIcon(repository)
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.27,
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: icon ? 'transparent' : projectIconColor(repository),
      }}
    >
      {icon ? (
        <Image source={{ uri: icon }} style={{ width: size, height: size }} />
      ) : (
        <Text style={{ fontSize: size * 0.42, color: colors.onSaturated, fontWeight: '700' }}>
          {projectIconInitials(repository)}
        </Text>
      )}
    </View>
  )
}

export function FolderPicker({
  repositories,
  value,
  disabled = false,
  onChange,
  onAdded,
  allowMachineChange = true,
  requirements,
  allowOffline = false,
  chatOnly = false,
  onMoving,
  stacked = false,
  autoProject = false,
  onAuto,
  renderControls,
  openServersRef,
  present = (open) => open(),
}: {
  /** Places the project row, computer row and scope bar. The picker still owns their sheets. */
  renderControls?: (project: ReactNode, server: ReactNode, scope: ReactNode) => ReactNode
  /** Lets a sibling control open this picker's server sheet directly. */
  openServersRef?: { current: (() => void) | null }
  /** iOS presents one sheet at a time, so a surrounding sheet closes before a picker opens. */
  present?: (open: () => void) => void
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
  requirements?: ComputerSelectionRequirements
  /** Only for local draft configuration; remote mutations still need a connection. */
  allowOffline?: boolean
  onMoving?: (moving: boolean) => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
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
        {group.key === 'scratch' ? (
          <Icon name="noProject" size={18} />
        ) : (
          <ProjectMark repository={(preferred ?? group.entries[0]).repository} />
        )}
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
    present(() => {
      setMode(mode)
      setQuery('')
      setError('')
      setOpen(true)
    })
  }
  useEffect(() => {
    if (!openServersRef) return
    openServersRef.current = () => show('servers')
    return () => {
      openServersRef.current = null
    }
  })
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
  const projectLabel = autoProject
    ? onAuto
      ? 'Scope'
      : 'Scope (disabled)'
    : selected
      ? label(selected)
      : 'Choose project'
  const projectControl = (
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
            flex: stacked ? undefined : 1,
            flexWrap: 'nowrap',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 12,
            gap: 6,
            minHeight: 44,
            borderWidth: 0,
            borderRadius: 12,
            backgroundColor: colors.surface,
            opacity: locked ? 0.45 : 1,
          },
        ]}
      >
        <RuntimeIcon icon={runtime.snapshot?.runtimeIcon} size={18} />
        <Text numberOfLines={1} style={[styles.text, { flex: 1 }]}>
          {runtimeComputerName(runtime)}
        </Text>
        <Icon name="down" size={14} />
      </Pressable>
    ) : null
  const scratchEntry = scratch && preferredProjectEntry(scratch.entries, runtime.activeId)
  const scope: ThreadScope | undefined = autoProject
    ? 'auto'
    : selected?.kind === 'scratch'
      ? 'none'
      : selected
        ? 'project'
        : undefined
  const scopeControl = (
    <ThreadScopeBar
      scope={scope}
      projectName={selected?.name}
      autoAvailable={!!onAuto}
      disabled={locked}
      onProject={() => show('projects')}
      onAuto={() => void chooseAuto()}
      onNone={
        scratchEntry &&
        (() => {
          if (scope !== 'none') void choose(scratchEntry.repository, scratchEntry.runtimeId)
        })
      }
    />
  )
  return (
    <>
      {renderControls ? (
        renderControls(projectControl, serverControl, scopeControl)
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
              {scratch && projectRow(scratch)}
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
              {(() => {
                const targets = sources.map((source) => {
                  const sourceRepos =
                    source.profile.id === runtime.activeId
                      ? repositories
                      : (source.snapshot?.workspace.repositories ?? [])
                  const target = sourceRepos.find((item) =>
                    autoProject || selected?.kind === 'scratch'
                      ? item.kind === 'scratch'
                      : selected?.gitIdentity
                        ? item.gitIdentity === selected.gitIdentity
                        : source.profile.id === runtime.activeId && item.id === value,
                  )
                  return target
                })
                const serverCandidates = sources.map((source, index) =>
                  computerCandidate(source, targets[index]),
                )
                const needs = { ...requirements, projectName: selected?.name, requireProject: true }
                const recommendation = recommendEligibleComputer(serverCandidates, needs)
                return (
                  <>
                    {recommendation.recommended && multipleMachines && (
                      <Text style={styles.muted}>{recommendation.reason}</Text>
                    )}
                    {sources.map((source, idx) => {
                      const candidate = serverCandidates[idx]!
                      const target = targets[idx]
                      const diagnosis = diagnoseComputerStartBlocker(candidate, needs)
                      const unavailable =
                        !target ||
                        !!target.gitIdentityError ||
                        !available(source) ||
                        (!diagnosis.ok && !(allowOffline && diagnosis.kind === 'offline'))
                      const isRecommended =
                        recommendation.recommended?.runtimeId === source.profile.id
                      return (
                        <View key={source.profile.id} style={{ gap: 4 }}>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={runtimeComputerName(source)}
                            accessibilityState={{
                              selected: source.profile.id === runtime.activeId,
                              disabled: locked || unavailable,
                            }}
                            disabled={locked || unavailable}
                            onPress={() => {
                              if (target) void choose(target, source.profile.id, true)
                            }}
                            style={[
                              styles.row,
                              {
                                padding: 12,
                                minHeight: 48,
                                borderRadius: 10,
                                opacity: unavailable ? 0.55 : 1,
                              },
                            ]}
                          >
                            <RuntimeIcon icon={source.snapshot?.runtimeIcon} size={18} />
                            <View style={{ flex: 1 }}>
                              <Text style={styles.text}>
                                {runtimeComputerName(source)}
                                {isRecommended && multipleMachines ? uiText(' · Recommended') : ''}
                              </Text>
                              {!diagnosis.ok && (
                                <Text style={styles.muted}>{diagnosis.message}</Text>
                              )}
                            </View>
                            {source.profile.id === runtime.activeId && (
                              <Icon name="check" size={17} />
                            )}
                          </Pressable>
                          {!diagnosis.ok &&
                            diagnosis.kind === 'project-removed' &&
                            source.connected &&
                            selected &&
                            selected.kind !== 'scratch' && (
                              <Action
                                secondary
                                label={diagnosis.recovery.label}
                                disabled={locked}
                                onPress={() => setTransferring(true)}
                              />
                            )}
                        </View>
                      )
                    })}
                  </>
                )
              })()}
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
