import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Schema } from 'effect'
import { MonitorUp, ChevronDown, Info } from 'lucide-react'
import {
  randomUUID,
  isPeerAddress,
  parseSshAddress,
  decodeResult,
  validationMessages,
  projectTransferStartSchema,
  projectTransferSchema,
  projectTransferInspectionSchema,
  projectTransferTargetsSchema,
  projectTransferPlanSchema,
  projectTransferPlanInputSchema,
  worktreeChoicesSchema,
  worktreeListSchema,
  type Task,
  projectTransferActive,
  projectTransferLabel,
  projectTransferPeers,
  runtimeReachability,
  type ProjectTransfer,
  type ProjectTransferStart,
  type Repository,
} from '@dovo/protocol'
import { useWorkspace, useStudioHost } from '@dovo/studio-core'
import { ThreadMoveReviewDetails, useThreadMoveReview } from './thread-move-review'
import {
  Button,
  Checkbox,
  Input,
  FormField,
  SearchField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Dialog,
  DialogContent,
  DialogTitle,
} from '@dovo/studio-ui'

const EMPTY_TRANSFER_OPTION = '__empty__'

const scheduledSchema = Schema.Struct({ ok: Schema.Literal(true) })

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

  const store = useWorkspace()
  const host = useStudioHost()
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
  /** Null until the first successful read, so an unread list is never shown as an empty one. */
  const [targets, setTargets] = useState<typeof projectTransferTargetsSchema.Type | null>(null)
  const [targetId, setTargetId] = useState(''),
    [transport, setTransport] = useState('p2p')
  const [ignored, setIgnored] = useState<string[]>([])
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
  const latest = store.snapshot?.projectTransfers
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
  const moveReview = useThreadMoveReview(open ? handoffTask : undefined)
  const scheduledMove = store.snapshot?.scheduledThreadMoves?.find(
    (move) => move.taskId === handoffTask?.id,
  )
  const canSchedule =
    !scheduledMove && !moveReview?.issue && !!moveReview?.waitingFor.length && !stopSource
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
    const target = store.runtimes.find(
      (entry) => (entry.profile.connection.runtimeId ?? entry.snapshot?.runtimeId) === id,
    )
    setIdentityFile('')
    setSshHost('')
    setSshUser('')
    setSshPort('22')
    setRuntimePort('')
    if (target) {
      const url = new URL(target.profile.connection.address)
      if (!isPeerAddress(url.href)) setSshHost(url.hostname)
      if (target.snapshot?.sshAddress) {
        const ssh = parseSshAddress(target.snapshot.sshAddress)
        setSshHost(ssh.sshHost)
        setSshUser(ssh.sshUser)
        setSshPort(String(ssh.sshPort))
      }
      if (!isPeerAddress(url.href))
        setRuntimePort(url.protocol === 'https:' ? '5235' : url.port || '80')
    }
  }
  const sourceResolved = useRef(false)
  const initialLoad = useRef(initiallyOpen)
  const load = (sourcePath = worktreePath) =>
    act(async () => {
      setInspection(null)
      setPlanRevision((value) => value + 1)
      if (sourceTask && !sourceResolved.current) {
        if (!store.snapshot?.projectWorktreeTransfersSupported)
          throw new Error('Update this computer to copy worktrees to another computer.')
        if (sourceTask.existingWorktreePath) sourcePath = sourceTask.existingWorktreePath
        else if (sourceTask.execution === 'worktree' && sourceTask.checkoutBranch) {
          const list = await store.request('/api/scm/worktrees/read', {}, worktreeListSchema)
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
        store.runtimeRegistry.profiles,
        store.runtimes,
        store.snapshot?.runtimeId,
      )
      await store.request(
        '/api/retrieval/peers',
        { sessionId: 'project-transfer', peers },
        Schema.Struct({ ok: Schema.Boolean }),
      )
      const [, files, choices] = await Promise.all([
        store
          .request('/api/scm/project-transfer/targets', {}, projectTransferTargetsSchema)
          .then((machines) => {
            setTargets(machines)
            if (!machines.some((machine) => machine.id === targetId)) choose(machines[0]?.id ?? '')
          }),
        store.request(
          '/api/scm/project-transfer/inspect',
          { repositoryId: repository.id, worktreePath: sourcePath || undefined },
          projectTransferInspectionSchema,
        ),
        !repository.kind && store.snapshot?.projectWorktreeTransfersSupported
          ? store.request(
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
    // Wait for the snapshot: it decides what this computer can copy.
    if (!initialLoad.current || !store.connected || !store.snapshot) return
    initialLoad.current = false
    void load()
  })
  useEffect(() => {
    if (job?.state !== 'completed' || refreshed.current === job.id) return
    const target = store.runtimes.find(
      (entry) => (entry.profile.connection.runtimeId ?? entry.snapshot?.runtimeId) === job.targetId,
    )
    if (target) {
      refreshed.current = job.id
      void store
        .refreshRuntime(target.profile)
        .catch((error) => setError(error instanceof Error ? error.message : String(error)))
    }
  }, [job, store.runtimes, store.refreshRuntime])
  const directUnavailable =
    targets?.find((target) => target.id === targetId)?.directSupported === false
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
        void store
          .request('/api/scm/project-transfer/plan', input.data, projectTransferPlanSchema)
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
  const unreachableText =
    runtimeReachability({ connected: store.connected, error: store.syncError }) === 'offline'
      ? 'This computer is offline. Reconnect it to see the computers it can copy to.'
      : uiText('Connecting…')
  if (
    !store.snapshot?.projectTransfersSupported ||
    (handoffTask && !store.snapshot.threadHandoffsSupported)
  )
    return (
      <div className="grid gap-4">
        <p role="status" className="text-xs text-muted-foreground">
          {store.connected && store.snapshot
            ? handoffTask
              ? 'Update this computer to continue threads on another computer.'
              : 'Update this computer to copy projects to another computer.'
            : unreachableText}
        </p>
        <div className="flex justify-end">
          <Button variant="outline" onClick={() => host.navigate({ viewId: 'runtime' })}>
            Open Devices & runtime
          </Button>
        </div>
      </div>
    )
  const start = (retry = false, whenIdle = false) =>
    act(async () => {
      if (retry && job) {
        setLocalJob(
          await store.request(
            '/api/scm/project-transfer/retry',
            { id: job.id },
            projectTransferSchema,
          ),
        )
        return
      }
      if (!destinationReady)
        throw new Error('Choose the destination project or its parent folder before copying.')
      if (sourceRunning && !stopSource && !whenIdle)
        throw new Error('Stop the current turn before you move this thread.')
      const fields = {
        repositoryId: repository.id,
        worktreePath: worktreePath || undefined,
        destination: worktreePath ? destination : undefined,
        handoff: handoffTask
          ? { taskId: handoffTask.id, stop: sourceRunning && stopSource && !whenIdle }
          : undefined,
        thread:
          createThread && !handoffTask
            ? {
                title:
                  prompt.trim().slice(0, 200) ||
                  `${repository.name} on ${targets?.find((target) => target.id === targetId)?.name ?? 'another computer'}`.slice(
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
        whenIdle,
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
      if (whenIdle)
        await store.request('/api/scm/project-transfer/schedule', input, scheduledSchema)
      else
        setLocalJob(
          await store.request('/api/scm/project-transfer/start', input, projectTransferSchema),
        )
      unsettledStart.current = null
    })
  return (
    <section
      className="project-transfer space-y-3 rounded-lg border p-3"
      aria-label={
        handoffTask ? 'Continue thread on another computer' : 'Copy project to another computer'
      }
    >
      <div className="project-transfer-panel space-y-3">
        <div className="project-transfer-header flex items-center gap-3">
          <div className="project-transfer-icon flex size-9 shrink-0 items-center justify-center rounded-xl">
            <MonitorUp className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">
              {handoffTask ? 'Continue on another computer' : 'Add to another computer'}
            </p>
            <p className="text-xs text-muted-foreground">
              {handoffTask
                ? 'Move the full saved conversation, checklist, attachments and files. Provider sessions and credentials stay here.'
                : 'Copy files and local Git history. Chats stay here.'}
            </p>
          </div>
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={open}
            aria-label={handoffTask ? 'Configure thread move' : 'Configure project copy'}
            onClick={() => {
              setOpen(!open)
              if (!open) void load()
            }}
          >
            <ChevronDown className={`size-4 ${open ? 'rotate-180' : ''}`} />
          </Button>
        </div>
        {job && (
          <div role="status" className="space-y-1 text-xs">
            <p className={job.state === 'failed' ? 'text-destructive' : ''}>
              {projectTransferLabel(job)}
            </p>
            {handoffTask && job.state === 'failed' && (
              <p className="text-muted-foreground">
                This thread stays read-only. Retry the move, or cancel it. Cancel unlocks the thread
                only after {job.targetName} confirms that it removed its copy. If {job.targetName}{' '}
                already received the thread, cancel finishes the move instead.
              </p>
            )}
            {active && (
              <progress
                className="h-1.5 w-full"
                aria-label={handoffTask ? 'Thread move progress' : 'Project copy progress'}
                value={job.state === 'preparing' ? undefined : job.bytes}
                max={job.totalBytes || 1}
              />
            )}
            {job.targetTaskId && (!handoffTask || job.state === 'completed') && (
              <>
                <p>
                  {handoffTask
                    ? `This thread continues on ${job.targetName}. Open it there and send your next message. The copy here stays read-only for recovery.`
                    : `Thread created on ${job.targetName}.`}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      const target = store.runtimes.find(
                        (entry) =>
                          (entry.profile.connection.runtimeId ?? entry.snapshot?.runtimeId) ===
                          job.targetId,
                      )
                      if (!target)
                        throw new Error('Pair the destination computer to open this thread')
                      await store.switchRuntime(target.profile.id)
                      host.navigate({ viewId: 'tasks', entityId: job.targetTaskId })
                    })
                  }
                >
                  Open thread on {job.targetName}
                </Button>
              </>
            )}
            {job.threadStartError && (
              <p role="alert" className="text-destructive">
                Files copied and thread saved. Could not start agent: {job.threadStartError}
              </p>
            )}
            {job.path && <p className="break-all text-muted-foreground">{job.path}</p>}
            {!!job.skippedLinks && (
              <p className="text-muted-foreground">{job.skippedLinks} symbolic links skipped.</p>
            )}
            {(active || (!!handoffTask && job.state === 'failed')) && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await store.request(
                      '/api/scm/project-transfer/cancel',
                      { id: job.id },
                      Schema.Struct({ ok: Schema.Boolean }),
                    )
                  })
                }
              >
                {handoffTask ? 'Cancel move' : 'Cancel copy'}
              </Button>
            )}
          </div>
        )}
        {open && (
          <fieldset
            disabled={busy || active || !store.connected}
            className="space-y-3 disabled:opacity-60"
          >
            {!handoffTask && !!worktrees.length && (
              <FormField label="Source checkout">
                <Select
                  value={worktreePath || EMPTY_TRANSFER_OPTION}
                  disabled={busy || active || !store.connected}
                  onValueChange={(value) => {
                    const path = value === EMPTY_TRANSFER_OPTION ? '' : value
                    setWorktreePath(path)
                    setIgnored([])
                    setLocalJob(null)
                    void load(path)
                  }}
                >
                  <SelectTrigger aria-label="Source checkout" className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={EMPTY_TRANSFER_OPTION}>Project checkout</SelectItem>
                    {worktrees.map((entry) => (
                      <SelectItem key={entry.path} value={entry.path}>
                        {entry.branch || 'Detached HEAD'}
                        {entry.dirty ? ' · Local changes' : ''} · {entry.path}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
            )}
            {handoffTask && (
              <div className="space-y-2 text-xs">
                <p className="text-muted-foreground">
                  The destination thread uses that computer’s default harness, with no more access
                  than this thread has. Nothing runs until you send the next message there. You can
                  change its model after it opens. This thread stays here, read-only, for recovery.
                </p>
                {moveReview && <ThreadMoveReviewDetails review={moveReview} />}
                {scheduledMove && (
                  <p role="status">
                    Scheduled to move to {scheduledMove.targetName}. Cancel it in the thread to
                    change it.
                  </p>
                )}
                {sourceRunning && !scheduledMove && (
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={stopSource}
                      onCheckedChange={(checked) => setStopSource(checked === true)}
                    />
                    Stop the current turn first
                  </label>
                )}
              </div>
            )}
            {!handoffTask && !!store.snapshot?.projectWorktreeTransfersSupported && (
              <div className="space-y-2 text-xs">
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={createThread}
                    onCheckedChange={(checked) => setCreateThread(checked === true)}
                  />
                  Create a thread on destination
                </label>
                {createThread && (
                  <>
                    <FormField label="First message (optional)">
                      <Input value={prompt} onChange={(event) => setPrompt(event.target.value)} />
                    </FormField>
                    <p className="text-muted-foreground">
                      Leave empty for a draft. A message starts the agent using the destination’s
                      settings in the copied checkout.
                    </p>
                  </>
                )}
              </div>
            )}
            <FormField label="Destination computer">
              <Select
                value={targetId || EMPTY_TRANSFER_OPTION}
                disabled={busy || active || !store.connected}
                onValueChange={(value) => choose(value === EMPTY_TRANSFER_OPTION ? '' : value)}
              >
                <SelectTrigger aria-label="Destination computer" className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EMPTY_TRANSFER_OPTION}>Choose a paired computer</SelectItem>
                  {targets?.map((target) => (
                    <SelectItem key={target.id} value={target.id}>
                      {target.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            {directUnavailable && transport !== 'ssh' && (
              <p role="alert" className="text-destructive">
                This destination requires an SSH tunnel or a LAN/VPN pairing for project copies.
              </p>
            )}
            {!!worktreePath && !(directUnavailable && transport !== 'ssh') && (
              <div className="space-y-2 text-xs">
                {!plan && !planError && (
                  <p className="text-muted-foreground">Checking destination project…</p>
                )}
                {!!planError && (
                  <p role="alert" className="text-destructive">
                    {planError}
                  </p>
                )}
                {plan &&
                  (plan.repositories.length ? (
                    <FormField label="Destination project">
                      <Select
                        value={
                          ('repositoryId' in destination ? destination.repositoryId : '') ||
                          EMPTY_TRANSFER_OPTION
                        }
                        disabled={busy || active || !store.connected}
                        onValueChange={(value) =>
                          setDestinationRepositoryId(value === EMPTY_TRANSFER_OPTION ? '' : value)
                        }
                      >
                        <SelectTrigger aria-label="Destination project" className="text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={EMPTY_TRANSFER_OPTION}>
                            Choose an existing project
                          </SelectItem>
                          {plan.repositories.map((repo) => (
                            <SelectItem key={repo.id} value={repo.id}>
                              {repo.name} · {repo.path}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FormField>
                  ) : (
                    <>
                      <p className="text-muted-foreground">
                        This project is not on the destination yet. Where should its main checkout
                        go?
                      </p>
                      <FormField label="Project parent folder on destination">
                        <Input
                          value={parentDirectory}
                          onChange={(event) => setParentDirectory(event.target.value)}
                          placeholder="/Users/you/Projects"
                        />
                      </FormField>
                    </>
                  ))}
                {plan && (
                  <p className="break-all text-muted-foreground">
                    Copied worktree directory: {plan.worktreesRoot}. The main checkout stays
                    separate.
                  </p>
                )}
                {!!planError && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPlanRevision((value) => value + 1)}
                  >
                    Check destination project
                  </Button>
                )}
              </div>
            )}
            {!targets && !error && (
              <p role="status" className="text-xs text-muted-foreground">
                {store.connected ? 'Loading computers…' : unreachableText}
              </p>
            )}
            {targets?.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Pair another computer in Settings → Computers, then refresh.
              </p>
            )}
            <FormField label="Connection">
              <Select
                value={transport}
                disabled={busy || active || !store.connected}
                onValueChange={setTransport}
              >
                <SelectTrigger aria-label="Project copy connection" className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="p2p">Dovo P2P</SelectItem>
                  <SelectItem value="ssh">SSH tunnel</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            {transport === 'ssh' && (
              <div className="space-y-2 rounded-md bg-muted/40 p-2">
                <p className="text-xs text-muted-foreground">
                  Connect from this computer to the destination’s Dovo runtime using a trusted SSH
                  key.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <FormField label="SSH host">
                    <Input
                      value={sshHost}
                      onChange={(event) => setSshHost(event.target.value)}
                      placeholder="computer.local"
                    />
                  </FormField>
                  <FormField label="SSH user">
                    <Input value={sshUser} onChange={(event) => setSshUser(event.target.value)} />
                  </FormField>
                  <FormField label="SSH port">
                    <Input
                      inputMode="numeric"
                      value={sshPort}
                      onChange={(event) => setSshPort(event.target.value)}
                    />
                  </FormField>
                  <FormField label="Dovo HTTP port on destination">
                    <Input
                      inputMode="numeric"
                      value={runtimePort}
                      onChange={(event) => setRuntimePort(event.target.value)}
                    />
                  </FormField>
                </div>
                <FormField label="SSH key on this computer (optional)">
                  <Input
                    value={identityFile}
                    onChange={(event) => setIdentityFile(event.target.value)}
                    placeholder="Use configured SSH keys"
                  />
                </FormField>
              </div>
            )}
            {inspection && (
              <div className="project-transfer-inspection space-y-3 text-xs">
                <p className="flex items-start gap-2 text-muted-foreground">
                  <Info className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    {inspection.files} files · {(inspection.bytes / 1048576).toFixed(1)} MB, plus
                    Git history.{' '}
                    {worktreePath
                      ? 'Linked worktree on the destination.'
                      : 'New folder under ~/.dovo/projects on the destination.'}
                  </span>
                </p>
                {!!inspection.skippedLinks && (
                  <p className="text-muted-foreground">
                    {inspection.skippedLinks} symbolic links will be skipped.
                  </p>
                )}
                {inspection.ignoredFilesTruncated && (
                  <p className="text-muted-foreground">
                    Only the first 10,000 ignored or private files are listed. Unselected files stay
                    on this computer.
                  </p>
                )}
                {!!inspection.ignoredFiles.length && (
                  <details className="project-transfer-ignored">
                    <summary className="cursor-pointer">
                      Include ignored or private files ({ignored.length} selected)
                    </summary>
                    <p className="my-2 text-muted-foreground">
                      Only select configuration and secrets you want on the destination. Generated
                      folders are excluded.
                    </p>
                    <SearchField
                      aria-label={uiText('Search files')}
                      clearLabel={uiText('Clear search')}
                      value={ignoredSearch}
                      onValueChange={setIgnoredSearch}
                      data-ignored-search
                      onKeyDown={(event) => {
                        if (
                          event.key !== 'Escape' ||
                          !ignoredSearch ||
                          event.nativeEvent.isComposing
                        )
                          return
                        event.preventDefault()
                        event.stopPropagation()
                        setIgnoredSearch('')
                      }}
                    />
                    <div className="mt-2 space-y-1">
                      {!matchingIgnored.length && (
                        <p className="text-muted-foreground">{uiText('No matching files.')}</p>
                      )}
                      {matchingIgnored.map((file) => (
                        <label key={file.path} className="flex items-start gap-2 break-all">
                          <Checkbox
                            className="mt-0.5"
                            checked={ignored.includes(file.path)}
                            onCheckedChange={(checked) =>
                              setIgnored((current) =>
                                checked === true
                                  ? [...current, file.path]
                                  : current.filter((path) => path !== file.path),
                              )
                            }
                          />
                          {file.path}
                        </label>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            )}
          </fieldset>
        )}
      </div>
      {open && !active && (
        <div className="project-transfer-actions flex flex-wrap gap-2">
          {startable && canSchedule && (
            <Button
              size="sm"
              disabled={
                busy ||
                !inspection ||
                !targetId ||
                !store.connected ||
                !destinationReady ||
                (directUnavailable && transport !== 'ssh')
              }
              onClick={() => void start(false, true)}
            >
              Move when idle
            </Button>
          )}
          {startable && !canSchedule && !scheduledMove && (
            <Button
              size="sm"
              disabled={
                busy ||
                !inspection ||
                !targetId ||
                !store.connected ||
                !destinationReady ||
                !!moveReview?.issue ||
                (sourceRunning && !stopSource) ||
                (directUnavailable && transport !== 'ssh')
              }
              onClick={() => void start()}
            >
              {busy
                ? uiText('Preparing…')
                : handoffTask
                  ? 'Move thread'
                  : createThread
                    ? 'Copy and create thread'
                    : worktreePath
                      ? 'Copy worktree'
                      : 'Copy project'}
            </Button>
          )}
          {job?.state === 'failed' && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !store.connected}
              onClick={() => void start(true)}
            >
              {handoffTask ? 'Retry move' : 'Retry copy'}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy || !store.connected}
            onClick={() => void load()}
          >
            {uiText('Refresh')}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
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
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) return
        const input = details.event?.target
        if (
          details.reason === 'escape-key' &&
          input instanceof HTMLInputElement &&
          input.hasAttribute('data-ignored-search') &&
          input.value
        )
          return details.cancel()
        onClose()
      }}
    >
      <DialogContent className="project-transfer-dialog flex max-h-[85dvh] max-w-xl flex-col overflow-hidden">
        <DialogTitle className="shrink-0">
          {sourceTask && continuation
            ? 'Continue on another computer'
            : sourceTask
              ? sourceTask.execution === 'worktree'
                ? 'Copy worktree to another computer'
                : 'Copy project checkout to another computer'
              : 'Add to another computer'}
        </DialogTitle>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <ProjectTransferSettings
            repository={repository}
            sourceTask={sourceTask}
            continuation={continuation}
            initiallyOpen
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
