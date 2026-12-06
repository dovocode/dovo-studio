import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import { useMemo } from 'react'
import {
  analyzeBlastRadius,
  buildSessionBriefMarkdown,
  buildUnifiedHunksFromTexts,
  detectFileCollisions,
  discardUnifiedHunk,
  type UnifiedDiffHunk,
} from '@dovo/protocol'
import { responses, useWorkspace, updateTask, type Task, type ChangedFile } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
export function DiskActions({ task, file }: { task: Task; file: ChangedFile }) {
  const uiText = useInterfaceText()

  const { connected, request, setWorkspace, workspace } = useWorkspace(),
    [error, setError] = useApplicationState(''),
    [busy, setBusy] = useApplicationState(false),
    [confirming, setConfirming] = useApplicationState(false),
    [showHunks, setShowHunks] = useApplicationState(false),
    [copiedBrief, setCopiedBrief] = useApplicationState(false)
  const hunks = useMemo(
    () => buildUnifiedHunksFromTexts(file.before, file.after),
    [file.before, file.after],
  )
  const collisions = useMemo(
    () => detectFileCollisions(task.id, workspace.tasks).filter((c) => c.path === file.path),
    [task.id, workspace.tasks, file.path],
  )
  const blast = useMemo(() => analyzeBlastRadius(task.files.map((f) => f.path)), [task.files])
  const discardHunk = (hunk: UnifiedDiffHunk) => {
    const nextContents = discardUnifiedHunk(file.after, hunk)
    if (nextContents === null) {
      setError(
        'Could not match this hunk against the current file contents. Reload disk changes first.',
      )
      return
    }
    setBusy(true)
    setError('')
    void request(
      '/api/scm/apply',
      {
        repositoryId: task.repositoryId,
        taskId: task.id,
        path: file.path,
        expected: file.diskContents ?? file.after,
        contents: nextContents,
      },
      responses.ok,
    )
      .then(() =>
        request(
          '/api/scm/changes',
          {
            repositoryId: task.repositoryId,
            taskId: task.id,
            includeFiles: false,
          },
          responses.changesRefresh,
        ),
      )
      .catch((cause) => setError(String(cause)))
      .finally(() => setBusy(false))
  }
  const discard = () => {
    setBusy(true)
    setError('')
    void request('/api/tasks/file/restore', { id: task.id, path: file.path }, responses.ok)
      .then(() => setConfirming(false))
      .catch((error) => setError(String(error)))
      .finally(() => setBusy(false))
  }
  const apply = () => {
    setBusy(true)
    setError('')
    void request(
      '/api/scm/apply',
      {
        repositoryId: task.repositoryId,
        taskId: task.id,
        path: file.path,
        expected: file.diskContents ?? file.after,
        contents: file.after,
      },
      responses.ok,
    )
      .then(() =>
        setWorkspace((w) =>
          updateTask(w, task.id, (t) => ({
            ...t,
            files: t.files.map((f) =>
              f.path === file.path
                ? {
                    ...f,
                    diskContents: f.after,
                  }
                : f,
            ),
          })),
        ),
      )
      .catch((error) => setError(String(error)))
      .finally(() => setBusy(false))
  }
  return (
    <div className="space-y-1 border-b px-3 py-2">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          className="h-6 text-[0.625rem]"
          disabled={!connected || task.example || busy || file.diskContents === file.after}
          onClick={apply}
        >
          Apply saved draft to disk
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 text-[0.625rem]"
          disabled={!connected || task.example || busy}
          onClick={() => {
            setBusy(true)
            setError('')
            void request(
              '/api/scm/changes',
              {
                repositoryId: task.repositoryId,
                taskId: task.id,
                includeFiles: false,
              },
              responses.changesRefresh,
            )
              .catch((error) => setError(String(error)))
              .finally(() => setBusy(false))
          }}
        >
          Reload disk changes
        </Button>
        {hunks.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 text-[0.625rem]"
            disabled={!connected || task.example || busy || task.status === 'running'}
            onClick={() => setShowHunks((current) => !current)}
          >
            {showHunks
              ? uiText('Hide hunks')
              : uiText('Hunks ({value0})', { value0: hunks.length })}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="h-6 text-[0.625rem]"
          onClick={() => {
            void copyTextToClipboard(buildSessionBriefMarkdown(task))
              .then(() => {
                setCopiedBrief(true)
                setTimeout(() => setCopiedBrief(false), 1800)
              })
              .catch((cause) => setError(String(cause)))
          }}
        >
          {copiedBrief ? uiText('Brief copied') : uiText('Copy PR brief')}
        </Button>
        {blast.risk !== 'low' && (
          <span
            className={`inline-flex h-6 items-center rounded-full px-2 text-[0.625rem] font-medium ${
              blast.risk === 'high'
                ? 'bg-destructive/15 text-destructive'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            }`}
          >
            {blast.risk === 'high' ? uiText('High blast radius') : uiText('Medium blast radius')}
          </span>
        )}
        {collisions.length > 0 && (
          <span className="inline-flex h-6 items-center rounded-full bg-amber-500/15 px-2 text-[0.625rem] font-medium text-amber-600 dark:text-amber-400">
            {uiText('Also edited in: {value0}', { value0: collisions[0]!.otherTitle })}
          </span>
        )}
        {confirming ? (
          <span className="flex items-center gap-1 text-[0.625rem]">
            Discard changes to {file.path.slice(file.path.lastIndexOf('/') + 1)}?
            <Button
              size="sm"
              variant="destructive"
              className="h-6 text-[0.625rem]"
              disabled={busy || !connected}
              onClick={discard}
            >
              Discard
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 text-[0.625rem]"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              {uiText('Cancel')}
            </Button>
          </span>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 text-[0.625rem]"
            title="Back to the last commit. The current file is saved first, so this can be recovered."
            disabled={!connected || task.example || busy || task.status === 'running'}
            onClick={() => setConfirming(true)}
          >
            Discard file changes
          </Button>
        )}
      </div>
      {showHunks && hunks.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {hunks.map((hunk) => (
            <Button
              key={hunk.index}
              size="sm"
              variant="outline"
              className="h-6 text-[0.625rem]"
              disabled={!connected || task.example || busy || task.status === 'running'}
              onClick={() => discardHunk(hunk)}
            >
              {uiText('Discard hunk #{value0} (L{value1})', {
                value0: hunk.index + 1,
                value1: hunk.newStart,
              })}
            </Button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="text-[0.625rem] text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
