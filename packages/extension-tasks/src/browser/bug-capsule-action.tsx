import { useState } from 'react'
import { Bug } from 'lucide-react'
import type { BugCapsule } from '@dovo/protocol'
import { createTask, resolveTaskDefaults, useStudioHost, useWorkspace } from '@dovo/studio-core'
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
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { appendOwnerDraft, createOwnerThread, type BrowserTabOwner } from './browser-tab-owner'
import { bugCapsuleDraft, bugCapsuleProblems } from './bug-capsule-draft'

/** A capsule replays a page that a thread serves. Every other tab reports what it recorded. */
export function bugReportSource(input: { taskId?: string; url: string; canDescribe: boolean }) {
  if (input.taskId && (!input.canDescribe || isThreadServedPage(input.url))) return 'capsule'
  return input.canDescribe ? 'page' : 'choose-thread'
}

function isThreadServedPage(url: string) {
  try {
    const page = new URL(url)
    return page.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(page.hostname)
  } catch {
    return false
  }
}

/** Record what fails on this page, then copy it or hand it to a thread. */
export function BugCapsuleAction({
  owner,
  taskId,
  url,
  enabled,
  describePage,
  onChooseThread,
}: {
  /** The capsule, the draft and a new thread all belong to the computer of the tab. */
  owner: BrowserTabOwner
  taskId?: string
  url: string
  enabled: boolean
  /** Reads the errors that the Browser already recorded for this tab. */
  describePage?: () => Promise<string>
  onChooseThread?: () => void
}) {
  const uiText = useInterfaceText()
  const store = useWorkspace()
  const client = { request: owner.request, snapshot: owner.snapshot, uiText }
  const host = useStudioHost()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [capsule, setCapsule] = useState<BugCapsule>()
  const [report, setReport] = useState('')
  const [message, setMessage] = useState('')
  const [notice, setNotice] = useState('')
  const source = bugReportSource({ taskId, url, canDescribe: !!describePage })
  const draft = capsule ? bugCapsuleDraft(capsule) : report
  const projects = owner.workspace?.repositories ?? []
  const project =
    projects.find((repository) => repository.kind === 'scratch') ??
    projects.find((repository) => !repository.archived)

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setMessage('')
    setNotice('')
    try {
      await action()
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const capture = () => {
    setOpen(true)
    setCapsule(undefined)
    setReport('')
    return run(async () => {
      if (source === 'page' && describePage) setReport(await describePage())
      if (source !== 'capsule' || !taskId) return
      try {
        const result = await captureBugCapsule(client, { taskId, url })
        if (result.status === 'unavailable') throw new Error(result.message)
        setCapsule(result.data.capsule)
      } catch (cause) {
        // The thread may not serve this page. The tab still has its own recorded errors.
        if (describePage) setReport(await describePage())
        throw cause
      }
    })
  }
  const copy = () =>
    run(async () => {
      await copyTextToClipboard(draft)
      setNotice(uiText('Copied'))
    })
  const addToDraft = (threadId: string) =>
    run(async () => {
      await appendOwnerDraft(owner, store, threadId, draft)
      setOpen(false)
    })
  const startThread = () =>
    run(async () => {
      if (!project) throw new Error(uiText('Add a project before you start a thread.'))
      const task = {
        ...createTask({
          title: uiText('Page problem'),
          objective: '',
          agentId: '',
          ...resolveTaskDefaults(owner.snapshot?.defaults, project),
          repositoryId: project.id,
        }),
        draft,
      }
      await createOwnerThread(owner, store, task)
      setOpen(false)
      if (host.openThread)
        await host.openThread({
          runtimeId: owner.runtimeId,
          threadId: task.id,
          title: task.title,
        })
      else host.navigate({ viewId: 'tasks', entityId: task.id })
    })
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
        <DialogContent className="flex max-h-[85dvh] max-w-xl flex-col overflow-hidden">
          <DialogTitle>{uiText('Bug capsule')}</DialogTitle>
          <DialogDescription>
            {source === 'capsule'
              ? uiText(
                  'The computer opens this local page in a new browser and records its errors. It does not use your sign-in, and it removes values that look like secrets.',
                )
              : source === 'page'
                ? uiText(
                    'This report lists the errors that Browser recorded for this tab. It keeps only the site address and does not include page content.',
                  )
                : uiText('Choose a thread for this tab to capture this page.')}
          </DialogDescription>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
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
            {notice && (
              <p role="status" className="text-sm text-muted-foreground">
                {notice}
              </p>
            )}
            {capsule && <BugCapsuleSummary capsule={capsule} />}
            {report && (
              <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded border border-border-hairline bg-surface-inset p-2 text-xs">
                {report}
              </pre>
            )}
          </div>
          {source === 'choose-thread' ? (
            onChooseThread && (
              <div className="flex shrink-0 justify-end">
                <Button
                  onClick={() => {
                    setOpen(false)
                    onChooseThread()
                  }}
                >
                  {uiText('Choose thread')}
                </Button>
              </div>
            )
          ) : (
            <div className="flex shrink-0 flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={busy || !enabled} onClick={() => void capture()}>
                {uiText('Capture again')}
              </Button>
              <Button variant="outline" disabled={busy || !draft} onClick={() => void copy()}>
                {uiText('Copy')}
              </Button>
              {taskId ? (
                <Button disabled={busy || !draft} onClick={() => void addToDraft(taskId)}>
                  {uiText('Add to draft')}
                </Button>
              ) : (
                <Button
                  disabled={busy || !draft || !owner.connected}
                  onClick={() => void startThread()}
                >
                  {uiText('Start new thread')}
                </Button>
              )}
            </div>
          )}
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
            <ul className="space-y-1 rounded border border-border-hairline bg-surface-inset p-2 font-mono">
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
