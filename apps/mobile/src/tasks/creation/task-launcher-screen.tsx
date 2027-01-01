import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeIconName } from '../../runtime/connection/runtime-icon-name'
import { buildWorkHomeStarters, type WorkHomeStarter } from '@dovo/studio-core/work-home'
import { permissionPolicyUIIssue } from '../../agents/permission-policy'
import {
  suggestedBuildTools,
  computerCandidate,
  recheckSelectedComputerBeforeSend,
} from './computer-eligibility'
import { FolderPicker } from './folder-picker'
import { launcherRepository, launcherSelection } from './launcher-selection'
import {
  SetupRow,
  SetupSheet,
  ThreadContextRow,
  ThreadScopeMark,
} from './start-thread-details-drawer'
import { TaskLauncherPicker } from './task-launcher-controls'
import { useEffect, useMemo, useRef } from 'react'
import { designTokens } from '@dovo/design'
import { IconButton } from '../../ui/controls/icon-button'
import { router, useLocalSearchParams } from 'expo-router'
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  createLauncherTask,
  dispatchLauncherTask,
  type LauncherAgent,
  runtimeComputerName,
  snapshotSchema,
  runtimeSnapshotPath,
  type LauncherAttempt,
  type Repository,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { useRuntime, RuntimeScope } from '../../runtime/connection/provider'
import { useApplicationState } from '../../runtime/state/application-state'
import { Action } from '../../ui/controls/action'
import { Field } from '../../ui/controls/field'
import { Icon, type IconName } from '../../ui/controls/icon'
import { Text } from '../../ui/content/text'
import { ScreenHeader } from '../../ui/layout/screen-header'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { useTheme } from '../../ui/theme'
import { taskHref } from '../../shell/task-route'

