import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStudioHost, useWorkspace, WorkspaceScope } from '@dovo/studio-core'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FormField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  permissionPolicyUIIssue,
} from '@dovo/studio-ui'
import {
  createLauncherTask,
  defaultProblemReportInclude,
  launcherDefaultAgent,
  localProblemDiagnostics,
  problemReportPreviewSchema,
  problemReportRequest,
  problemReportStart,
  problemReportTargets,
  problemReportTitle,
  randomUUID,
  recentClientErrors,
  runtimeComputerName,
  threadStartResultSchema,
  type LauncherAgent,
  type ProblemReportClient,
  type ProblemReportForm,
  type ProblemReportPreview,
  type ProblemReportRequest,
  type ProblemReportStart,
  type RuntimeProfile,
  type RuntimeTarget,
  type RuntimeOverview,
  type Task,
} from '@dovo/protocol'
import { matchesPairing, usePairingKey } from '../runtime-pairing'
import { TaskLauncherControls } from '../task-launcher-controls'
import { localDovoCheckout, localFixMessage } from './local-fix'
import { ReportProblemFields, ReportProblemPreviewView } from './report-problem-view'

function reportStatus(overview: RuntimeOverview | undefined) {
  if (!overview?.snapshot) return ' (connecting)'
  if (!overview.connected) return ' (offline)'
  if (!overview.snapshot.problemReportsSupported) return ' (update required)'
  return ' (unavailable)'
}

type Reviewed = {
  target: RuntimeTarget
  pairing: string
  request: ProblemReportRequest
  preview: ProblemReportPreview
}
type Attempt = {
  reviewed: Reviewed
  profile: RuntimeProfile
  task: Task
  path: '/api/problem-reports/start' | '/api/tasks/message'
  body: ProblemReportStart | { id: string; messageId: string; text: string; createTask: Task }
}

declare const __DOVO_RENDERER_BUILD__: { version: string; commit?: string } | undefined

function clientInfo(appInfo: ReturnType<typeof useStudioHost>['appInfo']): ProblemReportClient {
  const build = typeof __DOVO_RENDERER_BUILD__ === 'undefined' ? undefined : __DOVO_RENDERER_BUILD__
  const viewer = appInfo?.viewer
  const platform = viewer
    ? `${viewer.platform} ${viewer.architecture}`
    : typeof navigator === 'undefined'
      ? undefined
      : navigator.userAgent
  return {
    surface: appInfo ? 'desktop' : 'web',
    ...(appInfo ? { appVersion: appInfo.version, channel: appInfo.channel } : {}),
    ...(!appInfo && build ? { appVersion: build.version } : {}),
    ...(build?.commit ? { commit: build.commit } : {}),
    ...(platform ? { platform: platform.slice(0, 128) } : {}),
  }
}

