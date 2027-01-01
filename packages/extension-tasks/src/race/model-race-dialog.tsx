import { usePickWinner } from './use-pick-winner'
import { CheckpointComparison } from './checkpoint-comparison'
import { RaceEvidence, raceLineChanges } from './race-evidence'
import { useEffect, useMemo, useState } from 'react'
import {
  defaultTaskHarness,
  modelRaceResultSchema,
  providerDisplayName,
  resolveScopedAgents,
  summarizeModelRace,
  type Agent,
  type TaskHarness,
  randomUUID,
} from '@dovo/protocol'
import { sameWorkspaceFields, useWorkspaceSelector } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  Toggle,
  useHarnessAvailability,
  useHarnessCatalog,
} from '@dovo/studio-ui'
import { Plus, Trash2 } from 'lucide-react'

type RaceProvider = Parameters<typeof defaultTaskHarness>[0]

const BUILTIN_RACE_PROVIDERS: readonly RaceProvider[] = [
  'codex',
  'claude',
  'opencode',
  'cursor',
  'copilot',
  'pi',
  'hermes',
  'vibe',
  'grok',
  'muse',
]

const DEFAULT_MODEL_VALUE = '__default__'
const DEFAULT_REASONING_VALUE = '__default__'

type RaceCompetitorOption =
  | { id: string; label: string; kind: 'harness'; provider: RaceProvider; available: boolean }
  | { id: string; label: string; kind: 'agent'; agent: Agent; available: boolean }

type RaceSlot = {
  slotId: string
  optionId: string
  model: string
  reasoning: string
}

