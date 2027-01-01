import { InterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeIconName } from '../runtime/connection/runtime-icon-name'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { contentColumn } from '../ui/layout/content-column'
import { EmptyState } from '../ui/content/empty-state'
import { useNavigation } from '../shell/navigation'
import {
  projectDisplayName,
  projectIcon,
  projectIconColor,
  projectIconInitials,
  projectOrganizationSections,
  runtimeComputerName,
} from '@dovo/protocol'
import { Fragment, useEffect } from 'react'
import { Image, Pressable, View } from 'react-native'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { Icon } from '../ui/controls/icon'
import { mobileWorkflow, nativeEffect } from '../runtime/state/native-effect'
import { Effect } from 'effect'
import { useApplicationState } from '../runtime/state/application-state'
import { validationMessages } from '@dovo/protocol'
import { decodeResult } from '@dovo/protocol'
import { Sheet } from '../ui/layout/sheet'
import { backToCollection } from '../shell/source-route'
import { RepositoryCheckouts } from '../scm/connections/repository-checkouts'
import { DirectoryPicker } from '../scm/connections/directory-picker'
import { GithubRepositoryPicker } from '../scm/connections/github-repository-picker'
import { CreateGithub } from '../scm/connections/create-github'
import { suggestedProjectName } from '../scm/connections/project-name'
import { Text } from '../ui/content/text'
import {
  addRepositorySchema,
  githubOwnersSchema,
  projectFolderSlug,
  repositorySchema,
  type GithubOwners,
  type RuntimeOverview,
} from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import { RuntimeScope, useRuntime } from '../runtime/connection/provider'
import { sameArrayBy, useSelectedRuntime } from '../runtime/connection/selector'
import { Action } from '../ui/controls/action'
import { Choice } from '../ui/controls/choice'
import { Field } from '../ui/controls/field'
import { Switch } from '../ui/controls/switch'
import { useTheme } from '../ui/theme'
import { useAction } from '../ui/controls/use-action'
import { CreationTarget } from '../runtime/connection/creation-target'
import { clientScopeKey, runClientEffect } from '@dovo/client-runtime'
import { ScreenHeader } from '../ui/layout/screen-header'
import { DeleteProjectAction } from '../scm/connections/project-deletion'
import { CreateOrganization } from '../scm/connections/create-organization'
import { MobileWorkspaceMigrationWizard } from '../scm/connections/workspace-migration-wizard'
function sameProjectsOverview(a: RuntimeOverview, b: RuntimeOverview): boolean {
  if (a === b) return true
  return (
    a.profile === b.profile &&
    a.connected === b.connected &&
    Boolean(a.snapshot) === Boolean(b.snapshot) &&
    a.snapshot?.runtimeHost === b.snapshot?.runtimeHost &&
    a.snapshot?.organizationSettingsSupported === b.snapshot?.organizationSettingsSupported &&
    a.snapshot?.workspace.repositories === b.snapshot?.workspace.repositories
  )
}
const selectProjectsOverviews = (runtime: ReturnType<typeof useRuntime>) => runtime.overviews
const sameProjectsOverviews = (a: readonly RuntimeOverview[], b: readonly RuntimeOverview[]) =>
  sameArrayBy(a, b, sameProjectsOverview)

