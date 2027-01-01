import { designTokens } from '@dovo/design'
import { runtimeIconName } from '../runtime/connection/runtime-icon-name'
import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { DovoWebKitBrowserView, useNativeBrowser } from '../browser/native-browser'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { router } from 'expo-router'
import { randomUUID } from 'expo-crypto'
import {
  branchesSchema,
  responses,
  resolveTaskDefaults,
  runtimeComputerName,
  runtimeReachability,
  terminalRecoveryDescription,
  terminalParentChoices,
  terminalShellsResponseSchema,
  RuntimeRequestError,
  threadStartMessage,
  workspacePatchResultSchema,
  browserProfilesResultSchema,
  workspaceBrowserInput,
  type BrowserProfile,
  worktreeChoicesSchema,
  type Task,
  type TerminalShell,
  type CreateWorkspaceTerminal,
} from '@dovo/protocol'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { RuntimeScope, useRuntime } from '../runtime/connection/provider'
import { connectionStatusText } from '../runtime/connection/runtime-support'
import { useNavigation } from '../shell/navigation'
import { taskHref } from '../shell/task-route'
import { useBrowserWorkspace } from '../browser/browser-workspace'
import { addTab, browserAddress, visitTab, type BrowserTab } from '../browser/browser-state'
import {
  SetupOptions,
  SetupRow,
  SetupSheet,
  ThreadContextRow,
  ThreadScopeMark,
  type SetupPage,
} from '../tasks/creation/start-thread-details-drawer'
import { contentColumn } from '../ui/layout/content-column'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { Surface } from '../ui/layout/surface'
import { ScreenHeader } from '../ui/layout/screen-header'
import { useChromeInsets, visibleFill } from '../ui/layout/chrome-insets'
import { Choice, SegmentedChoice } from '../ui/controls/choice'
import { Action } from '../ui/controls/action'
import { Icon, type IconName } from '../ui/controls/icon'
import { IconButton } from '../ui/controls/icon-button'
import { Switch } from '../ui/controls/switch'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { ThreadStarterModel, type StarterModel } from './thread-starter-model'
import { terminalHref } from './workspace-items'

