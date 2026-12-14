import { useEffect, useState } from 'react'
import { ArrowLeft, RotateCw } from 'lucide-react'
import { Badge, Button } from '@dovo/studio-ui'
import {
  approvalActions,
  randomUUID,
  createRuntimeClient,
  resolveRuntimeTarget,
  responses,
  snapshotSchema,
  type LauncherEntry,
  type RuntimeProfile,
  type TaskLauncherBridge,
  type RuntimeSnapshot,
} from '@dovo/protocol'
export function LauncherAgent({
  entry,
  profile,
  bridge,
  back,
  delegate,
  ask,
}: {
  entry: LauncherEntry
  profile: RuntimeProfile
  bridge: TaskLauncherBridge
  back: () => void
  delegate: (text: string) => void
  ask: (context: string) => void
}) {
  const [snapshot, set] = useState<RuntimeSnapshot>()
  const [error, fail] = useState('')
  const [steer, edit] = useState({ text: '', messageId: randomUUID() })
  const [busy, lock] = useState(false)
  const [confirm, review] = useState('')
  const [reload, refresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    set(undefined)
    void createRuntimeClient(profile.connection)
      .request('/api/snapshot?scope=overview', undefined, snapshotSchema, {
        method: 'GET',
        signal: controller.signal,
      })
      .then(
        (result) => {
          if (!controller.signal.aborted) set(result)
        },
        (e) => {
          if (!controller.signal.aborted) fail(String(e))
        },
      )
    return () => controller.abort()
  }, [profile, reload])
  const task = snapshot?.workspace.tasks.find((t) => t.id === entry.taskId)
  const project = snapshot?.workspace.repositories.find((repo) => repo.id === task?.repositoryId)
  const controls = (label: string, action: () => Promise<unknown>, key = label) => (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={async () => {
        if (confirm !== key) {
          review(key)
          return
        }
        review('')
        lock(true)
        fail('')
        try {
          if (!resolveRuntimeTarget((await bridge.current()).profiles, profile))
            throw new Error('Computer changed. Reopen the launcher.')
          await action()
        } catch (e) {
          fail(String(e))
        } finally {
          lock(false)
          refresh((v) => v + 1)
        }
      }}
    >
      {confirm === key ? 'Confirm ' + label : label}
    </Button>
  )
  const client = createRuntimeClient(profile.connection)
  return (
    <section
      className="flex h-full flex-col text-sm"
      onKeyDown={(e) => {
        if (e.key === 'Escape') back()
      }}
    >
      <header className="input-preview-drag flex items-center gap-2 border-b border-border-hairline bg-surface-l2/60 px-3 py-2">
        <Button autoFocus size="icon-sm" variant="ghost" aria-label="Back" onClick={back}>
          <ArrowLeft size={15} />
        </Button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xs font-semibold tracking-tight text-ink-primary">
            {entry.title}
          </h2>
          <p className="truncate text-[11px] text-ink-tertiary">
            {profile.name}
            {task?.agentName ? ` · ${task.agentName}` : ''}
          </p>
        </div>
        {task?.status && (
          <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px]">
            {task.status}
          </Badge>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Refresh"
          onClick={() => {
            fail('')
            review('')
            refresh((v) => v + 1)
          }}
        >
          <RotateCw size={14} />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {error && (
          <p role="alert" className="mb-2 text-destructive">
            {error}
          </p>
        )}
        {snapshot && !task && <p>Thread no longer available.</p>}
        {snapshot && task && (
          <>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => void bridge.studio?.run(entry.id).catch((e) => fail(String(e)))}
              >
                Open thread
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  ask(
                    [
                      'Thread: ' + task.title,
                      'Status: ' + task.status,
                      project && 'Project: ' + project.name,
                      (task.checkoutBranch || project?.branch) &&
                        'Branch: ' + (task.checkoutBranch || project?.branch),
                      task.files.length > 0 && 'Changed files:',
                      ...task.files.slice(0, 40).map((file) => file.path),
                      task.files.length > 40 && '(additional files omitted)',
                    ]
                      .filter(Boolean)
                      .join('\n'),
                  )
                }
              >
                Ask about this thread
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  delegate(
                    'Investigate this thread on ' +
                      profile.name +
                      ': ' +
                      task.title +
                      ' (' +
                      task.id +
                      '). Reproduce the issue and verify a fix. Do not publish changes.',
                  )
                }
              >
                Delegate investigation
              </Button>
              {task.status === 'running' &&
                task.activeRunId &&
                controls(
                  'Stop turn',
                  () =>
                    client.request(
                      '/api/tasks/cancel',
                      { id: task.id, runId: task.activeRunId },
                      responses.ok,
                    ),
                  task.activeRunId,
                )}
              {!!task.queue?.length &&
                controls(task.queuePaused ? 'Resume queue' : 'Pause queue', () =>
                  client.request(
                    '/api/tasks/queue',
                    { id: task.id, action: task.queuePaused ? 'resume' : 'pause' },
                    responses.queueAction,
                  ),
                )}
            </div>
            {task.status === 'running' && task.activeRunId && (
              <div className="my-3 space-y-2">
                <textarea
                  className="w-full rounded-md border bg-background p-2"
                  aria-label="Redirect agent"
                  placeholder="Give the running agent new instructions…"
                  readOnly={busy}
                  value={steer.text}
                  onChange={(e) => {
                    review('')
                    edit({ text: e.target.value, messageId: randomUUID() })
                  }}
                />
                {steer.text.trim() &&
                  controls(
                    'Redirect agent',
                    async () => {
                      await client.request(
                        '/api/tasks/steer',
                        { ...steer, id: task.id, attachmentIds: [], runId: task.activeRunId },
                        responses.ok,
                      )
                      edit({ text: '', messageId: randomUUID() })
                    },
                    steer.messageId + task.activeRunId,
                  )}
              </div>
            )}
            {snapshot.approvals
              .filter((a) => a.taskId === task.id)
              .map((a) => (
                <div key={a.id} className="mt-4 space-y-2 rounded-lg border p-3">
                  <h3 className="font-semibold">{a.title}</h3>
                  <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-words text-xs">
                    {a.detail}
                  </pre>
                  {approvalActions(a).some((action) => action.decision === 'approve') &&
                    controls(
                      'Allow once',
                      () =>
                        client.request(
                          '/api/approvals',
                          { id: a.id, allow: true, decision: 'approve' },
                          responses.ok,
                        ),
                      'once' + a.id,
                    )}

                  {controls(
                    'Deny',
                    () =>
                      client.request(
                        '/api/approvals',
                        { id: a.id, allow: false, decision: 'deny' },
                        responses.ok,
                      ),
                    'deny' + a.id,
                  )}
                </div>
              ))}
            {!!task.files.length && (
              <div className="mt-4 space-y-1.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary">
                  Changed files
                </h3>
                {task.files.map((f) => (
                  <p key={f.path} className="break-all font-mono text-xs text-ink-secondary">
                    {f.path}
                  </p>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