export default function RepositoriesScreen() {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5

  const overviews = useSelectedRuntime(
    runtimeProvider,
    selectProjectsOverviews,
    sameProjectsOverviews,
  )
  const { navigate } = useNavigation()
  const [adding, setAdding] = useApplicationState(false)
  const [organizationRuntime, setOrganizationRuntime] = useApplicationState<string | null>(null)
  const [expandedProjects, setExpandedProjects] = useApplicationState<Record<string, boolean>>({})
  const toggleProject = (key: string) =>
    setExpandedProjects((current) => ({ ...current, [key]: !current[key] }))
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={uiText('Projects')}
        scrollUnder
        onBack={() => backToCollection('/')}
        buttons={[
          {
            label: uiText('Add project'),
            icon: 'add',
            disabled: !overviews.some((entry) => entry.connected && entry.snapshot),
            onPress: () => setAdding(true),
          },
        ]}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, contentColumn.collection]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {adding && (
          <CreationTarget title={uiText('Add project')} onClose={() => setAdding(false)}>
            {() => <AddProject onClose={() => setAdding(false)} />}
          </CreationTarget>
        )}

        {!overviews.length && (
          <EmptyState
            icon="projects"
            title={uiText('Connect a computer')}
            description={uiText(
              'Link a computer to see its projects and start working with files and threads.',
            )}
            action={
              <Action
                label={uiText('Open computer settings')}
                onPress={() => navigate('settings')}
              />
            }
          />
        )}

        {overviews.map((entry) => (
          <RuntimeScope key={clientScopeKey(entry.profile.connection)} runtimeId={entry.profile.id}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                paddingTop: 6,
                paddingBottom: 2,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                <View
                  style={{
                    width: 5,
                    height: 5,
                    borderRadius: 2.5,
                    backgroundColor: entry.connected ? colors?.success : colors?.muted,
                  }}
                />
                <Icon
                  name={runtimeIconName(entry.snapshot?.runtimeIcon)}
                  size={14}
                  color={colors?.muted}
                />
                <Text
                  accessibilityRole="header"
                  style={[
                    styles.muted,
                    {
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: '600',
                    },
                  ]}
                >
                  {runtimeComputerName(entry)}
                  {entry.connected ? '' : uiText(' · Offline')}
                </Text>
              </View>
              {entry.snapshot?.organizationSettingsSupported && (
                <Action
                  secondary
                  label={uiText('New organization')}
                  disabled={!entry.connected}
                  onPress={() => setOrganizationRuntime(entry.profile.id)}
                />
              )}
            </View>
            {entry.snapshot?.organizationSettingsSupported &&
              organizationRuntime === entry.profile.id && (
                <CreateOrganization onClose={() => setOrganizationRuntime(null)} />
              )}
            {!entry.snapshot?.workspace.repositories.length && (
              <EmptyState
                icon="projects"
                title={
                  entry.connected
                    ? entry.snapshot
                      ? uiText('No projects yet')
                      : uiText('Loading projects…')
                    : uiText('Projects unavailable')
                }
                description={
                  entry.connected && entry.snapshot
                    ? uiText(
                        'Add a project to start working with files and threads on this computer.',
                      )
                    : entry.connected
                      ? uiText('Loading projects from this computer.')
                      : uiText('Connect this computer to load its projects.')
                }
                action={
                  entry.connected &&
                  !!entry.snapshot &&
                  overviews.length === 1 && (
                    <Action label={uiText('Add project')} onPress={() => setAdding(true)} />
                  )
                }
              />
            )}
            {projectOrganizationSections(entry.snapshot?.workspace.repositories ?? []).map(
              ({ name, projects }) => (
                <Fragment key={name ?? ''}>
                  {name && (
                    <Text
                      accessibilityRole="header"
                      style={[
                        styles.muted,
                        {
                          fontSize: 12,
                          lineHeight: 16,
                          fontWeight: '600',
                          paddingTop: 6,
                        },
                      ]}
                    >
                      {name}
                    </Text>
                  )}
                  <View
                    style={{
                      borderTopWidth: hairline,
                      borderTopColor: colors.border,
                    }}
                  >
                    {projects.map((repository) => {
                      const projectKey = `${entry.profile.id}:${repository.id}`
                      const expanded = Boolean(expandedProjects[projectKey])
                      const iconUri = projectIcon(repository)
                      const subtitle = [repository.branch, repository.path]
                        .filter(Boolean)
                        .join(' · ')
                      return (
                        <View
                          key={repository.id}
                          style={{
                            borderBottomWidth: hairline,
                            borderBottomColor: colors.border,
                          }}
                        >
                          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityState={{ expanded }}
                              onPress={() => toggleProject(projectKey)}
                              style={({ pressed }) => ({
                                flex: 1,
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 10,
                                minHeight: 48,
                                paddingVertical: 9,
                                borderRadius: 8,
                                backgroundColor: pressed ? colors.selection : 'transparent',
                              })}
                            >
                              <View
                                style={{
                                  width: 26,
                                  height: 26,
                                  borderRadius: 7,
                                  overflow: 'hidden',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  backgroundColor:
                                    repository.kind === 'scratch'
                                      ? colors.elevated
                                      : projectIconColor(repository),
                                  flexShrink: 0,
                                }}
                              >
                                {iconUri ? (
                                  <Image
                                    accessible={false}
                                    source={{ uri: iconUri }}
                                    style={{ width: '100%', height: '100%' }}
                                  />
                                ) : repository.kind === 'scratch' ? (
                                  <Icon name="chat" size={14} color={colors.muted} />
                                ) : (
                                  <Text
                                    style={{
                                      color: colors.onSaturated,
                                      fontSize: 11,
                                      fontWeight: '700',
                                    }}
                                  >
                                    {projectIconInitials(repository)}
                                  </Text>
                                )}
                              </View>
                              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                                <Text
                                  numberOfLines={1}
                                  style={[styles.text, { fontSize: 15, fontWeight: '500' }]}
                                >
                                  {projectDisplayName(repository)}
                                </Text>
                                {!!subtitle && (
                                  <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
                                    {subtitle}
                                  </Text>
                                )}
                              </View>
                              <Icon
                                name={expanded ? 'down' : 'next'}
                                size={12}
                                color={colors.muted}
                              />
                            </Pressable>
                            <DeleteProjectAction repository={repository} />
                          </View>
                          {expanded && (
                            <View style={{ gap: 8, paddingBottom: 12 }}>
                              <RepositoryCheckouts repository={repository} />
                            </View>
                          )}
                        </View>
                      )
                    })}
                  </View>
                </Fragment>
              ),
            )}
          </RuntimeScope>
        ))}
      </ScrollView>
    </View>
  )
}