type Mode = 'thread' | 'browser' | 'terminal'
const explicitAddress = /^https?:\/\/([a-z\d[][^\s/?#@]*)(?:[/?#]\S*)?$/i
const ipv4Octet = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const localAddress = new RegExp(
  `^((?:localhost|(?:${ipv4Octet}\\.){3}${ipv4Octet})(?::\\d{1,5})?)(?:[/?#]\\S*)?$`,
  'i',
)
/**
 * The host of an input that is one address and nothing else: an http or https URL without
 * credentials, localhost, or an IPv4 address. A file name such as README.md is not an address.
 * This only offers Browser. It never changes the destination or the typed text.
 */
export function standaloneAddressHost(text: string): string | undefined {
  const input = text.trim()
  return (explicitAddress.exec(input) ?? localAddress.exec(input))?.[1]
}
type Receipt = {
  key: string
  messageId: string
  task?: Task
  created?: boolean
  sent?: boolean
  terminalId?: string
  tab?: BrowserTab
}
/** One submit starts a thread, opens a page or launches a terminal. `terminal` offers no other destination. */
export function WorkspaceStarter({
  initialMode,
  embedded = false,
  onActiveChange,
}: {
  initialMode: 'thread' | 'terminal'
  embedded?: boolean
  onActiveChange?: (active: boolean) => void
}) {
  const uiText = useInterfaceText()

  const runtime = useRuntime()
  const native = useNativeBrowser()
  const localProfiles = !!DovoWebKitBrowserView && native.status?.browsingAvailable !== false
  const browser = useBrowserWorkspace()
  const preferences = useMobilePreferences()
  const { focused } = useNavigation()
  const { styles, colors, typography } = useTheme()
  const { height: windowHeight } = useWindowDimensions()
  const composerMaxHeight = Math.max(84, Math.min(144, Math.round(windowHeight * 0.22)))
  const chrome = useChromeInsets()
  const [mode, setMode] = useState<Mode>(initialMode)
  const [text, setText] = useState('')
  const initialComputer = () =>
    runtime.overviews.find((entry) => entry.connected && entry.profile.id === runtime.activeId)
      ?.profile.id ??
    runtime.overviews.find((entry) => entry.connected)?.profile.id ??
    runtime.activeId ??
    ''
  const [runtimeId, setRuntimeId] = useState(initialComputer)
  // A cold start opens this screen before the saved computers are restored.
  useEffect(() => {
    if (runtime.ready && !runtimeId) setRuntimeId(initialComputer())
  }, [runtime.ready, runtime.activeId, runtimeId])
  const [repositoryId, setRepositoryId] = useState('')
  const [threadId, setThreadId] = useState('')
  const [model, setModel] = useState<{ key: string; fields: StarterModel } | null>(null)
  const [draftId] = useState(randomUUID)
  const [parentTerminalId, setParentTerminalId] = useState('')
  const [shellId, setShellId] = useState('default')
  const [remember, setRemember] = useState(true)
  const [checkout, setCheckout] = useState<'main' | 'existing' | 'worktree'>('main')
  const [checkoutValue, setCheckoutValue] = useState('')
  const [browserSource, setBrowserSource] = useState('device')
  const [profileId, setProfileId] = useState('default')
  const [browserProfiles, setBrowserProfiles] = useState<{
    key: string
    items?: BrowserProfile[]
    error?: string
  }>({ key: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [editorFocused, setEditorFocused] = useState(false)
  const [options, setOptions] = useState(false)
  const [setupPage, setSetupPage] = useState<'project' | 'computer'>()
  useLayoutEffect(() => {
    onActiveChange?.(busy || !!text.length || !!error || options || editorFocused)
  }, [busy, text, error, options, editorFocused, onActiveChange])
  const [shellRetry, setShellRetry] = useState(0)
  const [checkoutRetry, setCheckoutRetry] = useState(0)
  const [shells, setShells] = useState<{ key: string; items?: TerminalShell[]; error?: string }>({
    key: '',
  })
  const [choices, setChoices] = useState<{
    key: string
    items?: { id: string; name: string }[]
    error?: string
  }>({ key: '' })
  const receipt = useRef<Receipt | null>(null)
  const pending = useRef(false)
  const revision = useRef(0)
  const mounted = useRef(false)
  const visible = useRef(focused)
  visible.current = focused
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      revision.current++
    }
  }, [])
  useEffect(() => {
    if (!focused) revision.current++
  }, [focused])
  const owner = runtime.overviews.find((entry) => entry.profile.id === runtimeId)
  const recoveryHint = uiText(terminalRecoveryDescription(owner?.snapshot))
  const profile = owner?.profile
  const connected = !!owner?.connected
  const repositories = owner?.snapshot?.workspace.repositories ?? []
  const repository = repositories.find((entry) => entry.id === repositoryId)
  const { readRuntime, refreshRuntime } = runtime
  const ownerKey = JSON.stringify([
    runtimeId,
    profile?.connection.address,
    profile?.connection.token,
  ])
  const currentOwnerKey = useRef(ownerKey)
  currentOwnerKey.current = ownerKey
  const checkoutKey = JSON.stringify([ownerKey, repositoryId, checkout])
  const modelKey = JSON.stringify([ownerKey, repositoryId])
  const threadProject = repository ?? repositories.find((entry) => entry.kind === 'scratch')
  const draftTask: Task | undefined = threadProject
    ? {
        ...resolveTaskDefaults(owner?.snapshot?.defaults, threadProject),
        ...(model?.key === modelKey ? model.fields : {}),
        id: draftId,
        title: uiText('New thread'),
        repositoryId: threadProject.id,
        agentId: model?.key === modelKey ? model.fields.agentId : '',
        status: 'draft',
        createdAt: '',
        messages: [],
        files: [],
        draft: '',
        example: false,
      }
    : undefined
  useEffect(() => {
    let alive = true
    if (mode !== 'terminal' || !profile || !connected) return
    setShells({ key: ownerKey })
    void readRuntime(profile, '/api/terminals/shells', {}, terminalShellsResponseSchema).then(
      (result) => {
        if (!alive) return
        setShells({ key: ownerKey, items: result.shells })
        setShellId((id) => (result.shells.some((shell) => shell.id === id) ? id : 'default'))
      },
      (cause: unknown) => {
        if (alive) setShells({ key: ownerKey, error: String(cause) })
      },
    )
    return () => {
      alive = false
    }
  }, [ownerKey, connected, mode, readRuntime, shellRetry])
  useEffect(() => {
    let alive = true
    if (mode !== 'terminal' || !profile || !connected || !repositoryId || checkout === 'main')
      return
    setChoices({ key: checkoutKey })
    const load = async () => {
      if (checkout === 'existing') {
        const result = await readRuntime(
          profile,
          '/api/scm/worktrees/choices',
          { repositoryId },
          worktreeChoicesSchema,
        )
        return result.worktrees.map((tree) => ({
          id: tree.path,
          name: `${tree.branch ?? 'Detached'} · ${tree.path}`,
        }))
      }
      const result = await readRuntime(
        profile,
        '/api/scm/branches',
        { repositoryId },
        branchesSchema,
      )
      return result.branches.map((branch) => ({ id: branch.ref, name: branch.name }))
    }
    void load().then(
      (items) => {
        if (alive) {
          setChoices({ key: checkoutKey, items })
          setCheckoutValue((value) =>
            items.some((item) => item.id === value) ? value : (items[0]?.id ?? ''),
          )
        }
      },
      (cause: unknown) => {
        if (alive) setChoices({ key: checkoutKey, error: String(cause) })
      },
    )
    return () => {
      alive = false
    }
  }, [checkoutKey, connected, mode, readRuntime, checkoutRetry])
  const loadProfiles = async () => {
    if (browserSource === 'device')
      return localProfiles
        ? preferences.browserProfiles
        : [{ id: 'default', name: uiText('Default') }]
    if (!profile) throw new Error('This computer is no longer paired.')
    return (
      await readRuntime(
        profile,
        '/api/previews/browser/profiles/read',
        {},
        browserProfilesResultSchema,
      )
    ).profiles
  }
  const browserProfilesKey = JSON.stringify([ownerKey, browserSource])
  const browserSourceReady = browserSource === 'device' || connected
  useEffect(() => {
    if (mode !== 'browser' || !browserSourceReady) return
    let current = true
    void loadProfiles()
      .then((items) => {
        if (current) {
          setBrowserProfiles({ key: browserProfilesKey, items })
          setProfileId((id) => (items.some((item) => item.id === id) ? id : 'default'))
        }
      })
      .catch((cause: unknown) => {
        if (current) setBrowserProfiles({ key: browserProfilesKey, error: String(cause) })
      })
    return () => {
      current = false
    }
  }, [mode, browserProfilesKey, browserSourceReady])
  const parents = terminalParentChoices(owner?.snapshot)
  const availableShells = shells.key === ownerKey ? shells.items : undefined
  const availableProfiles =
    browserProfiles.key === browserProfilesKey ? browserProfiles.items : undefined
  const availableCheckouts = choices.key === checkoutKey ? choices.items : undefined
  const shellReady = !!availableShells?.some((shell) => shell.id === shellId)
  const checkoutReady =
    !repositoryId ||
    checkout === 'main' ||
    !!availableCheckouts?.some((item) => item.id === checkoutValue)
  const invalidate = () => {
    revision.current++
    setError('')
  }
  const canSubmit =
    !busy &&
    (mode === 'browser'
      ? browser.loaded && browser.writable && (browserSource === 'device' || connected)
      : connected) &&
    (mode === 'terminal' ? shellReady && checkoutReady : !!text.trim())
  const submit = async () => {
    if (pending.current || !canSubmit) return
    pending.current = true
    setBusy(true)
    setError('')
    const attempt = revision.current
    const valid = () =>
      mounted.current &&
      visible.current &&
      revision.current === attempt &&
      currentOwnerKey.current === ownerKey
    const original = mode === 'terminal' ? text : text.trim()
    try {
      const key = JSON.stringify([
        mode,
        ownerKey,
        original,
        repositoryId,
        threadId,
        shellId,
        mode === 'terminal' ? parentTerminalId : '',
        checkout,
        checkoutValue,
        remember,
        browserSource,
        profileId,
        model?.key === modelKey ? model.fields : null,
      ])
      if (receipt.current?.key !== key) receipt.current = { key, messageId: randomUUID() }
      const submission = receipt.current
      if (mode === 'browser') {
        if (!submission.tab) {
          const common = {
            id: randomUUID(),
            profileId:
              browserSource === 'device' && !localProfiles && profileId === 'default'
                ? 'device'
                : profileId,
            url: browserAddress(
              workspaceBrowserInput(original),
              undefined,
              preferences.browserSearchBangs,
            ),
            title: '',
            visitedAt: Date.now(),
          }
          submission.tab =
            browserSource === 'device'
              ? { ...common, kind: 'local' }
              : { ...common, kind: 'remote', runtimeId }
          const tab = submission.tab
          browser.change((state) => addTab(state, tab))
        }
        if (valid() && submission.tab) {
          const id = submission.tab.id
          browser.change((state) => visitTab(state, id))
          Keyboard.dismiss()
          router.navigate('/browser')
        }
      } else {
        if (!profile || !connected) throw new Error('This computer is offline or no longer paired.')
        if (repositoryId && !repository)
          throw new Error('This project is no longer available. Choose another project.')
        if (mode === 'terminal') {
          if (!submission.terminalId) {
            if (parentTerminalId && !owner?.snapshot?.terminalChildrenSupported)
              throw new Error(
                'Update this computer to launch a child terminal or choose no parent.',
              )
            const input: CreateWorkspaceTerminal = {
              ...(parentTerminalId ? { parentTerminalId } : {}),
              repositoryId: repositoryId || undefined,
              command: original.trim() ? original : undefined,
              requestId: owner?.snapshot?.workspaceTerminalRequestIdSupported
                ? submission.messageId
                : undefined,
              shellId,
              rememberSession: remember && owner?.snapshot?.terminalRecoverySupported === true,
              execution: repositoryId && checkout !== 'main' ? 'worktree' : 'main',
              ...(repositoryId && checkout === 'existing'
                ? { existingWorktreePath: checkoutValue }
                : {}),
              ...(repositoryId && checkout === 'worktree'
                ? { worktreeBaseBranch: checkoutValue }
                : {}),
            }
            const terminal = await readRuntime(
              profile,
              '/api/terminals/workspace',
              input,
              responses.terminal,
            )
            submission.terminalId = terminal.id
          }
          await refreshRuntime(profile)
          if (valid()) {
            Keyboard.dismiss()
            setParentTerminalId('')
            router.replace(terminalHref(runtimeId, submission.terminalId))
          }
        } else {
          const target = threadId
            ? owner?.snapshot?.workspace.tasks.find((task) => task.id === threadId)
            : undefined
          if (threadId && !target) throw new Error('This thread is no longer available.')
          if (!threadId && !submission.task) {
            if (!draftTask) throw new Error('General threads are unavailable. Choose a project.')
            submission.task = {
              ...draftTask,
              id: randomUUID(),
              title: original.slice(0, 80),
              createdAt: new Date().toISOString(),
            }
          }
          const id = target?.id ?? submission.task?.id
          if (!id) throw new Error('Choose a thread destination.')
          const start =
            submission.task && !submission.created && owner?.snapshot?.threadStartSupported
              ? threadStartMessage(
                  { id, messageId: submission.messageId, text: original, attachmentIds: [] },
                  submission.task,
                )
              : undefined
          if (start) {
            // Durable local admission returns before the network round trip. The outbox
            // creates the thread with this message and projects it until a snapshot has it.
            await readRuntime(profile, '/api/tasks/message', start, responses.ok, undefined, {
              defer: true,
            })
            submission.created = true
            submission.sent = true
          }
          if (submission.task && !submission.created) {
            const result = await readRuntime(
              profile,
              '/api/workspace',
              { collection: 'tasks', id, create: submission.task, changes: {} },
              workspacePatchResultSchema,
              'PATCH',
            )
            if (result.outcome === 'rejected')
              throw new Error(result.reason ?? 'Could not save the new thread.')
            submission.created = true
          }
          if (!submission.sent) {
            await readRuntime(
              profile,
              '/api/tasks/message',
              { id, messageId: submission.messageId, text: original, attachmentIds: [] },
              responses.ok,
            )
            submission.sent = true
          }
          if (valid()) {
            Keyboard.dismiss()
            router.navigate(taskHref(runtimeId, id))
          }
        }
      }
      if (valid()) {
        setText('')
        receipt.current = null
      }
    } catch (cause: unknown) {
      if (mode === 'terminal' && cause instanceof RuntimeRequestError && cause.mutationRejected)
        receipt.current = null
      if (valid())
        setError(
          `${receipt.current?.created && !receipt.current.sent ? 'Thread saved. Retry to send to the same thread. ' : ''}${String(cause)}`,
        )
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }
  const actionLabel = busy
    ? uiText('Working…')
    : mode === 'terminal'
      ? text.trim()
        ? uiText('Run command')
        : uiText('Open terminal')
      : mode === 'browser'
        ? uiText('Open browser')
        : threadId
          ? uiText('Send to thread')
          : uiText('Start thread')
  // A destination is offered only while its own workspace is on, so its result can open.
  const destinations: { id: Mode; name: string; icon: IconName }[] =
    initialMode === 'terminal'
      ? []
      : [
          { id: 'thread', name: uiText('Thread'), icon: 'chat' },
          ...(preferences.browserWorkspaceEnabled
            ? [{ id: 'browser' as const, name: uiText('Browser'), icon: 'web' as const }]
            : []),
          ...(preferences.terminalWorkspaceEnabled
            ? [{ id: 'terminal' as const, name: uiText('Terminal'), icon: 'terminal' as const }]
            : []),
        ]
  const addressHost =
    mode === 'thread' && !threadId && destinations.some(({ id }) => id === 'browser')
      ? standaloneAddressHost(text)
      : undefined
  const title =
    mode === 'terminal'
      ? initialMode === 'terminal'
        ? uiText('New terminal')
        : uiText('Start a terminal')
      : mode === 'browser'
        ? uiText('Open a page')
        : uiText('Start a thread')
  const computerLabel = (entry: (typeof runtime.overviews)[number]) =>
    entry.connected
      ? runtimeComputerName(entry)
      : `${runtimeComputerName(entry)} · ${connectionStatusText(entry, uiText)}`
  const computerName = owner ? computerLabel(owner) : uiText('Choose a computer')
  const projectName =
    repository?.name ?? (mode === 'terminal' ? uiText('Home folder') : uiText('No project'))
  const continuedThread = threadId
    ? owner?.snapshot?.workspace.tasks.find((task) => task.id === threadId)
    : undefined
  const selectComputer = (id: string) => {
    invalidate()
    setRuntimeId(id)
    setRepositoryId('')
    setThreadId('')
    setShellId('default')
    setParentTerminalId('')
    setCheckout('main')
    setCheckoutValue('')
  }
  const closeSetupPage = () => setSetupPage(undefined)
  const setupPages: Record<'project' | 'computer', SetupPage> = {
    project: {
      title: uiText('Project'),
      close: closeSetupPage,
      body: (
        <SetupOptions
          label={uiText('Project')}
          value={repositoryId}
          disabled={busy || !connected}
          options={[
            {
              id: '',
              name: mode === 'terminal' ? uiText('Home folder') : uiText('No project'),
              icon: (
                <Icon
                  name={mode === 'terminal' ? 'home' : 'noProject'}
                  size={16}
                  color={colors.muted}
                />
              ),
            },
            ...repositories
              .filter((entry) => entry.kind !== 'scratch')
              .map((entry) => ({
                id: entry.id,
                name: entry.name,
                icon: <ThreadScopeMark repository={entry} />,
              })),
          ]}
          onChange={(value) => {
            invalidate()
            setRepositoryId(value)
            setCheckout('main')
            setCheckoutValue('')
            closeSetupPage()
          }}
        />
      ),
    },
    computer: {
      title: uiText('Computer'),
      close: closeSetupPage,
      body: (
        <SetupOptions
          label={uiText('Computer')}
          value={runtimeId}
          disabled={busy}
          options={runtime.overviews.map((entry) => ({
            id: entry.profile.id,
            name: computerLabel(entry),
            icon: (
              <Icon
                name={runtimeIconName(entry.snapshot?.runtimeIcon)}
                size={16}
                color={colors.muted}
              />
            ),
          }))}
          onChange={(value) => {
            selectComputer(value)
            closeSetupPage()
          }}
        />
      ),
    },
  }
  const openSetup = () => {
    Keyboard.dismiss()
    setOptions(true)
  }
  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {!embedded && <ScreenHeader title={title} scrollUnder onBack={() => router.back()} />}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          ...contentColumn.form,
          padding: 20,
          gap: 20,
          ...visibleFill({ top: chrome.top, bottom: 0 }),
          justifyContent: 'center',
        }}
      >
        {/* Embedded in the workspace, this is the only title. A full screen has its header. */}
        {embedded && (
          <Text accessibilityRole="header" style={[styles.sectionTitle, { textAlign: 'center' }]}>
            {title}
          </Text>
        )}
      </ScrollView>
      <View
        style={{ ...contentColumn.form, padding: 12, paddingBottom: 12 + chrome.bottom, gap: 6 }}
      >
        {destinations.length > 1 && (
          <SegmentedChoice
            label={uiText('Destination')}
            value={mode}
            items={destinations}
            disabled={busy}
            onChange={(id) => {
              invalidate()
              setMode(id)
            }}
          />
        )}
        <ThreadContextRow
          label={mode === 'terminal' ? uiText('Terminal options') : uiText('Workspace options')}
          mark={
            mode === 'browser' ? (
              <Icon name="web" size={14} color={colors.muted} />
            ) : continuedThread && mode === 'thread' ? (
              <Icon name="chat" size={14} color={colors.muted} />
            ) : mode === 'terminal' && !repository ? (
              <Icon name="home" size={14} color={colors.muted} />
            ) : (
              <ThreadScopeMark repository={repository} />
            )
          }
          title={
            mode === 'browser'
              ? browserSource === 'device'
                ? uiText('This device')
                : computerName
              : continuedThread && mode === 'thread'
                ? uiText('Continuing {value0}', { value0: continuedThread.title })
                : projectName
          }
          details={[
            mode !== 'browser' && computerName,
            mode === 'terminal' &&
              !!repositoryId &&
              checkout !== 'main' &&
              (checkout === 'existing' ? uiText('Existing worktree') : uiText('New worktree')),
          ]}
          expanded={options}
          disabled={busy}
          onPress={openSetup}
        />
        <Surface
          testID="Workspace input surface"
          style={{
            borderRadius: designTokens.radius.composer,
            ...(editorFocused ? { borderColor: colors.muted } : {}),
            padding: 3,
            gap: 0,
          }}
        >
          <TextInput
            testID="Workspace request"
            accessibilityLabel={
              mode === 'terminal' ? uiText('Terminal command') : uiText('Workspace request')
            }
            value={text}
            editable={!busy}
            multiline
            maxLength={20000}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            smartInsertDelete={false}
            autoComplete="off"
            scrollEnabled
            submitBehavior="newline"
            placeholderTextColor={colors.muted}
            selectionColor={colors.accent}
            placeholder={
              mode === 'terminal'
                ? uiText('Optional command, or open an empty shell…')
                : mode === 'browser'
                  ? uiText('Enter a URL or web search…')
                  : uiText('What would you like to work on?')
            }
            onFocus={() => setEditorFocused(true)}
            onBlur={() => setEditorFocused(false)}
            onChangeText={(value) => {
              invalidate()
              setText(value)
            }}
            style={{
              color: colors.text,
              fontSize: 17,
              fontFamily: mode === 'terminal' ? typography?.monospaceFontFamily : undefined,
              paddingHorizontal: 12,
              paddingVertical: 11,
              lineHeight: 22,
              minHeight: 64,
              maxHeight: composerMaxHeight,
              textAlignVertical: 'top',
            }}
          />
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 2,
              minHeight: 44,
              paddingLeft: 12,
              paddingRight: 3,
              paddingBottom: 3,
            }}
          >
            <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-start' }}>
              {mode === 'thread' && !threadId && draftTask && (
                <RuntimeScope runtimeId={runtimeId}>
                  <ThreadStarterModel
                    key={modelKey}
                    task={draftTask}
                    disabled={busy || !connected}
                    onChange={(fields) => {
                      invalidate()
                      setModel({ key: modelKey, fields })
                    }}
                  />
                </RuntimeScope>
              )}
              {mode === 'terminal' && (
                <Choice
                  label={uiText('Shell')}
                  hideLabel
                  compact
                  value={shellId}
                  disabled={busy || !availableShells}
                  items={
                    availableShells?.map((shell) => ({ id: shell.id, name: shell.label })) ?? [
                      {
                        id: 'default',
                        name: shells.error ? 'Shells unavailable' : 'Loading shells…',
                      },
                    ]
                  }
                  onChange={(id) => {
                    invalidate()
                    setShellId(id)
                  }}
                />
              )}
            </View>
            <IconButton
              icon="send"
              label={actionLabel}
              variant="filled"
              size={44}
              disabled={!canSubmit}
              onPress={() => void submit()}
            />
          </View>
        </Surface>
        {addressHost && (
          <Action
            secondary
            label={uiText('Open {value0} in Browser', { value0: addressHost })}
            disabled={busy}
            onPress={() => {
              invalidate()
              setMode('browser')
            }}
          />
        )}
        {mode === 'terminal' && shells.key === ownerKey && shells.error && (
          <>
            <Text style={styles.error}>{shells.error}</Text>
            <Action
              secondary
              label={uiText('Retry shells')}
              onPress={() => setShellRetry((value) => value + 1)}
            />
          </>
        )}
        {mode === 'browser' &&
          browserProfiles.key === browserProfilesKey &&
          browserProfiles.error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {uiText('Could not load browser profiles: {value0}', {
                value0: browserProfiles.error,
              })}
            </Text>
          )}
        {!connected && mode !== 'browser' && (
          <Text style={styles.muted}>
            {owner && runtimeReachability(owner) === 'connecting'
              ? uiText('Connecting…')
              : uiText('Choose an online paired computer to continue.')}
          </Text>
        )}
        {!runtime.overviews.length && mode !== 'browser' && (
          <Action
            secondary
            label={uiText('Pair a computer')}
            onPress={() => router.push('/settings/devices')}
          />
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
      </View>
      {options && (
        <SetupSheet
          title={uiText('Setup')}
          page={setupPage && mode !== 'browser' ? setupPages[setupPage] : undefined}
          onClose={() => {
            setSetupPage(undefined)
            setOptions(false)
          }}
        >
          {mode !== 'browser' && !(mode === 'thread' && threadId) && (
            <SetupRow
              icon={repository ? 'folder' : mode === 'terminal' ? 'home' : 'noProject'}
              label={uiText('Project')}
              value={projectName}
              disabled={busy || !connected}
              onPress={() => setSetupPage('project')}
            />
          )}
          {mode !== 'browser' && (
            <SetupRow
              icon={runtimeIconName(owner?.snapshot?.runtimeIcon)}
              label={uiText('Computer')}
              value={computerName}
              disabled={busy}
              onPress={() => setSetupPage('computer')}
            />
          )}
          {mode === 'thread' && (
            <View style={{ paddingVertical: 10 }}>
              <Choice
                label={uiText('Thread destination')}
                quiet
                disabled={busy || !connected}
                value={threadId}
                items={[
                  { id: '', name: uiText('New thread') },
                  ...(owner?.snapshot?.workspace.tasks ?? [])
                    .filter((task) => !task.archivedAt && !task.example && !task.sideThread)
                    .map((task) => ({ id: task.id, name: task.title })),
                ]}
                onChange={(id) => {
                  invalidate()
                  setThreadId(id)
                }}
              />
            </View>
          )}
          {mode === 'browser' && (
            <View style={{ paddingVertical: 10 }}>
              <Choice
                label={uiText('Browser computer')}
                quiet
                value={browserSource}
                disabled={busy}
                items={[
                  { id: 'device', name: uiText('This device') },
                  ...runtime.overviews.map((entry) => ({
                    id: entry.profile.id,
                    name: computerLabel(entry),
                    icon: runtimeIconName(entry.snapshot?.runtimeIcon),
                  })),
                ]}
                onChange={(id) => {
                  invalidate()
                  setBrowserSource(id)
                  setProfileId('default')
                  if (id !== 'device' && id !== runtimeId) selectComputer(id)
                }}
              />
            </View>
          )}
          {mode === 'browser' && (
            <View style={{ paddingVertical: 10 }}>
              <Choice
                label={uiText('Browser profile')}
                quiet
                value={profileId}
                disabled={busy || !availableProfiles}
                items={(availableProfiles ?? [{ id: 'default', name: uiText('Default') }]).map(
                  (profile) => ({ id: profile.id, name: profile.name }),
                )}
                onChange={(id) => {
                  invalidate()
                  setProfileId(id)
                }}
              />
            </View>
          )}
          {mode === 'terminal' && repositoryId && (
            <View style={{ paddingVertical: 10, gap: 10 }}>
              <Choice
                label={uiText('Checkout')}
                quiet
                disabled={busy}
                value={checkout}
                items={[
                  { id: 'main', name: uiText('Local checkout') },
                  { id: 'existing', name: uiText('Existing worktree') },
                  { id: 'worktree', name: uiText('New worktree') },
                ]}
                onChange={(value) => {
                  if (value === 'main' || value === 'existing' || value === 'worktree') {
                    invalidate()
                    setCheckout(value)
                    setCheckoutValue('')
                  }
                }}
              />
              {checkout !== 'main' && (
                <Choice
                  label={checkout === 'existing' ? uiText('Worktree') : uiText('Base branch')}
                  quiet
                  value={checkoutValue}
                  disabled={busy || !availableCheckouts}
                  items={availableCheckouts ?? []}
                  onChange={(id) => {
                    invalidate()
                    setCheckoutValue(id)
                  }}
                />
              )}
              {checkout !== 'main' && choices.key === checkoutKey && choices.error && (
                <>
                  <Text style={styles.error}>{choices.error}</Text>
                  <Action
                    secondary
                    label={uiText('Retry checkouts')}
                    onPress={() => setCheckoutRetry((value) => value + 1)}
                  />
                </>
              )}
              {checkout !== 'main' && availableCheckouts?.length === 0 && (
                <Text style={styles.muted}>
                  <InterfaceText
                    values={{
                      value0: checkout === 'existing' ? uiText('worktrees') : uiText('branches'),
                    }}
                  >
                    {'No {value0} available. Choose another checkout.'}
                  </InterfaceText>
                </Text>
              )}
            </View>
          )}
          {mode === 'terminal' && (
            <SetupRow
              icon="history"
              label={uiText('Remember session')}
              note={recoveryHint}
              disabled={busy || !owner?.snapshot?.terminalRecoverySupported}
              control={
                <Switch
                  accessibilityLabel={uiText('Remember terminal session')}
                  accessibilityHint={recoveryHint}
                  value={remember && owner?.snapshot?.terminalRecoverySupported === true}
                  disabled={busy || !owner?.snapshot?.terminalRecoverySupported}
                  onValueChange={(value) => {
                    invalidate()
                    setRemember(value)
                  }}
                />
              }
            />
          )}
          {mode === 'terminal' && (!!parents.length || !!parentTerminalId) && (
            <View style={{ paddingVertical: 10 }}>
              <Choice
                label={uiText('Parent terminal')}
                quiet
                value={parentTerminalId}
                disabled={busy || !connected}
                items={[
                  { id: '', name: uiText('No parent terminal') },
                  ...(parentTerminalId && !parents.some((item) => item.id === parentTerminalId)
                    ? [{ id: parentTerminalId, name: uiText('Parent unavailable') }]
                    : []),
                  ...parents.map((item) => ({
                    id: item.id,
                    name: `${item.title} · ${item.id.slice(0, 8)}`,
                  })),
                ]}
                onChange={(id) => {
                  invalidate()
                  setParentTerminalId(id)
                }}
              />
            </View>
          )}
        </SetupSheet>
      )}
    </KeyboardAvoidingView>
  )
}
