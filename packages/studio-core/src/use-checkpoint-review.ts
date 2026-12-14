import { useEffect, useRef, useState } from 'react'
import {
  engineeringBriefingSchema,
  checkpointListSchema,
  checkpointDraftSchema,
  checkpointReportSchema,
  checkpointPreviewSchema,
  checkpointAppFrameSchema,
  checkpointAppStopSchema,
  type CheckpointAppFrame,
  type CheckpointAppInput,
  createRuntimeClient,
  type CheckpointReport,
  type ReviewCheckpoint,
  type ReviewPurpose,
  type RuntimeConnection,
  type RuntimeOverview,
  pairedCheckResultSchema,
} from '@dovo/protocol'
import { useEngineeringTeam } from './use-engineering-team'
import { useInterfaceText } from './interface-language'

export type CheckpointReviewProps = {
  computers?: readonly RuntimeOverview[]
  taskId: string
  connection: RuntimeConnection
  artifacts: boolean
  appSupported?: boolean
  auditSupported?: boolean
  teamSupported?: boolean
  pythonSupported?: boolean
  diagnosisSupported?: boolean
  onSelect: (taskId: string) => void
}
const path = '/api/tasks/checkpoint-review'
const appPath = '/api/tasks/checkpoint-app'
function identity(entry: ReviewCheckpoint) {
  const { taskId, turnId, revision } = entry
  return { taskId, turnId, revision }
}

