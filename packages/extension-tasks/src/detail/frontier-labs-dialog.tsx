import { useMemo, useState } from 'react'
import { Schema } from 'effect'
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  GitCommitHorizontal,
  Lock,
  Play,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Unlock,
  XCircle,
} from 'lucide-react'
import { useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle } from '@dovo/studio-ui'

type LabsTab = 'oracle' | 'devices' | 'review' | 'vision'
const anyResultSchema = Schema.Unknown

type VisualOutcome =
  | { kind: 'experiment'; passed: boolean; hypothesis: string; durationMs: number; detail: string }
  | { kind: 'bisect'; culpritCommit: string; subject: string; summary: string }
  | { kind: 'shadow'; total: number; matched: number; diverged: number }
  | { kind: 'release_gate'; canAdvance: boolean; phase: string; reason: string }
  | {
      kind: 'race_gate'
      winner: string | null
      requests: Array<{ requestId: string; deviceId: string; status: string }>
    }
  | {
      kind: 'guardrails'
      blocked: boolean
      required: Array<{ verifier: string; satisfied: boolean }>
    }
  | { kind: 'personas'; personas: Array<{ title: string; prompt: string }> }
  | {
      kind: 'tactile'
      controls: Array<{ id: string; label: string; enabled: boolean; reason?: string }>
    }
  | { kind: 'ocr'; hits: Array<{ file: string; line: number; matchedText: string }> }
  | {
      kind: 'scorecard'
      rows: Array<{ provider: string; model: string; runs: number; totalCostUsd: number }>
    }
  | { kind: 'info'; title: string; lines: string[] }

