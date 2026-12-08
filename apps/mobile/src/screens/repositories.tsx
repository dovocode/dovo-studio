import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { contentColumn } from '../ui/layout/content-column'
import { EmptyState } from '../ui/content/empty-state'
import { useNavigation } from '../shell/navigation'
import { projectOrganizationSections, runtimeComputerName } from '@dovo/protocol'
import { Fragment, useEffect } from 'react'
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
import { ScrollView, View } from 'react-native'
import { Text } from '../ui/content/text'
import {
  addRepositorySchema,
  githubOwnersSchema,
  projectFolderSlug,
  repositorySchema,
  type GithubOwners,
} from '@dovo/protocol'
import { RuntimeScope, useRuntime } from '../runtime/connection/provider'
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
export default function RepositoriesScreen() {
  const uiText = useInterfaceText()

  const { styles } = useTheme()

  const { overviews } = useRuntime()
  const { navigate } = useNavigation()
  const [adding, setAdding] = useApplicationState(false)
  const [organizationRuntime, setOrganizationRuntime] = useApplicationState<string | null>(null)
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={uiText('Projects')}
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
            <Text accessibilityRole="header" style={styles.muted}>
              {runtimeComputerName(entry)}
              {entry.connected ? '' : uiText(' · Offline')}
            </Text>
            {entry.snapshot?.organizationSettingsSupported && (
              <>
                <Action
                  secondary
                  label={uiText('New organization')}
                  disabled={!entry.connected}
                  onPress={() => setOrganizationRuntime(entry.profile.id)}
                />
                {organizationRuntime === entry.profile.id && (
                  <CreateOrganization onClose={() => setOrganizationRuntime(null)} />
                )}
              </>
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
                    <Text accessibilityRole="header" style={styles.text}>
                      {name}
                    </Text>
                  )}
                  {projects.map((repository) => (
                    <View key={repository.id} style={{ gap: 8 }}>
                      <RepositoryCheckouts repository={repository} />
                      {repository.kind !== 'scratch' && (
                        <DeleteProjectAction repository={repository} />
                      )}
                    </View>
                  ))}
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

  const { styles } = useTheme()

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
      scrollable={picker !== 'directory'}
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
        <>
          <Text style={styles.muted}>{runtimeComputerName({ profile, snapshot })}</Text>
          <View style={[styles.row, { flexWrap: 'wrap' }]}>
            {projectCreationSupported ? (
              <Action
                label={uiText('New project')}
                secondary={source !== 'new'}
                disabled={busy}
                onPress={() => setSource('new')}
              />
            ) : (
              <Action
                label={uiText('Dovo Project')}
                secondary={source !== 'dovo'}
                disabled={busy}
                onPress={() => setSource('dovo')}
              />
            )}
            <Action
              label={uiText('Local path')}
              secondary={source !== 'local'}
              disabled={busy}
              onPress={() => setSource('local')}
            />
            <Action
              label="GitHub"
              secondary={source !== 'github'}
              disabled={busy}
              onPress={() => setSource('github')}
            />
            {snapshot?.workspaceMigrationSupported && (
              <Action
                label={uiText('Import Orca / Conductor')}
                secondary={source !== 'migrate'}
                disabled={busy}
                onPress={() => setSource('migrate')}
              />
            )}
          </View>
          {source === 'migrate' ? (
            <MobileWorkspaceMigrationWizard
              directoryPath={path}
              onDirectoryPathChange={setPath}
              onBrowse={() => setPicker('directory')}
            />
          ) : (
            <>
              <Text style={styles.muted}>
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
                <>
                  <View style={[styles.row, { flexWrap: 'wrap' }]}>
                    <Action
                      label="~/.dovo/projects"
                      secondary={locationMode !== 'dovo'}
                      disabled={busy}
                      onPress={() => setLocationMode('dovo')}
                    />
                    <Action
                      label={uiText('Custom folder')}
                      secondary={locationMode !== 'custom'}
                      disabled={busy}
                      onPress={() => setLocationMode('custom')}
                    />
                  </View>
                  {locationMode === 'custom' && (
                    <>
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
                    </>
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
                    <Text style={styles.muted} numberOfLines={2}>
                      {uiText('Creates {value0}', { value0: previewDestination })}
                    </Text>
                  )}
                  <View
                    style={[
                      styles.row,
                      { alignItems: 'center', justifyContent: 'space-between', gap: 12 },
                    ]}
                  >
                    <Text style={[styles.text, { flex: 1 }]}>
                      {uiText('Initialize Git repository (main)')}
                    </Text>
                    <Switch
                      value={initGit || alsoCreateGithub}
                      disabled={busy || alsoCreateGithub}
                      onValueChange={setInitGit}
                    />
                  </View>
                  <View
                    style={[
                      styles.row,
                      { alignItems: 'center', justifyContent: 'space-between', gap: 12 },
                    ]}
                  >
                    <Text style={[styles.muted, { flex: 1 }]}>
                      {uiText('Create starter README.md')}
                    </Text>
                    <Switch value={createReadme} disabled={busy} onValueChange={setCreateReadme} />
                  </View>
                  <View
                    style={[
                      styles.row,
                      { alignItems: 'center', justifyContent: 'space-between', gap: 12 },
                    ]}
                  >
                    <Text style={[styles.text, { flex: 1 }]}>
                      {uiText('Also create on GitHub')}
                    </Text>
                    <Switch
                      value={alsoCreateGithub}
                      disabled={busy}
                      onValueChange={(enabled) => {
                        setAlsoCreateGithub(enabled)
                        if (enabled) setInitGit(true)
                      }}
                    />
                  </View>
                  {alsoCreateGithub && (
                    <>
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
                          { id: 'public', name: uiText('Public — visible to everyone') },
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
                        <Switch value={githubPush} disabled={busy} onValueChange={setGithubPush} />
                      </View>
                    </>
                  )}
                </>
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
            </>
          )}
        </>
      )}
    </Sheet>
  )
}
