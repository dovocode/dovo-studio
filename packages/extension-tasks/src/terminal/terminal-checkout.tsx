import { useEffect, useEffectEvent, useState } from 'react'
import { Schema } from 'effect'
import {
  branchesSchema,
  worktreeChoicesSchema,
  type CreateWorkspaceTerminal,
  type RuntimeOverview,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button, ChoicePicker } from '@dovo/studio-ui'

export const terminalCheckoutSelectionSchema = Schema.Struct({
  kind: Schema.Literals(['main', 'existing', 'worktree']),
  path: Schema.String,
  branch: Schema.String,
})
type Selection = typeof terminalCheckoutSelectionSchema.Type
const main: Selection = { kind: 'main', path: '', branch: '' }

const selectReadRuntime = (store: WorkspaceContextValue) => store.readRuntime

/** Both terminal entry points read checkout choices from the draft's computer. */
export function useTerminalCheckout({
  owner,
  repositoryId,
  enabled = true,
  draft,
}: {
  owner: RuntimeOverview | undefined
  repositoryId: string
  enabled?: boolean
  draft?: { selection?: Selection; onChange: (selection: Selection) => void }
}) {
  const readRuntime = useSelectedWorkspace(selectReadRuntime)
  const target = JSON.stringify([owner?.profile.id, repositoryId])
  const [local, setLocal] = useState({ target, selection: main })
  const selection = draft
    ? (draft.selection ?? main)
    : local.target === target
      ? local.selection
      : main
  const { kind } = selection
  const select = (next: Selection) => {
    if (draft) draft.onChange(next)
    else setLocal({ target, selection: next })
  }
  const selectDefault = useEffectEvent((next: Selection, previousAvailable: boolean) => {
    // A restored command must never move to a different worktree or base branch.
    if (previousAvailable || (draft && (selection.path || selection.branch))) return
    select(next)
  })
  const [retry, setRetry] = useState(0)
  const key = JSON.stringify([target, kind])
  const [choices, setChoices] = useState<{
    key: string
    branches?: Schema.Schema.Type<typeof branchesSchema>
    worktrees?: Schema.Schema.Type<typeof worktreeChoicesSchema>
    error?: string
  }>({ key: '' })
  useEffect(() => {
    if (!enabled || !owner?.connected || !repositoryId || kind === 'main') return
    let current = true
    setChoices({ key })
    const fail = (cause: unknown) => {
      if (current)
        setChoices({ key, error: cause instanceof Error ? cause.message : String(cause) })
    }
    if (kind === 'worktree') {
      void readRuntime(owner.profile, '/api/scm/branches', { repositoryId }, branchesSchema, 'POST')
        .then((branches) => {
          if (!current) return
          setChoices({ key, branches })
          const branch =
            branches.branches.find(
              (item) => item.name === branches.current || item.ref === branches.current,
            ) ?? branches.branches[0]
          selectDefault(
            { ...main, kind, branch: branch?.ref ?? '' },
            branches.branches.some((item) => item.ref === selection.branch),
          )
        })
        .catch(fail)
    } else {
      void readRuntime(
        owner.profile,
        '/api/scm/worktrees/choices',
        { repositoryId },
        worktreeChoicesSchema,
        'POST',
      )
        .then((worktrees) => {
          if (!current) return
          setChoices({ key, worktrees })
          selectDefault(
            { ...main, kind, path: worktrees.worktrees[0]?.path ?? '' },
            worktrees.worktrees.some((tree) => tree.path === selection.path),
          )
        })
        .catch(fail)
    }
    return () => {
      current = false
    }
  }, [enabled, owner?.profile, owner?.connected, key, retry, readRuntime])
  const options = choices.key === key ? choices : undefined
  const ready =
    !repositoryId ||
    kind === 'main' ||
    (kind === 'worktree'
      ? !!options?.branches?.branches.some((branch) => branch.ref === selection.branch)
      : !!options?.worktrees?.worktrees.some((tree) => tree.path === selection.path))
  const input: Pick<
    CreateWorkspaceTerminal,
    'execution' | 'existingWorktreePath' | 'worktreeBaseBranch'
  > = repositoryId
    ? {
        execution: kind === 'main' ? 'main' : 'worktree',
        ...(kind === 'existing' ? { existingWorktreePath: selection.path } : {}),
        ...(kind === 'worktree' ? { worktreeBaseBranch: selection.branch } : {}),
      }
    : {}
  return {
    kind,
    ready,
    input,
    options,
    repositoryId,
    path: selection.path,
    branch: selection.branch,
    choose: (kind: Selection['kind']) => select({ ...main, kind }),
    choosePath: (path: string) => select({ ...selection, path }),
    chooseBranch: (branch: string) => select({ ...selection, branch }),
    retry: () => setRetry((value) => value + 1),
  }
}

