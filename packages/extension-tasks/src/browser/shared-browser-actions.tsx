import { BrowserWorkflow } from './browser-workflow'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { Schema } from 'effect'
import { BrowserComparison, type PageSnapshot } from './browser-comparison'
import { BrowserReader } from './browser-reader'
import { browserQuote } from './shared-browser-tabs'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Copy, MessageSquarePlus, Send, ListPlus, FileText } from 'lucide-react'
import {
  browserContextActionSchema,
  attachmentUploadResultSchema,
  classifyThreadSendRaceError,
  encodeThreadActionRequest,
  mutableStruct,
  resolveThreadComposerActions,
  resolveThreadSendRaceFallback,
  screenshotData,
  randomUUID,
  decodeResult,
  threadStartResultSchema,
  watchRuntimeSettled,
  workspacePatchResultSchema,
  type ThreadActionCapabilities,
  type ThreadComposerAction,
} from '@dovo/protocol'
import {
  updateTask,
  createTask,
  resolveTaskDefaults,
  useStudioHost,
  useWorkspace,
} from '@dovo/studio-core'
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  Input,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@dovo/studio-ui'
import { collectTasks, taskSources, type TaskEntry } from '../list/task-collection'

export type BrowserSelection = {
  text: string
  url: string
  title: string
  draft?: string
  image?: string
  investigation?: boolean
  kind?: 'selection' | 'page' | 'link' | 'image'
}
export type BrowserDeliveryMode = 'send' | 'queue' | 'draft'
type Selection = BrowserSelection