function defaultParentDirectory(repositories: readonly { path: string; kind?: string }[]) {
  const existing = repositories.find(
    (repo) => repo.kind !== 'scratch' && repo.kind !== 'folder' && repo.path.includes('/'),
  )
  if (!existing) return ''
  const parts = existing.path.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts.length > 2 ? parts.slice(0, -1).join('/') : ''
}

export function AddProject({
  onClose,
  initialSource,
  onAdded,
}: {
  onClose: () => void
  initialSource?: 'new' | 'dovo' | 'local' | 'github'
  onAdded?: (repository: import('@dovo/protocol').Repository) => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()

  const { profile, snapshot, connected, connection, callEffect, readEffect } = useRuntime()
  const { busy, error, act } = useAction()
  const projectCreationSupported = snapshot?.projectCreationSupported === true
  const resolvedInitialSource = (() => {
    if (initialSource) {
      if (initialSource === 'new' && !projectCreationSupported) return 'dovo'
      return initialSource
    }
    return projectCreationSupported ? 'new' : 'dovo'
  })()
  const suggestedParent = defaultParentDirectory(snapshot?.workspace.repositories ?? [])
  const [customName, setName] = useApplicationState<string | null>(null)
  const [path, setPath] = useApplicationState('')
  const [source, setSource] = useApplicationState<'new' | 'dovo' | 'local' | 'github' | 'migrate'>(
    resolvedInitialSource,
  )
  const [repository, setRepository] = useApplicationState('')
  const [directory, setDirectory] = useApplicationState(suggestedParent)
  const [locationMode, setLocationMode] = useApplicationState<'dovo' | 'custom'>(
    suggestedParent ? 'custom' : 'dovo',
  )
  const [customFolderName, setCustomFolderName] = useApplicationState<string | null>(null)
  const [initGit, setInitGit] = useApplicationState(true)
  const [createReadme, setCreateReadme] = useApplicationState(true)
  const [alsoCreateGithub, setAlsoCreateGithub] = useApplicationState(false)
  const [githubOwner, setGithubOwner] = useApplicationState('')
  const [githubOwners, setGithubOwners] = useApplicationState<GithubOwners | null>(null)
  const [githubOwnersError, setGithubOwnersError] = useApplicationState('')
  const [customGithubName, setCustomGithubName] = useApplicationState<string | null>(null)
  const [githubVisibility, setGithubVisibility] = useApplicationState<'private' | 'public'>(
    'private',
  )
  const [githubDescription, setGithubDescription] = useApplicationState('')
  const [githubPush, setGithubPush] = useApplicationState(true)
  const [picker, setPicker] = useApplicationState<'directory' | 'github' | null>(null)
  const name =
    customName ??
    (source === 'dovo' || source === 'new'
      ? ''
      : suggestedProjectName(source === 'local' ? path : repository))
  const slug = name.trim() ? projectFolderSlug(name) : ''
  const effectiveFolderName = (customFolderName ?? slug).trim()
  const effectiveGithubRepoName = (customGithubName ?? effectiveFolderName).trim()
  const effectiveGithubFullName =
    githubOwner && effectiveGithubRepoName && !effectiveGithubRepoName.includes('/')
      ? `${githubOwner}/${effectiveGithubRepoName}`
      : effectiveGithubRepoName

  useEffect(() => {
    if (!projectCreationSupported || !connected || source !== 'new' || !alsoCreateGithub) return
    let alive = true
    setGithubOwnersError('')
    void runClientEffect(
      readEffect('/api/scm/repositories/github/owners', {}, githubOwnersSchema).pipe(
        Effect.flatMap((result) =>
          nativeEffect(() => {
            if (!alive) return
            setGithubOwners(result)
            setGithubOwner((current) => current || result.login)
          }),
        ),
        Effect.catch((cause: unknown) =>
          nativeEffect(() => {
            if (alive) setGithubOwnersError(cause instanceof Error ? cause.message : String(cause))
          }),
        ),
      ),
    )
    return () => {
      alive = false
    }
  }, [projectCreationSupported, connected, source, alsoCreateGithub, readEffect])

  const previewDestination =
    effectiveFolderName &&
    (locationMode === 'custom' && directory.trim()
      ? `${directory.trim().replace(/[\\/]+$/, '')}/${effectiveFolderName}`
      : `~/.dovo/projects/${effectiveFolderName}`)
  return (
    <Sheet
      scrollable={!picker}
      title={
        picker === 'directory'
          ? uiText('Choose folder')
          : picker === 'github'
            ? uiText('Choose repository')
            : uiText('Add project')
      }
      busy={busy}
      onClose={onClose}
    >
      {picker === 'directory' ? (
        <DirectoryPicker
          key={connection?.address}
          initialPath={source === 'local' || source === 'migrate' ? path : directory}
          onClose={() => setPicker(null)}
          onSelect={(selected) => {
            ;(source === 'local' || source === 'migrate' ? setPath : setDirectory)(selected)
            if (source === 'local') setName((current) => (current?.trim() ? current : null))
            if (source === 'new') setLocationMode('custom')
            setPicker(null)
          }}
        />
      ) : picker === 'github' ? (
        <GithubRepositoryPicker
          key={connection?.address}
          onClose={() => setPicker(null)}
          onSelect={(selected) => {
            setRepository(selected.fullName)
            setName((current) => (current?.trim() ? current : null))
            setPicker(null)
          }}
        />
      ) : (
        <View style={{ gap: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: connected ? colors?.success : colors?.muted,
              }}
            />
            <Text style={[styles.muted, { fontSize: 12, fontWeight: '500' }]}>
              {runtimeComputerName({ profile, snapshot })}
            </Text>
          </View>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: 4,
              padding: 4,
              borderRadius: 12,
              backgroundColor: colors?.elevated,
              borderWidth: highContrast ? 1 : 0.5,
              borderColor: colors?.border,
            }}
          >
            {(
              [
                projectCreationSupported
                  ? { id: 'new' as const, label: uiText('New project') }
                  : { id: 'dovo' as const, label: uiText('Dovo Project') },
                { id: 'local' as const, label: uiText('Local path') },
                { id: 'github' as const, label: 'GitHub' },
                ...(snapshot?.workspaceMigrationSupported
                  ? [{ id: 'migrate' as const, label: uiText('Import Orca / Conductor') }]
                  : []),
              ] as const
            ).map((item) => {
              const active = source === item.id
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  accessibilityState={{ selected: active, disabled: busy }}
                  disabled={busy}
                  onPress={() => setSource(item.id)}
                  style={({ pressed }) => ({
                    flexGrow: 1,
                    minHeight: 44,
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    borderRadius: 9,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: active
                      ? colors?.surface
                      : pressed
                        ? colors?.selection
                        : 'transparent',
                    borderWidth: active ? (highContrast ? 1 : 0.5) : 0,
                    borderColor: colors?.border,
                    opacity: busy ? 0.45 : 1,
                  })}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 13,
                      fontWeight: active ? '600' : '500',
                      color: active ? colors?.text : colors?.muted,
                    }}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              )
            })}
          </View>
          {source === 'migrate' ? (
            <MobileWorkspaceMigrationWizard
              directoryPath={path}
              onDirectoryPathChange={setPath}
              onBrowse={() => setPicker('directory')}
            />
          ) : (
            <View style={{ gap: 14 }}>
              <Text style={[styles.muted, { fontSize: 13, lineHeight: 18 }]}>
                {source === 'new'
                  ? alsoCreateGithub
                    ? uiText(
                        'Creates the folder on this computer, initializes Git, creates the GitHub repository via gh, and adds it as a project.',
                      )
                    : uiText('Creates a fresh folder on this computer and adds it as a project.')
                  : source === 'dovo'
                    ? uiText(
                        'Dovo creates a folder in ~/.dovo/projects on this computer. Chats in this project share its files. No Git setup needed.',
                      )
                    : uiText('Choose a folder on this computer.')}
              </Text>
              <Field
                label={uiText('Project name')}
                value={name}
                onChangeText={setName}
                editable={!busy}
                placeholder={uiText('my-project')}
              />
              {source === 'new' && (
                <View style={{ gap: 12 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      gap: 4,
                      padding: 4,
                      borderRadius: 12,
                      backgroundColor: colors?.elevated,
                      borderWidth: highContrast ? 1 : 0.5,
                      borderColor: colors?.border,
                    }}
                  >
                    {(
                      [
                        { id: 'dovo' as const, label: '~/.dovo/projects' },
                        { id: 'custom' as const, label: uiText('Custom folder') },
                      ] as const
                    ).map((option) => {
                      const active = locationMode === option.id
                      return (
                        <Pressable
                          key={option.id}
                          accessibilityRole="button"
                          accessibilityLabel={option.label}
                          accessibilityState={{ selected: active, disabled: busy }}
                          disabled={busy}
                          onPress={() => setLocationMode(option.id)}
                          style={({ pressed }) => ({
                            flex: 1,
                            minHeight: 44,
                            paddingHorizontal: 10,
                            borderRadius: 9,
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: active
                              ? colors?.surface
                              : pressed
                                ? colors?.selection
                                : 'transparent',
                            borderWidth: active ? (highContrast ? 1 : 0.5) : 0,
                            borderColor: colors?.border,
                            opacity: busy ? 0.45 : 1,
                          })}
                        >
                          <Text
                            numberOfLines={1}
                            style={{
                              fontSize: 13,
                              fontWeight: active ? '600' : '500',
                              color: active ? colors?.text : colors?.muted,
                            }}
                          >
                            {option.label}
                          </Text>
                        </Pressable>
                      )
                    })}
                  </View>
                  {locationMode === 'custom' && (
                    <View style={{ gap: 8 }}>
                      <Field
                        label={uiText('Parent folder on runtime host')}
                        value={directory}
                        onChangeText={setDirectory}
                        editable={!busy}
                        autoCorrect={false}
                        placeholder="~/Code"
                      />
                      <Action
                        label={uiText('Browse runtime folders…')}
                        secondary
                        disabled={!connected || busy}
                        onPress={() => setPicker('directory')}
                      />
                    </View>
                  )}
                  <Field
                    label={uiText('Folder name')}
                    value={customFolderName ?? slug}
                    onChangeText={setCustomFolderName}
                    editable={!busy}
                    autoCorrect={false}
                    placeholder={uiText('my-project')}
                  />
                  {!!previewDestination && (
                    <Text style={[styles.muted, { fontSize: 12 }]} numberOfLines={2}>
                      {uiText('Creates {value0}', { value0: previewDestination })}
                    </Text>
                  )}
                  <View
                    style={{
                      borderRadius: 12,
                      backgroundColor: colors?.surface,
                      borderWidth: highContrast ? 1 : 0.5,
                      borderColor: colors?.border,
                      overflow: 'hidden',
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        paddingHorizontal: 14,
                        paddingVertical: 10,
                      }}
                    >
                      <Text style={[styles.text, { flex: 1, fontSize: 14 }]}>
                        {uiText('Initialize Git repository (main)')}
                      </Text>
                      <Switch
                        accessibilityLabel={uiText('Initialize Git repository (main)')}
                        value={initGit || alsoCreateGithub}
                        disabled={busy || alsoCreateGithub}
                        onValueChange={setInitGit}
                      />
                    </View>
                    <View
                      style={{
                        height: 0.5,
                        marginLeft: 14,
                        backgroundColor: colors?.border,
                      }}
                    />
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        paddingHorizontal: 14,
                        paddingVertical: 10,
                      }}
                    >
                      <Text style={[styles.muted, { flex: 1, fontSize: 14 }]}>
                        {uiText('Create starter README.md')}
                      </Text>
                      <Switch
                        accessibilityLabel={uiText('Create starter README.md')}
                        value={createReadme}
                        disabled={busy}
                        onValueChange={setCreateReadme}
                      />
                    </View>
                    <View
                      style={{
                        height: 0.5,
                        marginLeft: 14,
                        backgroundColor: colors?.border,
                      }}
                    />
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        paddingHorizontal: 14,
                        paddingVertical: 10,
                      }}
                    >
                      <Text style={[styles.text, { flex: 1, fontSize: 14 }]}>
                        {uiText('Also create on GitHub')}
                      </Text>
                      <Switch
                        accessibilityLabel={uiText('Also create on GitHub')}
                        value={alsoCreateGithub}
                        disabled={busy}
                        onValueChange={(enabled) => {
                          setAlsoCreateGithub(enabled)
                          if (enabled) setInitGit(true)
                        }}
                      />
                    </View>
                  </View>
                  {alsoCreateGithub && (
                    <View
                      style={{
                        gap: 10,
                        padding: 12,
                        borderRadius: 12,
                        backgroundColor: colors?.surface,
                        borderWidth: highContrast ? 1 : 0.5,
                        borderColor: colors?.border,
                      }}
                    >
                      {githubOwners ? (
                        <Choice
                          label={uiText('GitHub owner')}
                          value={githubOwner || githubOwners.login}
                          disabled={busy}
                          onChange={setGithubOwner}
                          items={[
                            {
                              id: githubOwners.login,
                              name: `${githubOwners.login} (${uiText('personal')})`,
                            },
                            ...githubOwners.organizations.map((org) => ({ id: org, name: org })),
                          ]}
                        />
                      ) : githubOwnersError ? (
                        <Text style={styles.muted}>{githubOwnersError}</Text>
                      ) : null}
                      <Field
                        label={
                          githubOwners
                            ? uiText('Repository name')
                            : uiText('Repository name or owner/name')
                        }
                        value={customGithubName ?? effectiveFolderName}
                        onChangeText={setCustomGithubName}
                        editable={!busy}
                        autoCorrect={false}
                        placeholder={uiText('my-project')}
                      />
                      <Choice
                        label={uiText('Visibility')}
                        value={githubVisibility}
                        disabled={busy}
                        onChange={(value) =>
                          setGithubVisibility(value === 'public' ? 'public' : 'private')
                        }
                        items={[
                          { id: 'private', name: uiText('Private') },
                          { id: 'public', name: uiText('Public: visible to everyone') },
                        ]}
                      />
                      <Field
                        label={uiText('Description (optional)')}
                        value={githubDescription}
                        onChangeText={setGithubDescription}
                        editable={!busy}
                        placeholder={uiText('Short repository description')}
                      />
                      <View
                        style={[
                          styles.row,
                          { alignItems: 'center', justifyContent: 'space-between', gap: 12 },
                        ]}
                      >
                        <Text style={[styles.muted, { flex: 1 }]}>
                          {uiText('Create initial commit and push to origin')}
                        </Text>
                        <Switch
                          accessibilityLabel={uiText('Create initial commit and push to origin')}
                          value={githubPush}
                          disabled={busy}
                          onValueChange={setGithubPush}
                        />
                      </View>
                    </View>
                  )}
                </View>
              )}
              {source === 'github' && (
                <>
                  <View style={[styles.row, { flexWrap: 'wrap' }]}>
                    <Action
                      label={uiText('Choose from GitHub…')}
                      secondary
                      disabled={!connected || busy}
                      onPress={() => setPicker('github')}
                    />
                    {projectCreationSupported && (
                      <Action
                        label={uiText('Create new GitHub repo')}
                        secondary
                        disabled={!connected || busy}
                        onPress={() => {
                          setSource('new')
                          setInitGit(true)
                          setAlsoCreateGithub(true)
                        }}
                      />
                    )}
                  </View>
                  <Field
                    label={uiText('GitHub repository')}
                    value={repository}
                    onChangeText={setRepository}
                    editable={!busy}
                    autoCorrect={false}
                    placeholder={uiText('owner/repo or https://github.com/owner/repo')}
                  />
                </>
              )}
              {source === 'local' && (
                <CreateGithub path={path} defaultName={name} disabled={busy} />
              )}
              {source !== 'dovo' && source !== 'new' && (
                <>
                  <Field
                    label={
                      source === 'local'
                        ? uiText('Local path on runtime host')
                        : uiText('Clone parent folder on runtime host')
                    }
                    value={source === 'local' ? path : directory}
                    onChangeText={source === 'local' ? setPath : setDirectory}
                    editable={!busy}
                    autoCorrect={false}
                    placeholder={source === 'local' ? '~/Code/my-project' : '~/Code'}
                  />
                  <Action
                    label={uiText('Browse runtime folders…')}
                    secondary
                    disabled={!connected || busy}
                    onPress={() => setPicker('directory')}
                  />
                </>
              )}
              {source === 'github' && (
                <Text style={styles.muted}>
                  <InterfaceText>
                    {
                      'Creates a new folder named after the repository inside this existing parent folder. Private repositories require Git credentials on the host.'
                    }
                  </InterfaceText>
                </Text>
              )}
              {!!error && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {error}
                </Text>
              )}
              <Action
                label={
                  busy
                    ? uiText('Working…')
                    : source === 'new'
                      ? alsoCreateGithub
                        ? uiText('Create project & GitHub repo')
                        : uiText('Create project')
                      : source === 'dovo'
                        ? uiText('Create project')
                        : source === 'github'
                          ? uiText('Clone and add repository')
                          : uiText('Add repository')
                }
                disabled={
                  !connected ||
                  busy ||
                  !name.trim() ||
                  (source === 'new' &&
                    ((locationMode === 'custom' && !directory.trim()) ||
                      (alsoCreateGithub && !effectiveGithubFullName))) ||
                  (source !== 'dovo' &&
                    source !== 'new' &&
                    !(source === 'local' ? path.trim() : directory.trim() && repository.trim()))
                }
                onPress={() =>
                  act(() =>
                    mobileWorkflow(function* () {
                      const input =
                        source === 'new'
                          ? {
                              source: 'new' as const,
                              name,
                              ...(locationMode === 'custom' && directory.trim()
                                ? { directory: directory.trim() }
                                : {}),
                              ...(effectiveFolderName ? { folderName: effectiveFolderName } : {}),
                              initGit: initGit || alsoCreateGithub,
                              createReadme,
                              initialCommit:
                                (initGit || alsoCreateGithub) && (createReadme || alsoCreateGithub),
                              ...(alsoCreateGithub
                                ? {
                                    github: {
                                      name: effectiveGithubFullName,
                                      visibility: githubVisibility,
                                      ...(githubDescription.trim()
                                        ? { description: githubDescription.trim() }
                                        : {}),
                                      push: githubPush,
                                    },
                                  }
                                : {}),
                            }
                          : source === 'dovo'
                            ? { source, name }
                            : source === 'local'
                              ? {
                                  source,
                                  name,
                                  path,
                                }
                              : {
                                  source,
                                  name,
                                  repository,
                                  directory,
                                }
                      const parsed = decodeResult(addRepositorySchema, input)
                      if (!parsed.success)
                        return yield* Effect.fail(
                          new Error(validationMessages(parsed.error)[0] ?? 'Invalid repository'),
                        )
                      const added = yield* callEffect(
                        '/api/scm/repositories/add',
                        input,
                        repositorySchema,
                      )
                      onAdded?.(added)
                      onClose()
                      setName(null)
                      setPath('')
                      setRepository('')
                      setDirectory(suggestedParent)
                      setCustomFolderName(null)
                      setCustomGithubName(null)
                      setGithubDescription('')
                    }),
                  )
                }
              />
            </View>
          )}
        </View>
      )}
    </Sheet>
  )
}