export function ReportProblemDialog({ onClose }: { onClose: () => void }) {
  const uiText = useInterfaceText()

  const { runtimes, activeRuntimeId, readRuntime, refreshRuntime, storageError, syncError } =
    useWorkspace()
  const { appInfo, openThread } = useStudioHost()
  const targets = useMemo(() => problemReportTargets(runtimes), [runtimes])
  const [runtimeId, setRuntimeId] = useState(
    () =>
      targets.find((target) => target.available && target.profile.id === activeRuntimeId)?.profile
        .id ??
      targets.find((target) => target.available)?.profile.id ??
      '',
  )
  const available = targets.some((entry) => entry.available)
  const target =
    targets.find((entry) => entry.profile.id === runtimeId) ??
    targets.find((entry) => entry.available && entry.profile.id === activeRuntimeId) ??
    targets.find((entry) => entry.available)
  const [form, setForm] = useState<ProblemReportForm>({
    description: '',
    expected: '',
    include: defaultProblemReportInclude,
  })
  const pairing = usePairingKey(target?.profile)
  const [manual, setManual] = useState<{ pairing: string; agent: LauncherAgent } | null>(null)
  const manualSelection = manual?.pairing === pairing ? manual.agent : null
  const previewOwner = useRef<string | null>(null)
  const [review, setReviewed] = useState<Reviewed | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showLocal, setShowLocal] = useState(false)
  const [copyStatus, setCopyStatus] = useState('')
  const [retry, setRetry] = useState<Attempt | null>(null)
  const pairingLost = retry && !matchesPairing(target?.profile, retry.profile)
  const reviewed =
    retry && !pairingLost ? retry.reviewed : review?.pairing === pairing ? review : null
  useEffect(() => {
    if (previewOwner.current !== null) {
      previewOwner.current = null
      setBusy(false)
    }
    setManual(null)
    setReviewed(null)
    setError('')
  }, [pairing])
  const errors = useMemo(() => recentClientErrors(), [])
  const local = !reviewed && !busy && !pairingLost && (showLocal || !available)
  const diagnostics = local
    ? localProblemDiagnostics(
        clientInfo(appInfo),
        {
          saved: runtimes.length,
          connected: runtimes.filter((entry) => entry.connected).length,
          error: storageError || syncError,
        },
        errors,
      )
    : ''
  // The default agent follows the chosen computer until the person picks another one.
  const scratch = target?.scratch
  const snapshot = target?.snapshot
  const selection =
    manualSelection ?? (snapshot && scratch ? launcherDefaultAgent(snapshot, scratch) : null)
  const selectionIssue =
    !retry && selection?.harness && snapshot
      ? permissionPolicyUIIssue(selection.harness, snapshot.permissionPolicySupported === true)
      : undefined
  const locked = busy || !!retry
  const dovoCheckout =
    snapshot?.threadStartSupported && localDovoCheckout(snapshot.workspace.repositories)

  const preview = async () => {
    if (!target?.available || locked) return
    const request = problemReportRequest(
      {
        ...form,
        include: {
          ...form.include,
          clientTimeline:
            form.include.clientTimeline && target.snapshot?.problemReportTimelineSupported === true,
        },
      },
      clientInfo(appInfo),
      errors,
    )
    if (!request.description) return
    previewOwner.current = pairing
    setBusy(true)
    setError('')
    try {
      const result = await readRuntime(
        target.profile,
        '/api/problem-reports/preview',
        request,
        problemReportPreviewSchema,
      )
      if (previewOwner.current === pairing)
        setReviewed({ target: target.profile, pairing, request, preview: result })
    } catch (cause) {
      if (previewOwner.current === pairing)
        setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (previewOwner.current === pairing) {
        previewOwner.current = null
        setBusy(false)
      }
    }
  }

  // Keep the thread and message IDs across retries, so a lost response cannot start twice.
  const prepare = (place: 'triage' | 'local-fix'): Attempt => {
    const repository = place === 'triage' ? target?.scratch : dovoCheckout
    if (
      !reviewed ||
      !target?.available ||
      !target.snapshot ||
      !matchesPairing(target.profile, reviewed.target) ||
      !repository ||
      !selection
    )
      throw new Error('Choose a connected computer and an agent.')
    const { request, preview } = reviewed
    const task: Task = {
      ...createLauncherTask(
        target.snapshot,
        repository,
        manualSelection ?? launcherDefaultAgent(target.snapshot, repository),
        problemReportTitle(request.description),
        randomUUID(),
      ),
      harnessCustomized: !!manualSelection || undefined,
    }
    const messageId = randomUUID()
    return place === 'triage'
      ? {
          reviewed,
          profile: target.profile,
          task,
          path: '/api/problem-reports/start',
          body: problemReportStart(request, preview, task, messageId),
        }
      : {
          reviewed,
          profile: target.profile,
          task,
          path: '/api/tasks/message',
          body: { id: task.id, messageId, text: localFixMessage(preview), createTask: task },
        }
  }

  const start = async (place: 'triage' | 'local-fix') => {
    if (
      !reviewed ||
      !target?.available ||
      !matchesPairing(target.profile, reviewed.target) ||
      busy ||
      selectionIssue
    )
      return
    setBusy(true)
    setError('')
    try {
      const current = retry ?? prepare(place)
      setRetry(current)
      await readRuntime(current.profile, current.path, current.body, threadStartResultSchema)
      void refreshRuntime(current.profile).catch((cause: unknown) =>
        console.error('Could not refresh after starting a problem report:', cause),
      )
      void openThread?.({
        runtimeId: current.profile.id,
        threadId: current.task.id,
        title: current.task.title,
      })
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent className="flex max-h-[calc(100dvh-var(--studio-window-top-inset,0px)-24px)] max-w-2xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{uiText('Report a problem')}</DialogTitle>
          <DialogDescription>
            {local
              ? uiText(
                  'Preview app diagnostics on this device. Triage requires a connected computer that supports problem reports.',
                )
              : reviewed
                ? dovoCheckout
                  ? uiText(
                      'Check what Dovo will send. A triage thread drafts an issue. A local fix starts a thread in your Dovo checkout.',
                    )
                  : 'Check what Dovo will send. Starting creates a new thread without a project.'
                : 'An agent on your computer reads the diagnostics and the Dovo source for your version, then drafts an issue for you to review. Nothing is filed for you.'}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {local ? (
            <pre
              aria-label="Local diagnostics"
              className="overflow-x-auto whitespace-pre-wrap break-words rounded-md border p-3 text-xs"
            >
              {diagnostics}
            </pre>
          ) : reviewed ? (
            <>
              <ReportProblemPreviewView preview={reviewed.preview} />
              {dovoCheckout && (
                <details className="text-xs">
                  <summary className="cursor-pointer font-medium text-muted-foreground">
                    {uiText('Message for the local Dovo checkout')}
                  </summary>
                  <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/40 p-3 font-mono text-xs">
                    {localFixMessage(reviewed.preview)}
                  </pre>
                </details>
              )}
            </>
          ) : (
            <ReportProblemFields
              form={form}
              onChange={setForm}
              disabled={locked}
              clientErrors={errors.length}
              timelineSupported={snapshot?.problemReportTimelineSupported === true}
            >
              <FormField label={uiText('Computer')}>
                <Select
                  value={target?.profile.id ?? ''}
                  disabled={locked}
                  onValueChange={setRuntimeId}
                >
                  <SelectTrigger aria-label={uiText('Computer')}>
                    <SelectValue placeholder="No connected computer supports problem reports" />
                  </SelectTrigger>
                  <SelectContent>
                    {targets.map((entry) => (
                      <SelectItem
                        key={entry.profile.id}
                        value={entry.profile.id}
                        disabled={!entry.available}
                      >
                        {runtimeComputerName({ profile: entry.profile, snapshot: entry.snapshot })}
                        {!entry.available &&
                          reportStatus(
                            runtimes.find((item) => matchesPairing(item.profile, entry.profile)),
                          )}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              {target?.available && target.scratch && selection && (
                <div className="grid gap-2 text-xs font-medium text-muted-foreground">
                  Agent that runs the triage
                  <div className="flex flex-wrap items-center gap-1 rounded-md border border-border p-1">
                    <WorkspaceScope key={pairing} profile={target.profile}>
                      <TaskLauncherControls
                        repository={target.scratch}
                        selection={selection}
                        disabled={locked}
                        onChange={(agent) => setManual({ pairing, agent })}
                      />
                    </WorkspaceScope>
                  </div>
                </div>
              )}
            </ReportProblemFields>
          )}
          {pairingLost && (
            <p role="alert">
              The original pairing changed. Check whether the thread started before sending again.
            </p>
          )}
          {local && copyStatus && <p role="status">{copyStatus}</p>}
          {!local && (error || selectionIssue) && (
            <p role="alert" className="text-xs text-destructive">
              {error || selectionIssue}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {local ? (
            <>
              <Button variant="outline" onClick={onClose}>
                {uiText('Close')}
              </Button>
              {available && (
                <Button variant="outline" onClick={() => setShowLocal(false)}>
                  {uiText('Back to report')}
                </Button>
              )}
              <Button
                onClick={() =>
                  void copyTextToClipboard(diagnostics).then(
                    () => setCopyStatus('Diagnostics copied'),
                    () => setCopyStatus('Could not copy diagnostics. Select the text to copy it.'),
                  )
                }
              >
                {uiText('Copy diagnostics')}
              </Button>
            </>
          ) : reviewed ? (
            <>
              <Button
                variant="outline"
                disabled={locked}
                onClick={() => {
                  setReviewed(null)
                  setError('')
                }}
              >
                {uiText('Edit report')}
              </Button>
              {dovoCheckout && !retry && (
                <Button
                  variant="outline"
                  disabled={busy || !target?.available || !!selectionIssue}
                  onClick={() => void start('local-fix')}
                >
                  {uiText('Fix in local Dovo checkout')}
                </Button>
              )}
              <Button
                disabled={busy || !target?.available || !!selectionIssue}
                onClick={() => void start('triage')}
              >
                {busy ? 'Starting…' : retry ? uiText('Retry start') : uiText('Start triage thread')}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={locked} onClick={() => setShowLocal(true)}>
                {uiText('Local diagnostics')}
              </Button>
              <Button variant="outline" disabled={busy} onClick={onClose}>
                {uiText('Cancel')}
              </Button>
              {pairingLost && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    setRetry(null)
                    setReviewed(null)
                    setError('')
                    setRuntimeId(target?.profile.id ?? '')
                    setManual(null)
                  }}
                >
                  Choose another destination
                </Button>
              )}
              <Button
                disabled={locked || !target?.available || !form.description.trim()}
                onClick={() => void preview()}
              >
                {busy ? 'Preparing preview…' : uiText('Preview')}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
