import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { StudioCommand } from '@dovo/studio-core'
import { useLauncherCatalog } from './launcher-catalog'
import { orderRuntimeProfiles, usePinnedRuntimeOverrides } from './runtime-pins'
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
import { memo, useEffect, useRef, useState } from 'react'
import {
  useAppPreferences,
  useStudioHost,
  WorkspaceScope,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace, useWorkspaceLiveRef } from './workspace-selector'
import {
  randomUUID,
  runtimeSnapshotPath,
  snapshotSchema,
  type Repository,
  type RuntimeSnapshot,
  type TaskLauncherBridge,
} from '@dovo/protocol'
import {
  Checkbox,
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
import { ArrowLeft, Folder, MessageCircle, MessageSquarePlus, ScanSearch, X } from 'lucide-react'
import {
  evaluateDraftPrefillConflict,
  launcherDefaultAgent,
  resolveDraftPrefillConflict,
  resolveRuntimeTarget,
  type DraftPrefillExisting,
  type DraftPrefillIncoming,
  type LauncherAgent,
  createLauncherTask,
  dispatchLauncherTask,
  type LauncherAttempt,
} from '@dovo/protocol'

const selectLauncherSyncTargets = (store: WorkspaceContextValue) => ({
  runtimeRegistry: store.runtimeRegistry,
  supported: JSON.stringify(
    store.runtimes.flatMap(({ profile, snapshot }) =>
      snapshot?.encryptedClipboardSupported && snapshot.runtimeId
        ? [
            {
              id: profile.id,
              runtimeId: snapshot.runtimeId,
              ...(snapshot.deviceSyncKeySupported ? { autoSync: true } : {}),
            },
          ]
        : [],
    ),
  ),
})

export const TaskLauncher = memo(function TaskLauncher({
  bridge,
  commands = [],
}: {
  bridge: TaskLauncherBridge
  commands?: StudioCommand[]
}) {
  useLauncherCatalog(bridge.studio, commands)
  const { runtimeRegistry, supported } = useSelectedWorkspace(selectLauncherSyncTargets)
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
  useEffect(
    () =>
      registerCommand({
        id: 'studio.quick-ai',
        title: 'Quick AI · ask without starting a thread',
        run: () => void bridge.showPalette('ai'),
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
})

const promptLimit = 120000

type LauncherRuntimeSummary = {
  id: string
  connected: boolean
  repositories: readonly Repository[] | undefined
  defaults: RuntimeSnapshot['defaults']
  runtimeHost: string | undefined
}

type TaskLauncherFormSlice = {
  runtimeRegistry: WorkspaceContextValue['runtimeRegistry']
  activeRuntimeId: string | null
  readRuntime: WorkspaceContextValue['readRuntime']
  runtimeSummaries: LauncherRuntimeSummary[]
}

function selectTaskLauncherForm(store: WorkspaceContextValue): TaskLauncherFormSlice {
  return {
    runtimeRegistry: store.runtimeRegistry,
    activeRuntimeId: store.activeRuntimeId,
    readRuntime: store.readRuntime,
    runtimeSummaries: store.runtimes.map((entry) => ({
      id: entry.profile.id,
      connected: entry.connected,
      repositories: entry.snapshot?.workspace.repositories,
      defaults: entry.snapshot?.defaults,
      runtimeHost: entry.snapshot?.runtimeHost,
    })),
  }
}

function sameTaskLauncherForm(a: TaskLauncherFormSlice, b: TaskLauncherFormSlice): boolean {
  if (
    a.runtimeRegistry !== b.runtimeRegistry ||
    a.activeRuntimeId !== b.activeRuntimeId ||
    a.readRuntime !== b.readRuntime ||
    a.runtimeSummaries.length !== b.runtimeSummaries.length
  )
    return false
  for (let i = 0; i < a.runtimeSummaries.length; i++) {
    const left = a.runtimeSummaries[i]!
    const right = b.runtimeSummaries[i]!
    if (
      left.id !== right.id ||
      left.connected !== right.connected ||
      left.repositories !== right.repositories ||
      left.defaults !== right.defaults ||
      left.runtimeHost !== right.runtimeHost
    )
      return false
  }
  return true
}

export function TaskLauncherForm({
  bridge,
  active = true,
  prefill,
  back,
}: {
  bridge: TaskLauncherBridge
  active?: boolean
  prefill?: { prompt: string; runtimeId?: string; delegate?: boolean }
  back?: () => void
}) {
  const uiText = useInterfaceText()
  const pinOverrides = usePinnedRuntimeOverrides()

  const workspaceRef = useWorkspaceLiveRef()
  const { runtimeRegistry, activeRuntimeId, readRuntime, runtimeSummaries } = useSelectedWorkspace(
    selectTaskLauncherForm,
    sameTaskLauncherForm,
  )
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
  const [delegate, setDelegate] = useState(false)
  const [openAfterStart, setOpenAfterStart] = useState(false)
  const [blockedPrefill, setBlockedPrefill] = useState('')
  const [prefillConflict, setPrefillConflict] = useState<DraftPrefillIncoming | null>(null)
  const [savedDrafts, setSavedDrafts] = useState<
    Array<DraftPrefillExisting & { repositoryId: string; projectMode: typeof projectMode }>
  >([])
  const currentDraft = { text, runtimeId, delegate, repositoryId, projectMode }
  const attempt = useRef<LauncherAttempt | null>(null)
  const submitting = useRef(false)
  const manualSelection = useRef(false)
  const draftStateRef = useRef({ text, runtimeId, delegate })
  draftStateRef.current = { text, runtimeId, delegate }
  useEffect(() => bridge.subscribe(() => setOpen(true)), [bridge])
  useEffect(() => {
    if (active && open) input.current?.focus()
  }, [active, open])
  useEffect(() => {
    if (!prefill) return
    setOpen(true)
    if (!prefill.prompt) return
    if (attempt.current || submitting.current) {
      setBlockedPrefill((current) => [current, prefill.prompt].filter(Boolean).join('\n\n'))
      return
    }
    const evaluation = evaluateDraftPrefillConflict(draftStateRef.current, prefill)
    if (evaluation.kind === 'noop') return
    if (evaluation.kind === 'conflict') {
      setPrefillConflict(prefill)
      return
    }
    draftStateRef.current = evaluation.next
    setPrefillConflict(null)
    setDelegate(evaluation.next.delegate)
    if (evaluation.next.runtimeId) setRuntimeId(evaluation.next.runtimeId)
    setText(evaluation.next.text)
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
    setError('')
    if (!profile) {
      setSnapshot(null)
      return
    }
    const cached =
      workspaceRef.current.runtimes.find((entry) => entry.profile.id === runtimeId)?.snapshot ??
      null
    setLoading(true)
    if (cached) {
      setSnapshot(cached)
      setRepositoryId((id) =>
        cached.workspace.repositories.some((repository) => repository.id === id)
          ? id
          : (cached.workspace.repositories.find((repository) => repository.kind === 'scratch')
              ?.id ??
            cached.workspace.repositories[0]?.id ??
            ''),
      )
    } else {
      setSnapshot(null)
    }
    void readRuntime(profile, runtimeSnapshotPath(null), undefined, snapshotSchema, 'GET')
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
    !delegate &&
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
  const sizeIssue =
    text.trim().length > promptLimit
      ? 'Shorten the draft to 120,000 characters before sending.'
      : undefined
  const destination = snapshot?.workspace.repositories.find((repo) => repo.id === repositoryId)
  const destinationIssue =
    delegate &&
    (!destination ||
      destination.kind === 'scratch' ||
      destination.kind === 'folder' ||
      destination.gitIdentityError)
      ? 'Choose a Git project to delegate in a new worktree.'
      : undefined
  const pairingLost =
    !!attempt.current && !resolveRuntimeTarget(runtimeRegistry.profiles, attempt.current.profile)
  const dispatch = async () => {
    if (pairingLost) return
    if (submitting.current || selectionIssue || sizeIssue || destinationIssue) return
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
            ...(delegate ? { execution: 'worktree', worktreeIncludeChanges: false } : {}),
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
      const createdTask = {
        runtimeId: current.profile.id,
        taskId: current.task.id,
        title: current.task.title || 'Thread',
      }
      attempt.current = null
      manualSelection.current = false
      setText('')
      setDelegate(false)
      if (openAfterStart && bridge.studio) {
        void bridge.studio.thread(createdTask).catch(() => {})
      }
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
      const overview = runtimeSummaries.find((entry) => entry.id === profile.id)
      const current = profile.id === runtimeId && loadedRuntimeId === runtimeId && snapshot
      const repositories = current ? current.workspace.repositories : (overview?.repositories ?? [])
      const defaults = current ? current.defaults : overview?.defaults
      return repositories.map((repository) => ({
        repository,
        runtimeId: profile.id,
        profile,
        defaults,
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
    'h-7 min-w-0 max-w-48 border-transparent bg-transparent px-1.5 text-micro shadow-none'
  const [accessContainer, setAccessContainer] = useState<HTMLSpanElement | null>(null)
  const renderControls = ({ model, access }: ComposerControlSlots) => (
    <>
      {model}
      {accessContainer && createPortal(access, accessContainer)}
    </>
  )
  if (!(open && active)) return null
  return (
    <section
      role="dialog"
      aria-label={uiText('Start a thread')}
      className="flex h-full flex-col"
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          !busy &&
          !event.defaultPrevented &&
          event.currentTarget.contains(event.target as Node)
        ) {
          event.preventDefault()
          if (back) back()
          else close()
        }
      }}
    >
      <header className="input-preview-drag flex items-center gap-2 border-b border-border-hairline bg-surface-l1/90 px-3.5 py-2.5">
        {back && (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Back to launcher"
            disabled={busy}
            onClick={back}
          >
            <ArrowLeft size={15} />
          </Button>
        )}
        <span className="flex size-6 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-ink-accent/30 bg-surface-selection text-ink-accent">
          <MessageSquarePlus size={13} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-control font-semibold tracking-[-0.01em] text-ink-primary">
            {uiText('Start a thread')}
          </h2>
          <p className="truncate text-micro text-ink-secondary">
            Choose a project, agent and model, then send to any computer.
          </p>
        </div>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Close launcher"
          disabled={busy}
          onClick={close}
        >
          <X size={15} />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-surface-l0/35 p-4">
        {pairingLost && !busy && (
          <div role="alert" className="text-xs">
            The original pairing changed. Check whether the thread started before sending again.
            <Button
              size="sm"
              onClick={() => {
                attempt.current = null
                manualSelection.current = false
                setLoadedRuntimeId('')
                setRepositoryId('')
                setSnapshot(null)
                setSelection(null)
                setRefresh((value) => value + 1)
              }}
            >
              Choose another destination
            </Button>
          </div>
        )}
        {savedDrafts.map((draft, index) => (
          <Button
            key={index}
            size="sm"
            variant="outline"
            disabled={locked}
            onClick={() => {
              setSavedDrafts((previous) =>
                previous.flatMap((item, i) => (i !== index ? [item] : text ? [currentDraft] : [])),
              )
              manualSelection.current = false
              setText(draft.text)
              setDelegate(draft.delegate)
              setRuntimeId(draft.runtimeId)
              setRepositoryId(draft.repositoryId)
              setProjectMode(draft.projectMode)
            }}
          >
            Restore draft <span className="truncate">{draft.text}</span>
          </Button>
        ))}
        {prefillConflict && (
          <div
            role="alert"
            className="space-y-2 rounded-[var(--radius-card)] border border-status-warning/40 bg-status-warning/10 p-3 text-xs shadow-[var(--skin-shadow-elevation-1)]"
          >
            <p className="font-medium text-ink-primary">
              You have an unfinished draft
              {selectedProfile ? ` on ${selectedProfile.name}` : ''}.
            </p>
            <p className="text-ink-secondary">
              The incoming prompt targets{' '}
              {runtimeRegistry.profiles.find((p) => p.id === prefillConflict.runtimeId)?.name ??
                (prefillConflict.delegate ? 'delegated execution' : 'a different mode')}
              . Choose how to handle it:
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="default"
                disabled={locked}
                onClick={() => {
                  const next = resolveDraftPrefillConflict(
                    { text, runtimeId, delegate },
                    prefillConflict,
                    'separate',
                  )
                  setSavedDrafts((previous) => [...previous, currentDraft])
                  setText(next.text)
                  setRuntimeId(next.runtimeId)
                  setDelegate(next.delegate)
                  setPrefillConflict(null)
                }}
              >
                Start separate draft
                {prefillConflict.runtimeId
                  ? ` on ${runtimeRegistry.profiles.find((p) => p.id === prefillConflict.runtimeId)?.name ?? 'target computer'}`
                  : ''}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={locked}
                onClick={() => {
                  const next = resolveDraftPrefillConflict(
                    { text, runtimeId, delegate },
                    prefillConflict,
                    'append',
                  )
                  setText(next.text)
                  setPrefillConflict(null)
                }}
              >
                Append to {selectedProfile?.name ?? 'current'} draft
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPrefillConflict(null)}>
                Keep my current draft
              </Button>
            </div>
          </div>
        )}
        {blockedPrefill && (
          <div className="space-y-2 rounded-[var(--radius-card)] border border-border-hairline bg-[var(--surface-module-effective)] p-3 text-xs shadow-[var(--skin-shadow-elevation-1)]">
            <p className="text-ink-secondary">
              A send was pending. This text is separate from that message.
            </p>
            <textarea
              aria-label="Waiting draft"
              readOnly
              className="w-full rounded-[var(--radius-inner)] border border-border-hairline bg-surface-inset p-2 text-xs text-ink-primary"
              value={blockedPrefill}
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={locked}
                onClick={() => {
                  setText((current) => [current, blockedPrefill].filter(Boolean).join('\n\n'))
                  setBlockedPrefill('')
                }}
              >
                Append to draft
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setBlockedPrefill('')}>
                {uiText('Dismiss')}
              </Button>
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius-card)] border border-border-hairline bg-[var(--surface-module-effective)] px-3 py-2 text-xs text-ink-secondary">
          <label className="flex cursor-pointer items-center gap-2 text-ink-primary">
            <Checkbox
              checked={delegate}
              disabled={locked}
              onCheckedChange={(value) => setDelegate(value === true)}
            />
            Delegate in a new Git worktree
          </label>
          {bridge.studio && (
            <label className="flex cursor-pointer items-center gap-2 text-ink-primary">
              <Checkbox
                checked={openAfterStart}
                disabled={locked}
                onCheckedChange={(value) => setOpenAfterStart(value === true)}
              />
              Open thread window
            </label>
          )}
        </div>
        <ComposerSurface
          className="flex-1"
          onSubmit={(event) => {
            event.preventDefault()
            void dispatch()
          }}
          controls={
            selection && loadedRuntimeId === runtimeId && selectedProfile && selectedRepository ? (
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
              <span role="status" className="px-2 text-xs text-ink-tertiary">
                {loading ? 'Loading agent settings…' : 'Choose a computer and project below'}
              </span>
            )
          }
          actions={
            <ComposerSubmit
              busy={busy}
              aria-label={attempt.current ? uiText('Retry dispatch') : 'Start thread'}
              title={
                busy
                  ? uiText('Dispatching…')
                  : attempt.current
                    ? uiText('Retry dispatch')
                    : 'Start thread'
              }
              disabled={
                busy ||
                pairingLost ||
                !!selectionIssue ||
                !!sizeIssue ||
                !!destinationIssue ||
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
          error={sizeIssue || destinationIssue || error || selectionIssue}
        >
          <ComposerTextarea
            ref={input}
            autoFocus
            className="min-h-36"
            aria-label="Thread prompt"
            placeholder="What would you like to build or fix?"
            value={text}
            maxLength={promptLimit}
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
              <SelectTrigger aria-label={uiText('Project')} className={triggerClass}>
                <SelectValue
                  placeholder={loading ? uiText('Loading projects…') : uiText('Choose a project')}
                />
              </SelectTrigger>
              <SelectContent>
                {snapshot?.autoProjectSelectionEnabled &&
                  snapshot.workspace.repositories.some(
                    (repository) => repository.kind === 'scratch',
                  ) && <SelectItem value="auto-project">{uiText('Scope')}</SelectItem>}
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
                    setRuntimeId(value)
                    setRepositoryId(target?.repository.id ?? '')
                  }}
                >
                  <SelectTrigger aria-label={uiText('Server')} className={triggerClass}>
                    <SelectValue placeholder={uiText('Connect a computer')} />
                  </SelectTrigger>
                  <SelectContent>
                    {orderRuntimeProfiles(runtimeRegistry.profiles, pinOverrides).map((profile) => (
                      <SelectItem key={profile.id} value={profile.id}>
                        {runtimeComputerName({
                          profile,
                          snapshot: (() => {
                            const host = runtimeSummaries.find(
                              (entry) => entry.id === profile.id,
                            )?.runtimeHost
                            return host ? { runtimeHost: host } : null
                          })(),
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
          <div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setRefresh((value) => value + 1)}
            >
              {uiText('Retry server connection')}
            </Button>
          </div>
        )}
      </div>
      <footer className="flex items-center justify-between gap-2 border-t border-border-hairline bg-surface-l1/90 px-3.5 py-2 text-micro text-ink-tertiary">
        <span>{busy ? 'Starting thread…' : loading ? 'Syncing computer…' : uiText('Ready')}</span>
        <span className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border-default bg-surface-l3 px-1 py-0.5 font-mono text-micro">
              ↵
            </kbd>{' '}
            {uiText('Start')}
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border-default bg-surface-l3 px-1 py-0.5 font-mono text-micro">
              ⇧↵
            </kbd>{' '}
            Newline
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-border-default bg-surface-l3 px-1 py-0.5 font-mono text-micro">
              Esc
            </kbd>{' '}
            {back ? uiText('Back') : uiText('Close')}
          </span>
        </span>
      </footer>
    </section>
  )
}