export function FrontierLabsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const uiText = useInterfaceText()
  const { request, connected, workspace } = useWorkspace()
  const [tab, setTab] = useState<LabsTab>('oracle')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [outcome, setOutcome] = useState<VisualOutcome | null>(null)

  const activeTask = workspace?.tasks[0]
  const defaultFile = useMemo(
    () => activeTask?.files[0]?.path ?? 'packages/protocol/src/tasks/moonshots.ts',
    [activeTask],
  )
  const defaultBranch = activeTask?.checkoutBranch ?? 'HEAD'

  // Effortless smart-default inputs
  const [hypothesis, setHypothesis] = useState('Lower busy_timeout to 2500ms')
  const [command, setCommand] = useState('pnpm --version')
  const [linuxPassed, setLinuxPassed] = useState(true)
  const [macSigned, setMacSigned] = useState(true)
  const [deviceVerified, setDeviceVerified] = useState(false)
  const [deviceLocked, setDeviceLocked] = useState(true)
  const [proofState, setProofState] = useState<'passed' | 'failed' | 'stale'>('passed')
  const [ocrText, setOcrText] = useState('Needs you\nImplement plan')

  const runAction = async (fn: () => Promise<VisualOutcome>) => {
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
      <DialogContent className="max-w-2xl bg-card text-card-foreground">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between gap-2 text-sm">
            <span className="flex items-center gap-2">
              <FlaskConical className="size-4 text-primary" />
              {uiText('Frontier Labs')}
            </span>
            <span className="text-[11px] font-normal text-muted-foreground">
              {activeTask ? `Context: ${activeTask.title}` : 'Local runtime'}
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-wrap gap-1 border-b border-border pb-2">
          {(
            [
              ['oracle', uiText('What-if & Bisect'), Play],
              ['devices', uiText('Phones & Releases'), Smartphone],
              ['review', uiText('Proofs & Review'), ShieldCheck],
              ['vision', uiText('Vision & Tactile'), Sparkles],
            ] as const
          ).map(([id, label, Icon]) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant={tab === id ? 'secondary' : 'ghost'}
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={() => {
                setTab(id)
                setError('')
              }}
            >
              <Icon className="size-3.5" />
              {label}
            </Button>
          ))}
        </div>

        <div className="space-y-3 text-xs">
          {tab === 'oracle' && (
            <div className="space-y-2.5">
              <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium">
                    {uiText('Test a "what-if" in a disposable worktree')}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    Primary checkout stays untouched
                  </span>
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={hypothesis}
                    onChange={(e) => setHypothesis(e.target.value)}
                    placeholder="What do you want to test?"
                    className="flex-1 rounded-md border border-border bg-background px-2.5 py-1.5"
                  />
                  <input
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    placeholder="Check command"
                    className="w-44 rounded-md border border-border bg-background px-2.5 py-1.5 font-mono"
                  />
                  <Button
                    size="sm"
                    disabled={busy || !connected}
                    onClick={() =>
                      void runAction(async () => {
                        const res = (await request(
                          '/api/tasks/empirical-experiment',
                          { hypothesis, edits: [], command },
                          anyResultSchema,
                        )) as {
                          hypothesis: string
                          passed: boolean
                          durationMs: number
                          stdoutTail?: string
                          stderrTail?: string
                        }
                        return {
                          kind: 'experiment',
                          passed: res.passed,
                          hypothesis: res.hypothesis,
                          durationMs: res.durationMs,
                          detail: (res.stdoutTail || res.stderrTail || 'Completed cleanly').trim(),
                        }
                      })
                    }
                  >
                    {uiText('Run')}
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy || !connected}
                  onClick={() =>
                    void runAction(async () => {
                      const res = (await request(
                        '/api/tasks/bisect',
                        { goodRef: 'HEAD~3', badRef: 'HEAD', testCommand: command },
                        anyResultSchema,
                      )) as {
                        culpritCommit: string
                        subject: string
                        capsule?: { patchSummary?: string }
                      }
                      return {
                        kind: 'bisect',
                        culpritCommit: res.culpritCommit,
                        subject: res.subject,
                        summary: res.capsule?.patchSummary ?? res.subject,
                      }
                    })
                  }
                  className="flex flex-col items-start gap-1 rounded-lg border border-border bg-muted/20 p-3 text-left transition-colors hover:bg-muted/40 disabled:opacity-50"
                >
                  <span className="flex items-center gap-1.5 font-medium">
                    <GitCommitHorizontal className="size-3.5 text-primary" />
                    {uiText('Find breaking commit')}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    Bisects HEAD~3..HEAD automatically in a scratch worktree
                  </span>
                </button>

                <button
                  type="button"
                  disabled={busy || !connected}
                  onClick={() =>
                    void runAction(async () => {
                      const res = (await request(
                        '/api/tasks/shadow-replay',
                        {
                          baseUrl: 'http://127.0.0.1:3000',
                          headUrl: 'http://127.0.0.1:3001',
                          tape: [{ id: 'health', method: 'GET', path: '/api/health' }],
                        },
                        anyResultSchema,
                      )) as { total: number; matched: number; diverged: number }
                      return { kind: 'shadow', ...res }
                    })
                  }
                  className="flex flex-col items-start gap-1 rounded-lg border border-border bg-muted/20 p-3 text-left transition-colors hover:bg-muted/40 disabled:opacity-50"
                >
                  <span className="flex items-center gap-1.5 font-medium">
                    <Play className="size-3.5 text-primary" />
                    {uiText('Shadow-replay local traffic')}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    Compares main vs. worktree responses side by side
                  </span>
                </button>
              </div>
            </div>
          )}

          {tab === 'devices' && (
            <div className="space-y-2.5">
              <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium">{uiText('Physical-Device Release Gate')}</span>
                  <Button
                    size="sm"
                    disabled={busy || !connected}
                    onClick={() =>
                      void runAction(async () => {
                        const res = (await request(
                          '/api/devices/release-gate',
                          {
                            targetRevision: 'abc1234',
                            linuxTestRevision: 'abc1234',
                            linuxPassed,
                            macSignedRevision: 'abc1234',
                            macSigned,
                            deviceVerifiedRevision: 'abc1234',
                            deviceVerified,
                            deviceLocked,
                          },
                          anyResultSchema,
                        )) as { canAdvance: boolean; phase: string; reason: string }
                        return { kind: 'release_gate', ...res }
                      })
                    }
                  >
                    {uiText('Check readiness')}
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {[
                    ['Linux tests', linuxPassed, setLinuxPassed],
                    ['Mac signed', macSigned, setMacSigned],
                    ['iPhone verified', deviceVerified, setDeviceVerified],
                    ['iPhone locked', deviceLocked, setDeviceLocked],
                  ].map(([label, val, setter]) => (
                    <button
                      key={label as string}
                      type="button"
                      onClick={() => (setter as (v: boolean) => void)(!(val as boolean))}
                      className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                        val
                          ? 'border-primary/40 bg-primary/15 text-foreground'
                          : 'border-border bg-background text-muted-foreground'
                      }`}
                    >
                      {val ? '✓ ' : '○ '}
                      {label as string}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium">{uiText('On-Command Real-Phone Race')}</span>
                  <span className="text-[11px] text-muted-foreground">
                    Pick the winner after both phones tap
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || !connected}
                    onClick={() =>
                      void runAction(async () => {
                        await request(
                          '/api/dev/race-gate',
                          {
                            action: 'create',
                            gateId: 'seat-demo',
                            resource: 'seat-1',
                          },
                          anyResultSchema,
                        )
                        await request(
                          '/api/dev/race-gate',
                          {
                            action: 'hold',
                            gateId: 'seat-demo',
                            requestId: 'ios',
                            deviceId: 'iPhone',
                          },
                          anyResultSchema,
                        )
                        await request(
                          '/api/dev/race-gate',
                          {
                            action: 'hold',
                            gateId: 'seat-demo',
                            requestId: 'android',
                            deviceId: 'Android',
                          },
                          anyResultSchema,
                        )
                        await request(
                          '/api/dev/race-gate',
                          {
                            action: 'release',
                            gateId: 'seat-demo',
                            requestId: 'ios',
                            releaseId: `rel-ios-${Date.now()}`,
                          },
                          anyResultSchema,
                        )
                        const res = (await request(
                          '/api/dev/race-gate',
                          {
                            action: 'release',
                            gateId: 'seat-demo',
                            requestId: 'android',
                            releaseId: `rel-and-${Date.now()}`,
                          },
                          anyResultSchema,
                        )) as {
                          gate: {
                            winnerRequestId: string | null
                            requests: Array<{ requestId: string; deviceId: string; status: string }>
                          }
                        }
                        return {
                          kind: 'race_gate',
                          winner: res.gate.winnerRequestId,
                          requests: res.gate.requests,
                        }
                      })
                    }
                  >
                    {uiText('Run race: iOS first')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || !connected}
                    onClick={() =>
                      void runAction(async () => {
                        await request(
                          '/api/dev/race-gate',
                          {
                            action: 'create',
                            gateId: 'seat-demo',
                            resource: 'seat-1',
                          },
                          anyResultSchema,
                        )
                        await request(
                          '/api/dev/race-gate',
                          {
                            action: 'hold',
                            gateId: 'seat-demo',
                            requestId: 'ios',
                            deviceId: 'iPhone',
                          },
                          anyResultSchema,
                        )
                        await request(
                          '/api/dev/race-gate',
                          {
                            action: 'hold',
                            gateId: 'seat-demo',
                            requestId: 'android',
                            deviceId: 'Android',
                          },
                          anyResultSchema,
                        )
                        await request(
                          '/api/dev/race-gate',
                          {
                            action: 'release',
                            gateId: 'seat-demo',
                            requestId: 'android',
                            releaseId: `rel-and-${Date.now()}`,
                          },
                          anyResultSchema,
                        )
                        const res = (await request(
                          '/api/dev/race-gate',
                          {
                            action: 'release',
                            gateId: 'seat-demo',
                            requestId: 'ios',
                            releaseId: `rel-ios-${Date.now()}`,
                          },
                          anyResultSchema,
                        )) as {
                          gate: {
                            winnerRequestId: string | null
                            requests: Array<{ requestId: string; deviceId: string; status: string }>
                          }
                        }
                        return {
                          kind: 'race_gate',
                          winner: res.gate.winnerRequestId,
                          requests: res.gate.requests,
                        }
                      })
                    }
                  >
                    <RotateCcw className="mr-1 size-3" />
                    {uiText('Flip: Android first')}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {tab === 'review' && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy || !connected}
                onClick={() =>
                  void runAction(async () => {
                    const res = (await request(
                      '/api/tasks/formal-guardrails',
                      {
                        taskId: activeTask?.id ?? 'task-1',
                        revision: 'HEAD',
                        editedPaths: [defaultFile],
                      },
                      anyResultSchema,
                    )) as {
                      blocked: boolean
                      required: Array<{ verifier: string; satisfied: boolean }>
                    }
                    return { kind: 'guardrails', ...res }
                  })
                }
                className="flex flex-col items-start gap-1 rounded-lg border border-border bg-muted/20 p-3 text-left transition-colors hover:bg-muted/40"
              >
                <span className="font-medium">
                  {uiText('Check Lean 4 / TLA2 / Bend 2 guardrails')}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  Auto-scoped to {defaultFile}
                </span>
              </button>

              <button
                type="button"
                disabled={busy || !connected}
                onClick={() =>
                  void runAction(async () => {
                    const res = (await request(
                      '/api/tasks/adversarial-review',
                      { branch: defaultBranch, changedFiles: [defaultFile] },
                      anyResultSchema,
                    )) as { personas: Array<{ title: string; prompt: string }> }
                    return { kind: 'personas', personas: res.personas }
                  })
                }
                className="flex flex-col items-start gap-1 rounded-lg border border-border bg-muted/20 p-3 text-left transition-colors hover:bg-muted/40"
              >
                <span className="font-medium">{uiText('Stress-test PR (3 hostile personas)')}</span>
                <span className="text-[11px] text-muted-foreground">
                  6-month maintainer, attacker & outage simulator
                </span>
              </button>

              <button
                type="button"
                disabled={busy || !connected}
                onClick={() =>
                  void runAction(async () => {
                    const res = (await request(
                      '/api/labs/chaos-suite',
                      undefined,
                      anyResultSchema,
                      'GET',
                    )) as {
                      scenarios: Array<{ name: string; expectedInvariant: string }>
                    }
                    return {
                      kind: 'info',
                      title: 'Overnight Red-Team Chaos Suite',
                      lines: res.scenarios.map((s) => `${s.name} — ${s.expectedInvariant}`),
                    }
                  })
                }
                className="flex flex-col items-start gap-1 rounded-lg border border-border bg-muted/20 p-3 text-left transition-colors hover:bg-muted/40"
              >
                <span className="font-medium">{uiText('Overnight Chaos Suite')}</span>
                <span className="text-[11px] text-muted-foreground">
                  Offline drops, background approvals & stale proofs
                </span>
              </button>

              <button
                type="button"
                disabled={busy || !connected}
                onClick={() =>
                  void runAction(async () => {
                    const res = (await request(
                      '/api/analytics/model-scorecard',
                      undefined,
                      anyResultSchema,
                      'GET',
                    )) as {
                      scorecard: Array<{
                        provider: string
                        model: string
                        runs: number
                        totalCostUsd: number
                      }>
                    }
                    return { kind: 'scorecard', rows: res.scorecard }
                  })
                }
                className="flex flex-col items-start gap-1 rounded-lg border border-border bg-muted/20 p-3 text-left transition-colors hover:bg-muted/40"
              >
                <span className="font-medium">{uiText('Local Model Scorecard')}</span>
                <span className="text-[11px] text-muted-foreground">
                  Ranked runs & cost from local SQLite telemetry
                </span>
              </button>
            </div>
          )}

          {tab === 'vision' && (
            <div className="space-y-2.5">
              <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                <span className="font-medium">
                  {uiText('Camera-to-PR · Locate component from visible text')}
                </span>
                <div className="flex gap-1.5">
                  <input
                    value={ocrText.replace(/\n/g, ', ')}
                    onChange={(e) => setOcrText(e.target.value.replace(/,\s*/g, '\n'))}
                    className="flex-1 rounded-md border border-border bg-background px-2.5 py-1.5"
                  />
                  <Button
                    size="sm"
                    disabled={busy || !connected}
                    onClick={() =>
                      void runAction(async () => {
                        const res = (await request(
                          '/api/vision/locate-components',
                          { ocrLines: ocrText.split('\n').filter(Boolean) },
                          anyResultSchema,
                        )) as { hits: Array<{ file: string; line: number; matchedText: string }> }
                        return { kind: 'ocr', hits: res.hits }
                      })
                    }
                  >
                    Locate
                  </Button>
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium">{uiText('Proof-Gated Tactile Remote')}</span>
                  <div className="flex gap-1">
                    {(['passed', 'failed', 'stale'] as const).map((state) => (
                      <Button
                        key={state}
                        size="sm"
                        variant={proofState === state ? 'secondary' : 'ghost'}
                        className="h-6 px-2 text-[11px]"
                        onClick={() => {
                          setProofState(state)
                          void runAction(async () => {
                            const res = (await request(
                              '/api/labs/tactile-remote',
                              {
                                revision: 'abc1234',
                                proofState: state,
                                exactRevisionMatch: true,
                                canRollback: true,
                              },
                              anyResultSchema,
                            )) as {
                              controls: Array<{
                                id: string
                                label: string
                                enabled: boolean
                                reason?: string
                              }>
                            }
                            return { kind: 'tactile', controls: res.controls }
                          })
                        }}
                      >
                        {state}
                      </Button>
                    ))}
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Tap a proof state to watch Promote lock/unlock and Rollback appear automatically.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive"
            >
              <XCircle className="size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {outcome && (
            <div className="rounded-lg border border-border bg-background p-3">
              {outcome.kind === 'experiment' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-medium">
                      {outcome.passed ? (
                        <CheckCircle2 className="size-4 text-emerald-500" />
                      ) : (
                        <XCircle className="size-4 text-destructive" />
                      )}
                      {outcome.passed ? 'Hypothesis passed' : 'Hypothesis failed'} ·{' '}
                      {outcome.hypothesis}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {outcome.durationMs}ms · worktree cleaned
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-muted-foreground">{outcome.detail}</p>
                </div>
              )}

              {outcome.kind === 'bisect' && (
                <div className="space-y-1">
                  <p className="font-medium">
                    Culprit commit:{' '}
                    <code className="font-mono">{outcome.culpritCommit.slice(0, 7)}</code>
                  </p>
                  <p className="text-muted-foreground">{outcome.summary}</p>
                </div>
              )}

              {outcome.kind === 'shadow' && (
                <p className="font-medium">
                  Shadow replay: {outcome.matched}/{outcome.total} matched · {outcome.diverged}{' '}
                  diverged
                </p>
              )}

              {outcome.kind === 'release_gate' && (
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {outcome.canAdvance ? (
                      <Unlock className="size-4 text-emerald-500" />
                    ) : (
                      <Lock className="size-4 text-amber-500" />
                    )}
                    <div>
                      <p className="font-medium">
                        {outcome.canAdvance
                          ? 'Ready to advance release'
                          : `Paused (${outcome.phase.replace(/_/g, ' ')})`}
                      </p>
                      <p className="text-[11px] text-muted-foreground">{outcome.reason}</p>
                    </div>
                  </div>
                </div>
              )}

              {outcome.kind === 'race_gate' && (
                <div className="space-y-1.5">
                  <p className="font-medium">
                    Winner: <span className="text-primary">{outcome.winner ?? 'None yet'}</span>{' '}
                    (single-winner invariant held)
                  </p>
                  <div className="flex gap-2">
                    {outcome.requests.map((r) => (
                      <span
                        key={r.requestId}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          r.status === 'won'
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {r.deviceId}: {r.status}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {outcome.kind === 'guardrails' && (
                <div className="space-y-1.5">
                  <p className="flex items-center gap-1.5 font-medium">
                    {outcome.blocked ? (
                      <AlertTriangle className="size-4 text-amber-500" />
                    ) : (
                      <CheckCircle2 className="size-4 text-emerald-500" />
                    )}
                    {outcome.blocked
                      ? 'Formal proof required before green Proof of Done'
                      : 'All formal guardrails satisfied'}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {outcome.required.map((r) => (
                      <span
                        key={r.verifier}
                        className="rounded-full border border-border px-2 py-0.5 text-[11px]"
                      >
                        {r.satisfied ? '✓ ' : '○ '}
                        {r.verifier}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {outcome.kind === 'personas' && (
                <ul className="space-y-1.5">
                  {outcome.personas.map((p) => (
                    <li key={p.title}>
                      <span className="font-medium">{p.title}:</span>{' '}
                      <span className="text-muted-foreground">{p.prompt}</span>
                    </li>
                  ))}
                </ul>
              )}

              {outcome.kind === 'tactile' && (
                <div className="flex flex-wrap gap-2">
                  {outcome.controls.map((c) => (
                    <Button
                      key={c.id}
                      size="sm"
                      variant={c.enabled ? 'default' : 'outline'}
                      disabled={!c.enabled}
                    >
                      {c.enabled ? (
                        <Unlock className="mr-1 size-3" />
                      ) : (
                        <Lock className="mr-1 size-3" />
                      )}
                      {c.label}
                    </Button>
                  ))}
                </div>
              )}

              {outcome.kind === 'ocr' && (
                <div className="space-y-1">
                  <p className="font-medium">Matched components ({outcome.hits.length})</p>
                  {outcome.hits.slice(0, 5).map((h) => (
                    <p
                      key={`${h.file}:${h.line}`}
                      className="font-mono text-[11px] text-muted-foreground"
                    >
                      {h.file}:{h.line} — “{h.matchedText}”
                    </p>
                  ))}
                </div>
              )}

              {outcome.kind === 'scorecard' && (
                <div className="space-y-1">
                  <p className="font-medium">Local Model Scorecard</p>
                  {!outcome.rows.length ? (
                    <p className="text-muted-foreground">No recorded runs yet.</p>
                  ) : (
                    outcome.rows.slice(0, 5).map((row) => (
                      <p
                        key={`${row.provider}:${row.model}`}
                        className="text-[11px] text-muted-foreground"
                      >
                        {row.provider} / {row.model} · {row.runs} runs · ${row.totalCostUsd}
                      </p>
                    ))
                  )}
                </div>
              )}

              {outcome.kind === 'info' && (
                <div className="space-y-1">
                  <p className="font-medium">{outcome.title}</p>
                  {outcome.lines.map((line) => (
                    <p key={line} className="text-[11px] text-muted-foreground">
                      • {line}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
