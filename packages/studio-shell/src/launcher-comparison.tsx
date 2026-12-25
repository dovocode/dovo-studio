import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRaceComparison } from '@dovo/studio-core/race-comparison'
import { useEffect, useRef, useState } from 'react'
import { Button, ChoicePicker, Checkbox } from '@dovo/studio-ui'
import {
  createRuntimeClient,
  checkpointListSchema,
  checkpointAppFrameSchema,
  checkpointAppStopSchema,
  modelRaceResultSchema,
  randomUUID,
  resolveScopedAgents,
  resolveRuntimeTarget,
  snapshotSchema,
  type ModelRaceStart,
  type RuntimeProfile,
  type RuntimeRegistry,
  type RuntimeSnapshot,
  type TaskLauncherBridge,
  type CheckpointAppFrame,
  type CheckpointAppInput,
  type ReviewCheckpoint,
} from '@dovo/protocol'

type Pair = { id: string; label: string }[]
type Connection = { profile: RuntimeProfile; bridge: TaskLauncherBridge }
async function clientFor({ profile, bridge }: Connection) {
  const current = resolveRuntimeTarget((await bridge.current()).profiles, profile)
  if (!current) throw new Error('Computer changed. Reopen the launcher.')
  return createRuntimeClient(current.connection)
}

const appPath = '/api/tasks/checkpoint-app'
function Candidate({
  connection,
  selection,
  auditSupported,
}: {
  connection: Connection
  selection: ReviewCheckpoint
  auditSupported: boolean
}) {
  const uiText = useInterfaceText()

  const { taskId, turnId, revision, label } = selection
  const [frame, set] = useState<CheckpointAppFrame>()
  const [error, fail] = useState('')
  const [busy, lock] = useState(true)
  const pending = useRef(false)
  const [stopped, stop] = useState(false)
  const [audit, measure] = useState<CheckpointAppFrame['audit']>()
  async function send(action: 'start' | 'stop' | 'read' | CheckpointAppInput) {
    if (pending.current) return
    pending.current = true
    lock(true)
    fail('')
    const key = { taskId, turnId, revision }
    try {
      const client = await clientFor(connection)
      if (action === 'stop') {
        if (!frame) return
        await client.request(
          appPath,
          { ...key, action, sessionId: frame.sessionId },
          checkpointAppStopSchema,
        )
        stop(true)
        set(undefined)
        measure(undefined)
        return
      }
      const request =
        action === 'start'
          ? { ...key, action }
          : action === 'read'
            ? { ...key, action, sessionId: frame?.sessionId }
            : {
                ...key,
                action: 'interact',
                input: action,
                sessionId: frame?.sessionId,
                sequence: frame?.sequence,
              }
      const result = await client.request(appPath, request, checkpointAppFrameSchema, {
        timeoutMs: 60000,
      })
      if (result.audit) measure(result.audit)
      set(result)
      stop(false)
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Could not open this preview.')
    } finally {
      lock(false)
      pending.current = false
    }
  }
  useEffect(() => {
    void send('start')
  }, [])
  return (
    <article className="min-w-0 space-y-2 rounded-[var(--radius-card)] border border-border-hairline bg-[var(--surface-module-effective)] p-2.5 text-xs">
      <strong className="block truncate text-ink-primary">{label}</strong>
      <p className="font-mono text-ink-tertiary">{revision.slice(0, 10)}</p>
      {frame && (
        <>
          <button
            className="block w-full overflow-hidden rounded border"
            aria-label={'Interact with ' + label}
            disabled={busy}
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              if (!e.detail) return void send({ kind: 'key', key: 'Enter' })
              void send({
                kind: 'click',
                x: (e.clientX - box.left) / box.width,
                y: (e.clientY - box.top) / box.height,
              })
            }}
          >
            <img
              alt={frame.title}
              className="block w-full"
              src={'data:image/jpeg;base64,' + frame.image}
            />
          </button>
          <p className="truncate">{frame.title}</p>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" disabled={busy} variant="outline" onClick={() => void send('read')}>
              {uiText('Refresh')}
            </Button>
            {auditSupported && (
              <Button
                size="sm"
                disabled={busy}
                variant="outline"
                onClick={() => void send({ kind: 'audit' })}
              >
                Audit
              </Button>
            )}
            <Button size="sm" disabled={busy} variant="outline" onClick={() => void send('stop')}>
              {uiText('Stop')}
            </Button>
            <Button
              size="sm"
              disabled={busy}
              variant="ghost"
              onClick={() => void send({ kind: 'key', key: 'Tab' })}
            >
              {uiText('Tab')}
            </Button>
            {(['up', 'down'] as const).map((direction) => (
              <Button
                key={direction}
                size="sm"
                disabled={busy}
                variant="ghost"
                onClick={() => void send({ kind: 'scroll', direction })}
              >
                Scroll {direction}
              </Button>
            ))}
          </div>
          {audit?.map((a) => (
            <p key={a.width}>
              {a.width}px · {a.overflow}px overflow · {a.unnamedButtons} unnamed buttons
            </p>
          ))}
        </>
      )}
      {busy && <p role="status">{frame ? uiText('Updating…') : 'Opening isolated app…'}</p>}
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      {!busy && (!frame || error) && (
        <Button size="sm" variant="outline" onClick={() => void send('start')}>
          {stopped ? uiText('Reopen') : uiText('Reconnect')}
        </Button>
      )}
    </article>
  )
}

