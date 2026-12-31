import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState } from 'react'
import {
  RuntimeRequestError,
  decode,
  taskHarnessSchema,
  resolveScopedAgents,
  type TaskHarness,
} from '@dovo/protocol'
import { useSelectedWorkspace } from '../../workspace-selector'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FormField,
  HarnessFields,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  permissionPolicyUIIssue,
} from '@dovo/studio-ui'

export type ThreadActionSelection = {
  prompt: string
  harness: TaskHarness
  agentId?: string
  repositoryId: string
}
type Draft = ThreadActionSelection & { attempt?: ThreadActionSelection }
const drafts = new Map<string, Draft>()

/** The caller owns dispatch identity. Opening this editor never starts work. */
export function ThreadActionEditor({
  draftKey,
  initial,
  onSend,
  onClose,
}: {
  draftKey: string
  initial: ThreadActionSelection
  onSend: (selection: ThreadActionSelection) => Promise<void>
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const { connected, repositories, workspaceAgents, defaults, permissionPolicySupported } =
    useSelectedWorkspace((store) => ({
      connected: store.connected,
      repositories: store.workspace.repositories,
      workspaceAgents: store.workspace.agents,
      defaults: store.snapshot?.defaults,
      permissionPolicySupported: store.snapshot?.permissionPolicySupported === true,
    }))
  const [draft, setDraft] = useState<Draft>(() => drafts.get(draftKey) ?? initial)
  const repository = repositories.find((item) => item.id === draft.repositoryId)
  const agents = resolveScopedAgents(defaults, repository, workspaceAgents)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const mounted = useRef(false)
  const generation = useRef(0)
  useEffect(() => {
    mounted.current = true
    generation.current++
    return () => {
      mounted.current = false
      generation.current++
    }
  }, [draftKey])
  const change = (next: Draft) => {
    drafts.set(draftKey, next)
    setDraft(next)
  }
  const issue = permissionPolicyUIIssue(draft.harness, permissionPolicySupported)
  const send = async () => {
    if (lock.current || !connected || issue || !repository || !draft.prompt.trim()) return
    lock.current = true
    setBusy(true)
    setError('')
    const attempt = draft.attempt ?? {
      prompt: draft.prompt.trim(),
      harness: draft.harness,
      agentId: draft.agentId,
      repositoryId: draft.repositoryId,
    }
    const submitted = { ...draft, attempt }
    const operation = generation.current
    const isCurrent = () =>
      mounted.current && generation.current === operation && drafts.get(draftKey) === submitted
    change(submitted)
    try {
      await onSend(attempt)
      if (isCurrent()) {
        drafts.delete(draftKey)
        onClose()
      }
    } catch (cause) {
      if (!isCurrent()) return
      if (cause instanceof RuntimeRequestError && cause.mutationRejected)
        change({ ...draft, attempt: undefined })
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      lock.current = false
      if (mounted.current && generation.current === operation) setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      {/* Portaled outside the card, so it needs its own human-only marker. */}
      <DialogContent
        className="flex max-h-[85dvh] flex-col overflow-hidden"
        data-studio-human-only="true"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>New agent thread</DialogTitle>
          <DialogDescription>
            Review the prompt, harness and model before Send. Preparation starts no work.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
          onSubmit={(event) => {
            event.preventDefault()
            void send()
          }}
        >
          <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto pr-1">
            <fieldset className="grid min-w-0 gap-3" disabled={busy || !!draft.attempt}>
              <FormField label="Destination">
                <Select
                  value={draft.repositoryId}
                  disabled={busy || !!draft.attempt}
                  onValueChange={(value) =>
                    change({ ...draft, repositoryId: value, agentId: undefined })
                  }
                >
                  <SelectTrigger aria-label="New thread project">
                    <SelectValue placeholder="Unavailable project" />
                  </SelectTrigger>
                  <SelectContent>
                    {!repository && draft.repositoryId && (
                      <SelectItem value={draft.repositoryId} disabled>
                        Unavailable project
                      </SelectItem>
                    )}
                    {repositories.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.kind === 'scratch' ? 'No project' : item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Prompt">
                <Textarea
                  aria-label="New thread prompt"
                  value={draft.prompt}
                  maxLength={120000}
                  required
                  onChange={(event) => change({ ...draft, prompt: event.target.value })}
                />
              </FormField>
              <HarnessFields
                value={draft.harness}
                agents={agents}
                selectedAgentId={draft.agentId}
                onSelectAgent={(agentId) => {
                  const agent = agents.find((item) => item.id === agentId)
                  if (agent)
                    change({ ...draft, agentId, harness: decode(taskHarnessSchema, agent) })
                }}
                onChange={(harness) => change({ ...draft, agentId: undefined, harness })}
              />
            </fieldset>
            {!connected && <p role="status">Reconnect the source computer before sending.</p>}
            {issue && (
              <p role="alert" className="text-sm text-destructive">
                {issue}
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {draft.attempt && (
              <p role="status" className="text-xs text-muted-foreground">
                Retry sends the same prompt and settings to recover the same thread after a lost
                reply.
              </p>
            )}
          </div>
          <div className="mt-3 flex shrink-0 justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              {uiText('Close')}
            </Button>
            <Button
              type="submit"
              disabled={busy || !connected || !!issue || !repository || !draft.prompt.trim()}
            >
              {busy ? uiText('Sending…') : draft.attempt ? 'Retry Send' : uiText('Send')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
