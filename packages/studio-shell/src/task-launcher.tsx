import { createPortal } from 'react-dom'
import { permissionPolicyUIIssue } from '@dovo/studio-ui'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import {
  runtimeComputerName,
  taskProjectGroups,
  preferredProjectEntry,
  projectOrganizationSections,
} from '@dovo/protocol'
import { TaskLauncherControls } from './task-launcher-controls'
import { useEffect, useRef, useState } from 'react'
import { useAppPreferences, useWorkspace, useStudioHost, WorkspaceScope } from '@dovo/studio-core'
import {
  randomUUID,
  snapshotSchema,
  type RuntimeSnapshot,
  type TaskLauncherBridge,
} from '@dovo/protocol'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  Button,
  ComposerSurface,
  ComposerTextarea,
  ComposerSubmit,
  ComposerWorkspaceBar,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  type ComposerControlSlots,
} from '@dovo/studio-ui'
import { Folder, MessageCircle, ScanSearch } from 'lucide-react'
import {
  launcherDefaultAgent,
  type LauncherAgent,
  createLauncherTask,
  dispatchLauncherTask,
  type LauncherAttempt,
} from '@dovo/protocol'

export function TaskLauncher({ bridge }: { bridge: TaskLauncherBridge }) {
  const { runtimeRegistry, runtimes } = useWorkspace()
  const supported = JSON.stringify(
    runtimes.flatMap(({ profile, snapshot }) =>
      snapshot?.encryptedClipboardSupported && snapshot.runtimeId
        ? [{ id: profile.id, runtimeId: snapshot.runtimeId }]
        : [],
    ),
  )
  useEffect(() => {
    void bridge.syncTargets(JSON.parse(supported)).catch(() => {})
  }, [bridge, supported])

  const { registerCommand } = useStudioHost()
  useEffect(
    () =>
      registerCommand({
        id: 'studio.desktop-palette',
        title: 'Open system command palette',
        run: () => void bridge.showPalette('search'),
      }),
    [bridge, registerCommand],
  )
  const { taskLauncherShortcut } = useAppPreferences()
  useEffect(
    () =>
      registerCommand({
        id: 'studio.task-launcher',
        title: 'Start thread · global launcher',
        run: () => {
          void bridge
            .open()
            .catch((error: unknown) => console.error('Could not open quick thread:', error))
        },
      }),
    [registerCommand, bridge],
  )
  useEffect(() => {
    void bridge
      .sync(runtimeRegistry)
      .catch((error: unknown) => console.error('Could not update quick thread computers:', error))
  }, [bridge, runtimeRegistry])
  useEffect(() => {
    void bridge
      .configure(taskLauncherShortcut)
      .then((result) => {
        if (result.error) console.error(result.error)
      })
      .catch((error: unknown) => console.error('Could not configure quick thread:', error))
  }, [bridge, taskLauncherShortcut])
  return null
}

