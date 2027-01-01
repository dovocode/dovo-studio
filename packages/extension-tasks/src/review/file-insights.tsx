import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { Schema } from 'effect'
import {
  gitBlameResponseSchema,
  gitGraphResponseSchema,
  mutableStruct,
  type RuntimeSnapshot,
  type SingleFileDiffMode,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { GitBlameView, GitGraphView } from '../files/git-graph-view'
import { useSelectedWorkspace } from '../workspace-selector'

const patchSchema = mutableStruct({ patch: Schema.optional(Schema.String) })

/** Read again when `key` changes, and never show the answer of another key. */
function useRead<T>(key: string, read: (request: WorkspaceContextValue['request']) => Promise<T>) {
  const { request, connected } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
  }))
  const [answer, setAnswer] = useState<{ key: string; data?: T; error?: string }>()
  const load = useEffectEvent(() => read(request))
  useEffect(() => {
    if (!connected) return
    let current = true
    load().then(
      (data) => {
        if (current) setAnswer({ key, data })
      },
      (cause: unknown) => {
        if (current)
          setAnswer({ key, error: cause instanceof Error ? cause.message : String(cause) })
      },
    )
    return () => {
      current = false
    }
  }, [connected, request, key])
  return answer?.key === key ? answer : undefined
}

function Panel<T>({
  read,
  children,
}: {
  read: ReturnType<typeof useRead<T>>
  children: (data: T) => ReactNode
}) {
  const uiText = useInterfaceText()
  return (
    <div className="max-h-[min(16rem,35dvh)] shrink-0 overflow-y-auto overscroll-contain border-b border-border-hairline p-2 text-xs">
      {read?.data !== undefined ? (
        children(read.data)
      ) : (
        <p
          role={read?.error ? 'alert' : 'status'}
          className={read?.error ? 'text-destructive' : 'text-muted-foreground'}
        >
          {read?.error ?? uiText('Loading…')}
        </p>
      )}
    </div>
  )
}

/** Older computers read only the project folder, so they get no thread to look up. */
export function insightsCheckout(
  snapshot: Pick<RuntimeSnapshot, 'worktreeGitInsightsSupported'> | null | undefined,
  { repositoryId, taskId }: { repositoryId: string; taskId: string },
): { repositoryId: string; taskId?: string } {
  return snapshot?.worktreeGitInsightsSupported === true
    ? { repositoryId, taskId }
    : { repositoryId }
}

function useInsightsCheckout(thread: { repositoryId: string; taskId: string }) {
  return insightsCheckout(
    useSelectedWorkspace((store) => store.snapshot),
    thread,
  )
}

export function FileBlame({
  repositoryId,
  taskId,
  path,
  revision,
  inWorktree,
  onOpenCommit,
}: {
  repositoryId: string
  taskId: string
  path: string
  revision: string
  inWorktree: boolean
  onOpenCommit?: (commit: { sha: string; subject: string }) => void
}) {
  const uiText = useInterfaceText()
  const checkout = useInsightsCheckout({ repositoryId, taskId })
  const [blameRev, setBlameRev] = useState<string>()
  const blame = useRead(JSON.stringify([checkout, path, revision, blameRev ?? '']), (request) =>
    request(
      '/api/scm/git-blame',
      { ...checkout, path, ...(blameRev ? { rev: blameRev } : {}) },
      gitBlameResponseSchema,
    ),
  )
  return (
    <Panel read={blame}>
      {(data) => (
        <>
          {inWorktree && !checkout.taskId && (
            <p className="pb-2 text-muted-foreground">
              {uiText('Blame shows the project folder, not the worktree of this thread.')}
            </p>
          )}
          <GitBlameView
            blame={data}
            activeRev={blameRev}
            onSelectCommit={onOpenCommit}
            onBlameParent={(commitHash) => setBlameRev(`${commitHash}^`)}
            onResetRev={() => setBlameRev(undefined)}
          />
        </>
      )}
    </Panel>
  )
}

export function GitHistory({
  repositoryId,
  taskId,
  onOpenCommit,
}: {
  repositoryId: string
  taskId: string
  onOpenCommit: (commit: { sha: string; subject: string }) => void
}) {
  const checkout = useInsightsCheckout({ repositoryId, taskId })
  const [limit, setLimit] = useState(25)
  const graph = useRead(JSON.stringify([checkout, limit]), (request) =>
    request('/api/scm/git-graph', { ...checkout, limit }, gitGraphResponseSchema),
  )
  return (
    <Panel read={graph}>
      {(data) => (
        <GitGraphView
          graph={data}
          onSelectCommit={(hash) => {
            const commit = data.commits.find((entry) => entry.hash === hash)
            if (commit) onOpenCommit({ sha: commit.hash, subject: commit.subject })
          }}
          onLoadMore={limit < 250 ? () => setLimit((prev) => Math.min(250, prev + 25)) : undefined}
        />
      )}
    </Panel>
  )
}

/** Only the staged or only the unstaged part of one file. */
export function ScopedPatch({
  taskId,
  path,
  mode,
  revision,
}: {
  taskId: string
  path: string
  mode: Exclude<SingleFileDiffMode, 'all'>
  revision: string
}) {
  const uiText = useInterfaceText()
  const patch = useRead(JSON.stringify([taskId, path, mode, revision]), (request) =>
    request(
      '/api/scm/file-preview',
      { taskId, path, comparison: mode, patchOnly: true },
      patchSchema,
    ),
  )
  const staged = mode === 'staged'
  return (
    <section aria-label={uiText(staged ? 'Staged changes' : 'Unstaged changes')}>
      <Panel read={patch}>
        {(data) =>
          data.patch?.trim() ? (
            <pre className="whitespace-pre-wrap break-all font-mono text-micro">{data.patch}</pre>
          ) : (
            <p className="text-muted-foreground">
              {uiText(
                staged ? 'This file has no staged changes.' : 'This file has no unstaged changes.',
              )}
            </p>
          )
        }
      </Panel>
    </section>
  )
}