export function composeBrowserMessage(selection: BrowserSelection, note: string): string {
  const trimmedNote = note.trim()
  const base = selection.draft ?? browserQuote(selection)
  return [trimmedNote, base].filter(Boolean).join('\n\n')
}
export function SharedBrowserActions({
  enabled,
  investigate,
  comparisonProfile,
  capture,
  tabKey,
  url,
  title,
  children,
  prepared,
  onPreparedClose,
}: {
  prepared?: Selection | null
  onPreparedClose?: () => void
  enabled: boolean
  url: string
  title: string
  tabKey: string
  investigate?: () => Promise<Selection>
  comparisonProfile?: string
  capture: () => Promise<Selection>
  children: (actions: ReactNode) => ReactNode
}) {
  const store = useWorkspace()
  const host = useStudioHost()
  const [workflow, setWorkflow] = useState(false)
  const [baseline, setBaseline] = useState<PageSnapshot>()
  useEffect(() => setBaseline(undefined), [comparisonProfile])
  const [article, setArticle] = useState<Selection | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [deliveryMode, setDeliveryMode] = useState<BrowserDeliveryMode>('draft')
  const [note, setNote] = useState('')
  const [query, setQuery] = useState('')
  const [projectId, setProjectId] = useState('')
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (prepared) {
      setSelection(prepared)
      setDeliveryMode(prepared.kind === 'link' || prepared.kind === 'image' ? 'send' : 'draft')
      setNote('')
      setQuery('')
      setError('')
    }
  }, [prepared])
  const closeSelection = () => {
    setSelection(null)
    setNote('')
    onPreparedClose?.()
  }
  useEffect(() => {
    setError('')
    setNotice('')
    setArticle(null)
    setWorkflow(false)
  }, [tabKey])
  useEffect(
    () =>
      host.onBrowserContextAction?.((input) => {
        const parsed = decodeResult(browserContextActionSchema, input)
        if (!parsed.success) return
        const action = parsed.data
        if (
          action.key !== tabKey ||
          busy ||
          !['selection', 'page', 'link', 'image'].includes(action.action)
        )
          return
        setError('')
        setNotice('')
        setNote('')
        setQuery('')
        const kind = action.action as 'selection' | 'page' | 'link' | 'image'
        setDeliveryMode(kind === 'link' || kind === 'image' ? 'send' : 'draft')
        setSelection({
          text: kind === 'selection' || kind === 'link' ? action.text : '',
          url: action.url,
          title: action.title,
          image: action.image,
          kind,
        })
      }),
    [host.onBrowserContextAction, tabKey, busy],
  )
  const open = !!selection
  const entries = useMemo(
    () => (open ? collectTasks(taskSources(store)) : []),
    [
      open,
      store.workspace,
      store.snapshot,
      store.runtimes,
      store.activeRuntimeId,
      store.connected,
      store.connection,
    ],
  )
  const connections = [
    ...new Map(
      [
        ...store.runtimeRegistry.profiles.map((profile) => profile.connection),
        ...(store.connection ? [store.connection] : []),
      ].map((connection) => [JSON.stringify(connection), connection]),
    ).values(),
  ]
  const identity = JSON.stringify(connections)
  useEffect(() => {
    if (!open) return
    const stops = connections.map((connection) => watchRuntimeSettled(connection))
    return () => stops.forEach((stop) => stop())
  }, [open, identity])
  const act = async (action: 'copy' | 'selection' | 'page' | 'investigate') => {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const value =
        action === 'investigate' && investigate
          ? await investigate()
          : action === 'page'
            ? { text: '', url, title }
            : await capture()
      if (action !== 'page' && !value.text.trim()) throw new Error('Select text on the page first.')
      if (action === 'copy') {
        await copyTextToClipboard(value.text)
        setNotice('Selection copied.')
      } else {
        setQuery('')
        setSelection(value)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const syncDraft = async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        store.flush(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  'The draft is kept in this window, but syncing is taking too long. Reconnect Studio before opening it in another window.',
                ),
              ),
            10000,
          )
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  const attachImage = async (
    taskId: string,
    runtimeId: string | null,
    image: string,
    expectedDraft: string,
  ) => {
    if (!runtimeId) throw new Error('The destination computer is unavailable.')
    const profile = store.runtimeRegistry.profiles.find((item) => item.id === runtimeId)
    const read = <T extends Schema.Codec<unknown, unknown>>(
      path: string,
      input: unknown,
      schema: T,
    ) =>
      runtimeId === store.activeRuntimeId
        ? store.request(path, input, schema)
        : profile
          ? store.readRuntime(profile, path, input, schema)
          : Promise.reject(new Error('The destination computer is no longer paired.'))
    const capability =
      runtimeId === store.activeRuntimeId
        ? store.snapshot?.attachmentDraftCompareSupported
        : store.runtimes.find((entry) => entry.profile.id === runtimeId)?.snapshot
            ?.attachmentDraftCompareSupported
    if (!capability)
      throw new Error('Update the destination computer before attaching an element image safely.')
    const guard = await read(
      '/api/attachments/draft-guard',
      { taskId, expectedDraft },
      mutableStruct({
        guard: Schema.String,
        guardedUploads: Schema.optional(Schema.Literal(1)),
        draftCompared: Schema.optional(Schema.Boolean),
      }),
    )
    if (guard.guardedUploads !== 1 || !guard.draftCompared)
      throw new Error('Update the destination computer before attaching images safely.')
    await read(
      '/api/attachments/upload',
      {
        taskId,
        id: randomUUID(),
        name: 'element.png',
        data: screenshotData(image),
        draftGuard: guard.guard,
      },
      attachmentUploadResultSchema,
    )
  }
  const readForRuntime = <T extends Schema.Codec<unknown, unknown>>(
    runtimeId: string | null,
    path: string,
    input: unknown,
    schema: T,
  ) => {
    if (!runtimeId) return Promise.reject(new Error('The destination computer is unavailable.'))
    if (runtimeId === store.activeRuntimeId) return store.request(path, input, schema)
    const profile = store.runtimeRegistry.profiles.find((item) => item.id === runtimeId)
    if (!profile) return Promise.reject(new Error('The destination computer is no longer paired.'))
    return store.readRuntime(profile, path, input, schema)
  }

  const uploadDetachedImage = async (
    taskId: string,
    runtimeId: string | null,
    image: string,
    fileName = 'browser-image.png',
  ): Promise<string> => {
    const uploaded = await readForRuntime(
      runtimeId,
      '/api/attachments/upload',
      {
        taskId,
        id: randomUUID(),
        name: fileName,
        data: screenshotData(image),
        detached: true,
      },
      attachmentUploadResultSchema,
    )
    return uploaded.attachment.id
  }

  const deliver = async (entry: TaskEntry, mode: BrowserDeliveryMode = deliveryMode) => {
    if (!selection || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      if (!entry.source.online) throw new Error('This thread’s computer is offline.')
      const messageText = composeBrowserMessage(selection, note)

      if (mode !== 'draft') {
        const snapshot = entry.source.snapshot
        const capabilities: ThreadActionCapabilities = {
          directMessageSupported: snapshot?.directMessageSupported === true,
          promptQueueStagingSupported: snapshot?.promptQueueStagingSupported === true,
          queuePausePreservationSupported: snapshot?.queuePausePreservationSupported === true,
        }
        const running = entry.task.status === 'running'
        const queueCount = entry.task.queue?.length ?? 0
        const policy = resolveThreadComposerActions({
          threadKind: entry.task.bot ? 'bot' : 'normal',
          botPaused: entry.task.bot?.state === 'paused',
          running,
          queueCount,
          queuePaused: entry.task.queuePaused === true,
          headPaused: entry.task.queue?.[0]?.paused === true,
          hasMessages: entry.task.messages.length > 0,
          isDraftStatus: entry.task.status === 'draft' || (entry.task.status as string) === 'idle',
          pendingSteer: Boolean(entry.task.queue?.some((item) => item.steering)),
          capabilities,
        })

        const canSteer =
          policy.bucket === 'running' && policy.canSteer && Boolean(entry.task.activeRunId)
        let chosenAction: ThreadComposerAction
        let explicitStage = false
        if (mode === 'queue') {
          if (
            policy.allowedActions.includes('queue') ||
            capabilities.promptQueueStagingSupported === true
          ) {
            chosenAction = 'queue'
            explicitStage =
              policy.bucket === 'idle_empty' ||
              policy.bucket === 'idle_paused_queue' ||
              policy.bucket === 'bot_paused'
          } else {
            throw new Error(
              'Update the destination computer to queue messages onto an idle thread, or choose Send / Draft.',
            )
          }
        } else {
          chosenAction = canSteer
            ? 'steer'
            : policy.allowedActions.includes('sendNow')
              ? 'sendNow'
              : 'send'
        }

        const attachmentIds: string[] = []
        if (selection.image) {
          const id = await uploadDetachedImage(
            entry.task.id,
            entry.source.runtimeId,
            selection.image,
            selection.kind === 'image' ? 'browser-image.png' : 'element.png',
          )
          attachmentIds.push(id)
        }

        const encoded = encodeThreadActionRequest(chosenAction, policy.bucket, capabilities, {
          explicitStage,
        })
        const basePayload = {
          id: entry.task.id,
          messageId: randomUUID(),
          text: messageText,
          attachmentIds,
        }

        const sendEncoded = (req: ReturnType<typeof encodeThreadActionRequest>) => {
          if (req.endpoint === '/api/tasks/steer') {
            return readForRuntime(
              entry.source.runtimeId,
              '/api/tasks/steer',
              { ...basePayload, runId: entry.task.activeRunId },
              threadStartResultSchema,
            )
          }
          return readForRuntime(
            entry.source.runtimeId,
            '/api/tasks/message',
            {
              ...basePayload,
              ...(req.queueOnly ? { queueOnly: true } : {}),
              ...(req.sendNow ? { sendNow: true } : {}),
              ...(req.preserveQueuePause ? { preserveQueuePause: true } : {}),
            },
            threadStartResultSchema,
          )
        }

        await sendEncoded(encoded).catch((cause: unknown) => {
          const kind = classifyThreadSendRaceError(cause)
          const fallback = resolveThreadSendRaceFallback(chosenAction, kind, capabilities)
          if (!fallback) throw cause
          return sendEncoded(fallback)
        })

        closeSelection()
        if (entry.source.runtimeId !== store.activeRuntimeId) {
          const profile = store.runtimeRegistry.profiles.find(
            (item) => item.id === entry.source.runtimeId,
          )
          if (profile) {
            await store.refreshRuntime(profile).catch(() => {})
          }
        }
        const verb =
          chosenAction === 'queue' ? 'Queued on' : chosenAction === 'steer' ? 'Steered' : 'Sent to'
        setNotice(`${verb} ${entry.task.title || 'Untitled thread'}.`)
        await host.openThread?.({
          runtimeId: entry.source.runtimeId,
          threadId: entry.task.id,
          title: entry.task.title,
        })
        return
      }

      const quote = messageText
      let destinationDraft = [entry.task.draft, quote].filter(Boolean).join('\n\n')
      if (entry.source.runtimeId === store.activeRuntimeId) {
        store.setWorkspace((workspace) => {
          if (!workspace.tasks.some((task) => task.id === entry.task.id))
            throw new Error('This thread no longer exists.')
          destinationDraft = [
            workspace.tasks.find((task) => task.id === entry.task.id)?.draft,
            quote,
          ]
            .filter(Boolean)
            .join('\n\n')
          return updateTask(workspace, entry.task.id, (task) => ({
            ...task,
            draft: destinationDraft,
          }))
        })
        closeSelection()
        if (host.browserWindowId) await syncDraft()
        else
          void store
            .flush()
            .catch((cause: unknown) =>
              setError(`The draft is kept locally, but has not synced: ${String(cause)}`),
            )
      } else {
        const profile = store.runtimeRegistry.profiles.find(
          (profile) => profile.id === entry.source.runtimeId,
        )
        if (!profile) throw new Error('This thread’s computer is no longer paired.')
        const result = await store.readRuntime(
          profile,
          '/api/workspace',
          {
            collection: 'tasks',
            id: entry.task.id,
            changes: {
              draft: {
                before: entry.task.draft,
                after: [entry.task.draft, quote].filter(Boolean).join('\n\n'),
              },
            },
          },
          workspacePatchResultSchema,
          'PATCH',
        )
        if (result.outcome === 'rejected')
          throw new Error(result.reason || 'This edit no longer applies to that thread.')
        if (result.outcome === 'reconciled' && result.recoveryId)
          throw new Error(
            result.reason ||
              'The draft changed on that computer. Your selection was saved in Recovered edits.',
          )
        closeSelection()
        try {
          await store.refreshRuntime(profile)
        } catch {
          setError(
            'Selection was saved, but the thread list could not refresh. Reconnect before opening it.',
          )
          return
        }
      }
      let imageError = ''
      if (selection.image) {
        try {
          if (entry.source.runtimeId === store.activeRuntimeId) await syncDraft()
          await attachImage(
            entry.task.id,
            entry.source.runtimeId,
            selection.image,
            destinationDraft,
          )
        } catch (cause) {
          imageError = ` Image was not attached: ${String(cause)}`
        }
      }
      closeSelection()
      setNotice(`Added to ${entry.task.title || 'Untitled thread'} as a draft.${imageError}`)
      await host.openThread?.({
        runtimeId: entry.source.runtimeId,
        threadId: entry.task.id,
        title: entry.task.title,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const createThread = async () => {
    if (!selection || pending.current || !store.connected) return
    const repository = store.workspace.repositories.find((repo) => repo.id === projectId)
    if (!repository) {
      setError('Choose a project for the thread.')
      return
    }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const messageText = composeBrowserMessage(selection, note)
      const isDraft = deliveryMode === 'draft'
      const task = {
        ...createTask({
          title: selection.title.slice(0, 100) || 'Browser selection',
          objective: '',
          agentId: '',
          ...resolveTaskDefaults(store.snapshot?.defaults, repository),
          repositoryId: repository.id,
        }),
        draft: isDraft ? messageText : '',
      }
      store.setWorkspace((workspace) => ({ ...workspace, tasks: [task, ...workspace.tasks] }))
      if (isDraft) {
        closeSelection()
        if (host.browserWindowId) await syncDraft()
        else
          void store
            .flush()
            .catch((cause: unknown) =>
              setError(`The draft is kept locally, but has not synced: ${String(cause)}`),
            )
        let imageError = ''
        if (selection.image) {
          try {
            await syncDraft()
            await attachImage(task.id, store.activeRuntimeId, selection.image, task.draft)
          } catch (cause) {
            imageError = ` Image was not attached: ${String(cause)}`
          }
        }
        setNotice('Created a draft thread. Review before sending.' + imageError)
        await host.openThread?.({
          runtimeId: store.activeRuntimeId,
          threadId: task.id,
          title: task.title,
        })
        return
      }

      await syncDraft()
      const attachmentIds: string[] = []
      if (selection.image) {
        const id = await uploadDetachedImage(
          task.id,
          store.activeRuntimeId,
          selection.image,
          selection.kind === 'image' ? 'browser-image.png' : 'element.png',
        )
        attachmentIds.push(id)
      }
      await store.request(
        '/api/tasks/message',
        {
          id: task.id,
          messageId: randomUUID(),
          text: messageText,
          attachmentIds,
        },
        threadStartResultSchema,
      )
      closeSelection()
      setNotice(`Started thread “${task.title}”.`)
      await host.openThread?.({
        runtimeId: store.activeRuntimeId,
        threadId: task.id,
        title: task.title,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const matches = entries.filter(
    (entry) =>
      !entry.task.archived &&
      !entry.task.example &&
      `${entry.task.title} ${entry.projectName} ${entry.source.name}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  )
  return (
    <>
      {children(
        <div className="flex flex-col gap-1 border-t pt-2" aria-label="Page actions">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="justify-start text-xs"
            disabled={!enabled || busy}
            onClick={() => void act('copy')}
          >
            <Copy size={14} /> Copy selection
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="justify-start text-xs"
            disabled={!enabled || busy}
            onClick={() => void act('selection')}
          >
            <MessageSquarePlus size={14} /> Add selection to thread…
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="justify-start text-xs"
            disabled={!enabled || busy}
            onClick={() => void act('page')}
          >
            Add page to thread…
          </Button>
          {investigate && host.browser && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="justify-start text-xs"
              disabled={!enabled || busy}
              onClick={async () => {
                setBusy(true)
                setError('')
                try {
                  const result = await host.browser?.({ action: 'browser-reader', key: tabKey })
                  if (!result?.article || result.url !== url)
                    throw new Error('The page changed or is unavailable. Try again.')
                  setArticle({
                    text: result.article,
                    url: new URL(url).origin,
                    title: result.title ?? title,
                  })
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : String(cause))
                } finally {
                  setBusy(false)
                }
              }}
            >
              Reader mode
            </Button>
          )}
          {investigate && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="justify-start text-xs"
              disabled={!enabled || busy}
              onClick={() => setWorkflow(true)}
            >
              Replay and monitor…
            </Button>
          )}
          {investigate && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="justify-start text-xs"
              disabled={!enabled || busy}
              onClick={() => void act('investigate')}
            >
              Investigate page…
            </Button>
          )}
        </div>,
      )}
      {investigate && comparisonProfile && host.browser && /^https?:/.test(url) && (
        <BrowserWorkflow
          key={JSON.stringify([tabKey, comparisonProfile, new URL(url).origin])}
          browser={host.browser}
          profileId={comparisonProfile}
          tabKey={tabKey}
          url={url}
          open={workflow}
          onClose={() => setWorkflow(false)}
          onDraft={(draft, image) => {
            setWorkflow(false)
            setSelection({
              url: new URL(url).origin,
              title: 'Browser check',
              text: draft,
              draft,
              image,
            })
            setQuery('')
          }}
        />
      )}
      {article && (
        <BrowserReader
          page={article}
          onClose={() => setArticle(null)}
          onDraft={(value) => {
            setArticle(null)
            setQuery('')
            setSelection(value)
          }}
        />
      )}
      {notice && (
        <p role="status" className="border-b px-3 py-2 text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      {error && !selection && (
        <p role="alert" className="border-b px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      <Dialog
        open={!!selection}
        onOpenChange={(open) => {
          if (!open && !busy) closeSelection()
        }}
      >
        <DialogContent className="flex max-h-[90dvh] max-w-lg flex-col overflow-hidden">
          <DialogTitle className="shrink-0">
            {selection?.kind === 'image'
              ? 'Send image to a thread'
              : selection?.kind === 'link'
                ? 'Send link to a thread'
                : 'Add selection to a thread'}
          </DialogTitle>
          <DialogDescription className="shrink-0">
            {deliveryMode === 'send'
              ? 'Send right away (or steer a running thread) with an optional note.'
              : deliveryMode === 'queue'
                ? 'Queue onto a thread without interrupting an active run.'
                : 'Append to a thread draft so you can review it before sending.'}
          </DialogDescription>
          <div className="flex shrink-0 gap-1.5" role="group" aria-label="Delivery mode">
            <Button
              type="button"
              size="sm"
              variant={deliveryMode === 'send' ? 'default' : 'outline'}
              className="flex-1 text-xs"
              disabled={busy}
              onClick={() => setDeliveryMode('send')}
            >
              <Send size={13} /> Send / Steer
            </Button>
            <Button
              type="button"
              size="sm"
              variant={deliveryMode === 'queue' ? 'default' : 'outline'}
              className="flex-1 text-xs"
              disabled={busy}
              onClick={() => setDeliveryMode('queue')}
            >
              <ListPlus size={13} /> Queue
            </Button>
            <Button
              type="button"
              size="sm"
              variant={deliveryMode === 'draft' ? 'default' : 'outline'}
              className="flex-1 text-xs"
              disabled={busy}
              onClick={() => setDeliveryMode('draft')}
            >
              <FileText size={13} /> Draft
            </Button>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
            {selection?.image && (
              <div className="space-y-1">
                <img
                  className="max-h-36 max-w-full rounded-md"
                  src={selection.image}
                  alt={
                    selection.kind === 'image'
                      ? 'Image to attach to the thread'
                      : 'Screenshot to attach to the draft'
                  }
                />
                {selection.investigation && comparisonProfile && (
                  <BrowserComparison
                    current={{ url: selection.url, image: selection.image }}
                    baseline={baseline}
                    onBaseline={setBaseline}
                    disabled={busy}
                    onAdd={(summary) =>
                      setSelection({ ...selection, draft: selection.text + '\n\n' + summary })
                    }
                  />
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setSelection({ ...selection, image: undefined })}
                >
                  {selection.kind === 'image' ? 'Remove image' : 'Remove screenshot'}
                </Button>
              </div>
            )}
            <Input
              aria-label="Optional note for thread"
              placeholder="Add a note or instruction (optional)…"
              value={note}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
            />
            {selection?.text && (
              <p className="break-all text-xs text-muted-foreground">
                {selection.title}
                <br />
                {selection.url}
              </p>
            )}
            {selection?.text ? (
              <blockquote className="whitespace-pre-wrap break-words border-l-2 pl-3 text-xs text-muted-foreground">
                {selection.draft ?? selection.text}
              </blockquote>
            ) : (
              <p className="break-all text-xs text-muted-foreground">
                {selection?.title}
                <br />
                {selection?.url}
              </p>
            )}
            <div className="flex flex-wrap gap-2 border-b pb-3">
              <Select
                value={projectId}
                onValueChange={setProjectId}
                disabled={busy || !store.connected}
              >
                <SelectTrigger
                  aria-label={
                    deliveryMode === 'draft'
                      ? 'Project for new draft thread'
                      : 'Project for new thread'
                  }
                  className="min-w-0 flex-1"
                >
                  <SelectValue placeholder="Choose project on this computer…" />
                </SelectTrigger>
                <SelectContent>
                  {store.workspace.repositories.map((repo) => (
                    <SelectItem key={repo.id} value={repo.id}>
                      {repo.kind === 'scratch' ? 'No Project' : repo.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                disabled={busy || !store.connected || !projectId}
                onClick={() => void createThread()}
              >
                {deliveryMode === 'draft' ? 'Create draft thread' : 'Start thread'}
              </Button>
            </div>
            {busy && (
              <p role="status" className="text-xs text-muted-foreground">
                {deliveryMode === 'draft'
                  ? 'Saving draft…'
                  : deliveryMode === 'queue'
                    ? 'Queueing message…'
                    : 'Sending to thread…'}
              </p>
            )}
            <Input
              aria-label="Find a thread for selection"
              placeholder="Search threads, projects or computers…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {selection && error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
            <div className="space-y-1" aria-label="Destination threads">
              {matches.map((entry) => {
                const running = entry.task.status === 'running' || Boolean(entry.task.activeRunId)
                const badge =
                  deliveryMode === 'draft'
                    ? 'Draft'
                    : deliveryMode === 'queue'
                      ? 'Queue'
                      : running
                        ? 'Steer'
                        : 'Send'
                return (
                  <button
                    key={entry.key}
                    type="button"
                    disabled={busy || !entry.source.online}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left hover:bg-accent focus-visible:bg-accent disabled:opacity-50"
                    onClick={() => void deliver(entry)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">
                        {entry.task.title || 'Untitled thread'}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {entry.projectName} · {entry.source.name}
                        {running ? ' · Running' : ''}
                        {!entry.source.online ? ' · Offline' : ''}
                      </span>
                    </span>
                    <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-micro font-medium text-muted-foreground">
                      {badge}
                    </span>
                  </button>
                )
              })}
              {!matches.length && (
                <p className="p-3 text-sm text-muted-foreground">No matching threads.</p>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
