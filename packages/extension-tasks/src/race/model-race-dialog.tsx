import { useState } from 'react'
import {
  defaultTaskHarness,
  modelRaceResultSchema,
  responses,
  summarizeModelRace,
} from '@dovo/protocol'

type RaceProvider = Parameters<typeof defaultTaskHarness>[0]
import { useWorkspaceSelector } from '@dovo/studio-core'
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
} from '@dovo/studio-ui'

const QUICK_PROVIDERS: readonly { provider: RaceProvider; label: string }[] = [
  { provider: 'codex', label: 'Codex' },
  { provider: 'claude', label: 'Claude' },
  { provider: 'opencode', label: 'OpenCode' },
  { provider: 'cursor', label: 'Cursor' },
]

export function ModelRaceDialog({
  open,
  onOpenChange,
  onSelectTask,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelectTask: (taskId: string) => void
}) {
  const uiText = useInterfaceText()
  const request = useWorkspaceSelector((state) => state.request)
  const connected = useWorkspaceSelector((state) => state.connected)
  const supported = useWorkspaceSelector((state) => state.snapshot?.modelRaceSupported === true)
  const repositories = useWorkspaceSelector(
    (state) => state.snapshot?.workspace.repositories.filter((repo) => !repo.archived) ?? [],
  )
  const allTasks = useWorkspaceSelector((state) => state.snapshot?.workspace.tasks ?? [])

  const [repositoryId, setRepositoryId] = useState('')
  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')
  const [selectedProviders, setSelectedProviders] = useState<RaceProvider[]>(['codex', 'claude'])
  const [raceTaskIds, setRaceTaskIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const effectiveRepoId = repositoryId || repositories[0]?.id || ''
  const toggleProvider = (provider: RaceProvider) => {
    setSelectedProviders((current) =>
      current.includes(provider)
        ? current.length > 2
          ? current.filter((item) => item !== provider)
          : current
        : current.length < 4
          ? [...current, provider]
          : current,
    )
  }

  const startRace = async () => {
    if (!effectiveRepoId || !prompt.trim() || selectedProviders.length < 2) return
    setBusy(true)
    setError('')
    try {
      const result = await request(
        '/api/tasks/race',
        {
          requestId: crypto.randomUUID(),
          repositoryId: effectiveRepoId,
          ...(title.trim() ? { title: title.trim() } : {}),
          prompt: prompt.trim(),
          competitors: selectedProviders.map((provider) => ({
            label: QUICK_PROVIDERS.find((p) => p.provider === provider)?.label ?? provider,
            harness: defaultTaskHarness(provider),
          })),
        },
        modelRaceResultSchema,
      )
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
      await request(
        '/api/tasks/race/pick',
        {
          winnerId,
          loserIds: raceTaskIds.filter((id) => id !== winnerId),
        },
        responses.ok,
      )
      onSelectTask(winnerId)
      onOpenChange(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const liveCompetitors = summarizeModelRace(
    allTasks.filter((task) => raceTaskIds.includes(task.id)),
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg gap-3 p-4">
        <DialogHeader>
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
          <div className="space-y-2">
            {liveCompetitors.map((row) => (
              <div
                key={row.id}
                className="flex items-center justify-between gap-2 rounded-lg border p-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{row.title}</div>
                  <div className="text-muted-foreground">
                    {row.status} · {row.filesChanged} files (+{row.insertions}/−{row.deletions})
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
                  <Button size="sm" disabled={busy} onClick={() => void pickWinner(row.id)}>
                    {uiText('Pick winner')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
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
            <div className="space-y-1">
              <label className="text-xs font-medium">{uiText('Models (select 2–4)')}</label>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_PROVIDERS.map(({ provider, label }) => {
                  const active = selectedProviders.includes(provider)
                  return (
                    <Button
                      key={provider}
                      type="button"
                      size="sm"
                      variant={active ? 'default' : 'outline'}
                      onClick={() => toggleProvider(provider)}
                    >
                      {label}
                    </Button>
                  )
                })}
              </div>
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
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                {uiText('Cancel')}
              </Button>
              <Button
                size="sm"
                disabled={!connected || busy || !effectiveRepoId || !prompt.trim()}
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
