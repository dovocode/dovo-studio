import { TaskIssueLinkPreview } from './task-issue-link-preview'
import { NativeFileDrag } from './native-file-drag'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { ImageViewer } from '@dovo/studio-ui/image-viewer'
import { selectConversationConnection } from './workspace-selection'
import { useRepositoryOpen } from '@dovo/studio-core/repository-open'
import {
  createRuntimeClient,
  taskFileShareSchema,
  localMarkdownLine,
  taskImageReadSchema,
  richMarkdown,
  markdownWithReferencePrefix,
  cachedMarkdownParts,
  localMarkdownPath,
  markdownFileName,
  artifactTemplatePrompt,
  randomUUID,
  parsePdfViewerMessage,
  taskResources,
  resolveScopedAgents,
  type PdfViewState,
} from '@dovo/protocol'
import { TaskVisualization } from './task-visualization'
import { ChatImageFrame, EditChatImage } from '../composer/chat-image-edit-context'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useCallback,
  useRef,
  type ComponentProps,
  type ReactNode,
} from 'react'
import {
  MessageResponse,
  FileTypeIcon,
  Button,
  DropdownMenu,
  RepositoryOpenItems,
  Dialog,
  DialogContent,
  DialogTitle,
} from '@dovo/studio-ui'
import {
  useWorkspaceSelector,
  sameWorkspaceFields,
  useStudioHost,
  type useWorkspace,
} from '@dovo/studio-core'

const markdownParts = cachedMarkdownParts(richMarkdown)

