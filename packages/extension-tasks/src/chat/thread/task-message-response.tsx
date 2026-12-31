import { Check, Copy, Download, ExternalLink, Loader2, PanelRight, RotateCw } from 'lucide-react'
import { useImageRead } from '../use-image-read'
import { TaskIssueLinkPreview } from './task-issue-link-preview'
import { NativeFileDrag } from './native-file-drag'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { CodePreview } from '@dovo/studio-ui/code-preview'
import { ImageViewer } from '@dovo/studio-ui/image-viewer'
import { selectConversationConnection } from './workspace-selection'
import { useRepositoryOpen } from '@dovo/studio-core/repository-open'
import {
  createRuntimeClient,
  indexTaskMdxSignals,
  mdxSignalDispatchResponseSchema,
  taskFileShareSchema,
  localMarkdownLine,
  taskImageReadSchema,
  richMarkdown,
  markdownWithReferencePrefix,
  cachedMarkdownParts,
  localMarkdownPath,
  markdownFileName,
  markdownMediaKind,
  artifactTemplatePrompt,
  randomUUID,
  parsePdfViewerMessage,
  composerBotAvatarSignature,
  composerReferenceBots,
  composerReferenceStudioItems,
  composerStudioItemsSignature,
  parseBotAvatarSignature,
  parseStudioItemsSignature,
  runtimeComputerName,
  taskResources,
  resolveScopedAgents,
  type PdfViewState,
} from '@dovo/protocol'
import { readSharedBrowserTabs } from '../../browser/shared-browser-tabs'
import { TaskVisualization } from './task-visualization'
import { ConversationVisibilityContext } from '../conversation-visibility'
import { useDownloadNotice } from '../use-download-notice'
import { checkoutFilesSchema, findCheckoutFile, revealThreadFile } from './checkout-file'
import { ChatImageFrame, EditChatImage } from '../composer/chat-image-edit-context'
import {
  memo,
  useContext,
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
const NO_REFERENCE_STATE = {
  id: undefined,
  repositoryId: undefined,
  agentId: undefined,
  agentOverrides: undefined,
  harness: undefined,
  bot: undefined,
  botMention: undefined,
  resourceBot: undefined,
  agents: undefined,
  repositories: undefined,
  defaults: undefined,
} as const
const NO_MDX_SIGNAL_SNAPSHOT = {
  supported: false,
  entries: undefined,
} as const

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
  const current = useImageRead({
    connected,
    identity: JSON.stringify([
      taskId,
      path,
      connection?.runtimeId,
      connection?.address,
      connection?.token,
    ]),
    load: async () =>
      (
        await request(
          '/api/tasks/images/read',
          { taskId, path, maxSize: 1024 },
          taskImageReadSchema,
        )
      ).uri,
  })
  if (!connected) return <span>Reconnect to load {alt}.</span>
  if (current?.error)
    return (
      <span role="alert">
        {current.error}{' '}
        <button type="button" onClick={current.retry}>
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
    <span role="status">
      {uiText('Loading')} {alt}…
    </span>
  )
}
export const TaskMessageResponse = memo(function TaskMessageResponse({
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
  const hasStudioReferenceToken = children.includes('studio:') || children.includes('runtime:')
  const hasReferenceToken =
    (userMessage && (/[@$`]/.test(children) || hasStudioReferenceToken)) || hasStudioReferenceToken
  const hasBotMentionToken =
    hasReferenceToken && children.includes('@') && children.includes('studio:')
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
        if (!hasReferenceToken) return NO_REFERENCE_STATE
        const task = value.workspace.tasks.find((task) => task.id === taskId)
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
          agents: value.workspace.agents,
          repositories: value.workspace.repositories,
          defaults: value.snapshot?.defaults,
        }
      },
      [taskId, hasReferenceToken],
    ),
    sameWorkspaceFields,
  )
  const botAvatarSig = useWorkspaceSelector(
    useCallback(
      (value: ReturnType<typeof useWorkspace>) => {
        if (!hasBotMentionToken) return ''
        return composerBotAvatarSignature(
          composerReferenceBots([
            {
              runtimeId: value.snapshot?.runtimeId ?? value.connection?.runtimeId ?? 'local',
              tasks: value.workspace.tasks,
            },
            ...(value.runtimes ?? []).flatMap((owner) =>
              owner.profile.id !== value.activeRuntimeId && owner.snapshot
                ? [
                    {
                      runtimeId:
                        owner.snapshot.runtimeId ??
                        owner.profile.connection.runtimeId ??
                        owner.profile.id,
                      tasks: owner.snapshot.workspace.tasks,
                    },
                  ]
                : [],
            ),
          ]),
        )
      },
      [hasBotMentionToken],
    ),
    Object.is,
  )
  const studioItemsSig = useWorkspaceSelector(
    useCallback(
      (value: ReturnType<typeof useWorkspace>) => {
        if (!hasStudioReferenceToken) return ''
        const defaultRuntimeId = value.snapshot?.runtimeId ?? value.connection?.runtimeId ?? 'local'
        const activeOwner = (value.runtimes ?? []).find(
          (owner) => owner.profile.id === value.activeRuntimeId,
        )
        const tabs = readSharedBrowserTabs('main', { migrateLibrary: false }).state?.tabs ?? []
        return composerStudioItemsSignature(
          composerReferenceStudioItems(
            [
              {
                runtimeId: defaultRuntimeId,
                name:
                  activeOwner || value.snapshot?.runtimeHost
                    ? runtimeComputerName({
                        profile: activeOwner?.profile,
                        snapshot: value.snapshot ?? activeOwner?.snapshot,
                      })
                    : undefined,
                runtimeIcon: (value.snapshot ?? activeOwner?.snapshot)?.runtimeIcon,
                tasks: value.workspace.tasks,
              },
              ...(value.runtimes ?? []).flatMap((owner) =>
                owner.profile.id !== value.activeRuntimeId
                  ? [
                      {
                        runtimeId:
                          owner.snapshot?.runtimeId ??
                          owner.profile.connection.runtimeId ??
                          owner.profile.id,
                        name: runtimeComputerName(owner),
                        runtimeIcon: owner.snapshot?.runtimeIcon,
                        tasks: owner.snapshot?.workspace.tasks,
                      },
                    ]
                  : [],
              ),
            ],
            tabs,
            defaultRuntimeId,
          ),
        )
      },
      [hasStudioReferenceToken],
    ),
    Object.is,
  )
  const referenceResources = useMemo(() => {
    if (!hasReferenceToken) return undefined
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
      bots: parseBotAvatarSignature(botAvatarSig),
      studioItems: parseStudioItemsSignature(studioItemsSig),
    }
  }, [referenceState, taskId, hasReferenceToken, botAvatarSig, studioItemsSig])
  const [error, setError] = useState('')
  const [previewPath, setPreviewPath] = useState<string>()
  const announceDownload = useDownloadNotice()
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
      announceDownload(markdownFileName(path))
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
    [request, connection, connected, taskId, openExternalLink, announceDownload],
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
  const hasMdxMarkup =
    /(?:^|[\s(>])<[A-Z][A-Za-z0-9]*(?:[\s/>]|$)/.test(children) ||
    children.includes('$signal:') ||
    children.includes('{{signal:')
  const mdxSignalSnapshot = useWorkspaceSelector(
    useCallback(
      (value: ReturnType<typeof useWorkspace>) => {
        if (!hasMdxMarkup) return NO_MDX_SIGNAL_SNAPSHOT
        return {
          supported: Boolean(value.snapshot?.mdxSignalsSupported),
          entries: value.snapshot?.mdxSignals,
        }
      },
      [hasMdxMarkup],
    ),
    sameWorkspaceFields,
  )
  const mdxSignalsSupported = mdxSignalSnapshot.supported
  const mdxSignalEntries = mdxSignalSnapshot.entries
  const mdxSignals = useMemo(() => {
    if (!hasMdxMarkup) return undefined
    const signals = indexTaskMdxSignals(mdxSignalEntries, taskId)
    return {
      signals,
      supported: mdxSignalsSupported && connected,
      dispatch:
        mdxSignalsSupported && connected
          ? (req: { key: string; event: string; payload?: unknown; confirmed?: boolean }) =>
              request(
                '/api/mdx-signals/dispatch',
                { taskId, ...req },
                mdxSignalDispatchResponseSchema,
              )
          : undefined,
    }
  }, [hasMdxMarkup, mdxSignalsSupported, mdxSignalEntries, taskId, connected, request])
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
          <DropdownMenu.Content className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-xs">
            <DropdownMenu.Item
              className="flex cursor-default items-center gap-2 rounded px-2 py-1.5 outline-none focus:bg-accent"
              onSelect={() => {
                window.dispatchEvent(
                  new CustomEvent('dovo:open-thread-diff', { detail: { taskId, path } }),
                )
              }}
            >
              Open in thread diff
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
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
              studioOnly={!userMessage}
              mdxSignals={mdxSignals}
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
})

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
        <DialogContent className="flex max-h-[90dvh] max-w-5xl flex-col overflow-hidden">
          <DialogTitle className="shrink-0">{label}</DialogTitle>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <ImageViewer src={uri} alt={label} className="h-[55dvh] min-h-48" />
          </div>
          <a href={uri} target="_blank" rel="noreferrer" className="shrink-0 text-xs underline">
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
  const visible = useContext(ConversationVisibilityContext)
  const [revision, setRevision] = useState(0)
  const [source, setSource] = useState<{ key: string; url?: string; error?: string }>()
  const key = JSON.stringify([taskId, path, connection?.address, connection?.token])
  const local = localMarkdownPath(path) !== undefined
  useEffect(() => {
    if (!visible || !local || !connected || !connection) return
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
  }, [visible, local, connected, connection, request, taskId, path, key, revision])
  if (!visible) return null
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
const MAX_INLINE_TEXT_PREVIEW_BYTES = 2 * 1024 * 1024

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
  const uiText = useInterfaceText()

  const { request, connection, connected } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const announceDownload = useDownloadNotice()
  const visible = useContext(ConversationVisibilityContext)
  useLayoutEffect(() => {
    if (!visible && markdownMediaKind(path) === 'video') onClose()
  }, [visible, path, onClose])
  const line = localMarkdownLine(path)
  const localPath = localMarkdownPath(path)
  const isMarkdown = /\.(?:md|markdown)(?:$|[?#])/i.test(path)
  const isRasterImage = /\.(?:png|jpe?g|webp|gif|heic|heif|ico)(?:$|[?#])/i.test(localPath ?? path)
  const [showSource, setShowSource] = useState(() => !isMarkdown || Boolean(line))
  const [imageFailed, setImageFailed] = useState(false)
  useEffect(() => {
    setShowSource(!isMarkdown || Boolean(line))
  }, [isMarkdown, line, path])
  const [revision, setRevision] = useState(0)
  const [copied, setCopied] = useState(false)
  const [sidebarError, setSidebarError] = useState('')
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
    setImageFailed(false)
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
  const openInSidebar = async () => {
    setSidebarError('')
    try {
      const file = await findCheckoutFile(
        displayDialogFilePath(path),
        async (query) =>
          (await request('/api/tasks/files', { id: taskId, query }, checkoutFilesSchema)).files,
      )
      if (!file) throw new Error(uiText('This file is outside this thread’s checkout.'))
      onClose()
      revealThreadFile({ taskId, path: file, line: line ?? 1 })
    } catch (cause) {
      setSidebarError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  const hasRenderedMarkdown = isMarkdown && current?.markdown !== undefined
  const hasNativeText = current?.text !== undefined
  const hasNativeImage = isRasterImage && !imageFailed && !!current?.url
  const fileName = markdownFileName(path)
  const rawLocation = displayDialogFilePath(path)
  const normalizedLocation = rawLocation.replace(/\\/g, '/')
  const fileLocation = normalizedLocation.endsWith(`/${fileName}`)
    ? normalizedLocation.slice(0, -fileName.length - 1)
    : rawLocation
  const embedSrc = current?.url
    ? `${current.url}?embed=1${
        line ? `#L${line}` : current.bridgeId ? `#dovo-pdf=${current.bridgeId}` : ''
      }`
    : undefined
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="flex h-[85dvh] max-w-5xl flex-col gap-0 overflow-hidden p-0"
        aria-describedby={undefined}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-surface-l2/50 px-5 py-3 pr-16">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted/40"
            >
              <FileTypeIcon path={path} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <DialogTitle className="truncate text-sm font-semibold">{fileName}</DialogTitle>
                {line !== undefined && (
                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 font-mono text-micro font-medium tabular-nums text-muted-foreground">
                    L{line}
                  </span>
                )}
              </div>
              {fileLocation && fileLocation !== fileName && (
                <p
                  title={rawLocation}
                  className="truncate font-mono text-micro text-muted-foreground"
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
                className="h-7 gap-1.5 px-2.5 text-xs"
                onClick={() => {
                  if (current?.text === undefined) return
                  void copyTextToClipboard(current.text).then(
                    () => setCopied(true),
                    () => {},
                  )
                }}
              >
                {copied ? (
                  <Check className="size-3.5 text-status-success" aria-hidden="true" />
                ) : (
                  <Copy className="size-3.5 text-muted-foreground" aria-hidden="true" />
                )}
                {copied ? uiText('Copied') : uiText('Copy')}
              </Button>
            )}
            {hasRenderedMarkdown && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => setShowSource((value) => !value)}
              >
                {showSource ? 'Rendered' : 'Source'}
              </Button>
            )}
            {hasNativeText && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 px-2.5 text-xs"
                disabled={!connected}
                onClick={() => void openInSidebar()}
              >
                <PanelRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                {uiText('Open in sidebar')}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-7 w-7 p-0"
              title="Refresh preview"
              aria-label="Refresh preview"
              disabled={!connected || (!current?.url && !current?.error)}
              onClick={() => setRevision((value) => value + 1)}
            >
              <RotateCw className="size-3.5" aria-hidden="true" />
              <span className="sr-only">Refresh preview</span>
            </Button>
            {current?.url && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 w-7 p-0"
                title="Open preview in browser"
                asChild
              >
                <a
                  href={current.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open preview in browser"
                >
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                  <span className="sr-only">Open preview in browser</span>
                </a>
              </Button>
            )}
            {current?.url && (
              <Button variant="default" size="sm" className="h-7 gap-1.5 px-2.5 text-xs" asChild>
                <a
                  href={`${current.url}?download=1`}
                  download={fileName}
                  aria-label="Download original"
                  onClick={() => announceDownload(fileName)}
                >
                  <Download className="size-3.5" aria-hidden="true" />
                  Download
                </a>
              </Button>
            )}
          </div>
        </div>
        {sidebarError && (
          <p role="alert" className="shrink-0 border-b px-5 py-2 text-xs text-destructive">
            {sidebarError}
          </p>
        )}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background/60 p-3">
          {error ? (
            <div
              role="alert"
              className="m-auto max-w-md space-y-3 rounded-xl border border-border/60 bg-muted/30 p-5 text-center text-sm"
            >
              <p className="text-muted-foreground">{error}</p>
              <Button variant="outline" size="sm" onClick={() => setRevision((value) => value + 1)}>
                Retry preview
              </Button>
            </div>
          ) : hasRenderedMarkdown && !showSource ? (
            <div
              data-markdown-preview
              className="min-h-0 flex-1 overflow-auto rounded-xl border border-border/60 bg-background px-6 py-5"
            >
              <MessageResponse localFiles={localFiles}>{current.markdown!}</MessageResponse>
            </div>
          ) : hasNativeText ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/60">
              <CodePreview text={current.text!} path={localPath ?? path} line={line} />
            </div>
          ) : hasNativeImage && current?.url ? (
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-muted/20 p-4">
              <img
                key={key}
                src={`${current.url}?content=1`}
                alt={fileName}
                referrerPolicy="no-referrer"
                onError={() => setImageFailed(true)}
                className="max-h-full max-w-full rounded-lg object-contain shadow-sm"
              />
            </div>
          ) : embedSrc ? (
            <iframe
              ref={frame}
              title="File preview"
              src={embedSrc}
              onLoad={sendRestore}
              referrerPolicy="no-referrer"
              className="min-h-0 w-full flex-1 rounded-xl border border-border/60 bg-background"
            />
          ) : (
            <div
              role="status"
              className="flex min-h-0 flex-1 items-center justify-center gap-2 rounded-xl border border-border/60 bg-muted/15 text-sm text-muted-foreground"
            >
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              Loading preview…
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
