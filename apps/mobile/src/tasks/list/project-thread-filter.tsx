import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeComputerName } from '@dovo/protocol'
import { projectMachineGroups, projectOrganizationSections } from '@dovo/protocol'
import { Pressable, View } from 'react-native'
import { useApplicationState } from '../../runtime/state/application-state'
import * as runtimeProvider from '../../runtime/connection/provider'
import { RuntimeScope } from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { sameArrayBy, useSelectedRuntime } from '../../runtime/connection/selector'
import { RepositoryCheckouts } from '../../scm/connections/repository-checkouts'
import { ProjectIconSettings } from '../../scm/connections/project-icon-settings'
import { ProjectOrganizationSettings } from '../../scm/connections/project-organization'
import { SearchField } from '../../ui/controls/field'
import { ProjectIcon } from '../../scm/connections/project-icon'
import { Icon } from '../../ui/controls/icon'
import { IconButton } from '../../ui/controls/icon-button'
import { Sheet } from '../../ui/layout/sheet'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'

export function ProjectThreadFilter({
  value,
  onChange,
  compact = false,
}: {
  value: string
  onChange: (key: string) => void
  /** Match the compact computer selector in the task list. */
  compact?: boolean
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()

  const [open, setOpen] = useApplicationState(false)
  const [query, setQuery] = useApplicationState('')
  const [settings, setSettings] = useApplicationState<string | null>(null)
  const [showArchived, setShowArchived] = useApplicationState(false)
  const selected = useSelectedRuntime(runtimeProvider, (runtime: Runtime) => {
    if (!value) return null
    const groups = projectMachineGroups(
      runtime.overviews.flatMap((entry) =>
        (entry.snapshot?.workspace.repositories ?? []).map((repository) => ({
          repository,
          runtimeId: entry.profile.id,
          entry,
          defaults: entry.snapshot?.defaults,
        })),
      ),
    )
    const match = groups.find((group) => group.key === value)
    if (!match) return null
    const repository = match.entries[0].repository
    return { name: match.name, repository }
  })
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('Filter threads by project')}
        onPress={() => {
          setOpen(true)
          setQuery('')
        }}
        style={({ pressed }) => ({
          minHeight: 44,
          flexDirection: 'row',
          gap: compact ? 6 : 8,
          alignItems: 'center',
          borderRadius: 8,
          backgroundColor: pressed ? colors.selection : 'transparent',
        })}
      >
        {selected && selected.repository.kind !== 'scratch' ? (
          <ProjectIcon repository={selected.repository} size={compact ? 16 : 20} />
        ) : (
          <Icon
            name={selected ? 'noProject' : 'folder'}
            size={compact ? 14 : 17}
            color={selected ? colors.text : colors.muted}
          />
        )}
        <Text
          numberOfLines={1}
          style={
            compact
              ? [
                  styles.muted,
                  {
                    flex: 1,
                    color: selected ? colors.text : colors.muted,
                  },
                ]
              : [styles.text, { flex: 1 }]
          }
        >
          {selected?.name ?? uiText('All projects')}
        </Text>
        <Icon name={compact ? 'next' : 'down'} size={compact ? 11 : 13} color={colors.muted} />
      </Pressable>
      {(open || settings !== null) && (
        <ProjectThreadFilterSheets
          value={value}
          onChange={onChange}
          open={open}
          setOpen={setOpen}
          query={query}
          setQuery={setQuery}
          settings={settings}
          setSettings={setSettings}
          showArchived={showArchived}
          setShowArchived={setShowArchived}
        />
      )}
    </>
  )
}

