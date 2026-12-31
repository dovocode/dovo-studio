import { useRef, useState } from 'react'
import { ClipboardCopy, ClipboardPaste, FileUp, Trash2 } from 'lucide-react'
import { useConfirmation } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Popover } from '@dovo/studio-ui'
import { copyTextToClipboard, readTextFromClipboard } from '@dovo/studio-ui/clipboard'
import {
  bytesToBase64,
  clipboardIssue,
  formatBytes,
  MAX_UPLOAD_BYTES,
  uploadIssue,
  type BotComputerFile,
} from './model'
import type { BotComputer } from './use-bot-computer'

/** Move files into the Bot's Downloads folder and clipboard text in either direction.
 * Every transfer follows one click or drop. Nothing syncs by itself. */
export function BotComputerTray({ computer }: { computer: BotComputer }) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation()
  const picker = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [files, setFiles] = useState<readonly BotComputerFile[]>()
  const [dragging, setDragging] = useState(false)
  const [notice, setNotice] = useState('')
  const [problem, setProblem] = useState('')
  const { busy, client, connected, status } = computer
  if (!computer.supported || !status?.running) return null
  const blocked = !connected || !!busy
  const list = () =>
    computer.run('files', async () => setFiles((await client.files({ action: 'list' })).files))
  const upload = (chosen: readonly File[]) =>
    computer.run('files', async () => {
      setNotice('')
      setProblem('')
      const rejected = chosen.flatMap((file) => {
        const issue = uploadIssue(file)
        return issue ? [`${file.name}: ${uiText(issue)}`] : []
      })
      let sent = 0
      for (const file of chosen) {
        if (uploadIssue(file)) continue
        const dataBase64 = bytesToBase64(new Uint8Array(await file.arrayBuffer()))
        const result = await client.files({ action: 'upload', name: file.name, dataBase64 })
        setFiles(result.files)
        sent++
      }
      setProblem(rejected.join(' '))
      if (sent) setNotice(uiText('Added {value0} files to Downloads.', { value0: sent }))
    })
  const remove = async (file: BotComputerFile) => {
    const confirmed = await confirm({
      title: uiText('Delete {value0}?', { value0: file.name }),
      description: uiText('This removes the file from the Bot computer. You cannot undo this.'),
      confirmLabel: uiText('Delete file'),
      destructive: true,
    })
    if (confirmed)
      await computer.run('files', async () =>
        setFiles((await client.files({ action: 'delete', name: file.name })).files),
      )
  }
  const sendClipboard = () =>
    computer.run('clipboard', async () => {
      setNotice('')
      setProblem('')
      const text = await readTextFromClipboard()
      const issue = clipboardIssue(text)
      if (issue) return setProblem(uiText(issue))
      await client.clipboard({ action: 'send', text })
      setNotice(uiText('Clipboard sent. Paste it on the Bot computer.'))
    })
  const readClipboard = () =>
    computer.run('clipboard', async () => {
      setNotice('')
      setProblem('')
      const { text } = await client.clipboard({ action: 'read' })
      if (!text) return setNotice(uiText('The Bot clipboard has no text.'))
      await copyTextToClipboard(text)
      setNotice(uiText('Bot clipboard copied to this device.'))
    })
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next && !files) void list()
      }}
    >
      <Popover.Trigger asChild>
        <Button type="button" size="xs" variant="ghost">
          <FileUp aria-hidden="true" className="size-3" />
          {uiText('Files & clipboard')}
        </Button>
      </Popover.Trigger>
      <Popover.Content
        align="end"
        sideOffset={6}
        className="studio-menu-surface z-50 flex max-h-[var(--available-height)] w-80 max-w-[calc(100vw-24px)] flex-col gap-2.5 overflow-hidden rounded-[var(--radius-overlay)] border border-border-hairline p-3 text-xs"
      >
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border-hairline pb-2.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={blocked}
            onClick={() => void sendClipboard()}
          >
            <ClipboardPaste aria-hidden="true" className="size-3" />
            {uiText('Send my clipboard')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={blocked}
            onClick={() => void readClipboard()}
          >
            <ClipboardCopy aria-hidden="true" className="size-3" />
            {uiText('Copy Bot clipboard')}
          </Button>
        </div>
        <section
          aria-label={uiText('Bot Downloads')}
          data-dragging={dragging || undefined}
          className="flex min-h-0 flex-1 flex-col gap-2 rounded-[var(--radius-control)] border border-dashed border-border-hairline p-2.5 data-[dragging]:border-primary data-[dragging]:bg-primary/5"
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes('Files')) return
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
              setDragging(false)
          }}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            if (!blocked) void upload([...event.dataTransfer.files])
          }}
        >
          <div className="flex shrink-0 items-start justify-between gap-2">
            <p className="text-micro leading-relaxed text-muted-foreground">
              {uiText(
                'Drop files here. They go to Downloads on the Bot computer, up to {value0}.',
                {
                  value0: formatBytes(MAX_UPLOAD_BYTES),
                },
              )}
            </p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="shrink-0"
              disabled={blocked}
              onClick={() => picker.current?.click()}
            >
              {uiText(busy === 'files' ? 'Working…' : 'Choose files')}
            </Button>
            <input
              ref={picker}
              hidden
              multiple
              type="file"
              aria-label={uiText('Files for the Bot computer')}
              onChange={(event) => {
                const chosen = [...(event.target.files ?? [])]
                event.target.value = ''
                if (chosen.length) void upload(chosen)
              }}
            />
          </div>
          {files && (
            <ul className="min-h-0 flex-1 divide-y divide-border-hairline overflow-y-auto overscroll-contain">
              {files.map((file) => (
                <li key={file.name} className="flex items-center gap-2 py-1">
                  <span className="min-w-0 flex-1 truncate" title={file.name}>
                    {file.name}
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {formatBytes(file.size)}
                  </span>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    aria-label={uiText('Delete {value0}', { value0: file.name })}
                    disabled={blocked}
                    onClick={() => void remove(file)}
                  >
                    <Trash2 aria-hidden="true" className="size-3" />
                  </Button>
                </li>
              ))}
              {!files.length && (
                <li className="py-1 text-muted-foreground">{uiText('Downloads is empty.')}</li>
              )}
            </ul>
          )}
        </section>
        {problem && (
          <p role="alert" className="shrink-0 text-xs text-destructive">
            {problem}
          </p>
        )}
        {notice && (
          <p role="status" className="text-xs text-muted-foreground">
            {notice}
          </p>
        )}
      </Popover.Content>
    </Popover.Root>
  )
}