function TaskImage({
  taskId,
  path,
  alt,
  onPreview,
}: {
  taskId: string
  path: string
  alt: string
  onPreview: (path: string) => void
}) {
  const uiText = useInterfaceText()

  const { request, connection, connected } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const [result, setResult] = useState<{ key: string; uri?: string; error?: string }>()
  const [revision, setRevision] = useState(0)
  const key = JSON.stringify([taskId, path, connection?.address, connection?.token])
  useEffect(() => {
    let active = true
    if (!connected) return
    void request(
      '/api/tasks/images/read',
      { taskId, path, maxSize: 1024 },
      taskImageReadSchema,
    ).then(
      ({ uri }) => {
        if (active) setResult({ key, uri })
      },
      (error: unknown) => {
        if (active)
          setResult({ key, error: error instanceof Error ? error.message : String(error) })
      },
    )
    return () => {
      active = false
    }
  }, [request, connected, taskId, path, key, revision])
  const current = result?.key === key ? result : undefined
  if (!connected) return <span>Reconnect to load {alt}.</span>
  if (current?.error)
    return (
      <span role="alert">
        {current.error}{' '}
        <button type="button" onClick={() => setRevision((value) => value + 1)}>
          {uiText('Retry')}
        </button>{' '}
        <button type="button" onClick={() => onPreview(path)}>
          Open original
        </button>
      </span>
    )
  return current?.uri ? (
    <ChatImageFrame source={{ taskId, path }} label={alt}>
      <button type="button" aria-label={`Preview ${alt}`} onClick={() => onPreview(path)}>
        <img src={current.uri} alt={alt} className="max-h-96 max-w-full object-contain" />
      </button>
    </ChatImageFrame>
  ) : (
    <span role="status">Loading {alt}…</span>
  )
}
export function TaskMessageResponse({
  taskId,
  onUseTemplate,
  userMessage = false,
  children,
  ...props
}: ComponentProps<typeof MessageResponse> & {
  taskId: string
  onUseTemplate?: (prompt: string) => void
  userMessage?: boolean
}) {
  const { request, connection, connected } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const hasIssueLink = /\/(?:issues|browse|_workitems)\//i.test(children)
  const repositoryId = useWorkspaceSelector(
    useCallback(
      (value: ReturnType<typeof useWorkspace>) =>
        hasIssueLink
          ? value.workspace.tasks.find((task) => task.id === taskId)?.repositoryId
          : undefined,
      [hasIssueLink, taskId],
    ),
  )
  const previewLink = useCallback(
    (href: string, link: ReactNode) =>
      connected && repositoryId && /\/(?:issues|browse|_workitems)\//i.test(href) ? (
        <TaskIssueLinkPreview href={href} repositoryId={repositoryId}>
          {link}
        </TaskIssueLinkPreview>
      ) : (
        link
      ),
    [connected, repositoryId],
  )
  const { openExternalLink } = useStudioHost()
  const referenceState = useWorkspaceSelector(
    useCallback(
      (value: ReturnType<typeof useWorkspace>) => {
        const task = userMessage
          ? value.workspace.tasks.find((task) => task.id === taskId)
          : undefined
        const botMention = value.snapshot?.botInvocationResourcesSupported
          ? task?.botMention
          : undefined
        return {
          id: task?.id,
          repositoryId: task?.repositoryId,
          agentId: task?.agentId,
          agentOverrides: task?.agentOverrides,
          harness: task?.harness,
          bot: task?.bot,
          botMention,
          resourceBot: botMention?.sourceRuntimeId
            ? value.workspace.tasks.find((candidate) => candidate.id === botMention.botId)
            : undefined,
          agents: userMessage ? value.workspace.agents : undefined,
          repositories: userMessage ? value.workspace.repositories : undefined,
          defaults: userMessage ? value.snapshot?.defaults : undefined,
        }
      },
      [taskId, userMessage],
    ),
    sameWorkspaceFields,
  )
  const referenceResources = useMemo(() => {
    if (!userMessage) return undefined
    const { agents = [], repositories = [], defaults, resourceBot } = referenceState
    const task = {
      ...referenceState,
      id: referenceState.id ?? taskId,
      agentId: referenceState.agentId ?? '',
      repositoryId: referenceState.repositoryId ?? '',
    }
    return {
      ...taskResources(
        task,
        { agents, repositories, tasks: resourceBot ? [resourceBot] : [] },
        defaults,
      ),
      agents: resolveScopedAgents(
        defaults,
        repositories.find((repository) => repository.id === task.repositoryId),
        agents,
      ),
    }
  }, [referenceState, taskId, userMessage])
  const [error, setError] = useState('')
  const [previewPath, setPreviewPath] = useState<string>()
  const openFile = useCallback(
    (path: string, download = false) => {
      setError('')
      if (!connected || !connection) {
        setError('Reconnect to the file’s computer to preview it.')
        return
      }
      if (!download) {
        setPreviewPath(path)
        return
      }
      // Open synchronously so web browsers do not reject an async popup.
      const preview = openExternalLink ? null : window.open('about:blank', '_blank')
      if (preview) preview.opener = null
      void request('/api/tasks/files/share', { taskId, path }, taskFileShareSchema)
        .then(async (result) => {
          const url = new URL(
            result.url + (download ? '?download=1' : ''),
            connection.address,
          ).toString()
          if (openExternalLink) await openExternalLink(url)
          else if (preview) preview.location.href = url
          else throw new Error('Allow popups to open this file preview.')
        })
        .catch((cause: unknown) => {
          preview?.close()
          setError(cause instanceof Error ? cause.message : String(cause))
        })
    },
    [request, connection, connected, taskId, openExternalLink],
  )
  const localFiles = useMemo(
    () => ({
      open: (path: string) => openFile(path),
      image: (path: string, alt: string) => (
        <TaskImage taskId={taskId} path={path} alt={alt} onPreview={openFile} />
      ),
      remoteImage: (uri: string, alt: string) => <RemoteChatImage uri={uri} label={alt} />,
    }),
    [taskId, openFile],
  )
  const openRepository = useRepositoryOpen()
  const parts = useMemo(
    () => markdownParts(children, true, props.isStreaming),
    [children, props.isStreaming],
  )
  const fileCard = (path: string, label: string) => (
    <NativeFileDrag taskId={taskId} path={path}>
      <div className="my-2 flex min-w-0 max-w-full flex-wrap items-center gap-2 rounded-xl border bg-card/60 p-3">
        <button
          type="button"
          aria-label={`Preview ${label}`}
          title={path}
          onClick={() => openFile(path)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <FileTypeIcon path={path} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{label}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {markdownFileName(path)} · Preview file
            </span>
          </span>
        </button>
        <Button size="sm" variant="ghost" onClick={() => openFile(path, true)}>
          Download
        </Button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button size="sm" variant="ghost">
              Open in…
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="z-50 min-w-48 rounded-md border bg-popover p-1 text-xs shadow-md">
              <p className="px-2 py-1 text-muted-foreground">On your computer</p>
              <RepositoryOpenItems
                itemClass="flex cursor-default items-center gap-2 rounded px-2 py-1.5 outline-none focus:bg-accent"
                onSelect={(target) => {
                  void openRepository({ taskId, path }, target).catch((cause: unknown) =>
                    setError(cause instanceof Error ? cause.message : String(cause)),
                  )
                }}
              />
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </NativeFileDrag>
  )
  return (
    <div className="min-w-0 max-w-full">
      {previewPath && (
        <TaskFileDialog
          taskId={taskId}
          path={previewPath}
          localFiles={localFiles}
          onClose={() => setPreviewPath(undefined)}
        />
      )}
      {parts.map((part) => (
        <div key={part.offset} className="min-w-0 max-w-full">
          {part.kind === 'markdown' ? (
            <MessageResponse
              {...props}
              localFiles={localFiles}
              previewLink={previewLink}
              referenceResources={referenceResources}
            >
              {markdownWithReferencePrefix(part.text, part.referencePrefix)}
            </MessageResponse>
          ) : part.kind === 'visualization' ? (
            <TaskVisualization taskId={taskId} path={part.path} label={part.label} />
          ) : part.kind === 'template' ? (
            <div
              role="group"
              aria-label={`${part.template.name} template`}
              className="my-2 flex flex-wrap items-center gap-3 rounded-xl border bg-card/60 p-3"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{part.template.name}</span>
                <span className="text-xs text-muted-foreground">
                  {part.template.kind.replaceAll('-', ' ')} template
                </span>
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const prompt = artifactTemplatePrompt(part.template)
                  if (onUseTemplate) onUseTemplate(prompt)
                  else
                    void copyTextToClipboard(prompt).catch((cause: unknown) =>
                      setError(String(cause)),
                    )
                }}
              >
                {onUseTemplate ? 'Use template' : 'Copy template prompt'}
              </Button>
            </div>
          ) : part.kind === 'image' ? (
            localMarkdownPath(part.path) !== undefined ? (
              <TaskImage taskId={taskId} path={part.path} alt={part.label} onPreview={openFile} />
            ) : (
              <RemoteChatImage uri={part.path} label={part.label} />
            )
          ) : part.kind === 'video' ? (
            <TaskVideo taskId={taskId} path={part.path} label={part.label} onPreview={openFile} />
          ) : (
            fileCard(part.path, part.label)
          )}
        </div>
      ))}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function RemoteChatImage({ uri, label }: { uri: string; label: string }) {
  const [open, setOpen] = useState(false)
  return (
    <ChatImageFrame source={{ uri }} label={label}>
      <button type="button" aria-label={`Preview ${label}`} onClick={() => setOpen(true)}>
        <img
          loading="lazy"
          src={uri}
          alt={label}
          className="max-h-96 max-w-full rounded-lg object-contain"
        />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-5xl">
          <DialogTitle>{label}</DialogTitle>
          <ImageViewer src={uri} alt={label} className="h-[55dvh] min-h-48" />
          <a href={uri} target="_blank" rel="noreferrer" className="text-xs underline">
            Open original
          </a>
        </DialogContent>
      </Dialog>
    </ChatImageFrame>
  )
}