export function TerminalCheckoutControls({
  checkout,
  disabled,
}: {
  checkout: ReturnType<typeof useTerminalCheckout>
  disabled: boolean
}) {
  if (!checkout.repositoryId) return null
  const className = 'h-7 w-auto max-w-full border-0 bg-transparent bg-none text-xs shadow-none'
  return (
    <>
      <ChoicePicker
        aria-label="Terminal checkout"
        className={className}
        value={checkout.kind}
        disabled={disabled}
        onValueChange={(value) => {
          if (value === 'main' || value === 'existing' || value === 'worktree')
            checkout.choose(value)
        }}
      >
        <option value="main">Local checkout</option>
        <option value="existing">Existing worktree</option>
        <option value="worktree">New worktree</option>
      </ChoicePicker>
      {checkout.kind === 'worktree' && checkout.options?.branches && (
        <ChoicePicker
          aria-label="Terminal base branch"
          className={className}
          value={checkout.branch}
          disabled={disabled}
          onValueChange={checkout.chooseBranch}
        >
          {!checkout.ready && checkout.branch ? (
            <option value={checkout.branch} disabled>
              Base branch unavailable
            </option>
          ) : (
            !checkout.options.branches.branches.length && (
              <option value="">No branches available</option>
            )
          )}
          {checkout.options.branches.branches.map((branch) => (
            <option key={branch.ref} value={branch.ref}>
              {branch.name}
            </option>
          ))}
        </ChoicePicker>
      )}
      {checkout.kind === 'existing' && checkout.options?.worktrees && (
        <ChoicePicker
          aria-label="Terminal existing worktree"
          className={className}
          value={checkout.path}
          disabled={disabled}
          onValueChange={checkout.choosePath}
        >
          {!checkout.ready && checkout.path ? (
            <option value={checkout.path} disabled>
              Worktree unavailable
            </option>
          ) : (
            !checkout.options.worktrees.worktrees.length && (
              <option value="">No existing worktrees</option>
            )
          )}
          {checkout.options.worktrees.worktrees.map((tree) => (
            <option key={tree.path} value={tree.path}>
              {tree.branch || tree.path} · {tree.path}
              {tree.dirty ? ' · modified' : ''}
            </option>
          ))}
        </ChoicePicker>
      )}
      {!disabled &&
        checkout.kind !== 'main' &&
        !checkout.options?.branches &&
        !checkout.options?.worktrees &&
        !checkout.options?.error && (
          <span role="status" className="text-xs text-muted-foreground">
            Loading {checkout.kind === 'worktree' ? 'branches' : 'worktrees'}…
          </span>
        )}
      {!disabled && checkout.options?.error && (
        <span role="alert" className="text-xs text-destructive">
          Could not load checkout choices: {checkout.options.error}{' '}
          <Button type="button" size="sm" variant="ghost" onClick={checkout.retry}>
            Retry checkout choices
          </Button>
        </span>
      )}
    </>
  )
}
