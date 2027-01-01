import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { Schema } from 'effect'
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'

type AgentOption = { id: string; name: string; provider: string }

/**
 * Compact, reversible inline toolbar for Leapfrog capabilities on an open thread:
 * - Mid-thread Harness Switch + 1-click Revert
 * - Distill Thread -> Skill / Automation / Local Eval
 * - Point-and-Fix Visual Bridge (stages annotated fix prompt into draft)
 * - Auto-Merge Train + Rollback for linked subthreads
 */
export function LeapfrogControls({
  taskId,
  currentAgentId,
  agents,
  subthreadCount,
  collisionCount,
  connected,
  request,
}: {
  taskId: string
  currentAgentId: string
  agents: readonly AgentOption[]
  subthreadCount: number
  collisionCount: number
  connected: boolean
  request: (path: string, body: unknown, schema: typeof Schema.Unknown) => Promise<unknown>
}) {
  const uiText = useInterfaceText()

  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [lastSwitchId, setLastSwitchId] = useState<string | null>(null)
  const [lastTrainId, setLastTrainId] = useState<string | null>(null)
  const [showVisualFix, setShowVisualFix] = useState(false)
  const [visualNote, setVisualNote] = useState('')
  const [visualSelector, setVisualSelector] = useState('')
  const [distillPreview, setDistillPreview] = useState<string | null>(null)

  const alternateAgents = agents.filter((a) => a.id !== currentAgentId)

  const switchHarness = async (targetAgentId: string) => {
    if (!connected || !targetAgentId) return
    setBusy(true)
    setNotice('')
    try {
      const res = (await request(
        '/api/leapfrog/harness/switch',
        { taskId, targetAgentId, reason: 'Mid-thread switch from toolbar' },
        Schema.Unknown,
      )) as { record?: { id: string; toAgentId: string } }
      if (res.record?.id) setLastSwitchId(res.record.id)
      setNotice(
        `Switched harness to ${agents.find((a) => a.id === targetAgentId)?.name ?? targetAgentId}.`,
      )
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const revertHarness = async () => {
    if (!connected || !lastSwitchId) return
    setBusy(true)
    try {
      await request('/api/leapfrog/harness/revert', { switchId: lastSwitchId }, Schema.Unknown)
      setLastSwitchId(null)
      setNotice('Reverted to previous harness & session.')
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const distill = async (target: 'skill' | 'automation' | 'eval') => {
    if (!connected) return
    setBusy(true)
    setNotice('')
    try {
      const res = (await request('/api/leapfrog/distill', { taskId, target }, Schema.Unknown)) as {
        markdown?: string
        blueprint?: unknown
        evalCase?: { name: string; id: string }
      }
      if (target === 'skill' && res.markdown) {
        setDistillPreview(res.markdown)
        setNotice('Distilled reusable SKILL.md preview below.')
      } else if (target === 'automation' && res.blueprint) {
        setDistillPreview(JSON.stringify(res.blueprint, null, 2))
        setNotice('Distilled automation blueprint below.')
      } else if (target === 'eval' && res.evalCase) {
        setDistillPreview(null)
        setNotice(`Saved local regression eval "${res.evalCase.name}".`)
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const runMergeTrain = async () => {
    if (!connected) return
    setBusy(true)
    setNotice('')
    try {
      const res = (await request(
        '/api/leapfrog/merge-train/run',
        { parentTaskId: taskId },
        Schema.Unknown,
      )) as { id?: string; status?: string; steps?: unknown[] }
      if (res.id) setLastTrainId(res.id)
      setNotice(`Merge train ${res.status ?? 'done'} (${res.steps?.length ?? 0} subthreads).`)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const rollbackMergeTrain = async () => {
    if (!connected || !lastTrainId) return
    setBusy(true)
    try {
      const res = (await request(
        '/api/leapfrog/merge-train/rollback',
        { trainId: lastTrainId },
        Schema.Unknown,
      )) as { restoredFiles?: string[] }
      setLastTrainId(null)
      const restored = res.restoredFiles?.length ?? 0
      setNotice(
        `Rolled back merge train (${restored} ${restored === 1 ? 'file' : 'files'} restored).`,
      )
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-1.5 text-micro">
      <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
        {collisionCount > 0 && (
          <span className="rounded bg-status-warning/15 px-1.5 py-0.5 font-medium text-status-warning">
            {collisionCount} overlapping file(s) in other threads
          </span>
        )}
        {alternateAgents.length > 0 && (
          <Select
            value=""
            disabled={!connected || busy}
            onValueChange={(targetId) => {
              if (targetId) void switchHarness(targetId)
            }}
          >
            <SelectTrigger
              aria-label="Switch harness mid-thread"
              className="h-5 w-auto min-w-[120px] px-1.5 text-micro"
            >
              <SelectValue placeholder="Switch harness…" />
            </SelectTrigger>
            <SelectContent>
              {alternateAgents.map((agent) => (
                <SelectItem key={agent.id} value={agent.id}>
                  → {agent.name} ({agent.provider})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {lastSwitchId && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-5 px-1.5 text-micro"
            disabled={!connected || busy}
            onClick={revertHarness}
          >
            Revert harness
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-5 px-1.5 text-micro"
          disabled={!connected || busy}
          onClick={() => setShowVisualFix((v) => !v)}
        >
          Point & Fix
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-5 px-1.5 text-micro"
          disabled={!connected || busy}
          onClick={() => void distill('skill')}
        >
          Distill Skill
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-5 px-1.5 text-micro"
          disabled={!connected || busy}
          onClick={() => void distill('eval')}
        >
          Save Eval
        </Button>
        {subthreadCount > 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-5 px-1.5 text-micro"
            disabled={!connected || busy}
            onClick={runMergeTrain}
          >
            Land Merge Train ({subthreadCount})
          </Button>
        )}
        {lastTrainId && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-5 px-1.5 text-micro"
            disabled={!connected || busy}
            onClick={rollbackMergeTrain}
          >
            Rollback Train
          </Button>
        )}
      </div>

      {showVisualFix && (
        <div className="flex flex-wrap items-center gap-1.5 rounded border border-border/70 bg-muted/30 p-1.5">
          <Input
            type="text"
            value={visualNote}
            onChange={(e) => setVisualNote(e.target.value)}
            aria-label="What looks wrong"
            placeholder="What looks wrong? (e.g., button clipped on iPhone SE)"
            className="h-6 min-w-[200px] flex-1 px-2 py-0.5 text-micro"
          />
          <Input
            type="text"
            value={visualSelector}
            onChange={(e) => setVisualSelector(e.target.value)}
            aria-label="Element label or selector (optional)"
            placeholder="Optional label / selector"
            className="h-6 w-40 px-2 py-0.5 text-micro"
          />
          <Button
            type="button"
            size="sm"
            className="h-6 px-2 text-micro"
            disabled={!connected || busy || !visualNote.trim()}
            onClick={async () => {
              setBusy(true)
              try {
                await request(
                  '/api/leapfrog/visual-fix',
                  {
                    taskId,
                    source: 'browser',
                    note: visualNote.trim(),
                    ...(visualSelector.trim() ? { accessibilityLabel: visualSelector.trim() } : {}),
                  },
                  Schema.Unknown,
                )
                setVisualNote('')
                setVisualSelector('')
                setShowVisualFix(false)
                setNotice('Point-and-Fix prompt staged in composer draft.')
              } catch (err) {
                setNotice(err instanceof Error ? err.message : String(err))
              } finally {
                setBusy(false)
              }
            }}
          >
            Stage Fix Prompt
          </Button>
        </div>
      )}

      {notice && <p className="text-micro text-muted-foreground">{notice}</p>}

      {distillPreview && (
        <div className="space-y-1 rounded border border-border bg-muted/20 p-2">
          <div className="flex items-center justify-between">
            <span className="font-medium text-foreground">Distilled preview</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-5 px-1.5 text-micro"
              onClick={() => setDistillPreview(null)}
            >
              {uiText('Close')}
            </Button>
          </div>
          <pre className="overflow-x-auto whitespace-pre-wrap text-micro text-muted-foreground">
            {distillPreview}
          </pre>
        </div>
      )}
    </div>
  )
}
