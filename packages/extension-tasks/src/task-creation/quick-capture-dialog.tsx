import { useEffect, useMemo, useState } from 'react'
import { Bot, Send, Sparkles, Zap } from 'lucide-react'
import {
  createLauncherTask,
  launcherDefaultAgent,
  randomUUID,
  responses,
  SCRATCH_PROJECT_ID,
} from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Dialog, DialogContent, DialogTitle, Textarea } from '@dovo/studio-ui'

export function QuickCaptureDialog() {
  const uiText = useInterfaceText()
  const { snapshot, workspace, request, connected } = useWorkspace()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [targetBotId, setTargetBotId] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const handleOpen = () => setOpen(true)
    window.addEventListener('dovo:open-quick-capture', handleOpen)
    return () => window.removeEventListener('dovo:open-quick-capture', handleOpen)
  }, [])

  const bots = useMemo(
    () => workspace.tasks.filter((task) => task.bot && !task.archivedAt && !task.replica),
    [workspace.tasks],
  )

  const send = () => {
    const trimmed = text.trim()
    if (!trimmed || sending || !snapshot || !connected) return
    setSending(true)
    setError('')
    const messageId = randomUUID()
    if (targetBotId) {
      void request(
        '/api/tasks/message',
        {
          id: targetBotId,
          messageId,
          text: trimmed,
          attachmentIds: [],
        },
        responses.ok,
      )
        .then(() => {
          setText('')
          setOpen(false)
        })
        .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
        .finally(() => setSending(false))
      return
    }

    const repos = workspace.repositories
    const repository = repos.find((repo) => repo.id === SCRATCH_PROJECT_ID) ?? repos[0]
    if (!repository) {
      setSending(false)
      setError(uiText('Connect a computer to start a thread.'))
      return
    }
    const id = randomUUID()
    const agent = launcherDefaultAgent(snapshot, repository, true)
    const created = createLauncherTask(snapshot, repository, agent, trimmed, id)
    const title = trimmed.split('\n')[0]!.slice(0, 80)
    void request(
      '/api/tasks/message',
      {
        id,
        messageId,
        text: trimmed,
        attachmentIds: [],
        createTask: created,
        selectProject: repos.some((repo) => repo.id !== SCRATCH_PROJECT_ID),
        initialTitle: { before: created.title, after: title },
      },
      responses.ok,
    )
      .then(() => {
        setText('')
        setOpen(false)
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setSending(false))
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-md">
        <DialogTitle className="flex items-center gap-2 text-sm font-medium">
          <Zap className="h-4 w-4 text-[var(--studio-accent)]" />
          {uiText('Quick capture')}
        </DialogTitle>
        <div className="mt-1 flex flex-wrap gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={!targetBotId ? 'secondary' : 'ghost'}
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => setTargetBotId(null)}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {uiText('Auto project')}
          </Button>
          {bots.map((bot) => (
            <Button
              key={bot.id}
              type="button"
              size="sm"
              variant={targetBotId === bot.id ? 'secondary' : 'ghost'}
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => setTargetBotId(bot.id)}
            >
              <Bot className="h-3.5 w-3.5" />
              {bot.title}
            </Button>
          ))}
        </div>
        <Textarea
          autoFocus
          rows={4}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={uiText('Capture a task, idea, or note…')}
          className="mt-2 text-xs"
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault()
              send()
            }
          }}
        />
        {error && <p className="text-xs text-[var(--studio-danger)]">{error}</p>}
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[11px] text-[var(--studio-muted)]">⌘/Ctrl+Enter</span>
          <Button
            type="button"
            size="sm"
            disabled={!text.trim() || sending || !connected}
            onClick={send}
            className="gap-1.5"
          >
            <Send className="h-3.5 w-3.5" />
            {sending ? uiText('Sending…') : uiText('Send')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
