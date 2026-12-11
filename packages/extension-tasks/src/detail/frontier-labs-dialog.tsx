import { useCallback, useEffect, useMemo, useState } from 'react'
import { Schema } from 'effect'
import {
  BarChart3,
  CheckCircle2,
  FlaskConical,
  GitCommitHorizontal,
  Play,
  XCircle,
} from 'lucide-react'
import {
  mutableArray,
  mutableStruct,
  type HostUserProfile,
  type LocalNeuralTtsConfig,
  type ManagedHookEntry,
  type OrchestratorPreset,
  type OtlpExportConfig,
  type PluginSourcePolicy,
  type SidecarConfig,
  type SidecarStatus,
} from '@dovo/protocol'
import {
  HostProfileAndObservabilityPanel,
  OrchestratorDualModelPanel,
  SupervisedSidecarsPanel,
} from '../dialogs/competitive-settings-panels'
import {
  sameWorkspaceFields,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from '@dovo/studio-ui'

type ToolTab = 'experiment' | 'bisect' | 'scorecard' | 'platform'

const experimentResultSchema = mutableStruct({
  hypothesis: Schema.String,
  passed: Schema.Boolean,
  exitCode: Schema.Number,
  durationMs: Schema.Number,
  stdoutTail: Schema.optional(Schema.String),
  stderrTail: Schema.optional(Schema.String),
  cleanedUp: Schema.optional(Schema.Boolean),
})

const bisectResultSchema = mutableStruct({
  culpritCommit: Schema.String,
  subject: Schema.String,
  capsule: Schema.optional(
    mutableStruct({
      summary: Schema.optional(Schema.String),
    }),
  ),
})

const scorecardResponseSchema = mutableStruct({
  scorecard: mutableArray(
    mutableStruct({
      provider: Schema.String,
      model: Schema.String,
      runs: Schema.Number,
      totalCostUsd: Schema.Number,
      avgTokens: Schema.optional(Schema.Number),
    }),
  ),
})

type ToolOutcome =
  | {
      kind: 'experiment'
      passed: boolean
      hypothesis: string
      durationMs: number
      exitCode: number
      output: string
    }
  | { kind: 'bisect'; culpritCommit: string; subject: string; summary: string }
  | {
      kind: 'scorecard'
      rows: Array<{
        provider: string
        model: string
        runs: number
        totalCostUsd: number
        avgTokens: number
      }>
    }

export function FrontierLabsDialog({
  open,
  onOpenChange,
  activeTaskId,
  initialTab,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  activeTaskId?: string
  initialTab?: ToolTab
}) {
  const uiText = useInterfaceText()
  const select = useCallback(
    (value: WorkspaceContextValue) => {
      const task = activeTaskId
        ? value.workspace.tasks.find((item) => item.id === activeTaskId)
        : undefined
      const repository = task
        ? value.workspace.repositories.find((repo) => repo.id === task.repositoryId)
        : value.workspace.repositories.find((repo) => !repo.kind && !!repo.path)
      return {
        request: value.request,
        connected: value.connected,
        task,
        repository,
      }
    },
    [activeTaskId],
  )
  const { request, connected, task, repository } = useWorkspaceSelector(select, sameWorkspaceFields)

  const [tab, setTab] = useState<ToolTab>(initialTab ?? 'experiment')
  useEffect(() => {
    if (open && initialTab) {
      setTab(initialTab)
      setError('')
    }
  }, [open, initialTab])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [outcome, setOutcome] = useState<ToolOutcome | null>(null)
  const [orchestratorPreset, setOrchestratorPreset] = useState<OrchestratorPreset>({
    enabled: false,
    planner: { provider: 'claude', model: 'claude-opus-5.5', effort: 'high' },
    executor: { provider: 'claude', model: 'claude-sonnet-5.5', effort: 'medium' },
    escalateOnTestFailure: true,
    maxExecutorStepsPerPlan: 12,
  })
  const [sidecars, setSidecars] = useState<Array<{ config: SidecarConfig; status: SidecarStatus }>>(
    [],
  )
  const [hostProfile, setHostProfile] = useState<HostUserProfile>({
    aboutMe: '',
    globalAgentRules: '',
    updatedAt: new Date(0).toISOString(),
  })
  const [localTts, setLocalTts] = useState<LocalNeuralTtsConfig>({
    engine: 'system',
    voiceId: 'default',
    gainDb: 0,
    speed: 1,
  })
  const [otlpConfig, setOtlpConfig] = useState<OtlpExportConfig>({
    enabled: false,
    endpointUrl: '',
    source: 'settings',
    includeTokenUsage: true,
    includeToolLatencies: true,
    includePluginErrors: true,
  })
  const [managedHooks, setManagedHooks] = useState<ManagedHookEntry[]>([])
  const [pluginPolicy, setPluginPolicy] = useState<PluginSourcePolicy>({ allow: [], deny: [] })
  const [auditCsvNotice, setAuditCsvNotice] = useState('')
  useEffect(() => {
    if (!open || tab !== 'platform' || !connected) return
    let live = true
    void request('/api/tasks/orchestrator-preset', {}, Schema.Unknown)
      .then((res) => {
        const preset = (res as { preset?: OrchestratorPreset })?.preset
        if (live && preset) setOrchestratorPreset(preset)
      })
      .catch(() => {})
    void request('/api/sidecars/list', {}, Schema.Unknown)
      .then((res) => {
        const list = (res as { sidecars?: Array<{ config: SidecarConfig; status: SidecarStatus }> })
          ?.sidecars
        if (live && Array.isArray(list)) setSidecars(list)
      })
      .catch(() => {})
    void request('/api/runtime/user-profile', {}, Schema.Unknown)
      .then((res) => {
        const profile = (res as { profile?: HostUserProfile })?.profile
        if (live && profile) setHostProfile(profile)
      })
      .catch(() => {})
    void request('/api/runtime/local-tts', {}, Schema.Unknown)
      .then((res) => {
        const cfg = (res as { config?: LocalNeuralTtsConfig })?.config
        if (live && cfg) setLocalTts(cfg)
      })
      .catch(() => {})
    void request('/api/diagnostics/otlp/config', {}, Schema.Unknown)
      .then((res) => {
        const cfg = (res as { config?: OtlpExportConfig })?.config
        if (live && cfg) setOtlpConfig(cfg)
      })
      .catch(() => {})
    void request('/api/hooks/list', {}, Schema.Unknown)
      .then((res) => {
        const list = (res as { hooks?: ManagedHookEntry[] })?.hooks
        if (live && Array.isArray(list)) setManagedHooks(list)
      })
      .catch(() => {})
    void request('/api/plugins/source-policy', {}, Schema.Unknown)
      .then((res) => {
        const policy = (res as { policy?: PluginSourcePolicy })?.policy
        if (live && policy) setPluginPolicy(policy)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [open, tab, connected, request])

  const [hypothesis, setHypothesis] = useState('')
  const [command, setCommand] = useState('')
  const [goodRef, setGoodRef] = useState('HEAD~5')
  const [badRef, setBadRef] = useState('HEAD')
  const [bisectCommand, setBisectCommand] = useState('')
  const [projectOnly, setProjectOnly] = useState(false)

  const repoPath = useMemo(
    () => (repository && !repository.kind ? repository.path : undefined),
    [repository],
  )

  const runAction = async (fn: () => Promise<ToolOutcome>) => {
    if (busy || !connected) return
    setBusy(true)
    setError('')
    try {
      setOutcome(await fn())
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-surface="solid" className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            <FlaskConical className="size-4 text-primary" aria-hidden />
            {uiText('Checkout tools')}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {repository && !repository.kind
              ? `Scoped to ${repository.name}${task?.checkoutBranch ? ` · ${task.checkoutBranch}` : ''}`
              : uiText('Run isolated checks, git bisect, or inspect local model stats.')}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-1 border-b border-border/70 pb-2">
          {(
            [
              ['experiment', uiText('Worktree check'), FlaskConical],
              ['bisect', uiText('Git bisect'), GitCommitHorizontal],
              ['scorecard', uiText('Model scorecard'), BarChart3],
              ['platform', uiText('Orchestrator & Host'), Play],
            ] as const
          ).map(([id, label, Icon]) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant={tab === id ? 'secondary' : 'ghost'}
              className="h-7 gap-1.5 text-xs"
              onClick={() => {
                setTab(id)
                setError('')
              }}
            >
              <Icon className="size-3.5" aria-hidden />
              {label}
            </Button>
          ))}
        </div>

        <div className="space-y-3 text-xs">
          {tab === 'experiment' && (
            <form
              className="space-y-2.5"
              onSubmit={(event) => {
                event.preventDefault()
                if (!command.trim()) return
                void runAction(async () => {
                  const res = await request(
                    '/api/tasks/empirical-experiment',
                    {
                      ...(repoPath ? { cwd: repoPath } : {}),
                      hypothesis: hypothesis.trim() || command.trim(),
                      edits: [],
                      command: command.trim(),
                    },
                    experimentResultSchema,
                  )
                  return {
                    kind: 'experiment',
                    passed: res.passed,
                    hypothesis: res.hypothesis,
                    durationMs: res.durationMs,
                    exitCode: res.exitCode,
                    output: (res.stderrTail || res.stdoutTail || '').trim(),
                  }
                })
              }}
            >
              <p className="text-muted-foreground">
                Run a verification command in a temporary detached git worktree without modifying
                your current working tree.
              </p>
              <label className="grid gap-1">
                <span className="font-medium text-foreground">Hypothesis (optional)</span>
                <Input
                  value={hypothesis}
                  onChange={(e) => setHypothesis(e.target.value)}
                  placeholder="e.g. Unit tests pass on a clean HEAD worktree"
                />
              </label>
              <label className="grid gap-1">
                <span className="font-medium text-foreground">Verification command</span>
                <Input
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder="e.g. pnpm test"
                  className="font-mono text-xs"
                />
              </label>
              <div className="flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  disabled={!connected || busy || !command.trim() || !repoPath}
                >
                  <Play className="size-3.5" aria-hidden />
                  {busy ? uiText('Running…') : uiText('Run in isolated worktree')}
                </Button>
              </div>
            </form>
          )}

          {tab === 'bisect' && (
            <form
              className="space-y-2.5"
              onSubmit={(event) => {
                event.preventDefault()
                if (!goodRef.trim() || !badRef.trim() || !bisectCommand.trim()) return
                void runAction(async () => {
                  const res = await request(
                    '/api/tasks/bisect',
                    {
                      ...(repoPath ? { cwd: repoPath } : {}),
                      goodRef: goodRef.trim(),
                      badRef: badRef.trim(),
                      testCommand: bisectCommand.trim(),
                    },
                    bisectResultSchema,
                  )
                  return {
                    kind: 'bisect',
                    culpritCommit: res.culpritCommit,
                    subject: res.subject,
                    summary: res.capsule?.summary ?? '',
                  }
                })
              }}
            >
              <p className="text-muted-foreground">
                Find the commit that introduced a regression using an isolated git bisect worktree.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1">
                  <span className="font-medium text-foreground">Good commit / ref</span>
                  <Input
                    value={goodRef}
                    onChange={(e) => setGoodRef(e.target.value)}
                    placeholder="HEAD~10"
                    className="font-mono text-xs"
                  />
                </label>
                <label className="grid gap-1">
                  <span className="font-medium text-foreground">Bad commit / ref</span>
                  <Input
                    value={badRef}
                    onChange={(e) => setBadRef(e.target.value)}
                    placeholder="HEAD"
                    className="font-mono text-xs"
                  />
                </label>
              </div>
              <label className="grid gap-1">
                <span className="font-medium text-foreground">Test command (exit 0 = good)</span>
                <Input
                  value={bisectCommand}
                  onChange={(e) => setBisectCommand(e.target.value)}
                  placeholder="e.g. pnpm exec vp test path/to/file.test.ts"
                  className="font-mono text-xs"
                />
              </label>
              <div className="flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    !connected ||
                    busy ||
                    !goodRef.trim() ||
                    !badRef.trim() ||
                    !bisectCommand.trim() ||
                    !repoPath
                  }
                >
                  <GitCommitHorizontal className="size-3.5" aria-hidden />
                  {busy ? uiText('Bisecting…') : uiText('Start bisect')}
                </Button>
              </div>
            </form>
          )}

          {tab === 'scorecard' && (
            <div className="space-y-2.5">
              <p className="text-muted-foreground">
                Recorded runs, average tokens, and spend by provider and model on this computer.
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {repository && !repository.kind && (
                  <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                    <Checkbox
                      checked={projectOnly}
                      onCheckedChange={(checked) => setProjectOnly(checked === true)}
                    />
                    Filter to {repository.name}
                  </label>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={!connected || busy}
                  onClick={() =>
                    void runAction(async () => {
                      const query =
                        projectOnly && repository?.id
                          ? `?repositoryId=${encodeURIComponent(repository.id)}`
                          : ''
                      const res = await request(
                        `/api/analytics/model-scorecard${query}`,
                        undefined,
                        scorecardResponseSchema,
                        'GET',
                      )
                      return {
                        kind: 'scorecard',
                        rows: res.scorecard.map((row) => ({
                          ...row,
                          avgTokens: Math.round(row.avgTokens ?? 0),
                        })),
                      }
                    })
                  }
                >
                  <BarChart3 className="size-3.5" aria-hidden />
                  {busy ? uiText('Loading…') : uiText('Load scorecard')}
                </Button>
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-md bg-destructive/10 px-2.5 py-2 text-destructive">
              {error}
            </p>
          )}

          {outcome && (
            <div className="rounded-lg border border-border/80 bg-muted/30 p-3">
              {outcome.kind === 'experiment' && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 font-medium">
                    {outcome.passed ? (
                      <CheckCircle2 className="size-4 text-status-success" aria-hidden />
                    ) : (
                      <XCircle className="size-4 text-destructive" aria-hidden />
                    )}
                    <span>{outcome.passed ? 'Passed' : `Failed (exit ${outcome.exitCode})`}</span>
                    <span className="text-muted-foreground">· {outcome.durationMs}ms</span>
                  </div>
                  <p className="text-muted-foreground">{outcome.hypothesis}</p>
                  {outcome.output && (
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-background p-2 font-mono text-[11px] text-muted-foreground">
                      {outcome.output}
                    </pre>
                  )}
                </div>
              )}

              {outcome.kind === 'bisect' && (
                <div className="space-y-1">
                  <p className="font-medium text-foreground">
                    First bad commit:{' '}
                    <code className="font-mono text-primary">
                      {outcome.culpritCommit.slice(0, 10)}
                    </code>
                  </p>
                  {outcome.subject && <p className="text-foreground">{outcome.subject}</p>}
                  {outcome.summary && <p className="text-muted-foreground">{outcome.summary}</p>}
                </div>
              )}

              {outcome.kind === 'scorecard' && (
                <div className="space-y-1.5">
                  <p className="font-medium text-foreground">Local Model Scorecard</p>
                  {!outcome.rows.length ? (
                    <p className="text-muted-foreground">No recorded runs yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-[11px]">
                        <thead className="text-muted-foreground">
                          <tr>
                            <th className="py-1 pr-2 font-normal">Model</th>
                            <th className="py-1 px-2 text-right font-normal">Runs</th>
                            <th className="py-1 px-2 text-right font-normal">Avg tokens</th>
                            <th className="py-1 pl-2 text-right font-normal">Cost</th>
                          </tr>
                        </thead>
                        <tbody>
                          {outcome.rows.map((row) => (
                            <tr
                              key={`${row.provider}:${row.model}`}
                              className="border-t border-border/60"
                            >
                              <td className="py-1 pr-2 font-mono">
                                {row.provider} / {row.model}
                              </td>
                              <td className="py-1 px-2 text-right tabular-nums">{row.runs}</td>
                              <td className="py-1 px-2 text-right tabular-nums">
                                {row.avgTokens.toLocaleString()}
                              </td>
                              <td className="py-1 pl-2 text-right tabular-nums">
                                ${row.totalCostUsd.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {tab === 'platform' && (
            <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
              <OrchestratorDualModelPanel
                supported
                preset={orchestratorPreset}
                onSave={(next) => {
                  void request('/api/tasks/orchestrator-preset', { preset: next }, Schema.Unknown)
                    .then(() => setOrchestratorPreset(next))
                    .catch(() => {})
                }}
              />
              <SupervisedSidecarsPanel
                supported
                sidecars={sidecars}
                onToggle={(nextCfg) => {
                  void request('/api/sidecars/upsert', nextCfg, Schema.Unknown)
                    .then((res) => {
                      const updated = res as { config?: SidecarConfig; status?: SidecarStatus }
                      if (updated.config && updated.status) {
                        setSidecars((prev) =>
                          prev.map((item) =>
                            item.config.id === updated.config!.id
                              ? { config: updated.config!, status: updated.status! }
                              : item,
                          ),
                        )
                      }
                    })
                    .catch(() => {})
                }}
              />
              <HostProfileAndObservabilityPanel
                profile={hostProfile}
                tts={localTts}
                otlp={otlpConfig}
                hooks={managedHooks}
                pluginPolicy={pluginPolicy}
                onSaveProfile={(next) => {
                  void request('/api/runtime/user-profile', next, Schema.Unknown)
                    .then((res) => {
                      const saved = (res as { profile?: HostUserProfile })?.profile
                      if (saved) setHostProfile(saved)
                    })
                    .catch(() => {})
                }}
                onSaveTts={(next) => {
                  void request('/api/runtime/local-tts', { config: next }, Schema.Unknown)
                    .then(() => setLocalTts(next))
                    .catch(() => {})
                }}
                onSaveOtlp={(next) => {
                  void request('/api/diagnostics/otlp/config', { config: next }, Schema.Unknown)
                    .then(() => setOtlpConfig(next))
                    .catch(() => {})
                }}
                onExportAuditCsv={() => {
                  void request('/api/diagnostics/audit-csv', { rows: [] }, Schema.Unknown)
                    .then((res) => {
                      const csv = (res as { csv?: string })?.csv ?? ''
                      if (typeof navigator !== 'undefined' && navigator.clipboard && csv) {
                        void navigator.clipboard.writeText(csv)
                      }
                      setAuditCsvNotice('Audit CSV copied to clipboard.')
                    })
                    .catch(() => {})
                }}
              />
              {auditCsvNotice && (
                <p className="text-[11px] text-muted-foreground">{auditCsvNotice}</p>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