function PreviewPair({
  connection,
  pair,
  raceId,
}: {
  connection: Connection
  pair: Pair
  raceId: string
}) {
  const uiText = useInterfaceText()

  const [entries, update] = useState<ReviewCheckpoint[]>([])
  const [snapshot, set] = useState<RuntimeSnapshot>()
  const [error, fail] = useState('')
  const [reload, recheck] = useState(0)
  const comparison = useRaceComparison(connection.profile.connection, snapshot, raceId)
  const canPreview =
    snapshot?.checkpointReviewSupported &&
    snapshot.checkpointAppSupported &&
    snapshot.artifactsEnabled
  const mismatched = comparison.rows.some(
    (row) =>
      row.id !== 'base' && entries.some((e) => e.taskId === row.id && e.revision !== row.revision),
  )
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const deadline = Date.now() + 5 * 60000
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const client = await clientFor(connection)
        const current = await client.request(
          '/api/snapshot?scope=overview',
          undefined,
          snapshotSchema,
          { method: 'GET', signal },
        )
        if (signal.aborted) return
        const tasks = current.workspace.tasks.filter(
          (t) => t.raceId === raceId && !t.archived && !t.archivedAt,
        )
        if (tasks.length !== pair.length || !pair.every((p) => tasks.some((t) => t.id === p.id)))
          throw new Error('The comparison changed. Reopen it from the project.')
        set(current)
        if (tasks.every((t) => t.status !== 'running' && t.status !== 'draft')) {
          if (
            current.checkpointReviewSupported &&
            current.checkpointAppSupported &&
            current.artifactsEnabled
          ) {
            const result = await client.request(
              '/api/tasks/checkpoint-review',
              { action: 'list', taskId: pair[0]!.id },
              checkpointListSchema,
              { signal },
            )
            if (!signal.aborted)
              update(
                pair.flatMap((t) => result.entries.filter((e) => e.taskId === t.id).slice(0, 1)),
              )
          }
          return
        }
        if (Date.now() > deadline)
          fail('Still waiting. Check both threads in Agent center and try again.')
        else timer = setTimeout(() => void poll(), 4000)
      } catch (e) {
        if (!signal.aborted) fail(String(e))
      }
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [pair, raceId, reload])
  return (
    <>
      <p className="text-xs text-ink-secondary">
        Agents continue when you leave.{' '}
        {canPreview
          ? 'Click an app to interact. Stop releases its preview. Open previews expire after ten minutes.'
          : 'Open the threads in Agent center for details.'}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {pair.map((task) => {
          const selection = entries.find((e) => e.taskId === task.id)
          const thread = snapshot?.workspace.tasks.find((t) => t.id === task.id)
          return selection ? (
            <Candidate
              key={selection.revision + task.id}
              connection={connection}
              selection={selection}
              auditSupported={snapshot?.checkpointAuditSupported === true}
            />
          ) : (
            <p key={task.id}>
              {task.label} · {thread?.status ?? uiText('Connecting…')}
            </p>
          )
        })}
      </div>
      {comparison.available && (
        <div className="space-y-2 border-t pt-2 text-xs">
          <Button
            size="sm"
            variant="outline"
            aria-expanded={comparison.expanded}
            onClick={comparison.toggle}
          >
            {comparison.title}
          </Button>
          {comparison.expanded && (
            <>
              <p>{comparison.description}</p>
              <Button size="sm" disabled={comparison.busy} onClick={() => void comparison.run()}>
                {comparison.action}
              </Button>
              {comparison.error && <p role="alert">{comparison.error}</p>}
              {mismatched ? (
                <p role="alert">
                  The tested revisions differ from the previews. Reopen this comparison.
                </p>
              ) : (
                <>
                  {comparison.rows.map((row) => (
                    <p key={row.id}>
                      {row.label} · {row.revision.slice(0, 10)} · {row.result}
                    </p>
                  ))}
                  {comparison.recommendation && (
                    <p role="status" className="font-medium">
                      {comparison.recommendation}
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}
      {error && (
        <div role="alert">
          {error}{' '}
          <Button
            size="sm"
            onClick={() => {
              fail('')
              recheck((n) => n + 1)
            }}
          >
            {uiText('Check again')}
          </Button>
        </div>
      )}
    </>
  )
}

function Setup({
  connection,
  prompt,
  edit,
}: {
  connection: Connection
  prompt: string
  edit: (text: string) => void
}) {
  const uiText = useInterfaceText()

  const [snapshot, set] = useState<RuntimeSnapshot>()
  const [project, select] = useState('')
  const [agents, pick] = useState<string[]>([])
  const [race, review] = useState<{ raceId: string; tasks: Pair }>()
  const [error, fail] = useState('')
  const [busy, lock] = useState(false)
  const [automatic, setAutomatic] = useState(false)
  const [confirmed, confirm] = useState(false)
  const attempt = useRef<{ input: ModelRaceStart; key: string } | undefined>(undefined)
  const pending = useRef(false)
  const [refresh, reload] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void clientFor(connection)
      .then((client) =>
        client.request('/api/snapshot?scope=overview', undefined, snapshotSchema, {
          method: 'GET',
          signal,
        }),
      )
      .then((value) => {
        if (!signal.aborted) set(value)
      })
      .catch((e) => {
        if (!signal.aborted) fail(String(e))
      })
    return () => controller.abort()
  }, [connection.profile, refresh])
  const repositories =
    snapshot?.workspace.repositories.filter((r) => !r.kind && !r.archived && !r.gitIdentityError) ??
    []
  const repo = repositories.find((r) => r.id === project) ?? repositories[0]
  const available =
    snapshot && repo ? resolveScopedAgents(snapshot.defaults, repo, snapshot.workspace.agents) : []
  const chosen = [0, 1].map(
    (i) => available.find((a) => a.id === agents[i]) ?? available[i] ?? available[0],
  )
  const canPreview =
    snapshot?.checkpointReviewSupported &&
    snapshot.checkpointAppSupported &&
    snapshot.artifactsEnabled
  const ready = snapshot?.modelRaceSupported
  const races = new Map<string, Pair>()
  for (const t of snapshot?.workspace.tasks ?? []) {
    if (!t.raceId || t.archived || t.archivedAt || t.replica || t.repositoryId !== repo?.id)
      continue
    const entries = races.get(t.raceId) ?? []
    entries.push({ id: t.id, label: t.raceLabel || t.title })
    races.set(t.raceId, entries)
  }
  async function start() {
    if (
      !confirmed ||
      !ready ||
      !repo ||
      !prompt.trim() ||
      prompt.length > 31000 ||
      !available.length ||
      pending.current
    )
      return
    pending.current = true
    lock(true)
    fail('')
    try {
      const client = await clientFor(connection)
      const content = {
        repositoryId: repo.id,
        ...(automatic && snapshot.modelRaceAutoComparisonSupported
          ? { compareWhenReady: true as const }
          : {}),
        prompt:
          prompt.trim() +
          '\n\nImplement one solution in this worktree. Verify your work. Do not publish, merge, or deploy.' +
          (canPreview
            ? ' Use an existing offline preview if available. If this is a UI change without one, provide index.html, dist/index.html or a dependency-free dovo-preview.mjs server on 127.0.0.1:3000. Do not change tests to make them pass.'
            : ''),
        competitors: chosen.map((agent, i) => ({
          agentId: agent!.id,
          label: ((i ? 'B' : 'A') + ' · ' + agent!.name).slice(0, 80),
        })),
      }
      const key = JSON.stringify(content)
      if (attempt.current?.key !== key)
        attempt.current = { key, input: { ...content, requestId: randomUUID() } }
      const result = await client.request(
        '/api/tasks/race',
        attempt.current.input,
        modelRaceResultSchema,
        { timeoutMs: 90000 },
      )
      review(result)
      attempt.current = undefined
      confirm(false)
    } catch (e) {
      fail(
        String(e) +
          ' Check Agent center before changing the request. An unchanged retry uses the same ID.',
      )
    } finally {
      lock(false)
      pending.current = false
    }
  }
  if (race)
    return (
      <div className="space-y-3">
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            review(undefined)
            reload((n) => n + 1)
          }}
        >
          Back to comparisons
        </Button>
        <PreviewPair connection={connection} pair={race.tasks} raceId={race.raceId} />
      </div>
    )
  return (
    <div className="space-y-3">
      {error && (
        <p className="text-destructive" role="alert">
          {error}
        </p>
      )}
      {!snapshot && !error && <p>{uiText('Loading computer…')}</p>}
      {snapshot && !ready && (
        <p>Update this computer to run two agents. You can still delegate a single task.</p>
      )}
      {ready && !canPreview && (
        <p className="text-xs text-ink-secondary">
          Side-by-side app previews require a Linux runtime with Docker, checkpoint apps and
          Artifacts enabled. You can still compare agent work.
        </p>
      )}
      {ready &&
        (!repo ? (
          <p>Add a Git project to compare implementations.</p>
        ) : (
          <>
            <ChoicePicker
              aria-label="Comparison project"
              value={repo.id}
              disabled={busy}
              onValueChange={(v) => {
                select(v)
                pick([])
                confirm(false)
              }}
            >
              {repositories.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </ChoicePicker>
            {available.length ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {chosen.map((agent, index) => (
                    <ChoicePicker
                      key={index}
                      aria-label={'Agent ' + (index + 1)}
                      value={agent!.id}
                      disabled={busy}
                      onValueChange={(v) => {
                        pick(chosen.map((a, i) => (i === index ? v : a!.id)))
                        confirm(false)
                      }}
                    >
                      {available.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} · {a.model || a.provider} · {a.permission}
                        </option>
                      ))}
                    </ChoicePicker>
                  ))}
                </div>
                <textarea
                  autoFocus
                  maxLength={31000}
                  className="w-full rounded-[var(--radius-control)] border border-border-default bg-surface-inset p-3 text-xs text-ink-primary placeholder:text-ink-tertiary focus-visible:border-border-focus focus-visible:outline-none"
                  rows={4}
                  disabled={busy}
                  aria-label="Shared objective"
                  placeholder="Build two alternatives for…"
                  value={prompt}
                  onChange={(e) => {
                    edit(e.target.value)
                    confirm(false)
                  }}
                />
                {snapshot.modelRaceAutoComparisonSupported && (
                  <label className="flex items-start gap-2 text-xs">
                    <Checkbox
                      checked={automatic}
                      disabled={busy}
                      onCheckedChange={(v) => {
                        setAutomatic(v === true)
                        confirm(false)
                      }}
                    />
                    Run offline Node tests automatically when both agents finish. The computer waits
                    up to 15 minutes, even if you close the launcher. Requires dependency-free
                    tests.
                  </label>
                )}
                <label className="flex items-start gap-2 text-xs">
                  <Checkbox
                    checked={confirmed}
                    disabled={busy}
                    onCheckedChange={(v) => confirm(v === true)}
                  />
                  Run both saved agents with their configured permissions in separate Git worktrees.
                  Ask both to verify their changes without publishing.{' '}
                  {canPreview && 'Open both saved checkpoints in offline Docker previews.'} Both
                  agents may incur charges.
                </label>
                {prompt.length > 31000 && (
                  <p role="alert">Shorten the objective to 31,000 characters.</p>
                )}
                <Button
                  disabled={busy || !confirmed || !prompt.trim() || prompt.length > 31000}
                  onClick={() => void start()}
                >
                  {busy ? 'Starting…' : 'Start both agents'}
                </Button>
              </>
            ) : (
              <p>Configure a saved agent for this project first.</p>
            )}
            {[...races]
              .filter(([, tasks]) => tasks.length === 2)
              .slice(-5)
              .reverse()
              .map(([id, tasks]) => (
                <Button
                  key={id}
                  disabled={busy}
                  className="w-full justify-start truncate"
                  variant="outline"
                  onClick={() => review({ raceId: id, tasks })}
                >
                  {uiText('Reopen')} {tasks.map((t) => t.label).join(' vs ')} · {id.slice(0, 7)}
                </Button>
              ))}
          </>
        ))}
    </div>
  )
}

export function LauncherComparison({
  registry,
  bridge,
  initial,
  initialId,
  back,
}: {
  initialId?: string
  registry: RuntimeRegistry
  bridge: TaskLauncherBridge
  initial: string
  back: () => void
}) {
  const uiText = useInterfaceText()

  const [prompt, edit] = useState(initial)
  const [id, choose] = useState(initialId ?? registry.activeId ?? registry.profiles[0]?.id)
  const profile = registry.profiles.find((p) => p.id === id)
  return (
    <section
      className="h-full space-y-3 overflow-y-auto p-4 text-sm"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) back()
      }}
    >
      <div className="flex items-center gap-3">
        <Button size="sm" variant="outline" onClick={back}>
          {uiText('Back')}
        </Button>
        <h2 className="font-semibold">Compare two agents</h2>
      </div>
      {profile ? (
        <>
          <ChoicePicker aria-label="Comparison computer" value={profile.id} onValueChange={choose}>
            {registry.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </ChoicePicker>
          <Setup key={id} prompt={prompt} edit={edit} connection={{ bridge, profile }} />
        </>
      ) : (
        <p>Pair a computer first.</p>
      )}
    </section>
  )
}
