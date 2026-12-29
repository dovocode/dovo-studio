import { useMemo, useState } from 'react'
import { Bug } from 'lucide-react'
import type { BugCapsule } from '@dovo/protocol'
import { updateTask, useWorkspace } from '@dovo/studio-core'
import { captureBugCapsule } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
} from '@dovo/studio-ui'
import { bugCapsuleDraft, bugCapsuleProblems } from './bug-capsule-draft'

/** One click opens the local page again on the owner computer and records what fails. */
export function BugCapsuleAction({
  taskId,
  url,
  enabled,
}: {
  taskId: string
  url: string
  enabled: boolean
}) {
  const uiText = useInterfaceText()
  const { request, snapshot, connected, setWorkspace } = useWorkspace()
  const client = useMemo(
    () => ({ request, snapshot, connected, uiText }),
    [request, snapshot, connected, uiText],
  )
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [capsule, setCapsule] = useState<BugCapsule>()
  const [message, setMessage] = useState('')

  const capture = async () => {
    setOpen(true)
    setBusy(true)
    setCapsule(undefined)
    setMessage('')
    try {
      const result = await captureBugCapsule(client, { taskId, url })
      if (result.status === 'ready') setCapsule(result.data.capsule)
      else setMessage(result.message)
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const addToDraft = (ready: BugCapsule) => {
    setWorkspace((workspace) =>
      updateTask(workspace, taskId, (task) => ({
        ...task,
        draft: [task.draft, bugCapsuleDraft(ready)].filter(Boolean).join('\n\n'),
      })),
    )
    setOpen(false)
  }
  return (
    <>
      <IconButton
        type="button"
        label={uiText('Capture a bug capsule')}
        disabled={!enabled || busy}
        onClick={() => void capture()}
      >
        <Bug size={16} />
      </IconButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] max-w-xl overflow-y-auto">
          <DialogTitle>{uiText('Bug capsule')}</DialogTitle>
          <DialogDescription>
            {uiText(
              'The computer opens this local page in a new browser and records its errors. It does not use your sign-in, and it removes values that look like secrets.',
            )}
          </DialogDescription>
          {busy && (
            <p role="status" className="text-sm text-muted-foreground">
              {uiText('Capturing the page…')}
            </p>
          )}
          {message && (
            <p role="alert" className="break-words text-sm text-destructive">
              {message}
            </p>
          )}
          {capsule && <BugCapsuleSummary capsule={capsule} />}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={busy || !enabled} onClick={() => void capture()}>
              {uiText('Capture again')}
            </Button>
            <Button
              disabled={!capsule}
              onClick={() => {
                if (capsule) addToDraft(capsule)
              }}
            >
              {uiText('Add to draft')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function BugCapsuleSummary({ capsule }: { capsule: BugCapsule }) {
  const uiText = useInterfaceText()
  const { consoleErrors, failedRequests } = bugCapsuleProblems(capsule)
  const sections = [
    { title: uiText('Console errors'), lines: consoleErrors },
    { title: uiText('Failed requests'), lines: failedRequests },
    {
      title: uiText('Server errors'),
      lines: capsule.devServerStderrTail.trim() ? [capsule.devServerStderrTail.trim()] : [],
    },
  ]
  return (
    <div className="grid gap-3 text-xs">
      <p className="break-all font-mono text-muted-foreground">{capsule.url}</p>
      {sections.map(({ title, lines }) => (
        <section key={title} className="grid gap-1">
          <h3 className="font-medium">
            {title} <span className="tabular-nums text-muted-foreground">{lines.length}</span>
          </h3>
          {lines.length > 0 && (
            <ul className="max-h-40 space-y-1 overflow-y-auto rounded border border-border-hairline bg-surface-inset p-2 font-mono">
              {lines.map((line, index) => (
                <li key={index} className="whitespace-pre-wrap break-words">
                  {line}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      <p className="text-muted-foreground">
        {uiText('Removed values: {count}', { count: capsule.redactedFieldCount })}
      </p>
    </div>
  )
}
