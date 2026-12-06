import { useState } from 'react'
import { Schema } from 'effect'
import { FlaskConical, Play, RotateCcw, ShieldCheck, Smartphone, Sparkles } from 'lucide-react'
import { useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle } from '@dovo/studio-ui'

type LabsTab = 'oracle' | 'devices' | 'review' | 'vision'

const anyResultSchema = Schema.Unknown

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
  const [output, setOutput] = useState<string>('')

  // Oracle & Bisect inputs
  const [hypothesis, setHypothesis] = useState('Lower timeout to 2500ms')
  const [relativePath, setRelativePath] = useState('package.json')
  const [target, setTarget] = useState('')
  const [replacement, setReplacement] = useState('')
  const [command, setCommand] = useState('pnpm --version')
  const [goodRef, setGoodRef] = useState('HEAD~3')
  const [badRef, setBadRef] = useState('HEAD')
  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:3000')
  const [headUrl, setHeadUrl] = useState('http://127.0.0.1:3001')

  // Devices & Races inputs
  const [deviceId, setDeviceId] = useState('iphone-lab-1')
  const [linuxPassed, setLinuxPassed] = useState(true)
  const [macSigned, setMacSigned] = useState(true)
  const [deviceVerified, setDeviceVerified] = useState(false)
  const [deviceLocked, setDeviceLocked] = useState(true)
  const [gateId, setGateId] = useState('seat-demo')

  // Review & Guardrails inputs
  const [editedPath, setEditedPath] = useState('packages/protocol/src/tasks/moonshots.ts')
  const [branch, setBranch] = useState('HEAD')

  // Vision, Porting & Tactile inputs
  const [ocrText, setOcrText] = useState('Needs you\nImplement plan')
  const [proofState, setProofState] = useState<'passed' | 'failed' | 'stale' | 'missing'>('passed')
  const [exactRevisionMatch, setExactRevisionMatch] = useState(true)

  const activeTaskId = workspace?.tasks[0]?.id ?? 'task-1'

  const runApi = (path: string, body?: unknown, method: 'GET' | 'POST' = 'POST') => {
    if (busy || !connected) return
    setBusy(true)
    setError('')
    void request(path, body, anyResultSchema, method)
      .then((res) => setOutput(JSON.stringify(res, null, 2)))
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            <FlaskConical className="size-4 text-primary" />
            {uiText('Frontier Labs')}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-wrap gap-1 border-b border-border pb-2">
          {(
            [
              ['oracle', uiText('Oracle & Bisect'), Play],
              ['devices', uiText('Devices & Races'), Smartphone],
              ['review', uiText('Review & Guardrails'), ShieldCheck],
              ['vision', uiText('Vision & Tactile'), Sparkles],
            ] as const
          ).map(([id, label, Icon]) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant={tab === id ? 'secondary' : 'ghost'}
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={() => setTab(id)}
            >
              <Icon className="size-3.5" />
              {label}
            </Button>
          ))}
        </div>

        <div className="space-y-3 text-xs">
          {tab === 'oracle' && (
            <div className="space-y-3">
              <div className="space-y-1.5 rounded-md border border-border p-2.5">
                <p className="font-medium">{uiText('Empirical Codebase Oracle (/what-if)')}</p>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    value={hypothesis}
                    onChange={(e) => setHypothesis(e.target.value)}
                    placeholder="Hypothesis"
                    className="rounded border border-border bg-background px-2 py-1"
                  />
                  <input
                    value={relativePath}
                    onChange={(e) => setRelativePath(e.target.value)}
                    placeholder="Relative file path"
                    className="rounded border border-border bg-background px-2 py-1"
                  />
                  <input
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    placeholder="Target text (optional)"
                    className="rounded border border-border bg-background px-2 py-1"
                  />
                  <input
                    value={replacement}
                    onChange={(e) => setReplacement(e.target.value)}
                    placeholder="Replacement text"
                    className="rounded border border-border bg-background px-2 py-1"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    placeholder="Verification command"
                    className="flex-1 rounded border border-border bg-background px-2 py-1 font-mono"
                  />
                  <Button
                    size="sm"
                    disabled={busy || !connected}
                    onClick={() =>
                      runApi('/api/tasks/empirical-experiment', {
                        hypothesis,
                        edits: target ? [{ relativePath, target, replacement }] : [],
                        command,
                      })
                    }
                  >
                    {uiText('Run experiment')}
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5 rounded-md border border-border p-2.5">
                  <p className="font-medium">{uiText('Autonomous Git Bisect')}</p>
                  <div className="flex gap-1.5">
                    <input
                      value={goodRef}
                      onChange={(e) => setGoodRef(e.target.value)}
                      placeholder="Good ref"
                      className="w-1/2 rounded border border-border bg-background px-2 py-1 font-mono"
                    />
                    <input
                      value={badRef}
                      onChange={(e) => setBadRef(e.target.value)}
                      placeholder="Bad ref"
                      className="w-1/2 rounded border border-border bg-background px-2 py-1 font-mono"
                    />
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || !connected}
                    onClick={() =>
                      runApi('/api/tasks/bisect', { goodRef, badRef, testCommand: command })
                    }
                  >
                    {uiText('Find culprit commit')}
                  </Button>
                </div>

                <div className="space-y-1.5 rounded-md border border-border p-2.5">
                  <p className="font-medium">{uiText('Production Shadow Replay')}</p>
                  <div className="flex gap-1.5">
                    <input
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="Base URL"
                      className="w-1/2 rounded border border-border bg-background px-2 py-1 font-mono"
                    />
                    <input
                      value={headUrl}
                      onChange={(e) => setHeadUrl(e.target.value)}
                      placeholder="Head URL"
                      className="w-1/2 rounded border border-border bg-background px-2 py-1 font-mono"
                    />
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || !connected}
                    onClick={() =>
                      runApi('/api/tasks/shadow-replay', {
                        baseUrl,
                        headUrl,
                        tape: [{ id: 'health', method: 'GET', path: '/api/health' }],
                      })
                    }
                  >
                    {uiText('Replay tape')}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {tab === 'devices' && (
            <div className="space-y-3">
              <div className="space-y-2 rounded-md border border-border p-2.5">
                <p className="font-medium">{uiText('Physical-Device Release Gate')}</p>
                <div className="flex flex-wrap gap-3">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={linuxPassed}
                      onChange={(e) => setLinuxPassed(e.target.checked)}
                    />
                    Linux checks passed
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={macSigned}
                      onChange={(e) => setMacSigned(e.target.checked)}
                    />
                    Mac signed
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={deviceVerified}
                      onChange={(e) => setDeviceVerified(e.target.checked)}
                    />
                    iPhone verified
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={deviceLocked}
                      onChange={(e) => setDeviceLocked(e.target.checked)}
                    />
                    iPhone locked
                  </label>
                </div>
                <Button
                  size="sm"
                  disabled={busy || !connected}
                  onClick={() =>
                    runApi('/api/devices/release-gate', {
                      targetRevision: 'abc1234',
                      linuxTestRevision: 'abc1234',
                      linuxPassed,
                      macSignedRevision: 'abc1234',
                      macSigned,
                      deviceVerifiedRevision: 'abc1234',
                      deviceVerified,
                      deviceLocked,
                    })
                  }
                >
                  {uiText('Evaluate release gate')}
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5 rounded-md border border-border p-2.5">
                  <p className="font-medium">{uiText('Device Hub Reservations')}</p>
                  <input
                    value={deviceId}
                    onChange={(e) => setDeviceId(e.target.value)}
                    placeholder="Device ID"
                    className="w-full rounded border border-border bg-background px-2 py-1 font-mono"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy || !connected}
                      onClick={() =>
                        runApi('/api/devices/reserve', { deviceId, taskId: activeTaskId })
                      }
                    >
                      {uiText('Reserve')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy || !connected}
                      onClick={() => runApi('/api/devices/reservations', undefined, 'GET')}
                    >
                      {uiText('List')}
                    </Button>
                  </div>
                </div>

                <div className="space-y-1.5 rounded-md border border-border p-2.5">
                  <p className="font-medium">{uiText('On-Command Phone Race Gate')}</p>
                  <input
                    value={gateId}
                    onChange={(e) => setGateId(e.target.value)}
                    placeholder="Gate ID"
                    className="w-full rounded border border-border bg-background px-2 py-1 font-mono"
                  />
                  <div className="flex flex-wrap gap-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy || !connected}
                      onClick={() =>
                        runApi('/api/dev/race-gate', {
                          action: 'create',
                          gateId,
                          resource: 'seat-1',
                        })
                      }
                    >
                      Create
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy || !connected}
                      onClick={() =>
                        runApi('/api/dev/race-gate', {
                          action: 'hold',
                          gateId,
                          requestId: 'ios',
                          deviceId: 'iphone',
                        })
                      }
                    >
                      Hold iOS
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy || !connected}
                      onClick={() =>
                        runApi('/api/dev/race-gate', {
                          action: 'hold',
                          gateId,
                          requestId: 'android',
                          deviceId: 'pixel',
                        })
                      }
                    >
                      Hold Android
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy || !connected}
                      onClick={() =>
                        runApi('/api/dev/race-gate', {
                          action: 'release',
                          gateId,
                          requestId: 'ios',
                          releaseId: `rel-ios-${Date.now()}`,
                        })
                      }
                    >
                      Release iOS
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy || !connected}
                      onClick={() =>
                        runApi('/api/dev/race-gate', {
                          action: 'release',
                          gateId,
                          requestId: 'android',
                          releaseId: `rel-and-${Date.now()}`,
                        })
                      }
                    >
                      Release Android
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy || !connected}
                      onClick={() => runApi('/api/dev/race-gate', { action: 'reset', gateId })}
                    >
                      <RotateCcw className="size-3" />
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'review' && (
            <div className="space-y-3">
              <div className="space-y-1.5 rounded-md border border-border p-2.5">
                <p className="font-medium">
                  {uiText('Formal Proof Guardrails & Adversarial Review')}
                </p>
                <div className="flex gap-1.5">
                  <input
                    value={editedPath}
                    onChange={(e) => setEditedPath(e.target.value)}
                    placeholder="Edited path"
                    className="flex-1 rounded border border-border bg-background px-2 py-1 font-mono"
                  />
                  <input
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="Branch"
                    className="w-28 rounded border border-border bg-background px-2 py-1 font-mono"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || !connected}
                    onClick={() =>
                      runApi('/api/tasks/formal-guardrails', {
                        taskId: activeTaskId,
                        revision: 'HEAD',
                        editedPaths: [editedPath],
                      })
                    }
                  >
                    Check Lean/TLA/Bend guardrails
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || !connected}
                    onClick={() =>
                      runApi('/api/tasks/adversarial-review', {
                        branch,
                        changedFiles: [editedPath],
                      })
                    }
                  >
                    Generate 3 hostile review personas
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || !connected}
                    onClick={() => runApi('/api/labs/chaos-suite', undefined, 'GET')}
                  >
                    Overnight chaos suite
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || !connected}
                    onClick={() =>
                      runApi('/api/labs/review-slice', {
                        imageDigest: 'sha256:local-sandbox',
                        sqliteSnapshotSha256: 'sha256:fixture-db',
                        allowedMcpActions: ['run_import', 'stop_worker', 'resume'],
                      })
                    }
                  >
                    Package runnable review slice
                  </Button>
                </div>
              </div>
            </div>
          )}

          {tab === 'vision' && (
            <div className="space-y-3">
              <div className="space-y-1.5 rounded-md border border-border p-2.5">
                <p className="font-medium">{uiText('Camera-to-PR OCR Component Locator')}</p>
                <textarea
                  rows={2}
                  value={ocrText}
                  onChange={(e) => setOcrText(e.target.value)}
                  className="w-full rounded border border-border bg-background px-2 py-1 font-mono"
                />
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || !connected}
                    onClick={() =>
                      runApi('/api/vision/locate-components', {
                        ocrLines: ocrText.split('\n').filter(Boolean),
                      })
                    }
                  >
                    Locate components
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || !connected}
                    onClick={() =>
                      runApi('/api/labs/infer-state-machine', {
                        samples: [
                          { input: 50, output: 50, valid: true },
                          { input: 150, output: 120, valid: true },
                        ],
                      })
                    }
                  >
                    Infer boundary probes
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || !connected}
                    onClick={() => runApi('/api/analytics/model-scorecard', undefined, 'GET')}
                  >
                    Model scorecard
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5 rounded-md border border-border p-2.5">
                <p className="font-medium">{uiText('Proof-Gated Tactile Remote Compiler')}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={proofState}
                    onChange={(e) =>
                      setProofState(e.target.value as 'passed' | 'failed' | 'stale' | 'missing')
                    }
                    className="rounded border border-border bg-background px-2 py-1"
                  >
                    <option value="passed">passed</option>
                    <option value="failed">failed</option>
                    <option value="stale">stale</option>
                    <option value="missing">missing</option>
                  </select>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={exactRevisionMatch}
                      onChange={(e) => setExactRevisionMatch(e.target.checked)}
                    />
                    Exact revision match
                  </label>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy || !connected}
                    onClick={() =>
                      runApi('/api/labs/tactile-remote', {
                        revision: 'abc1234',
                        proofState,
                        exactRevisionMatch,
                        canRollback: true,
                      })
                    }
                  >
                    Compile tactile controls
                  </Button>
                </div>
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          {output && (
            <pre className="max-h-56 overflow-auto rounded-md border border-border bg-muted/40 p-2.5 font-mono text-[11px]">
              {output}
            </pre>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