function RaceSlotRow({
  slot,
  index,
  canRemove,
  options,
  active,
  onChange,
  onRemove,
}: {
  slot: RaceSlot
  index: number
  canRemove: boolean
  options: readonly RaceCompetitorOption[]
  active: boolean
  onChange: (patch: Partial<RaceSlot>) => void
  onRemove: () => void
}) {
  const uiText = useInterfaceText()
  const chosen = options.find((opt) => opt.id === slot.optionId) ?? options[0]
  const previewHarness = useMemo<TaskHarness>(() => {
    if (!chosen) return defaultTaskHarness('codex')
    return chosen.kind === 'agent' ? chosen.agent : defaultTaskHarness(chosen.provider)
  }, [chosen])
  const { catalog } = useHarnessCatalog(previewHarness, active && !!chosen)
  const visibleModels = useMemo(
    () => (catalog?.models ?? []).filter((item) => !item.hidden),
    [catalog],
  )
  const selectedModelEntry = useMemo(
    () =>
      visibleModels.find(
        (item) =>
          item.id === (slot.model === DEFAULT_MODEL_VALUE ? previewHarness.model : slot.model),
      ),
    [visibleModels, slot.model, previewHarness.model],
  )
  const reasoningOptions = useMemo(
    () => selectedModelEntry?.reasoning ?? catalog?.reasoning ?? [],
    [selectedModelEntry, catalog],
  )

  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/70 bg-muted/20 p-2">
      <span className="w-5 shrink-0 text-center font-mono text-micro text-muted-foreground">
        #{index + 1}
      </span>
      <Select
        value={slot.optionId}
        onValueChange={(nextOptionId) =>
          onChange({
            optionId: nextOptionId,
            model: DEFAULT_MODEL_VALUE,
            reasoning: DEFAULT_REASONING_VALUE,
          })
        }
      >
        <SelectTrigger
          aria-label={`${uiText('Competitor')} ${index + 1}`}
          className="h-7 min-w-32 flex-1 text-xs"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((opt) => (
            <SelectItem key={opt.id} value={opt.id}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {visibleModels.length > 0 && (
        <Select value={slot.model} onValueChange={(model) => onChange({ model })}>
          <SelectTrigger
            aria-label={`${uiText('Model')} ${index + 1}`}
            className="h-7 min-w-36 flex-1 text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={DEFAULT_MODEL_VALUE}>
              {uiText('Default')}
              {previewHarness.model ? ` (${previewHarness.model})` : ''}
            </SelectItem>
            {visibleModels.map((model) => (
              <SelectItem key={model.id} value={model.id}>
                {model.name || model.id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {reasoningOptions.length > 0 && (
        <Select value={slot.reasoning} onValueChange={(reasoning) => onChange({ reasoning })}>
          <SelectTrigger
            aria-label={`${uiText('Reasoning')} ${index + 1}`}
            className="h-7 w-28 text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={DEFAULT_REASONING_VALUE}>{uiText('Default')}</SelectItem>
            {reasoningOptions.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.name || item.id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {canRemove && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={`${uiText('Remove competitor')} ${index + 1}`}
          className="h-7 w-7 shrink-0 p-0 text-muted-foreground hover:text-destructive"
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" className="size-3.5" />
        </Button>
      )}
    </div>
  )
}

let nextRaceSlotSeq = 0
function createRaceSlot(optionId: string): RaceSlot {
  return {
    slotId: `slot-${++nextRaceSlotSeq}`,
    optionId,
    model: DEFAULT_MODEL_VALUE,
    reasoning: DEFAULT_REASONING_VALUE,
  }
}

export function ModelRaceDialog({
  open,
  onOpenChange,
  onSelectTask,
  initialPrompt = '',
  initialRepositoryId = '',
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelectTask: (taskId: string) => void
  initialPrompt?: string
  initialRepositoryId?: string
}) {
  const uiText = useInterfaceText()
  const {
    request,
    connected,
    supported,
    cleanupSupported,
    rawRepositories,
    allTasks,
    workspaceAgents,
    defaults,
  } = useWorkspaceSelector(
    (state) => ({
      request: state.request,
      connected: state.connected,
      supported: state.snapshot?.modelRaceSupported === true,
      cleanupSupported: state.snapshot?.modelRaceWorktreeCleanupSupported === true,
      rawRepositories: state.snapshot?.workspace.repositories,
      allTasks: state.snapshot?.workspace.tasks ?? [],
      workspaceAgents: state.workspace.agents,
      defaults: state.snapshot?.defaults,
    }),
    sameWorkspaceFields,
  )
  const repositories = useMemo(
    () => (rawRepositories ?? []).filter((repo) => !repo.archived && !repo.kind),
    [rawRepositories],
  )

  const [repositoryId, setRepositoryId] = useState(initialRepositoryId)
  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState(initialPrompt)
  const [slots, setSlots] = useState<RaceSlot[]>([])
  const [raceTaskIds, setRaceTaskIds] = useState<string[]>([])
  const [removeWorktrees, setRemoveWorktrees] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    if (initialPrompt && !prompt) setPrompt(initialPrompt)
    if (initialRepositoryId && !repositoryId) setRepositoryId(initialRepositoryId)
  }, [open, initialPrompt, initialRepositoryId])

  const effectiveRepoId =
    (repositoryId && repositories.some((repo) => repo.id === repositoryId) ? repositoryId : '') ||
    repositories[0]?.id ||
    ''
  const selectedRepo = repositories.find((repo) => repo.id === effectiveRepoId)
  const scopedAgents = useMemo(
    () => resolveScopedAgents(defaults, selectedRepo, workspaceAgents),
    [defaults, selectedRepo, workspaceAgents],
  )
  const availability = useHarnessAvailability(effectiveRepoId, open, scopedAgents, false, false)

  const competitorOptions = useMemo<RaceCompetitorOption[]>(() => {
    const hasProbeData = availability.loaded
    const options: RaceCompetitorOption[] = []
    for (const provider of BUILTIN_RACE_PROVIDERS) {
      const id = `harness:${provider}`
      const available = !hasProbeData || availability.available.has(id)
      options.push({
        id,
        label: providerDisplayName(provider),
        kind: 'harness',
        provider,
        available,
      })
    }
    for (const agent of scopedAgents) {
      const id = `agent:${agent.id}`
      const available = !hasProbeData || availability.available.has(id)
      options.push({
        id,
        label: agent.name,
        kind: 'agent',
        agent,
        available,
      })
    }
    return options.filter((option) => option.available)
  }, [availability.loaded, availability.available, scopedAgents])
  const noCompetitors = availability.loaded && !competitorOptions.length

  useEffect(() => {
    if (!open) return
    setSlots((current) => {
      const validIds = new Set(competitorOptions.map((item) => item.id))
      const kept = current.filter((slot) => validIds.has(slot.optionId))
      const seeded = [...kept]
      for (const option of competitorOptions) {
        if (seeded.length >= 2) break
        if (!seeded.some((item) => item.optionId === option.id)) {
          seeded.push(createRaceSlot(option.id))
        }
      }
      while (seeded.length < 2 && competitorOptions[0]) {
        seeded.push(createRaceSlot(competitorOptions[0].id))
      }
      const unchanged = kept.length === current.length && seeded.length === kept.length
      return unchanged ? current : seeded
    })
  }, [open, competitorOptions])

  const addSlot = (optionId?: string) => {
    if (slots.length >= 4 || !competitorOptions.length) return
    const nextOption =
      optionId ??
      competitorOptions.find((opt) => !slots.some((slot) => slot.optionId === opt.id))?.id ??
      competitorOptions[0]!.id
    setSlots((current) => [...current, createRaceSlot(nextOption)])
  }

  const startRace = async () => {
    const resolved = slots
      .map((slot) => {
        const option = competitorOptions.find((item) => item.id === slot.optionId)
        return option ? { slot, option } : null
      })
      .filter((entry): entry is { slot: RaceSlot; option: RaceCompetitorOption } => !!entry)
    if (!effectiveRepoId || !prompt.trim() || resolved.length < 2) return
    setBusy(true)
    setError('')
    try {
      const result = await request(
        '/api/tasks/race',
        {
          requestId: randomUUID(),
          repositoryId: effectiveRepoId,
          ...(title.trim() ? { title: title.trim() } : {}),
          prompt: prompt.trim(),
          competitors: resolved.map(({ slot, option }) => {
            const customModel = slot.model !== DEFAULT_MODEL_VALUE ? slot.model : undefined
            const customReasoning =
              slot.reasoning !== DEFAULT_REASONING_VALUE ? slot.reasoning : undefined
            const baseHarness =
              option.kind === 'agent' ? option.agent : defaultTaskHarness(option.provider)
            const labelParts = [
              option.label,
              customModel && customModel !== baseHarness.model ? customModel : undefined,
              customReasoning ? customReasoning : undefined,
            ].filter(Boolean)
            const label = labelParts.join(' · ')
            if (option.kind === 'agent' && !customModel && !customReasoning) {
              return { label, agentId: option.agent.id }
            }
            return {
              label,
              ...(option.kind === 'agent' ? { agentId: option.agent.id } : {}),
              harness: {
                ...baseHarness,
                ...(customModel ? { model: customModel } : {}),
                ...(customReasoning ? { reasoning: customReasoning } : {}),
              },
            }
          }),
        },
        modelRaceResultSchema,
      )
      setRemoveWorktrees(false)
      setRaceTaskIds(result.tasks.map((task) => task.id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const pickWinner = async (winnerId: string) => {
    setBusy(true)
    setError('')
    try {
      if (!(await choose(winnerId))) return
      onSelectTask(winnerId)
      onOpenChange(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const liveCompetitors = summarizeModelRace(
    allTasks.filter((task) => raceTaskIds.includes(task.id) && !task.archived && !task.archivedAt),
  )
  const choose = usePickWinner(
    request,
    liveCompetitors,
    cleanupSupported ? removeWorktrees : undefined,
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] max-w-xl flex-col gap-3 overflow-hidden p-4">
        <DialogHeader className="shrink-0">
          <DialogTitle className="text-sm">{uiText('Race multiple models')}</DialogTitle>
          <DialogDescription className="text-xs">
            {uiText(
              'Run the same prompt in parallel isolated git worktrees, compare diffs, and pick the winner.',
            )}
          </DialogDescription>
        </DialogHeader>
        {!supported ? (
          <p className="text-xs text-muted-foreground">
            {uiText('Update this computer’s runtime to start parallel model races.')}
          </p>
        ) : raceTaskIds.length > 0 ? (
          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1">
            {liveCompetitors.map((row) => (
              <div
                key={row.id}
                className="flex items-center justify-between gap-2 rounded-lg border p-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{row.title}</div>
                  <div className="text-muted-foreground">
                    {row.status} · {row.filesChanged} {row.filesChanged === 1 ? 'file' : 'files'}
                    {raceLineChanges(row)}
                    <RaceEvidence row={row} />
                  </div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      onSelectTask(row.id)
                      onOpenChange(false)
                    }}
                  >
                    {uiText('Inspect')}
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy || !connected || liveCompetitors.length < 2}
                    onClick={() => void pickWinner(row.id)}
                  >
                    {uiText('Keep and archive others…')}
                  </Button>
                </div>
              </div>
            ))}
            <CheckpointComparison raceId={allTasks.find((t) => t.id === raceTaskIds[0])?.raceId} />
            {cleanupSupported && (
              <label className="flex items-center gap-2 pt-1 text-xs text-muted-foreground">
                <Toggle
                  label={uiText('Delete losing worktrees and uncommitted edits')}
                  checked={removeWorktrees}
                  onChange={setRemoveWorktrees}
                />
                <span>{uiText('Delete losing worktrees and uncommitted edits')}</span>
              </label>
            )}
            <p className="text-micro text-muted-foreground">
              {uiText(
                'Tip: Click Inspect to view any thread. The Model Race comparison bar stays pinned above the conversation.',
              )}
            </p>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
              <div className="space-y-1">
                <label className="text-xs font-medium">{uiText('Project')}</label>
                <Select
                  value={effectiveRepoId}
                  onValueChange={(value) => {
                    if (value) setRepositoryId(value)
                  }}
                >
                  <SelectTrigger aria-label={uiText('Project')} className="w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {repositories.map((repo) => (
                      <SelectItem key={repo.id} value={repo.id}>
                        {repo.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium">
                    {uiText('Competitors (pick 2 to 4 models, or race the same harness)')}
                  </label>
                  {availability.loading && (
                    <span className="text-micro text-muted-foreground">
                      {uiText('Checking installed…')}
                    </span>
                  )}
                </div>
                {noCompetitors && (
                  <div
                    role="status"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 p-2 text-xs text-muted-foreground"
                  >
                    <span>
                      {uiText(
                        'No coding agent is available on this computer. Install or sign in to one in Settings → Agents, then re-check.',
                      )}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      onClick={() => availability.refresh()}
                    >
                      {uiText('Re-check')}
                    </Button>
                  </div>
                )}
                <div className="space-y-1.5">
                  {slots.map((slot, index) => (
                    <RaceSlotRow
                      key={slot.slotId}
                      slot={slot}
                      index={index}
                      canRemove={slots.length > 2}
                      options={competitorOptions}
                      active={open}
                      onChange={(patch) =>
                        setSlots((current) =>
                          current.map((item) =>
                            item.slotId === slot.slotId ? { ...item, ...patch } : item,
                          ),
                        )
                      }
                      onRemove={() =>
                        setSlots((current) => current.filter((item) => item.slotId !== slot.slotId))
                      }
                    />
                  ))}
                </div>
                {slots.length < 4 && !noCompetitors && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => addSlot()}
                  >
                    <Plus aria-hidden="true" className="size-3.5" />
                    {uiText('Add competitor')}
                  </Button>
                )}
              </div>
              <Input
                aria-label={uiText('Race title')}
                placeholder={uiText('Optional title')}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
              <Textarea
                aria-label={uiText('Race prompt')}
                placeholder={uiText('Describe the task to run in parallel worktrees…')}
                rows={4}
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
              />
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </div>
            <div className="mt-3 flex shrink-0 justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                {uiText('Cancel')}
              </Button>
              <Button
                size="sm"
                disabled={
                  !connected || busy || !effectiveRepoId || !prompt.trim() || slots.length < 2
                }
                onClick={() => void startRace()}
              >
                {busy ? uiText('Starting…') : uiText('Start parallel race')}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