export function useCheckpointReview({
  taskId,
  connection,
  artifacts,
  appSupported,
  auditSupported,
  teamSupported,
  pythonSupported,
  diagnosisSupported,
  onSelect,
  computers,
}: CheckpointReviewProps) {
  const text = useInterfaceText()
  const [briefing, setBriefing] = useState<typeof engineeringBriefingSchema.Type>()
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<ReviewCheckpoint[]>([])
  const [index, setIndex] = useState(0)
  const [report, setReport] = useState<CheckpointReport>()
  const [preview, setPreview] = useState<typeof checkpointPreviewSchema.Type>()
  const [frame, setFrame] = useState<CheckpointAppFrame>()
  const [typing, setTyping] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)
  const current = entries[index]
  const key = current ? JSON.stringify(identity(current)) : ''
  const note = notes[key] ?? ''
  const team = useEngineeringTeam(
    connection,
    open && report && teamSupported ? current : undefined,
    note,
    (id) => {
      setOpen(false)
      onSelect(id)
    },
  )
  const setNote = (value: string) => setNotes((old) => ({ ...old, [key]: value.slice(0, 4000) }))
  const client = createRuntimeClient(connection)
  function stop() {
    active.current?.abort()
    active.current = null
  }
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    try {
      await work(controller.signal)
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (active.current === controller) {
        active.current = null
        setBusy(false)
      }
    }
  }
  async function inspect(entry: ReviewCheckpoint, signal: AbortSignal) {
    const next = await client.request(
      path,
      { action: 'inspect', ...identity(entry) },
      checkpointReportSchema,
      { signal },
    )
    if (signal.aborted) return
    setReport(next)
    if (appSupported && artifacts && next.appSession) {
      const saved = await client.request(
        appPath,
        { action: 'read', ...identity(entry), sessionId: next.appSession.sessionId },
        checkpointAppFrameSchema,
        { signal },
      )
      if (!signal.aborted) setFrame(saved)
    }
  }
  useEffect(() => {
    if (!open) return
    setBriefing(undefined)
    setIndex(0)
    setResult('')
    setReport(undefined)
    setPreview(undefined)
    setFrame(undefined)
    setTyping('')
    setEntries([])
    void run(async (signal) => {
      const list = await client.request(path, { taskId, action: 'list' }, checkpointListSchema, {
        signal,
      })
      if (signal.aborted) return
      setEntries(list.entries)
      if (list.entries[0]) await inspect(list.entries[0], signal)
    })
    return stop
  }, [open, taskId, connection.address, connection.token, artifacts, appSupported])
  useEffect(() => {
    if (!artifacts) setPreview(undefined)
  }, [artifacts])
  function select(i: number) {
    const entry = entries[i]
    if (!entry || busy) return
    setIndex(i)
    setResult('')
    setReport(undefined)
    setPreview(undefined)
    setFrame(undefined)
    setTyping('')
    void run((signal) => inspect(entry, signal))
  }
  function togglePreview() {
    if (preview) {
      setPreview(undefined)
      return
    }
    if (!current || !artifacts) return
    void run(async (signal) => {
      const result = await client.request(
        path,
        { action: 'preview', ...identity(current) },
        checkpointPreviewSchema,
        { signal },
      )
      if (!signal.aborted) {
        setFrame(undefined)
        setPreview(result)
      }
    })
  }
  const session = report?.appSession
  function showApp(input?: CheckpointAppInput) {
    if (!current || !artifacts || !appSupported || !report) return
    if (input && (!frame || frame.sessionId !== session?.sessionId)) return
    void run(async (signal) => {
      const command =
        input && frame
          ? { action: 'interact', sessionId: frame.sessionId, sequence: frame.sequence, input }
          : session
            ? { action: 'read', sessionId: session.sessionId }
            : { action: 'start' }
      const next = await client.request(
        appPath,
        { ...identity(current), ...command },
        checkpointAppFrameSchema,
        { signal },
      )
      if (signal.aborted) return
      setPreview(undefined)
      setFrame(next)
      if (input?.kind === 'text') setTyping('')
      setReport({ ...report, appSession: { sessionId: next.sessionId, expiresAt: next.expiresAt } })
    })
  }
  function stopApp() {
    if (!current || !session || !report) return
    void run(async (signal) => {
      await client.request(
        appPath,
        { ...identity(current), action: 'stop', sessionId: session.sessionId },
        checkpointAppStopSchema,
        { signal },
      )
      if (signal.aborted) return
      setFrame(undefined)
      setTyping('')
      setReport({ ...report, appSession: undefined })
    })
  }
  function draft(purpose: ReviewPurpose) {
    if (!current) return
    void run(async (signal) => {
      const result = await client.request(
        path,
        { action: 'draft', ...identity(current), purpose, note: note.trim() || undefined },
        checkpointDraftSchema,
        { signal },
      )
      if (!signal.aborted) {
        setOpen(false)
        onSelect(result.taskId)
      }
    })
  }
  function memory() {
    if (!current || !report?.memoryEnabled) return
    const change = report.correction
      ? { action: 'forget', expectedRevision: report.correction.revision }
      : { action: 'remember', note: note.trim() }
    void run(async (signal) => {
      const result = await client.request(
        path,
        { ...identity(current), ...change },
        checkpointReportSchema,
        { signal },
      )
      if (!signal.aborted) setReport(result)
    })
  }
  function showBriefing() {
    setBriefing(undefined)
    void run(async (signal) => {
      const next = await client.request(path, { action: 'briefing' }, engineeringBriefingSchema, {
        signal,
      })
      if (!signal.aborted) setBriefing(next)
    })
  }
  function appendNote(value: string) {
    setNotes((old) => ({
      ...old,
      [key]: [old[key], value].filter(Boolean).join(' ').slice(0, 4000),
    }))
  }
  const targets = (computers ?? []).flatMap((computer) => {
    const snapshot = computer.snapshot
    const runtimeId = snapshot?.runtimeId
    if (!computer.connected || !runtimeId || !snapshot.pairedCheckpointCheckSupported) return []
    return snapshot.workspace.repositories
      .filter((repo) => !repo.archived && !repo.kind)
      .flatMap((repo) =>
        [false, ...(diagnosisSupported && snapshot.checkpointDiagnosisSupported ? [true] : [])].map(
          (compare) => ({
            id: JSON.stringify([computer.profile.id, repo.id, compare]),
            label: [
              compare ? text('Compare with this checkpoint') : '',
              computer.profile.name,
              repo.name,
            ]
              .filter(Boolean)
              .join(' · '),
            run: () => {
              if (!current) return
              setResult('')
              void run(async (signal) => {
                const response = await createRuntimeClient(computer.profile.connection).request(
                  '/api/tasks/checkpoint-test',
                  { runtimeId, repositoryId: repo.id, revision: current.revision },
                  pairedCheckResultSchema,
                  { signal },
                )
                if (signal.aborted) return
                if (response.revision !== current.revision || response.runtimeId !== runtimeId)
                  throw new Error(text('Unexpected computer or revision.'))
                let diagnosis = ''
                if (compare) {
                  const local = await client.request(
                    path,
                    { action: 'diagnose', ...identity(current) },
                    pairedCheckResultSchema,
                    { signal },
                  )
                  if (signal.aborted) return
                  if (local.revision !== current.revision)
                    throw new Error(text('Unexpected computer or revision.'))
                  const summary =
                    local.incomplete || response.incomplete || !local.suite || !response.suite
                      ? text('Incomplete test run')
                      : local.suite !== response.suite
                        ? text('Different test names')
                        : local.passed !== response.passed || local.failed !== response.failed
                          ? text('Different results for the same test names')
                          : text('Test names and counts match')
                  diagnosis = [
                    summary,
                    text('Checkpoint'),
                    text('{passed} passed · {failed} failed', {
                      passed: local.passed,
                      failed: local.failed,
                    }),
                  ].join(' · ')
                }
                setResult(
                  [
                    computer.profile.name,
                    repo.name,
                    current.revision.slice(0, 8),
                    text('{passed} passed · {failed} failed', {
                      passed: response.passed,
                      failed: response.failed,
                    }),
                    response.incomplete ? text('Incomplete test run') : '',
                    diagnosis,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                )
              })
            },
          }),
        ),
      )
  })
  const lines = report
    ? [
        text('Changed files · {count} · {risk} risk', {
          count: report.fileCount,
          risk: report.risk,
        }),
        ...(report.omitted
          ? [text('{count} files omitted from snapshot', { count: report.omitted })]
          : []),
        report.passed || report.failed.length
          ? text('{passed} passed · {failed} failed', {
              passed: report.passed,
              failed: report.failed.length,
            })
          : text('No checks recorded for this revision.'),
        ...report.failed,
        ...report.findings,
        ...report.collisions.map((value) =>
          text('Also edited in another thread · {value}', { value }),
        ),
        ...report.priorFailures.map((value) => text('Previous failure · {value}', { value })),
        ...report.dependencies.map((value) => text('Dependency file · {value}', { value })),
        ...report.runs.map((value) => text('Linked run · {value}', { value })),
        ...(report.unresolved
          ? [text('{count} external actions still need review', { count: report.unresolved })]
          : []),
        ...(report.correction
          ? [text('Project correction · {value}', { value: report.correction.content })]
          : []),
      ]
    : []
  const options = entries.map((e) =>
    [e.label, e.revision.slice(0, 8), e.at && new Date(e.at).toLocaleString()]
      .filter(Boolean)
      .join(' · '),
  )
  const audit = frame?.audit?.map((row) =>
    text('{width}px · {overflow}px overflow · {controls} buttons · {unnamedButtons} unnamed', row),
  )
  return {
    team,
    audit,
    app:
      appSupported && artifacts && report
        ? {
            hint: text(
              auditSupported
                ? 'Runs dovo-preview.mjs or a saved static site in offline Docker for up to 10 minutes. Use test data only.'
                : 'Runs dovo-preview.mjs in offline Docker for up to 10 minutes. Use test data only.',
            ),
            label: frame
              ? text('Refresh app view')
              : session
                ? text('Resume app preview')
                : text('Start app preview'),
            start: () => showApp(),
            stop: session ? stopApp : undefined,
            stopLabel: text('Stop app preview'),
            expires: session
              ? text('Stops at {time}', { time: new Date(session.expiresAt).toLocaleTimeString() })
              : '',
            view: frame
              ? {
                  ...frame,
                  uri: 'data:image/jpeg;base64,' + frame.image,
                  target: text('Interact with app preview'),
                  click: (x: number, y: number) => showApp({ kind: 'click', x, y }),
                  typing,
                  setTyping,
                  placeholder: text('Text for the selected field'),
                  typeLabel: text('Type in preview'),
                  type: () => showApp({ kind: 'text', text: typing }),
                  controls: [
                    ...(auditSupported
                      ? [
                          {
                            label: text('Check phone and desktop widths'),
                            run: () => showApp({ kind: 'audit' }),
                          },
                        ]
                      : []),
                    ...(audit
                      ? [
                          {
                            label: text('Add findings to note'),
                            run: () => appendNote(audit.join(' · ')),
                          },
                        ]
                      : []),
                    { label: text('Tab'), run: () => showApp({ kind: 'key', key: 'Tab' }) },
                    { label: text('Enter'), run: () => showApp({ kind: 'key', key: 'Enter' }) },
                    {
                      label: text('Backspace'),
                      run: () => showApp({ kind: 'key', key: 'Backspace' }),
                    },
                    {
                      label: text('Scroll up'),
                      run: () => showApp({ kind: 'scroll', direction: 'up' }),
                    },
                    {
                      label: text('Scroll down'),
                      run: () => showApp({ kind: 'scroll', direction: 'down' }),
                    },
                  ],
                }
              : undefined,
          }
        : undefined,
    appendNote,
    showBriefing,
    briefLabel: text('Last 24 hours on this computer'),
    brief: briefing
      ? text(
          '{activeThreads} active threads · {completedTurns} completed turns · {failedTurns} failed turns · {failedRuns} recent failed runs · {decisions} threads awaiting input',
          {
            activeThreads: briefing.activeThreads,
            completedTurns: briefing.completedTurns,
            failedTurns: briefing.failedTurns,
            failedRuns: briefing.failedRuns,
            decisions: briefing.decisions,
          },
        )
      : undefined,
    attention: briefing && [
      ...briefing.attention.map((item) => ({
        id: item.taskId,
        label: [
          item.reason === 'action'
            ? text('Check external action')
            : item.reason === 'decision'
              ? text('Needs input')
              : text('Failed'),
          item.title,
        ].join(' · '),
      })),
      ...(briefing.teams ?? [])
        .filter((team) => !briefing.attention.some((t) => t.taskId === team.taskId))
        .map((team) => ({
          id: team.taskId,
          label: [
            team.verified ? text('Review tested repair') : text('Investigate team result'),
            team.title,
          ].join(' · '),
        })),
    ],
    localChecks: [
      ...(diagnosisSupported
        ? [{ label: text('Run Node tests on this checkpoint'), action: 'diagnose' as const }]
        : []),
      ...(pythonSupported
        ? [{ label: text('Run Python tests on this checkpoint'), action: 'python' as const }]
        : []),
    ].map(({ label, action }) => ({
      label,
      run: () => {
        if (!current || !report) return
        setResult('')
        void run(async (signal) => {
          const local = await client.request(
            path,
            { action, ...identity(current) },
            pairedCheckResultSchema,
            { signal, timeoutMs: 40000 },
          )
          if (signal.aborted) return
          if (local.revision !== current.revision)
            throw new Error(text('Unexpected computer or revision.'))
          setResult(
            [
              action === 'python' ? 'Python' : 'Node',
              local.revision.slice(0, 8),
              text('{passed} passed · {failed} failed', {
                passed: local.passed,
                failed: local.failed,
              }),
              local.incomplete ? text('Incomplete test run') : '',
            ]
              .filter(Boolean)
              .join(' · '),
          )
        })
      },
    })),
    addResult: () => appendNote(result),
    addResultLabel: text('Add test results to note'),
    targets,
    result,
    checkLabel: text('Test matching HEAD in offline Docker'),
    open,
    setOpen,
    index,
    options,
    select,
    report,
    lines,
    preview: artifacts ? preview : undefined,
    togglePreview,
    error,
    setError,
    busy,
    note,
    setNote,
    memory,
    draft,
    title: text('Review checkpoints'),
    empty: text('No saved single-project checkpoints.'),
    prompt: text('Feedback or steps to reproduce'),
    previewLabel: preview ? text('Close preview') : text('Open HTML preview'),
    memoryLabel: report?.correction
      ? text('Remove project correction')
      : text('Save as project correction'),
    actions: [
      { label: text('Draft a change'), purpose: 'feedback', disabled: !note.trim() },
      { label: text('Draft a reproduction'), purpose: 'incident', disabled: !note.trim() },
      { label: text('Draft a dependency update'), purpose: 'dependencies', disabled: false },
    ] as const,
  }
}