function TaskVideo({
  taskId,
  path,
  label,
  onPreview,
}: {
  taskId: string
  path: string
  label: string
  onPreview: (path: string) => void
}) {
  const { request, connection, connected } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const [revision, setRevision] = useState(0)
  const [source, setSource] = useState<{ key: string; url?: string; error?: string }>()
  const key = JSON.stringify([taskId, path, connection?.address, connection?.token])
  const local = localMarkdownPath(path) !== undefined
  useEffect(() => {
    if (!local || !connected || !connection) return
    let active = true
    void request('/api/tasks/files/share', { taskId, path }, taskFileShareSchema)
      .then((result) => {
        if (active)
          setSource({ key, url: createRuntimeClient(connection).url(result.url + '?content=1') })
      })
      .catch((cause: unknown) => {
        if (active) setSource({ key, error: String(cause) })
      })
    return () => {
      active = false
    }
  }, [local, connected, connection, request, taskId, path, key, revision])
  const current = source?.key === key ? source : undefined
  const url = local ? current?.url : path
  return (
    <figure className="my-2 max-w-full">
      {url && !current?.error ? (
        <video
          controls
          preload="metadata"
          aria-label={label}
          src={url}
          onError={() =>
            setSource({
              key,
              error: 'Could not play this video. Open its preview to download the original.',
            })
          }
          className="max-h-96 max-w-full rounded-lg"
        />
      ) : (
        <p role={current?.error ? 'alert' : 'status'}>
          {current?.error || (connected ? `Loading ${label}…` : 'Reconnect to load video.')}
        </p>
      )}
      <figcaption className="flex items-center gap-2 text-xs text-muted-foreground">
        {label}
        {current?.error && (
          <button
            type="button"
            onClick={() => {
              setSource(undefined)
              setRevision((value) => value + 1)
            }}
          >
            Retry video
          </button>
        )}
        {local && (
          <button type="button" className="text-primary" onClick={() => onPreview(path)}>
            Preview & download
          </button>
        )}
      </figcaption>
    </figure>
  )
}

