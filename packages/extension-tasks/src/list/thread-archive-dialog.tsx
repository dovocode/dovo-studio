import { useMemo, useRef, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import type { RuntimeProfile } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  MessageResponse,
} from '@dovo/studio-ui'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { readFileBase64 } from '../file-transfer'
import {
  archiveTimeline,
  threadArchiveInspectSchema,
  threadArchiveIssue,
  threadArchiveSuffix,
  type ThreadArchive,
} from './thread-archive'

const pageSize = 100

/** Opens a saved thread file for reading. Nothing is added to a computer. */
export function OpenThreadArchive({
  profile,
  readRuntime,
}: {
  /** A connected computer that can unpack the file. */
  profile: RuntimeProfile
  readRuntime: WorkspaceContextValue['readRuntime']
}) {
  const uiText = useInterfaceText()
  const input = useRef<HTMLInputElement>(null)
  const [archive, setArchive] = useState<ThreadArchive | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const open = async (file: File) => {
    const issue = threadArchiveIssue(file)
    if (issue) return setError(uiText(issue))
    setBusy(true)
    setError('')
    try {
      const dataBase64 = await readFileBase64(file)
      const result = await readRuntime(
        profile,
        '/api/tasks/archive-inspect',
        { dataBase64 },
        threadArchiveInspectSchema,
      )
      setArchive(result.archive)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        <FolderOpen aria-hidden="true" className="size-3.5" />
        {busy ? uiText('Opening…') : uiText('Open thread file…')}
      </Button>
      <input
        ref={input}
        type="file"
        accept={`${threadArchiveSuffix},.gz`}
        hidden
        aria-label={uiText('Thread file')}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void open(file)
        }}
      />
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {archive && <ThreadArchiveDialog archive={archive} onClose={() => setArchive(null)} />}
    </>
  )
}

function ThreadArchiveDialog({
  archive,
  onClose,
}: {
  archive: ThreadArchive
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const items = useMemo(() => archiveTimeline(archive), [archive])
  const [limit, setLimit] = useState(pageSize)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[85dvh] max-w-3xl flex-col overflow-hidden">
        <DialogTitle>{archive.task.title || uiText('Untitled thread')}</DialogTitle>
        <DialogDescription>
          {uiText('Saved thread, read only · {value0} messages · {value1} tool calls', {
            value0: archive.task.messages.length,
            value1: archive.tools.length,
          })}
        </DialogDescription>
        <ol
          tabIndex={0}
          aria-label={uiText('Conversation')}
          className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-2 text-sm"
        >
          {items.slice(0, limit).map((item, index) => (
            <li key={index} className="min-w-0">
              {item.kind === 'tool' ? (
                <details className="rounded-md border px-3 py-2 text-xs">
                  <summary className="cursor-pointer truncate">{item.summary}</summary>
                  <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words">
                    {item.detail}
                  </pre>
                </details>
              ) : (
                <>
                  <p className="mb-1 text-xs text-muted-foreground">
                    {item.role === 'user' ? uiText('You') : uiText('Agent')}
                    {item.time && (
                      <time dateTime={item.time}> · {new Date(item.time).toLocaleString()}</time>
                    )}
                  </p>
                  <MessageResponse>{item.text}</MessageResponse>
                </>
              )}
            </li>
          ))}
          {items.length > limit && (
            <li>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setLimit((current) => current + pageSize)}
              >
                {uiText('Show {value0} more', { value0: Math.min(pageSize, items.length - limit) })}
              </Button>
            </li>
          )}
        </ol>
      </DialogContent>
    </Dialog>
  )
}
