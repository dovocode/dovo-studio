import { useEffect } from 'react'
import { Schema } from 'effect'
import { settingsAtScope, dovoRepoConfigSchema } from '@dovo/protocol'
import { type Task, type WorkspaceContextValue } from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { useSelectedWorkspace } from '../../workspace-selector'
import { worktreeSetupPreview } from './worktree-setup'

const inspection = Schema.Struct({
  trust: Schema.String,
  config: Schema.optional(dovoRepoConfigSchema),
})
export function WorktreeSetupPreview({ task }: { task: Task }) {
  const { repository, defaults, repoConfigSupported, request } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      repository: store.workspace.repositories.find((r) => r.id === task.repositoryId),
      defaults: store.snapshot?.defaults,
      repoConfigSupported: store.snapshot?.repoConfigSupported === true,
      request: store.request,
    }),
  )
  const [result, setResult] = useApplicationState<
    | {
        trusted?: string
        unavailable?: boolean
        review?: boolean
      }
    | undefined
  >(undefined)
  const path = repository?.path
  const id = repository?.id
  const needsScript = !task.setupCommand?.trim() && !task.worktreeSetupComplete
  useEffect(() => {
    let current = true
    setResult(undefined)
    if (path && id && repoConfigSupported && needsScript)
      void request('/api/repo-config/inspect', { repoPath: path, repoCanonicalId: id }, inspection)
        .then((value) => {
          if (current)
            setResult(
              value.trust === 'trusted'
                ? { trusted: value.config?.scripts?.setup }
                : { review: !!value.config?.scripts?.setup },
            )
        })
        .catch(() => {
          if (current) setResult({ unavailable: true })
        })
    return () => {
      current = false
    }
  }, [path, id, repoConfigSupported, request, needsScript])
  const preview = worktreeSetupPreview({
    thread: task.setupCommand,
    complete: task.worktreeSetupComplete,
    project: settingsAtScope(defaults, repository, 'project').taskDefaults?.setupCommand,
    computer: settingsAtScope(defaults, repository, 'environment').taskDefaults?.setupCommand,
    trusted: result?.trusted,
  })
  const label =
    needsScript && (!repoConfigSupported || result?.unavailable)
      ? !repoConfigSupported
        ? 'Update this computer to inspect project setup scripts'
        : 'Project setup unavailable on this computer'
      : needsScript && !result
        ? 'Checking project setup…'
        : result?.review
          ? 'Project script requires trust'
          : preview.source
  return (
    <div className="space-y-1 break-words border-b border-border-hairline px-2 py-2 text-xs">
      <p>{label}</p>
      {preview.command && (
        <code className="block whitespace-pre-wrap break-all">{preview.command}</code>
      )}
      <p className="text-muted-foreground">
        Runs in the new worktree root. Studio assigns its path on first send.
      </p>
      {preview.conflict && (
        <p role="status">
          Project and computer setup commands differ. Only the selected command can run.
        </p>
      )}
    </div>
  )
}