const NON_TEXT_PREVIEW_FILE =
  /\.(?:pdf|html?|svg|png|jpe?g|webp|gif|heic|heif|ico|mp4|mov|webm|m4v|mp3|wav|m4a|ogg|zip|tar|gz|tgz|7z|rar|woff2?|ttf|otf|bin|exe|dmg|apk|ipa)(?:$|[?#])/i
const MAX_INLINE_TEXT_PREVIEW_BYTES = 256 * 1024

function displayDialogFilePath(path: string) {
  const local = localMarkdownPath(path)
  if (!local) return ''
  const withoutScheme = local.replace(/^file:\/\//i, '')
  try {
    return decodeURIComponent(withoutScheme)
  } catch {
    return withoutScheme
  }
}

function TaskFileCodePreview({ text, line }: { text: string; line?: number }) {
  const container = useRef<HTMLDivElement>(null)
  const lines = useMemo(() => text.split(/\r\n|\r|\n/), [text])
  const targetLine = line !== undefined && line >= 1 && line <= lines.length ? line : undefined
  useEffect(() => {
    if (!targetLine || !container.current) return
    const target = container.current.querySelector(`[data-preview-line="${targetLine}"]`)
    if (target instanceof HTMLElement) target.scrollIntoView({ block: 'center' })
  }, [targetLine, text])
  return (
    <div
      ref={container}
      data-code-preview
      className="min-h-0 flex-1 overflow-auto rounded-md border bg-background font-mono text-[13px] leading-5"
    >
      <div className="min-w-max py-3">
        {lines.map((entry, index) => {
          const number = index + 1
          const active = number === targetLine
          return (
            <div
              key={number}
              data-preview-line={number}
              className={active ? 'flex bg-accent/15 pr-4' : 'flex pr-4 hover:bg-muted/30'}
            >
              <span
                aria-hidden="true"
                className={
                  active
                    ? 'w-12 shrink-0 select-none border-r border-border/60 pr-3 text-right text-[11.5px] font-semibold tabular-nums text-primary'
                    : 'w-12 shrink-0 select-none border-r border-border/60 pr-3 text-right text-[11.5px] tabular-nums text-muted-foreground/75'
                }
              >
                {number}
              </span>
              <span className="whitespace-pre pl-3 text-foreground">{entry || ' '}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function TaskFileDialog({
  taskId,
  path,
  localFiles,
  onClose,
}: {
  taskId: string
  path: string
  localFiles?: {
    open: (path: string) => void
    image: (path: string, alt: string) => ReactNode
    remoteImage: (uri: string, alt: string) => ReactNode
  }
  onClose: () => void
}) {
  const { request, connection, connected } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const line = localMarkdownLine(path)
  const localPath = localMarkdownPath(path)
  const isMarkdown = /\.(?:md|markdown)(?:$|[?#])/i.test(path)
  const [showSource, setShowSource] = useState(() => !isMarkdown || Boolean(line))
  useEffect(() => {
    setShowSource(!isMarkdown || Boolean(line))
  }, [isMarkdown, line, path])
  const [revision, setRevision] = useState(0)
  const [copied, setCopied] = useState(false)
  const [result, setResult] = useState<{
    key: string
    url?: string
    text?: string
    markdown?: string
    bridgeId?: string
    error?: string
  }>()
  const transportAddress = connection ? createRuntimeClient(connection).url('/') : undefined
  const identity = JSON.stringify([
    taskId,
    path,
    connection?.address,
    connection?.token,
    transportAddress,
  ])
  const key = JSON.stringify([identity, revision])
  const currentKey = useRef(key)
  currentKey.current = key
  const saved = useRef<{ identity: string; state: PdfViewState | null }>({ identity, state: null })
  if (saved.current.identity !== identity) saved.current = { identity, state: null }
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    setCopied(false)
  }, [key])
  useEffect(() => {
    if (!connected || !connection) return
    let active = true
    const controller = new AbortController()
    void request('/api/tasks/files/share', { taskId, path }, taskFileShareSchema)
      .then(async ({ url }) => {
        if (!active) return
        const resolvedUrl = createRuntimeClient(connection).url(url)
        const bridgeId = randomUUID()
        let text: string | undefined
        let markdown: string | undefined
        if (isMarkdown || !NON_TEXT_PREVIEW_FILE.test(localPath ?? path)) {
          try {
            const response = await fetch(`${resolvedUrl}?content=1`, { signal: controller.signal })
            const contentType = response.headers.get('content-type') ?? ''
            const contentLength = Number(response.headers.get('content-length') ?? '0')
            if (
              response.ok &&
              (isMarkdown || /^text\/plain\b/i.test(contentType)) &&
              (!contentLength || contentLength <= MAX_INLINE_TEXT_PREVIEW_BYTES)
            ) {
              const body = await response.text()
              if (body.length <= MAX_INLINE_TEXT_PREVIEW_BYTES) {
                text = body
                if (isMarkdown) markdown = body
              }
            } else {
              void response.body?.cancel?.()
            }
          } catch {
            // Fall back to the iframe preview if raw content fetch fails.
          }
        }
        if (active) setResult({ key, url: resolvedUrl, text, markdown, bridgeId })
      })
      .catch((cause: unknown) => {
        if (active)
          setResult({ key, error: cause instanceof Error ? cause.message : String(cause) })
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [request, connected, connection, taskId, path, localPath, key, isMarkdown])
  const current = result?.key === key ? result : undefined
  const sendRestore = useCallback(() => {
    if (!current?.url || !current.bridgeId || currentKey.current !== key) return
    frame.current?.contentWindow?.postMessage(
      { channel: 'dovo-pdf', id: current.bridgeId, type: 'restore', state: saved.current.state },
      new URL(current.url).origin,
    )
  }, [current, key])
  useLayoutEffect(() => {
    if (!current?.url || !current.bridgeId) return
    const origin = new URL(current.url).origin
    const receive = (event: MessageEvent) => {
      if (
        currentKey.current !== key ||
        event.source !== frame.current?.contentWindow ||
        event.origin !== origin
      )
        return
      const message = parsePdfViewerMessage(event.data, current.bridgeId!)
      if (message?.type === 'ready') sendRestore()
      else if (message?.type === 'state') saved.current.state = message.state
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [current, key, sendRestore])
  const error = !connected ? 'Reconnect to the file’s computer to preview it.' : current?.error
  const hasRenderedMarkdown = isMarkdown && current?.markdown !== undefined
  const hasNativeText = current?.text !== undefined
  const fileName = markdownFileName(path)
  const fileLocation = displayDialogFilePath(path)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex h-[85dvh] max-w-5xl flex-col" aria-describedby={undefined}>
        <div className="flex items-center justify-between gap-3 pr-6">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <FileTypeIcon path={path} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <DialogTitle className="truncate">{fileName}</DialogTitle>
                {line !== undefined && (
                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                    L{line}
                  </span>
                )}
              </div>
              {fileLocation && fileLocation !== fileName && (
                <p
                  title={fileLocation}
                  className="truncate font-mono text-[11px] text-muted-foreground"
                >
                  {fileLocation}
                </p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {/\.(png|jpe?g|webp|gif|heic|heif)$/i.test(path) && (
              <EditChatImage source={{ taskId, path }} label={fileName} onEdit={onClose} />
            )}
            {hasNativeText && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (current?.text === undefined) return
                  void copyTextToClipboard(current.text).then(
                    () => setCopied(true),
                    () => {},
                  )
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </Button>
            )}
            {hasNativeText && current?.url && (
              <Button variant="outline" size="sm" asChild>
                <a href={`${current.url}?download=1`} download={fileName}>
                  Download original
                </a>
              </Button>
            )}
            {hasRenderedMarkdown && (
              <Button variant="outline" size="sm" onClick={() => setShowSource((value) => !value)}>
                {showSource ? 'Rendered' : 'Source'}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={!connected || (!current?.url && !current?.error)}
              onClick={() => setRevision((value) => value + 1)}
            >
              Refresh preview
            </Button>
          </div>
        </div>
        {error ? (
          <div role="alert" className="space-y-3 rounded-md border bg-muted/30 p-4 text-sm">
            <p>{error}</p>
            <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
              Retry preview
            </Button>
          </div>
        ) : hasRenderedMarkdown && !showSource ? (
          <div
            data-markdown-preview
            className="min-h-0 flex-1 overflow-auto rounded-md border bg-background px-5 py-4"
          >
            <MessageResponse localFiles={localFiles}>{current.markdown!}</MessageResponse>
          </div>
        ) : hasNativeText ? (
          <TaskFileCodePreview text={current.text!} line={line} />
        ) : current?.url ? (
          <iframe
            ref={frame}
            title="File preview"
            src={
              line
                ? `${current.url}#L${line}`
                : current.bridgeId
                  ? `${current.url}#dovo-pdf=${current.bridgeId}`
                  : current.url
            }
            onLoad={sendRestore}
            referrerPolicy="no-referrer"
            className="min-h-0 w-full flex-1 rounded-md border"
          />
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            Loading preview…
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