function ProjectThreadFilterSheets({
  value,
  onChange,
  open,
  setOpen,
  query,
  setQuery,
  settings,
  setSettings,
  showArchived,
  setShowArchived,
}: {
  value: string
  onChange: (key: string) => void
  open: boolean
  setOpen: (value: boolean) => void
  query: string
  setQuery: (value: string) => void
  settings: string | null
  setSettings: (value: string | null) => void
  showArchived: boolean
  setShowArchived: (value: boolean) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const overviews = useSelectedRuntime(
    runtimeProvider,
    (runtime: Runtime) =>
      runtime.overviews.map((entry) => ({
        profile: entry.profile,
        connected: entry.connected,
        runtimeHost: entry.snapshot?.runtimeHost,
        repositories: entry.snapshot?.workspace.repositories,
        defaults: entry.snapshot?.defaults,
        projectOrganizationSupported: entry.snapshot?.projectOrganizationSupported,
      })),
    (a, b) =>
      sameArrayBy(
        a,
        b,
        (left, right) =>
          left.profile === right.profile &&
          left.connected === right.connected &&
          left.runtimeHost === right.runtimeHost &&
          left.repositories === right.repositories &&
          left.defaults === right.defaults &&
          left.projectOrganizationSupported === right.projectOrganizationSupported,
      ),
  )
  const groups = projectMachineGroups(
    overviews.flatMap((entry) =>
      (entry.repositories ?? []).map((repository) => ({
        repository,
        runtimeId: entry.profile.id,
        entry,
        defaults: entry.defaults,
      })),
    ),
  )
  const managed = groups.find((group) => group.key === settings)
  const visible = groups.filter((group) =>
    `${group.name} ${group.organization ?? ''} ${group.identity ?? ''} ${group.entries.map(({ entry }) => runtimeComputerName({ profile: entry.profile, snapshot: entry.runtimeHost ? { runtimeHost: entry.runtimeHost } : null })).join(' ')}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  const archived = visible.filter((group) => group.archived)
  const organizer =
    managed?.entries.find(
      ({ entry, repository }) =>
        entry.connected && !repository.gitIdentityError && entry.projectOrganizationSupported,
    ) ?? managed?.entries.find(({ entry }) => entry.connected)
  const choose = (key: string) => {
    onChange(key)
    setOpen(false)
    setQuery('')
  }
  const row = (group: (typeof groups)[number]) => (
    <View
      key={group.key}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 10,
        backgroundColor: value === group.key ? colors.elevated : 'transparent',
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: value === group.key }}
        onPress={() => choose(group.key)}
        style={({ pressed }) => ({
          minHeight: 52,
          flex: 1,
          minWidth: 0,
          paddingHorizontal: 8,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          borderRadius: 8,
          backgroundColor: pressed ? colors.selection : 'transparent',
        })}
      >
        {group.entries[0].repository.kind === 'scratch' ? (
          <Icon name="noProject" size={18} color={colors.muted} />
        ) : (
          <ProjectIcon repository={group.entries[0].repository} />
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={styles.text}>
            {group.name}
            {group.pinned ? uiText(' · Pinned') : ''}
          </Text>
          <Text numberOfLines={1} style={styles.muted}>
            {group.entries[0].repository.kind === 'scratch'
              ? uiText('Conversations without a project')
              : (group.identity ?? uiText('Local repository'))}
          </Text>
        </View>
      </Pressable>
      <Icon name="device" size={15} color={colors.muted} />
      <IconButton
        label={uiText('Settings for {value0}', { value0: group.name })}
        icon="settings"
        variant="plain"
        onPress={() => {
          setOpen(false)
          setSettings(group.key)
        }}
      />
    </View>
  )
  return (
    <>
      {open && (
        <Sheet title={uiText('Projects')} onClose={() => setOpen(false)}>
          <SearchField label={uiText('Search projects')} value={query} onChangeText={setQuery} />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: !value }}
            onPress={() => choose('')}
            style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10 }}
          >
            <Icon name="folder" size={20} color={colors.muted} />
            <Text style={[styles.text, { flex: 1 }]}>
              <InterfaceText>{'All projects'}</InterfaceText>
            </Text>
            {!value && <Icon name="check" size={16} color={colors.muted} />}
          </Pressable>
          {projectOrganizationSections(visible.filter((group) => !group.archived)).map(
            ({ name, projects }) => (
              <View key={name ?? ''}>
                {name && (
                  <Text accessibilityRole="header" style={styles.muted}>
                    {name}
                  </Text>
                )}
                {projects.map(row)}
              </View>
            ),
          )}
          {archived.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showArchived || !!query.trim() }}
              onPress={() => setShowArchived(!showArchived)}
              style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 }}
            >
              <Icon name="archive" size={18} color={colors.muted} />
              <Text style={[styles.muted, { flex: 1 }]}>
                <InterfaceText values={{ value0: archived.length }}>
                  {'Archived ({value0})'}
                </InterfaceText>
              </Text>
              <Icon
                name={showArchived || query.trim() ? 'down' : 'next'}
                size={13}
                color={colors.muted}
              />
            </Pressable>
          )}
          {(showArchived || !!query.trim()) && archived.map(row)}
          {!visible.length && (
            <Text style={styles.muted}>
              <InterfaceText>{'No matching projects.'}</InterfaceText>
            </Text>
          )}
        </Sheet>
      )}
      {managed && (
        <Sheet
          title={uiText('{value0} settings', { value0: managed.name })}
          onClose={() => setSettings(null)}
        >
          {managed.entries[0].repository.kind !== 'scratch' &&
            (organizer ? (
              <RuntimeScope runtimeId={organizer.entry.profile.id}>
                <ProjectOrganizationSettings repository={organizer.repository} />
              </RuntimeScope>
            ) : (
              <Text style={styles.muted}>
                <InterfaceText>
                  {'Reconnect a computer with this project to pin or archive it.'}
                </InterfaceText>
              </Text>
            ))}
          {managed.entries.map(({ repository, entry }) => (
            <RuntimeScope key={`${entry.profile.id}:${repository.id}`} runtimeId={entry.profile.id}>
              <View style={{ gap: 8 }}>
                <Text style={styles.text}>
                  {runtimeComputerName(entry)}
                  {entry.connected ? '' : uiText(' · Offline')}
                </Text>
                <Text style={styles.muted}>{repository.path}</Text>
                {entry.connected ? (
                  <>
                    {repository.kind !== 'scratch' && (
                      <ProjectIconSettings repository={repository} />
                    )}
                    <RepositoryCheckouts repository={repository} />
                  </>
                ) : (
                  <Text style={styles.muted}>
                    <InterfaceText>
                      {'Reconnect this machine to edit its project settings.'}
                    </InterfaceText>
                  </Text>
                )}
              </View>
            </RuntimeScope>
          ))}
        </Sheet>
      )}
    </>
  )
}