export function TaskLauncherScreen() {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()
  const { height: windowHeight } = useWindowDimensions()
  const composerMaxHeight = Math.max(84, Math.min(144, Math.round(windowHeight * 0.22)))
  const [focused, setFocused] = useApplicationState(false)
  const [pickerOpen, setPickerOpen] = useApplicationState(false)
  const [setupOpen, setSetupOpen] = useApplicationState(false)

  const { ready, profiles, overviews, activeId, readRuntime, refreshRuntime } = useRuntime()
  const params = useLocalSearchParams<{ text?: string }>()
  const [runtimeId, setRuntimeId] = useApplicationState(activeId ?? '')
  const [fetched, setFetched] = useApplicationState<{
    runtimeId: string
    snapshot: RuntimeSnapshot
  } | null>(null)
  const [added, setAdded] = useApplicationState<{
    previous: readonly Repository[]
    repository: Repository
  } | null>(null)
  const [chosenRepositoryId, setChosenRepositoryId] = useApplicationState('')
  const [projectMode, setProjectMode] = useApplicationState<'auto' | 'manual' | undefined>(
    undefined,
  )
  const [chosen, setChosen] = useApplicationState<{ key: string; agent: LauncherAgent } | null>(
    null,
  )
  const [text, setText] = useApplicationState(() =>
    typeof params.text === 'string' ? params.text.slice(0, 120000) : '',
  )
  const [loading, setLoading] = useApplicationState(false)
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [retry, setRetry] = useApplicationState(0)
  const attempt = useRef<LauncherAttempt | null>(null)
  const selectedOnline = useRef<string | null>(null)
  const submitting = useRef(false)
  const handledRetry = useRef(0)
  const computer = overviews.find((entry) => entry.profile.id === runtimeId)
  const connected = computer?.connected === true
  const hasWorkspace = !!computer?.snapshot
  useEffect(() => {
    if (ready && !runtimeId) setRuntimeId(activeId ?? profiles[0]?.id ?? '')
  }, [ready, runtimeId, activeId, profiles])
  useEffect(() => {
    if (!ready || attempt.current) return
    const profile = profiles.find((profile) => profile.id === runtimeId)
    const retried = retry !== handledRetry.current
    handledRetry.current = retry
    setError('')
    setLoading(false)
    if (!profile || (hasWorkspace && !retried)) return
    let current = true
    setLoading(true)
    void readRuntime(
      profile,
      runtimeSnapshotPath(profile.connection),
      undefined,
      snapshotSchema,
      'GET',
    )
      .then(
        (snapshot) => {
          if (current) setFetched({ runtimeId, snapshot })
        },
        (cause: unknown) => {
          if (current) setError(cause instanceof Error ? cause.message : String(cause))
        },
      )
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => {
      current = false
    }
  }, [ready, runtimeId, profiles, readRuntime, connected, hasWorkspace, retry])
  // A connected computer streams its workspace. A direct read only fills in until it does.
  const requested = fetched?.runtimeId === runtimeId ? fetched.snapshot : undefined
  const loaded = connected
    ? (computer?.snapshot ?? requested)
    : (requested ?? computer?.snapshot ?? undefined)
  const snapshot = useMemo(
    () =>
      loaded && added?.previous === loaded.workspace.repositories
        ? {
            ...loaded,
            workspace: {
              ...loaded.workspace,
              repositories: [
                ...loaded.workspace.repositories.filter((item) => item.id !== added.repository.id),
                added.repository,
              ],
            },
          }
        : loaded,
    [loaded, added],
  )
  const selectedRepository = launcherRepository(
    snapshot?.workspace.repositories ?? [],
    chosenRepositoryId,
  )
  const repositoryId = selectedRepository?.id ?? ''
  const autoProject =
    snapshot?.autoProjectSelectionEnabled === true &&
    projectMode !== 'manual' &&
    selectedRepository?.kind === 'scratch'
  const selectionKey = JSON.stringify([runtimeId, repositoryId, autoProject])
  const selection = useMemo(
    () =>
      snapshot && selectedRepository
        ? launcherSelection(
            snapshot,
            selectedRepository,
            autoProject,
            chosen?.key === selectionKey ? chosen.agent : undefined,
          )
        : null,
    [snapshot, selectedRepository, autoProject, chosen, selectionKey],
  )
  const hasGitRepositories = Boolean(
    snapshot?.workspace.repositories.some(
      (repo) => repo.kind !== 'scratch' && repo.kind !== 'folder' && !repo.archived,
    ),
  )
  const starters = buildWorkHomeStarters({
    hasGitRepositories,
    selectedRepositoryKind: selectedRepository?.kind,
  })
  const starterIcon = (kind: WorkHomeStarter['icon']): IconName => {
    switch (kind) {
      case 'compass':
        return 'scope'
      case 'diff':
        return 'changes'
      case 'zap':
        return 'fast'
      case 'search':
        return 'search'
      case 'pen':
        return 'edit'
      case 'list':
        return 'checklist'
    }
  }
  const selectionIssue = selection?.harness
    ? permissionPolicyUIIssue(selection.harness, snapshot?.permissionPolicySupported === true)
    : undefined
  const dispatch = async () => {
    if (submitting.current || selectionIssue) return
    const profile = profiles.find((profile) => profile.id === runtimeId)
    const repository = selectedRepository
    const agent = selection
    if (!attempt.current && (!snapshot || !profile || !repository || !agent || !text.trim())) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      if (!attempt.current && selectedOnline.current === runtimeId && repository && agent) {
        const project = computer?.snapshot?.workspace.repositories.find(
          (item) => item.id === repositoryId,
        )
        const check = recheckSelectedComputerBeforeSend(
          runtimeId,
          computer ? [computerCandidate(computer, project)] : [],
          {
            projectName: repository.name,
            requireProject: true,
            requireWriteAccess: !!agent.harness && agent.harness.permission !== 'read-only',
          },
        )
        if (!check.ok) throw new Error(check.diagnosis.message)
      }
      if (!attempt.current && snapshot && profile && repository && agent) {
        // A retry sends the same task, so live defaults must not change what the screen shows.
        setChosen({ key: selectionKey, agent })
        attempt.current = {
          task: {
            ...createLauncherTask(snapshot, repository, agent, text, randomUUID()),
            autoProject: autoProject || undefined,
          },
          profile,
          messageId: randomUUID(),
          text: text.trim(),
          created: false,
        }
      }
      const current = attempt.current
      if (!current) return
      const messageSetup = snapshot?.messageSetupSupported === true
      const canDefer = !current.task.autoProject || messageSetup
      const result = await dispatchLauncherTask(
        current,
        (owner, path, input, schema, method) =>
          readRuntime(owner, path, input, schema, method, {
            defer: canDefer && (path === '/api/workspace' || path === '/api/tasks/message'),
          }),
        { messageSetup },
      )
      Keyboard.dismiss()
      // Navigation carries the owning computer, so the thread can reconnect without guessing.
      router.replace(taskHref(current.profile.id, current.task.id))
      if (!result.pending)
        void refreshRuntime(current.profile).catch((cause: unknown) =>
          console.error('Could not refresh the dispatched task:', cause),
        )
      attempt.current = null
      setText('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  const back = () => {
    if (submitting.current) return
    Keyboard.dismiss()
    if (router.canGoBack()) router.back()
    else router.replace('/')
  }
  const locked = busy || !!attempt.current
  const computerName = computer ? runtimeComputerName(computer) : undefined
  const scratchSelected = selectedRepository?.kind === 'scratch'
  const scopeTitle = autoProject
    ? uiText('Auto')
    : scratchSelected
      ? uiText('No project')
      : (selectedRepository?.name ?? uiText('Choose project'))
  const sendDisabled =
    busy ||
    !!selectionIssue ||
    (!attempt.current && (!snapshot || loading || !repositoryId || !selection || !text.trim()))
  const showComposerOptions = focused || pickerOpen || text.trim().length > 0
  const agentPicker = selection && snapshot && selectedRepository && (
    <RuntimeScope runtimeId={runtimeId}>
      <TaskLauncherPicker
        compact
        selection={selection}
        onChange={(agent) => setChosen({ key: selectionKey, agent })}
        onOpenChange={setPickerOpen}
        snapshot={snapshot}
        repository={selectedRepository}
        disabled={locked || loading}
      />
    </RuntimeScope>
  )
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={uiText('Start a thread')}
        onBack={back}
        gestureEnabled={!busy}
        scrollUnder
      />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={[styles.content, { gap: 8, paddingBottom: 24 }]}
        >
          {!ready ? (
            <ActivityIndicator color={colors.accent} />
          ) : !profiles.length ? (
            <>
              <Text style={styles.sectionTitle}>
                <InterfaceText>{'Connect a computer'}</InterfaceText>
              </Text>
              <Action
                label={uiText('Open computer settings')}
                onPress={() => router.push('/settings/devices')}
              />
            </>
          ) : (
            <>
              <RuntimeScope runtimeId={runtimeId}>
                <FolderPicker
                  key={runtimeId}
                  requirements={{
                    requireWriteAccess:
                      !!selection?.harness && selection.harness.permission !== 'read-only',
                    requiredTools: suggestedBuildTools(text),
                  }}
                  present="in-sheet"
                  renderControls={(_project, _server, picker) => (
                    <>
                      <ThreadContextRow
                        label={uiText('Thread setup details')}
                        mark={
                          <ThreadScopeMark auto={autoProject} repository={selectedRepository} />
                        }
                        title={scopeTitle}
                        details={[computerName]}
                        expanded={setupOpen}
                        disabled={locked}
                        onPress={() => {
                          Keyboard.dismiss()
                          setSetupOpen(true)
                        }}
                      />
                      {setupOpen && !picker.away && (
                        <SetupSheet
                          title={uiText('Setup')}
                          page={picker.page}
                          onClose={() => {
                            picker.page?.close()
                            setSetupOpen(false)
                          }}
                        >
                          <SetupRow
                            icon={autoProject ? 'scope' : scratchSelected ? 'noProject' : 'folder'}
                            label={uiText('Project')}
                            value={scopeTitle}
                            disabled={locked}
                            onPress={() => picker.show('projects')}
                          />
                          <SetupRow
                            icon={runtimeIconName(computer?.snapshot?.runtimeIcon)}
                            label={uiText('Computer')}
                            value={computerName}
                            disabled={locked}
                            onPress={() => picker.show('servers')}
                          />
                        </SetupSheet>
                      )}
                    </>
                  )}
                  value={repositoryId}
                  autoProject={autoProject}
                  onAuto={
                    snapshot?.autoProjectSelectionEnabled
                      ? async () => {
                          const scratch = snapshot.workspace.repositories.find(
                            (repository) => repository.kind === 'scratch',
                          )
                          if (scratch) {
                            setProjectMode('auto')
                            setChosenRepositoryId(scratch.id)
                          }
                        }
                      : undefined
                  }
                  repositories={snapshot?.workspace.repositories ?? []}
                  disabled={locked}
                  onChange={(id, _repository, machineId, auto) => {
                    setProjectMode(auto ? 'auto' : 'manual')
                    selectedOnline.current = overviews.some(
                      (entry) => entry.profile.id === machineId && entry.connected,
                    )
                      ? machineId
                      : null
                    setRuntimeId(machineId)
                    setChosenRepositoryId(id)
                  }}
                  onAdded={(repository, machineId) =>
                    machineId === runtimeId &&
                    loaded &&
                    setAdded({ previous: loaded.workspace.repositories, repository })
                  }
                />
              </RuntimeScope>
              {loading && <ActivityIndicator color={colors.accent} />}
              {snapshot && !snapshot.workspace.repositories.length && (
                <Text style={styles.muted}>
                  <InterfaceText>
                    {'Add a project on this computer before starting a thread.'}
                  </InterfaceText>
                </Text>
              )}
              <View
                testID="Start thread composer"
                style={{
                  borderRadius: designTokens.radius.composer,
                  padding: 3,
                  borderWidth: highContrast ? 1 : StyleSheet.hairlineWidth,
                  borderColor: focused ? colors.muted : colors.border,
                  backgroundColor: colors.surface,
                }}
              >
                <View
                  style={
                    showComposerOptions
                      ? undefined
                      : { flexDirection: 'row', alignItems: 'flex-end' }
                  }
                >
                  <View style={showComposerOptions ? undefined : { flex: 1, minWidth: 0 }}>
                    <Field
                      label={uiText('Message')}
                      hideLabel
                      placeholder={uiText('What would you like to work on?')}
                      multiline
                      value={text}
                      onChangeText={setText}
                      onFocus={() => setFocused(true)}
                      onBlur={() => setFocused(false)}
                      editable={!locked}
                      maxLength={120000}
                      autoCapitalize="sentences"
                      style={{
                        minHeight: 64,
                        maxHeight: composerMaxHeight,
                        lineHeight: 22,
                        padding: 11,
                        borderWidth: 0,
                        backgroundColor: 'transparent',
                        textAlignVertical: 'top',
                      }}
                    />
                  </View>
                  {!showComposerOptions && (
                    <IconButton
                      variant="filled"
                      icon="send"
                      label={
                        busy
                          ? uiText('Starting…')
                          : attempt.current
                            ? uiText('Retry start')
                            : uiText('Start thread')
                      }
                      disabled={sendDisabled}
                      onPress={() => void dispatch()}
                    />
                  )}
                </View>
                {showComposerOptions && (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      minHeight: 44,
                      paddingLeft: 8,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>{agentPicker}</View>
                    <IconButton
                      variant="filled"
                      icon="send"
                      label={
                        busy
                          ? uiText('Starting…')
                          : attempt.current
                            ? uiText('Retry start')
                            : uiText('Start thread')
                      }
                      disabled={sendDisabled}
                      onPress={() => void dispatch()}
                    />
                  </View>
                )}
              </View>
              {!!error && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {error}
                </Text>
              )}
              {error && !attempt.current && !loading && (
                <Action
                  label={uiText('Retry')}
                  secondary
                  onPress={() => setRetry((value) => value + 1)}
                />
              )}
              {!!attempt.current && (
                <Text style={styles.muted}>
                  <InterfaceText>{'Retry keeps the same thread and message.'}</InterfaceText>
                </Text>
              )}
              {selectionIssue && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {selectionIssue}
                </Text>
              )}
              {/* Under the composer, so the composer stays in place when the suggestions leave. */}
              {!text.trim() && snapshot && selectedRepository && !loading && !locked && (
                <View accessibilityLabel={uiText('Suggestions')} style={{ paddingHorizontal: 12 }}>
                  {starters.map((starter, index) => (
                    <View key={starter.id}>
                      {index > 0 && <View style={styles.separator} />}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={uiText(starter.title)}
                        accessibilityHint={uiText(starter.subtitle)}
                        onPress={() => setText(starter.text)}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 10,
                          minHeight: 48,
                          paddingVertical: 8,
                          backgroundColor: pressed ? colors.selection : 'transparent',
                        })}
                      >
                        <Icon name={starterIcon(starter.icon)} size={15} color={colors.muted} />
                        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                          <Text numberOfLines={1} style={{ fontSize: 13, color: colors.text }}>
                            {uiText(starter.title)}
                          </Text>
                          <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted }}>
                            {uiText(starter.subtitle)}
                          </Text>
                        </View>
                      </Pressable>
                    </View>
                  ))}
                </View>
              )}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  )
}
