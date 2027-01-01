import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import { Schema } from 'effect'
import {
  decodeResult,
  isPeerAddress,
  validationMessages,
  projectTransferActive,
  projectTransferLabel,
  projectTransferPeers,
  projectTransferInspectionSchema,
  projectTransferSchema,
  projectTransferStartSchema,
  projectTransferTargetsSchema,
  projectTransferPlanSchema,
  projectTransferPlanInputSchema,
  worktreeChoicesSchema,
  worktreeListSchema,
  type Task,
  type ProjectTransfer,
  type ProjectTransferStart,
  type Repository,
} from '@dovo/protocol'
import { randomUUID } from 'expo-crypto'
import { useNavigation } from '../../shell/navigation'
import { useRuntime } from '../../runtime/connection/provider'
import {
  connectionStatusText,
  unsupportedFeatureText,
} from '../../runtime/connection/runtime-support'
import { Text } from '../../ui/content/text'
import {
  SettingsAction as Action,
  SettingsChoice as Choice,
  SettingsField as Field,
} from '../../screens/settings-controls'
import { Switch } from '../../ui/controls/switch'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

export function ProjectTransferSettings({
  repository,
  sourceTask,
  continuation = false,
  initiallyOpen = false,
}: {
  repository: Repository
  sourceTask?: Task
  /** Move `sourceTask` with its conversation instead of copying the checkout. */
  continuation?: boolean
  initiallyOpen?: boolean
}) {
  const uiText = useInterfaceText()

  const { navigate } = useNavigation()
  const runtime = useRuntime(),
    { styles, colors } = useTheme()
  const [open, setOpen] = useState(initiallyOpen),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [inspection, setInspection] = useState<typeof projectTransferInspectionSchema.Type | null>(
    null,
  )
  const [worktreePath, setWorktreePath] = useState('')
  const [worktrees, setWorktrees] = useState<typeof worktreeChoicesSchema.Type.worktrees>([])
  const handoffTask = continuation ? sourceTask : undefined
  const [createThread, setCreateThread] = useState(!!sourceTask && !continuation)
  const [stopSource, setStopSource] = useState(false)
  const sourceRunning = handoffTask?.status === 'running'
  const [prompt, setPrompt] = useState('')
  const [loadedTargets, setLoadedTargets] = useState<
    typeof projectTransferTargetsSchema.Type | null
  >(null)
  const targets = loadedTargets ?? []
  const [targetId, setTargetId] = useState(''),
    [transport, setTransport] = useState('p2p')
  const [ignored, setIgnored] = useState<string[]>([]),
    [showIgnored, setShowIgnored] = useState(false)
  const [ignoredSearch, setIgnoredSearch] = useState('')
  const matchingIgnored = useMemo(() => {
    const query = ignoredSearch.trim().toLowerCase()
    return inspection?.ignoredFiles.filter(({ path }) => path.toLowerCase().includes(query)) ?? []
  }, [ignoredSearch, inspection])
  const [sshHost, setSshHost] = useState(''),
    [sshUser, setSshUser] = useState('')
  const [sshPort, setSshPort] = useState('22'),
    [runtimePort, setRuntimePort] = useState('')
  const [identityFile, setIdentityFile] = useState('')
  const [destinationPlan, setDestinationPlan] = useState<{
    key: string
    value: typeof projectTransferPlanSchema.Type
  } | null>(null)
  const [destinationError, setDestinationError] = useState<{ key: string; message: string } | null>(
    null,
  )
  const [destinationRepositoryId, setDestinationRepositoryId] = useState('')
  const [parentDirectory, setParentDirectory] = useState('')
  const [planRevision, setPlanRevision] = useState(0)
  const [localJob, setLocalJob] = useState<ProjectTransfer | null>(null)
  const latest = runtime.snapshot?.projectTransfers
    ?.filter((job) =>
      handoffTask
        ? job.sourceTaskId === handoffTask.id
        : job.repositoryId === repository.id && !job.sourceTaskId,
    )
    .at(-1)
  const job = (latest?.updatedAt ?? 0) >= (localJob?.updatedAt ?? 0) ? latest : localJob
  const active = !!job && projectTransferActive(job)
  // A started move keeps its ID until it completes or the destination confirms cancellation.
  const startable = !handoffTask || !job || job.state === 'cancelled'
  const unsettledStart = useRef<{ key: string; input: ProjectTransferStart } | null>(null)
  const pending = useRef(false),
    refreshed = useRef('')
  const act = async (action: () => Promise<void>) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const choose = (id: string) => {
    setTargetId(id)
    const target = runtime.overviews.find(
      (entry) => (entry.profile.connection.runtimeId ?? entry.snapshot?.runtimeId) === id,
    )
    if (target) {
      const url = new URL(target.profile.connection.address)
      setSshHost(isPeerAddress(url.href) ? '' : url.hostname)
      setRuntimePort(
        isPeerAddress(url.href) ? '' : url.protocol === 'https:' ? '5235' : url.port || '80',
      )
    }
  }
  const sourceResolved = useRef(false)
  const initialLoad = useRef(initiallyOpen)
  const load = (sourcePath = worktreePath) =>
    act(async () => {
      setInspection(null)
      setPlanRevision((value) => value + 1)
      if (sourceTask && !sourceResolved.current) {
        if (!runtime.snapshot?.projectWorktreeTransfersSupported)
          throw new Error('Update this computer to copy worktrees to another computer.')
        if (sourceTask.existingWorktreePath) sourcePath = sourceTask.existingWorktreePath
        else if (sourceTask.execution === 'worktree' && sourceTask.checkoutBranch) {
          const list = await runtime.call('/api/scm/worktrees/read', {}, worktreeListSchema)
          const source = list.worktrees.find(
            (item) =>
              item.repositoryId === repository.id &&
              !item.prunable &&
              item.branch === sourceTask.checkoutBranch &&
              (item.taskId === sourceTask.id || item.threadIds.includes(sourceTask.id)),
          )
          if (!source) throw new Error('This thread’s worktree is no longer available.')
          sourcePath = source.path
        }
        setWorktreePath(sourcePath)
        sourceResolved.current = true
      }
      const peers = projectTransferPeers(
        runtime.profiles,
        runtime.overviews,
        runtime.snapshot?.runtimeId,
      )
      await runtime.call(
        '/api/retrieval/peers',
        { sessionId: 'project-transfer', peers },
        Schema.Struct({ ok: Schema.Boolean }),
      )
      const [, files, choices] = await Promise.all([
        runtime
          .read('/api/scm/project-transfer/targets', {}, projectTransferTargetsSchema)
          .then((machines) => {
            setLoadedTargets(machines)
            if (!machines.some((machine) => machine.id === targetId)) choose(machines[0]?.id ?? '')
          }),
        runtime.read(
          '/api/scm/project-transfer/inspect',
          { repositoryId: repository.id, worktreePath: sourcePath || undefined },
          projectTransferInspectionSchema,
        ),
        !repository.kind && runtime.snapshot?.projectWorktreeTransfersSupported
          ? runtime.read(
              '/api/scm/worktrees/choices',
              { repositoryId: repository.id },
              worktreeChoicesSchema,
            )
          : Promise.resolve({ worktrees: [] }),
      ])
      setWorktrees(choices.worktrees)
      setInspection(files)
      setIgnored((previous) =>
        previous.filter((path) => files.ignoredFiles.some((file) => file.path === path)),
      )
    })
  useEffect(() => {
    if (!initialLoad.current || !runtime.connected || !runtime.snapshot) return
    initialLoad.current = false
    void load()
  })
  useEffect(() => {
    if (job?.state !== 'completed' || refreshed.current === job.id) return
    const target = runtime.overviews.find(
      (entry) => (entry.profile.connection.runtimeId ?? entry.snapshot?.runtimeId) === job.targetId,
    )
    if (target) {
      refreshed.current = job.id
      void runtime
        .refreshRuntime(target.profile)
        .catch((error) => setError(error instanceof Error ? error.message : String(error)))
    }
  }, [job, runtime.overviews, runtime.refreshRuntime])
  const directUnavailable =
    targets.find((target) => target.id === targetId)?.directSupported === false
  const planInput = {
    repositoryId: repository.id,
    worktreePath: worktreePath || undefined,
    targetId,
    ssh:
      transport === 'ssh'
        ? {
            sshHost,
            sshUser,
            sshPort: Number(sshPort),
            runtimePort: Number(runtimePort),
            identityFile: identityFile || undefined,
          }
        : undefined,
  }
  const planKey = JSON.stringify(planInput)
  const plan = destinationPlan?.key === planKey ? destinationPlan.value : null
  const planError = destinationError?.key === planKey ? destinationError.message : ''
  const destination = plan?.repositories.length
    ? {
        repositoryId:
          destinationRepositoryId ||
          (plan.repositories.length === 1 ? plan.repositories[0]!.id : ''),
      }
    : { parentDirectory: parentDirectory.trim() }
  const destinationReady =
    !worktreePath ||
    (!!plan &&
      ('repositoryId' in destination ? !!destination.repositoryId : !!destination.parentDirectory))
  useEffect(() => {
    if (!open || !worktreePath || !targetId || active || (directUnavailable && transport !== 'ssh'))
      return
    let cancelled = false
    setDestinationError(null)
    setDestinationPlan(null)
    setDestinationRepositoryId('')
    setParentDirectory('')
    const input = decodeResult(projectTransferPlanInputSchema, JSON.parse(planKey))
    if (!input.success) {
      setDestinationError({
        key: planKey,
        message: 'Complete the connection settings to check the destination project.',
      })
      return
    }
    const timer = setTimeout(
      () => {
        void runtime
          .call('/api/scm/project-transfer/plan', input.data, projectTransferPlanSchema)
          .then(
            (value) => {
              if (!cancelled) setDestinationPlan({ key: planKey, value })
            },
            (error: unknown) => {
              if (!cancelled)
                setDestinationError({
                  key: planKey,
                  message: error instanceof Error ? error.message : String(error),
                })
            },
          )
      },
      transport === 'ssh' ? 500 : 0,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [open, worktreePath, targetId, planKey, active, planRevision, directUnavailable, transport])
  if (repository.kind === 'scratch') return null
  if (continuation && !handoffTask) return null
  if (
    !runtime.snapshot?.projectTransfersSupported ||
    (handoffTask && !runtime.snapshot.threadHandoffsSupported)
  )
    return (
      <Text style={styles.muted}>
        {unsupportedFeatureText(
          runtime,
          handoffTask
            ? uiText('Update this computer to continue threads on another computer.')
            : uiText('Update this computer to copy projects to another computer.'),
          uiText,
        )}
      </Text>
    )
  const start = (retry = false) =>
    act(async () => {
      if (retry && job) {
        setLocalJob(
          await runtime.call(
            '/api/scm/project-transfer/retry',
            { id: job.id },
            projectTransferSchema,
          ),
        )
        return
      }
      if (!destinationReady)
        throw new Error('Choose the destination project or its parent folder before copying.')
      if (sourceRunning && !stopSource)
        throw new Error('Stop the current turn before you move this thread.')
      const fields = {
        repositoryId: repository.id,
        worktreePath: worktreePath || undefined,
        destination: worktreePath ? destination : undefined,
        handoff: handoffTask
          ? { taskId: handoffTask.id, stop: sourceRunning && stopSource }
          : undefined,
        thread:
          createThread && !handoffTask
            ? {
                title:
                  prompt.trim().slice(0, 200) ||
                  `${repository.name} on ${targets.find((target) => target.id === targetId)?.name ?? 'another computer'}`.slice(
                    0,
                    200,
                  ),
                prompt,
              }
            : undefined,
        targetId,
        ignoredFiles: ignored,
        ...(transport === 'ssh'
          ? {
              ssh: {
                sshHost,
                sshUser,
                sshPort: Number(sshPort),
                runtimePort: Number(runtimePort),
                identityFile: identityFile || undefined,
              },
            }
          : {}),
      }
      // Retry an uncertain reply with the identical request and ID, even if the turn stopped
      // since. Only changed choices start a new transfer.
      const key = JSON.stringify({
        ...fields,
        handoff: handoffTask ? { taskId: handoffTask.id, stop: stopSource } : undefined,
      })
      let input = unsettledStart.current?.key === key ? unsettledStart.current.input : undefined
      if (!input) {
        const parsed = decodeResult(projectTransferStartSchema, { id: randomUUID(), ...fields })
        if (!parsed.success)
          throw new Error(
            validationMessages(parsed.error)[0] ?? 'Check the destination and SSH settings.',
          )
        input = parsed.data
        unsettledStart.current = { key, input }
      }
      setLocalJob(
        await runtime.call('/api/scm/project-transfer/start', input, projectTransferSchema),
      )
      unsettledStart.current = null
    })
  return (
    <View style={{ gap: 10 }}>
      <Action
        secondary
        label={
          open
            ? handoffTask
              ? uiText('Hide move options')
              : uiText('Hide project copy')
            : handoffTask
              ? uiText('Continue on another computer')
              : uiText('Add to another computer')
        }
        onPress={() => {
          setOpen(!open)
          if (!open) void load()
        }}
      />
      {job && (
        <View accessibilityLiveRegion="polite" style={{ gap: 6 }}>
          <Text style={job.state === 'failed' ? { color: colors.error } : styles.text}>
            {projectTransferLabel(job)}
          </Text>
          {handoffTask && job.state === 'failed' && (
            <Text style={styles.muted}>
              <InterfaceText values={{ value0: job.targetName, value1: job.targetName }}>
                {
                  'This thread stays read-only. Retry the move, or cancel it. Cancel unlocks the thread only after {value0} confirms that it removed its copy. If {value1} already received the thread, cancel finishes the move instead.'
                }
              </InterfaceText>
            </Text>
          )}
          {active && (
            <View
              accessibilityRole="progressbar"
              accessibilityLabel={
                handoffTask ? uiText('Thread move progress') : uiText('Project copy progress')
              }
              accessibilityValue={{
                min: 0,
                max: 100,
                now: job.totalBytes ? Math.floor((job.bytes / job.totalBytes) * 100) : 0,
              }}
              style={{
                height: 4,
                backgroundColor: colors.border,
                borderRadius: 4,
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  height: 4,
                  width: `${job.totalBytes ? Math.min(100, (job.bytes / job.totalBytes) * 100) : 0}%`,
                  backgroundColor: colors.action,
                }}
              />
            </View>
          )}
          {job.targetTaskId && (!handoffTask || job.state === 'completed') && (
            <>
              <Text style={styles.text}>
                {handoffTask
                  ? uiText(
                      'This thread continues on {value0}. Open it there and send your next message. The copy here stays read-only for recovery.',
                      { value0: job.targetName },
                    )
                  : uiText('Thread created on {value0}.', { value0: job.targetName })}
              </Text>
              <Action
                secondary
                label={uiText('Open thread on {value0}', { value0: job.targetName })}
                disabled={busy}
                onPress={() =>
                  void act(async () => {
                    const target = runtime.overviews.find(
                      (entry) =>
                        (entry.profile.connection.runtimeId ?? entry.snapshot?.runtimeId) ===
                        job.targetId,
                    )
                    if (!target)
                      throw new Error('Pair the destination computer to open this thread')
                    navigate('tasks', job.targetTaskId, target.profile.id)
                  })
                }
              />
            </>
          )}
          {job.threadStartError && (
            <Text accessibilityRole="alert" style={styles.error}>
              <InterfaceText values={{ value0: job.threadStartError }}>
                {'Files copied and thread saved. Could not start agent: {value0}'}
              </InterfaceText>
            </Text>
          )}
          {job.path && (
            <Text selectable style={styles.muted}>
              {job.path}
            </Text>
          )}
          {!!job.skippedLinks && (
            <Text style={styles.muted}>
              <InterfaceText values={{ value0: job.skippedLinks }}>
                {'{value0} symbolic links skipped.'}
              </InterfaceText>
            </Text>
          )}
          {(active || (!!handoffTask && job.state === 'failed')) && (
            <Action
              secondary
              label={handoffTask ? uiText('Cancel move') : uiText('Cancel copy')}
              disabled={busy}
              onPress={() =>
                void act(async () => {
                  await runtime.call(
                    '/api/scm/project-transfer/cancel',
                    { id: job.id },
                    Schema.Struct({ ok: Schema.Boolean }),
                  )
                })
              }
            />
          )}
        </View>
      )}
      {open && (
        <View style={{ gap: 12 }}>
          <Text style={styles.muted}>
            {handoffTask
              ? uiText(
                  'Move the full saved conversation, checklist, attachments and files. Provider sessions and credentials stay here. The destination thread uses that computer’s default harness, with no more access than this thread has. Nothing runs until you send the next message there. You can change its model after it opens. This thread stays here, read-only, for recovery.',
                )
              : uiText(
                  'Copy files and local Git history. The source project and chats stay here. A new folder is created on the destination. Worktrees use its configured worktree directory.',
                )}
          </Text>
          {handoffTask && sourceRunning && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[styles.text, { flex: 1 }]}>
                <InterfaceText>{'Stop the current turn first'}</InterfaceText>
              </Text>
              <Switch
                accessibilityLabel={uiText('Stop the current turn first')}
                value={stopSource}
                disabled={busy || active}
                onValueChange={setStopSource}
              />
            </View>
          )}
          {!handoffTask && !!worktrees.length && (
            <Choice
              label={uiText('Source checkout')}
              value={worktreePath}
              items={[
                { id: '', name: uiText('Project checkout') },
                ...worktrees.map((entry) => ({
                  id: entry.path,
                  name: `${entry.branch || 'Detached HEAD'}${entry.dirty ? ' · Local changes' : ''} · ${entry.path}`,
                })),
              ]}
              disabled={busy || active}
              onChange={(path) => {
                setWorktreePath(path)
                setIgnored([])
                setLocalJob(null)
                void load(path)
              }}
            />
          )}
          {!handoffTask && !!runtime.snapshot?.projectWorktreeTransfersSupported && (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={[styles.text, { flex: 1 }]}>
                  <InterfaceText>{'Create a thread on destination'}</InterfaceText>
                </Text>
                <Switch
                  accessibilityLabel={uiText('Create a thread on destination')}
                  value={createThread}
                  disabled={busy || active}
                  onValueChange={setCreateThread}
                />
              </View>
              {createThread && (
                <>
                  <Field
                    label={uiText('First message (optional)')}
                    value={prompt}
                    onChangeText={setPrompt}
                    multiline
                    editable={!busy && !active}
                  />
                  <Text style={styles.muted}>
                    <InterfaceText>
                      {
                        'Leave empty for a draft. A message starts the agent using the destination’s settings in the copied checkout.'
                      }
                    </InterfaceText>
                  </Text>
                </>
              )}
            </View>
          )}
          <Choice
            label={uiText('Destination computer')}
            value={targetId}
            onChange={choose}
            items={targets.map((target) => ({ id: target.id, name: target.name }))}
            disabled={busy || active}
          />
          {directUnavailable && transport !== 'ssh' && (
            <Text accessibilityRole="alert" style={styles.error}>
              <InterfaceText>
                {'This destination requires an SSH tunnel or a LAN/VPN pairing for project copies.'}
              </InterfaceText>
            </Text>
          )}
          {!!worktreePath && !(directUnavailable && transport !== 'ssh') && (
            <View style={{ gap: 8 }}>
              {!plan && !planError && (
                <Text style={styles.muted}>
                  <InterfaceText>{'Checking destination project…'}</InterfaceText>
                </Text>
              )}
              {!!planError && (
                <Text accessibilityRole="alert" style={styles.error}>
                  {planError}
                </Text>
              )}
              {plan &&
                (plan.repositories.length ? (
                  <Choice
                    label={uiText('Destination project')}
                    value={'repositoryId' in destination ? (destination.repositoryId ?? '') : ''}
                    items={[
                      { id: '', name: uiText('Choose an existing project') },
                      ...plan.repositories.map((repo) => ({
                        id: repo.id,
                        name: `${repo.name} · ${repo.path}`,
                      })),
                    ]}
                    onChange={setDestinationRepositoryId}
                    disabled={busy || active}
                  />
                ) : (
                  <>
                    <Text style={styles.muted}>
                      <InterfaceText>
                        {
                          'This project is not on the destination yet. Where should its main checkout go?'
                        }
                      </InterfaceText>
                    </Text>
                    <Field
                      label={uiText('Project parent folder on destination')}
                      value={parentDirectory}
                      onChangeText={setParentDirectory}
                      editable={!busy && !active}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder="/Users/you/Projects"
                    />
                  </>
                ))}
              {plan && (
                <Text selectable style={styles.muted}>
                  <InterfaceText values={{ value0: plan.worktreesRoot }}>
                    {'Copied worktree directory: {value0}. The main checkout stays separate.'}
                  </InterfaceText>
                </Text>
              )}
              {!!planError && (
                <Action
                  secondary
                  label={uiText('Check destination project')}
                  disabled={busy || active}
                  onPress={() => setPlanRevision((value) => value + 1)}
                />
              )}
            </View>
          )}
          {!loadedTargets && !error && (
            <Text style={styles.muted}>
              {runtime.connected ? uiText('Loading…') : connectionStatusText(runtime, uiText)}
            </Text>
          )}
          {loadedTargets?.length === 0 && (
            <Text style={styles.muted}>
              <InterfaceText>
                {'Pair another computer in Settings → Computers, then refresh.'}
              </InterfaceText>
            </Text>
          )}
          <Choice
            label={uiText('Project copy connection')}
            value={transport}
            onChange={setTransport}
            items={[
              { id: 'p2p', name: uiText('Dovo P2P') },
              { id: 'ssh', name: uiText('SSH tunnel') },
            ]}
            disabled={busy || active}
          />
          {transport === 'ssh' && (
            <View style={{ gap: 10 }}>
              <Text style={styles.muted}>
                <InterfaceText>
                  {
                    'SSH runs on the source computer, using its trusted SSH keys. Dovo must be running on the paired destination.'
                  }
                </InterfaceText>
              </Text>
              <Field
                label={uiText('SSH host')}
                value={sshHost}
                onChangeText={setSshHost}
                editable={!busy && !active}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Field
                label={uiText('SSH user')}
                value={sshUser}
                onChangeText={setSshUser}
                editable={!busy && !active}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ flex: 1 }}>
                  <Field
                    label={uiText('SSH port')}
                    value={sshPort}
                    onChangeText={setSshPort}
                    keyboardType="number-pad"
                    editable={!busy && !active}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Field
                    label={uiText('Destination Dovo HTTP port')}
                    value={runtimePort}
                    onChangeText={setRuntimePort}
                    keyboardType="number-pad"
                    editable={!busy && !active}
                  />
                </View>
              </View>
              <Field
                label={uiText('SSH key on source (optional)')}
                value={identityFile}
                onChangeText={setIdentityFile}
                editable={!busy && !active}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={uiText('Use configured SSH keys')}
              />
            </View>
          )}
          {inspection && (
            <View style={{ gap: 8 }}>
              <Text style={styles.muted}>
                <InterfaceText
                  values={{
                    value0: inspection.files,
                    value1: (inspection.bytes / 1048576).toFixed(1),
                  }}
                >
                  {'{value0} files · {value1} MB, plus Git history.'}
                </InterfaceText>
              </Text>
              {!!inspection.skippedLinks && (
                <Text style={styles.muted}>
                  <InterfaceText values={{ value0: inspection.skippedLinks }}>
                    {'{value0} symbolic links will be skipped.'}
                  </InterfaceText>
                </Text>
              )}
              {inspection.ignoredFilesTruncated && (
                <Text style={styles.muted}>
                  <InterfaceText>
                    {
                      'Only the first 10,000 ignored or private files are listed. Unselected files stay on this computer.'
                    }
                  </InterfaceText>
                </Text>
              )}
              {!!inspection.ignoredFiles.length && (
                <Action
                  secondary
                  label={uiText('Ignored or private files ({value0} selected)', {
                    value0: ignored.length,
                  })}
                  onPress={() => setShowIgnored(!showIgnored)}
                />
              )}
              {showIgnored && (
                <View style={{ gap: 8 }}>
                  <Text style={styles.muted}>
                    <InterfaceText>
                      {
                        'Select only configuration and secrets you want on the destination. Generated folders are excluded.'
                      }
                    </InterfaceText>
                  </Text>
                  <Field
                    label={uiText('Search files')}
                    value={ignoredSearch}
                    onChangeText={setIgnoredSearch}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  {!matchingIgnored.length && (
                    <Text style={styles.muted}>{uiText('No matching files.')}</Text>
                  )}
                  {matchingIgnored.map((file) => (
                    <View
                      key={file.path}
                      style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}
                    >
                      <Text style={[styles.text, { flex: 1 }]}>{file.path}</Text>
                      <Switch
                        accessibilityLabel={uiText('Include {value0}', { value0: file.path })}
                        value={ignored.includes(file.path)}
                        disabled={busy || active}
                        onValueChange={(checked) =>
                          setIgnored((current) =>
                            checked
                              ? [...current, file.path]
                              : current.filter((path) => path !== file.path),
                          )
                        }
                      />
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}
          {!active && (
            <>
              {startable && (
                <Action
                  label={
                    busy
                      ? uiText('Preparing…')
                      : handoffTask
                        ? uiText('Move thread')
                        : createThread
                          ? uiText('Copy and create thread')
                          : worktreePath
                            ? uiText('Copy worktree')
                            : uiText('Copy project')
                  }
                  disabled={
                    busy ||
                    !inspection ||
                    !targetId ||
                    !runtime.connected ||
                    !destinationReady ||
                    (sourceRunning && !stopSource) ||
                    (directUnavailable && transport !== 'ssh')
                  }
                  onPress={() => void start()}
                />
              )}
              {job?.state === 'failed' && (
                <Action
                  secondary
                  label={handoffTask ? uiText('Retry move') : uiText('Retry copy')}
                  disabled={busy || !runtime.connected}
                  onPress={() => void start(true)}
                />
              )}
              <Action
                secondary
                label={uiText('Refresh copy options')}
                disabled={busy || !runtime.connected}
                onPress={() => void load()}
              />
            </>
          )}
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: colors.error }}>
          {error}
        </Text>
      )}
    </View>
  )
}

/** Reuse the project copy flow from machine pickers and thread menus. */
export function ProjectTransferDialog({
  repository,
  sourceTask,
  continuation = false,
  onClose,
}: {
  repository: Repository
  sourceTask?: Task
  /** Requires `sourceTask`. Moves the thread instead of copying the checkout. */
  continuation?: boolean
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  return (
    <Sheet
      title={
        sourceTask && continuation
          ? uiText('Continue on another computer')
          : sourceTask
            ? sourceTask.execution === 'worktree'
              ? uiText('Copy worktree to another machine')
              : uiText('Copy project checkout to another machine')
            : uiText('Add to another machine')
      }
      onClose={onClose}
    >
      <ProjectTransferSettings
        repository={repository}
        sourceTask={sourceTask}
        continuation={continuation}
        initiallyOpen
      />
    </Sheet>
  )
}