export function TaskLauncherForm({
  bridge,
  active = true,
  prefill,
}: {
  bridge: TaskLauncherBridge
  active?: boolean
  prefill?: { prompt: string }
}) {
  const { runtimeRegistry, activeRuntimeId, readRuntime, runtimes } = useWorkspace()
  const [open, setOpen] = useState(true)
  const input = useRef<HTMLTextAreaElement>(null)
  const [runtimeId, setRuntimeId] = useState(activeRuntimeId ?? '')
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot | null>(null)
  const [repositoryId, setRepositoryId] = useState('')
  const [projectMode, setProjectMode] = useState<'auto' | 'manual' | undefined>()
  const [selection, setSelection] = useState<LauncherAgent | null>(null)
  const [loadedRuntimeId, setLoadedRuntimeId] = useState('')
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const attempt = useRef<LauncherAttempt | null>(null)
  const submitting = useRef(false)
  const manualSelection = useRef(false)
  useEffect(() => bridge.subscribe(() => setOpen(true)), [bridge])
  useEffect(() => {
    if (!prefill) return
    setOpen(true)
    if (prefill.prompt && !attempt.current && !submitting.current)
      setText((current) => [current, prefill.prompt].filter(Boolean).join('\n\n'))
  }, [prefill])
  const close = () => {
    setOpen(false)
    void bridge.dismiss().catch((error: unknown) => setError(String(error)))
  }
  useEffect(() => {
    if (!open || runtimeRegistry.profiles.some((profile) => profile.id === runtimeId)) return
    setRuntimeId(
      runtimeRegistry.profiles.find((profile) => profile.id === activeRuntimeId)?.id ??
        runtimeRegistry.profiles[0]?.id ??
        '',
    )
  }, [open, runtimeId, activeRuntimeId, runtimeRegistry.profiles])
  useEffect(() => {
    if (!active || !open || attempt.current) return
    const profile = runtimeRegistry.profiles.find((profile) => profile.id === runtimeId)
    let current = true
    setSnapshot(null)
    setError('')
    if (!profile) return
    setLoading(true)
    void readRuntime(profile, '/api/snapshot', undefined, snapshotSchema, 'GET')
      .then(
        (next) => {
          if (!current) return
          setSnapshot(next)
          setRepositoryId((id) =>
            next.workspace.repositories.some((repository) => repository.id === id)
              ? id
              : (next.workspace.repositories.find((repository) => repository.kind === 'scratch')
                  ?.id ??
                next.workspace.repositories[0]?.id ??
                ''),
          )
          setLoadedRuntimeId(runtimeId)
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
  }, [active, open, runtimeId, runtimeRegistry.profiles, readRuntime, refresh])
  const autoProject =
    snapshot?.autoProjectSelectionEnabled === true &&
    projectMode !== 'manual' &&
    snapshot.workspace.repositories.some(
      (repository) => repository.id === repositoryId && repository.kind === 'scratch',
    )
  useEffect(() => {
    if (!open || attempt.current) return
    if (loadedRuntimeId !== runtimeId) manualSelection.current = false
    if (!snapshot || loadedRuntimeId !== runtimeId) return
    const repository = snapshot?.workspace.repositories.find((entry) => entry.id === repositoryId)
    setSelection((previous) =>
      repository
        ? manualSelection.current && previous
          ? previous
          : launcherDefaultAgent(snapshot, repository, autoProject)
        : null,
    )
  }, [open, snapshot, repositoryId, loadedRuntimeId, runtimeId, autoProject])
  const selectionIssue = selection?.harness
    ? permissionPolicyUIIssue(selection.harness, snapshot?.permissionPolicySupported === true)
    : undefined
  const dispatch = async () => {
    if (submitting.current || selectionIssue) return
    const profile = runtimeRegistry.profiles.find((profile) => profile.id === runtimeId)
    const repository = snapshot?.workspace.repositories.find(
      (repository) => repository.id === repositoryId,
    )
    const agent = loadedRuntimeId === runtimeId ? selection : null
    if (!attempt.current && (!profile || !repository || !agent || !text.trim())) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      if (!attempt.current && snapshot && profile && repository && agent) {
        attempt.current = {
          task: {
            ...createLauncherTask(snapshot, repository, agent, text, randomUUID()),
            autoProject: autoProject || undefined,
            harnessCustomized: manualSelection.current || undefined,
          },
          profile,
          messageId: randomUUID(),
          text: text.trim(),
          created: false,
        }
      }
      const current = attempt.current
      if (!current) return
      await dispatchLauncherTask(current, readRuntime)
      attempt.current = null
      manualSelection.current = false
      setText('')
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  const locked = busy || !!attempt.current
  const selectedRepository = snapshot?.workspace.repositories.find(
    (entry) => entry.id === repositoryId,
  )
  const projectGroups = taskProjectGroups(
    runtimeRegistry.profiles.flatMap((profile) => {
      const overview = runtimes.find((entry) => entry.profile.id === profile.id)
      const current = profile.id === runtimeId && loadedRuntimeId === runtimeId && snapshot
      const available = current || overview?.snapshot
      return (available?.workspace.repositories ?? []).map((repository) => ({
        repository,
        runtimeId: profile.id,
        profile,
        defaults: available?.defaults,
        online: overview?.connected ?? !!current,
      }))
    }),
  )
  const selectedGroup = projectGroups.find((group) =>
    group.entries.some(
      (entry) => entry.runtimeId === runtimeId && entry.repository.id === repositoryId,
    ),
  )
  const selectedProfile = runtimeRegistry.profiles.find((profile) => profile.id === runtimeId)
  const triggerClass =
    'h-7 min-w-0 max-w-48 border-transparent bg-transparent px-1.5 text-[0.6875rem] shadow-none'
  const [accessContainer, setAccessContainer] = useState<HTMLSpanElement | null>(null)
  const renderControls = ({ model, access }: ComposerControlSlots) => (
    <>
      {model}
      {accessContainer && createPortal(access, accessContainer)}
    </>
  )
  return (
    <Dialog
      open={open && active}
      onOpenChange={(value) => {
        if (!busy) {
          if (value) setOpen(true)
          else close()
        }
      }}
    >
      <DialogContent
        className="max-w-[calc(100vw-24px)] max-h-[calc(100dvh-var(--studio-window-top-inset,0px)-24px)] overflow-y-auto gap-5 rounded-2xl p-6"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          input.current?.focus()
        }}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault()
        }}
      >
        <DialogHeader className="input-preview-drag">
          <DialogTitle>Start a thread</DialogTitle>
          <DialogDescription>
            Choose an agent and model, then send an idea to any of your computers.
          </DialogDescription>
        </DialogHeader>
        <div>
          <ComposerSurface
            onSubmit={(event) => {
              event.preventDefault()
              void dispatch()
            }}
            controls={
              selection &&
              loadedRuntimeId === runtimeId &&
              selectedProfile &&
              selectedRepository ? (
                <WorkspaceScope key={runtimeId} profile={selectedProfile}>
                  <TaskLauncherControls
                    repository={selectedRepository}
                    selection={selection}
                    onChange={(selection) => {
                      manualSelection.current = true
                      setSelection(selection)
                    }}
                    disabled={locked || loading}
                    renderControls={renderControls}
                  />
                </WorkspaceScope>
              ) : (
                <span role="status" className="px-2 text-xs text-muted-foreground">
                  {loading ? 'Loading agent settings…' : 'Choose a computer and project below'}
                </span>
              )
            }
            actions={
              <ComposerSubmit
                busy={busy}
                aria-label={attempt.current ? 'Retry dispatch' : 'Start thread'}
                title={busy ? 'Dispatching…' : attempt.current ? 'Retry dispatch' : 'Start thread'}
                disabled={
                  busy ||
                  !!selectionIssue ||
                  (!attempt.current &&
                    (!snapshot ||
                      loading ||
                      !repositoryId ||
                      !selection ||
                      loadedRuntimeId !== runtimeId ||
                      !text.trim()))
                }
              />
            }
            error={error || selectionIssue}
          >
            <ComposerTextarea
              ref={input}
              autoFocus
              aria-label="Thread prompt"
              placeholder="What would you like to build or fix?"
              value={text}
              maxLength={120000}
              disabled={locked}
              onChange={(event) => setText(event.target.value)}
            />
          </ComposerSurface>
          <ComposerWorkspaceBar>
            <span ref={setAccessContainer} className="contents" />
            <div className="flex min-w-0 items-center gap-1.5 px-2">
              {autoProject ? (
                <ScanSearch className="size-3 shrink-0" aria-hidden="true" />
              ) : selectedGroup?.entries[0]?.repository.kind === 'scratch' ? (
                <MessageCircle className="size-3 shrink-0" aria-hidden="true" />
              ) : (
                <Folder className="size-3 shrink-0" aria-hidden="true" />
              )}
              <Select
                value={autoProject ? 'auto-project' : (selectedGroup?.key ?? '')}
                disabled={locked || !projectGroups.length}
                onValueChange={(value) => {
                  if (value === 'auto-project') {
                    const scratch = snapshot?.workspace.repositories.find(
                      (repository) => repository.kind === 'scratch',
                    )
                    if (scratch) {
                      setProjectMode('auto')
                      setRepositoryId(scratch.id)
                    }
                    return
                  }
                  setProjectMode('manual')
                  const group = projectGroups.find((group) => group.key === value)
                  const preferred = group && preferredProjectEntry(group.entries, runtimeId)
                  if (preferred) {
                    setRuntimeId(preferred.runtimeId)
                    setRepositoryId(preferred.repository.id)
                  }
                }}
              >
                <SelectTrigger aria-label="Project" className={triggerClass}>
                  <SelectValue placeholder={loading ? 'Loading projects…' : 'Choose a project'} />
                </SelectTrigger>
                <SelectContent>
                  {snapshot?.autoProjectSelectionEnabled &&
                    snapshot.workspace.repositories.some(
                      (repository) => repository.kind === 'scratch',
                    ) && <SelectItem value="auto-project">Scope</SelectItem>}
                  {projectOrganizationSections(projectGroups).map(({ name, projects }) => {
                    const options = projects.map((group) => (
                      <SelectItem
                        key={group.key}
                        value={group.key}
                        disabled={!preferredProjectEntry(group.entries, runtimeId)}
                      >
                        {group.name}
                      </SelectItem>
                    ))
                    return name ? (
                      <SelectGroup key={name}>
                        <SelectLabel>{name}</SelectLabel>
                        {options}
                      </SelectGroup>
                    ) : (
                      options
                    )
                  })}
                </SelectContent>
              </Select>
            </div>
            {runtimeRegistry.profiles.length !== 1 && (
              <>
                <span className="h-4 border-l border-border/60" aria-hidden="true" />
                <div className="flex min-w-0 items-center gap-1.5 px-2">
                  <RuntimeIcon icon={snapshot?.runtimeIcon} className="size-3 shrink-0" />
                  <Select
                    value={runtimeId}
                    disabled={locked}
                    onValueChange={(value) => {
                      const target = selectedGroup?.entries.find(
                        (entry) =>
                          entry.runtimeId === value &&
                          entry.online &&
                          !entry.repository.gitIdentityError,
                      )
                      if (target) {
                        setRuntimeId(target.runtimeId)
                        setRepositoryId(target.repository.id)
                      }
                    }}
                  >
                    <SelectTrigger aria-label="Server" className={triggerClass}>
                      <SelectValue placeholder="Connect a computer" />
                    </SelectTrigger>
                    <SelectContent>
                      {runtimeRegistry.profiles.map((profile) => (
                        <SelectItem
                          key={profile.id}
                          value={profile.id}
                          disabled={
                            !selectedGroup?.entries.some(
                              (entry) =>
                                entry.runtimeId === profile.id &&
                                entry.online &&
                                !entry.repository.gitIdentityError,
                            )
                          }
                        >
                          {runtimeComputerName({
                            profile,
                            snapshot: runtimes.find((entry) => entry.profile.id === profile.id)
                              ?.snapshot,
                          })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
          </ComposerWorkspaceBar>
          {(error || selectionIssue) && !attempt.current && !loading && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-3"
              onClick={() => setRefresh((value) => value + 1)}
            >
              Retry server connection
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
