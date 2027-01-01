import { createRoot } from 'react-dom/client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Schema } from 'effect'
import { marked } from 'marked'
import {
  decode,
  mutableStruct,
  sharingKeySchema,
  shareReaderSchema,
  sharingReaderKeysSchema,
  decryptSharing,
  decryptSharedContent,
  encryptSuggestion,
  artifactPrintDocument,
  artifactPreviewHtml,
  artifactSourceMarkdown,
  type SharedContent,
  artifactFeedGuestScript,
  parseSharedMarkdown,
  type SharedMarkdownNode,
} from '@dovo/protocol'
import {
  Button,
  HostedBrand,
  Input,
  Textarea,
  Badge,
  Message,
  MessageContent,
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from '@dovo/web-ui'
import { createSubmissionUuid } from './sharing-id.js'

const id = location.pathname.split('/')[2] ?? ''
const fragment = new URLSearchParams(location.hash.slice(1))
const access = fragment.get('access') ?? '',
  key = fragment.get('key') ?? '',
  token = fragment.get('share')
// Decryption material stays in the fragment; never send it to the server.
const path = '/v2/shares/' + id
const unchanged = Symbol()
class SignInEnded extends Error {}
class AccessError extends Error {}
async function request(endpoint: string, method = 'GET', value?: unknown, knownVersion?: number) {
  const response = await fetch(endpoint, {
    method,
    credentials: 'same-origin',
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: {
      ...(knownVersion ? { 'If-None-Match': `"${knownVersion}"` } : {}),
      ...(token ? { Authorization: 'DovoShare ' + token } : {}),
      ...(value === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: value === undefined ? undefined : JSON.stringify(value),
  })
  if (knownVersion && response.status === 304) return unchanged
  if (endpoint === '/auth/status' && response.status === 401)
    throw new SignInEnded('Sign-in did not finish. Start again.')
  if ([401, 404].includes(response.status))
    throw new AccessError(
      'This link has expired, was revoked, or needs an invited account. Sign in to check private access.',
    )
  if (!response.ok)
    throw new Error(
      response.status === 429
        ? 'Too many requests. Please try again later.'
        : 'Could not reach Dovo Share. Try again.',
    )
  return (await response.json()) as unknown
}
function Artifact({ content }: { content: Extract<SharedContent, { kind: 'artifact' }> }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const artifact = content.artifact
  const html =
    artifact.format === 'html' || artifact.format === 'mdx' || artifact.format === 'svg'
      ? artifact.content
      : marked.parse(
          artifact.format === 'code' ? artifactSourceMarkdown(artifact) : artifact.content,
          { async: false, gfm: true },
        )
  const send = () =>
    frame.current?.contentWindow?.postMessage(
      {
        type: 'dovo:artifact-data',
        payload: {
          data: content.feed?.data ?? null,
          updatedAt: content.feed?.updatedAt ?? null,
          enabled: !!content.feed,
          stale:
            !!content.feed && Date.now() - content.feed.updatedAt > content.feed.seconds * 2000,
        },
      },
      '*',
    )
  useEffect(() => {
    send()
    if (!content.feed) return
    const intervalMs = Math.max(1000, Math.min(30_000, content.feed.seconds * 1000))
    const timer = window.setInterval(send, intervalMs)
    return () => window.clearInterval(timer)
  }, [content.feed])
  return (
    <iframe
      ref={frame}
      onLoad={send}
      title={artifact.title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={artifactPrintDocument(artifactFeedGuestScript + html).html}
      style={{ width: '100%', height: 'calc(100dvh - 160px)', border: 0 }}
    />
  )
}
function MarkdownNode({ node }: { node: SharedMarkdownNode }) {
  const children =
    'children' in node
      ? node.children.map((child, index) => <MarkdownNode key={index} node={child} />)
      : null
  switch (node.type) {
    case 'root':
      return <>{children}</>
    case 'paragraph':
      return <p>{children}</p>
    case 'text':
      return <>{node.value}</>
    case 'html':
      return <code data-streamdown="inline-code">{node.value}</code>
    case 'heading':
      switch (node.depth) {
        case 1:
          return <h1>{children}</h1>
        case 2:
          return <h2>{children}</h2>
        case 3:
          return <h3>{children}</h3>
        case 4:
          return <h4>{children}</h4>
        case 5:
          return <h5>{children}</h5>
        case 6:
          return <h6>{children}</h6>
      }
    case 'strong':
      return <strong>{children}</strong>
    case 'emphasis':
      return <em>{children}</em>
    case 'delete':
      return <del>{children}</del>
    case 'code':
      return (
        <div data-streamdown="code-block">
          <div data-streamdown="code-block-header">{node.lang ?? 'text'}</div>
          <div data-streamdown="code-block-body">
            <pre tabIndex={0} aria-label="Code block">
              <code>{node.value}</code>
            </pre>
          </div>
        </div>
      )
    case 'inlineCode':
      return <code data-streamdown="inline-code">{node.value}</code>
    case 'break':
      return <br />
    case 'thematicBreak':
      return <hr />
    case 'blockquote':
      return <blockquote>{children}</blockquote>
    case 'list':
      return node.ordered ? <ol start={node.start ?? 1}>{children}</ol> : <ul>{children}</ul>
    case 'listItem':
      return (
        <li>
          {node.checked !== null && node.checked !== undefined
            ? `${node.checked ? '☑' : '☐'} `
            : ''}
          {children}
        </li>
      )
    case 'link':
      return /^https?:\/\//i.test(node.url) ? (
        <a href={node.url} target="_blank" rel="noreferrer">
          {children}
        </a>
      ) : (
        <>{children}</>
      )
    case 'image':
      return <span>{node.alt ? `[Image: ${node.alt}]` : '[Image excluded]'}</span>
    case 'table':
      return (
        <div className="sharing-table" data-streamdown="table-wrapper">
          <table>
            <tbody>{children}</tbody>
          </table>
        </div>
      )
    case 'tableRow':
      return <tr>{children}</tr>
    case 'tableCell':
      return <td>{children}</td>
    default:
      return <>{children}</>
  }
}
function Markdown({ text }: { text: string }) {
  const node = useMemo(() => parseSharedMarkdown(text), [text])
  return <MarkdownNode node={node} />
}
function App() {
  const [content, setContent] = useState<SharedContent | null>(null),
    [view, setView] = useState<typeof shareReaderSchema.Type | null>(null)
  const [keys, setKeys] = useState<typeof sharingReaderKeysSchema.Type | null>(null)
  const [refreshError, setRefreshError] = useState(''),
    [actionError, setActionError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false)
  const [name, setName] = useState(''),
    [text, setText] = useState('')
  const [login, setLogin] = useState<{ code: string; url: string; expiresAt: number } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const latest = useRef(0)
  useEffect(() => {
    if (!id) return
    let stopped = false,
      timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      try {
        decode(sharingKeySchema, key)
        const packet = await request(
          path + '/read?access=' + encodeURIComponent(access),
          'GET',
          undefined,
          latest.current,
        )
        if (stopped) return
        if (packet === unchanged) {
          setRefreshError('')
          return
        }
        const next = decode(shareReaderSchema, packet)
        if (next.version < latest.current)
          throw new Error('An older shared version was received. Refresh to retry.')
        if (next.version !== latest.current) {
          const reader = decode(sharingReaderKeysSchema, decryptSharing(next.box, key))
          const value = decryptSharedContent(id, next.packet, reader)
          if (value.kind !== next.kind) throw new Error('The shared content type does not match')
          setKeys(reader)
          setContent(value)
          setView(next)
          latest.current = next.version
        }
        setRefreshError('')
      } catch (cause) {
        if (stopped) return
        if (cause instanceof AccessError) {
          setContent(null)
          setView(null)
          setKeys(null)
          latest.current = 0
        }
        setRefreshError(
          cause instanceof Error ? cause.message : 'Could not read this encrypted share',
        )
      } finally {
        if (!stopped) timer = setTimeout(() => void refresh(), 5000)
      }
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [attempt])
  const pendingSubmissionRef = useRef<{ fingerprint: string; id: string } | null>(null)
  const submissionIdFor = (fingerprint: string) => {
    if (pendingSubmissionRef.current?.fingerprint === fingerprint) {
      return pendingSubmissionRef.current.id
    }
    const nextId = createSubmissionUuid()
    pendingSubmissionRef.current = { fingerprint, id: nextId }
    return nextId
  }
  const act = async (run: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setActionError('')
    setNotice('')
    try {
      await run()
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Action failed')
    } finally {
      setBusy(false)
    }
  }
  const checkLogin = async () => {
    const status = decode(
      mutableStruct({ ready: Schema.Boolean }),
      await request('/auth/status').catch((error: unknown) => {
        if (error instanceof SignInEnded) setLogin(null)
        throw error
      }),
    )
    if (status.ready) {
      setLogin(null)
      setAttempt((value) => value + 1)
    } else setNotice('Complete sign-in, then check again.')
  }
  useEffect(() => {
    const resume = () => {
      if (login) void act(checkLogin)
    }
    window.addEventListener('focus', resume)
    return () => window.removeEventListener('focus', resume)
  })
  const threadTurns = useMemo(() => {
    const turns: Extract<SharedContent, { kind: 'thread' }>['messages'][] = []
    if (content?.kind !== 'thread') return turns
    for (const message of content.messages) {
      if (message.role === 'user' || !turns.length) turns.push([])
      turns[turns.length - 1]!.push(message)
    }
    return turns
  }, [content])
  const title =
    content?.kind === 'thread'
      ? content.title
      : content?.kind === 'brief'
        ? content.brief.brief.title
        : content?.artifact.title
  return (
    <div className={content?.kind === 'thread' ? 'app-shell shared-thread-shell' : 'app-shell'}>
      <header className="site-header">
        <HostedBrand product="Share" />
        <div className="artifact-title">
          <h1>{title ?? 'Encrypted sharing'}</h1>
          <Badge variant="outline" className="sharing-encryption">
            Encrypted
          </Badge>
        </div>
      </header>
      <main
        className={
          content?.kind === 'artifact'
            ? 'artifact-workspace'
            : content?.kind === 'thread'
              ? 'shared-thread-workspace'
              : 'shared-conversation'
        }
      >
        {actionError && (
          <p role="alert" className="status-message error">
            {actionError}
          </p>
        )}
        {refreshError && (
          <p role="alert" className="status-message error">
            {refreshError}
          </p>
        )}
        {notice && (
          <p role="status" className="status-message">
            {notice}
          </p>
        )}
        {!content && (
          <section className="sharing-empty">
            <h1>Shared with you</h1>
            <p>
              Open the complete invitation link to decrypt the content. Private invitations also
              require the invited account.
            </p>
            {!id && <p>Publish and manage encrypted threads and artifacts in Dovo Studio.</p>}
            {!!id && (
              <Button
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const value = decode(
                      mutableStruct({
                        code: Schema.String,
                        url: Schema.String,
                        expiresAt: Schema.Number,
                      }),
                      await request('/auth/start', 'POST', {}),
                    )
                    const destination = new URL(value.url)
                    if (!['http:', 'https:'].includes(destination.protocol))
                      throw new Error('Invalid sign-in destination')
                    setLogin(value)
                  })
                }
              >
                Sign in for private access
              </Button>
            )}
            {login && (
              <>
                <p>
                  Compare sign-in code: <code>{login.code}</code>
                </p>
                <a href={login.url} target="_blank" rel="noreferrer">
                  Continue sign-in
                </a>
                <Button disabled={busy} onClick={() => void act(checkLogin)}>
                  Check sign-in
                </Button>
              </>
            )}
          </section>
        )}
        {content?.kind === 'artifact' && view && (
          <p className="sharing-meta">
            {view.paused ? 'Updates paused' : 'Automatic updates enabled'} · Last published{' '}
            {new Date(view.updatedAt).toLocaleString()}
          </p>
        )}
        {content?.kind === 'artifact' && <Artifact content={content} />}
        {content?.kind === 'brief' && (
          <section
            className="mx-auto flex w-full max-w-[52rem] flex-col gap-6 px-4 py-6"
            aria-label="Shared Brief"
          >
            {content.brief.brief.summary && (
              <p className="text-sm text-muted-foreground">{content.brief.brief.summary}</p>
            )}
            <div className="flex flex-col gap-3">
              <h2 className="text-base font-semibold">
                Decisions ({content.brief.decisions.length})
              </h2>
              {content.brief.decisions.length === 0 ? (
                <p className="text-sm text-muted-foreground">No published decisions yet.</p>
              ) : (
                content.brief.decisions.map((decision) => (
                  <article
                    key={decision.decisionKey}
                    className="rounded-lg border border-border bg-card p-4"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">#{decision.decisionKey}</Badge>
                      <Badge variant={decision.status === 'superseded' ? 'secondary' : 'default'}>
                        {decision.status}
                      </Badge>
                      <h3 className="text-sm font-medium">{decision.title}</h3>
                      {decision.supersededBy && (
                        <span className="text-xs text-muted-foreground">
                          Superseded by #{decision.supersededBy}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-sm">{decision.ruling}</p>
                    {decision.body && (
                      <div className="studio-markdown mt-3 text-sm">
                        <Markdown text={decision.body} />
                      </div>
                    )}
                  </article>
                ))
              )}
            </div>
            {content.brief.pages.length > 0 && (
              <div className="flex flex-col gap-3">
                <h2 className="text-base font-semibold">Pages ({content.brief.pages.length})</h2>
                {content.brief.pages.map((page) => (
                  <article key={page.slug} className="rounded-lg border border-border bg-card p-4">
                    <h3 className="text-sm font-semibold">{page.title}</h3>
                    <div className="studio-markdown mt-2 text-sm">
                      <Markdown text={page.body} />
                    </div>
                  </article>
                ))}
              </div>
            )}
            {content.brief.workItems.length > 0 && (
              <div className="flex flex-col gap-2">
                <h2 className="text-base font-semibold">
                  Work items ({content.brief.workItems.length})
                </h2>
                <ul className="flex flex-col gap-2">
                  {content.brief.workItems.map((item, idx) => (
                    <li
                      key={`${item.title}:${idx}`}
                      className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm"
                    >
                      <span>{item.title}</span>
                      <Badge variant="outline">{item.status}</Badge>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {content.brief.prototypes.length > 0 && (
              <div className="flex flex-col gap-3">
                <h2 className="text-base font-semibold">
                  Prototypes ({content.brief.prototypes.length})
                </h2>
                {content.brief.prototypes.map((proto) => {
                  const entry =
                    proto.files.find((f) => f.path === proto.entryPath) ?? proto.files[0]
                  return (
                    <article
                      key={`${proto.title}:${proto.version}`}
                      className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4"
                    >
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-medium">{proto.title}</h3>
                        <Badge variant="outline">v{proto.version}</Badge>
                        <Badge variant="secondary">{proto.status}</Badge>
                      </div>
                      {entry && (
                        <iframe
                          title={`${proto.title} v${proto.version}`}
                          sandbox="allow-scripts"
                          srcDoc={artifactPreviewHtml(entry.content)}
                          className="h-[360px] w-full rounded border border-border bg-white"
                        />
                      )}
                    </article>
                  )
                })}
              </div>
            )}
            <section className="sharing-suggestion" aria-labelledby="brief-feedback-heading">
              <div className="sharing-composer">
                <h2 id="brief-feedback-heading">Send private feedback to owner</h2>
                <p className="sharing-composer-hint" id="brief-feedback-hint">
                  Read-only snapshot. Feedback is encrypted and visible only to the Brief owner.
                </p>
                <form
                  onSubmit={(event) => {
                    event.preventDefault()
                    void act(async () => {
                      if (!keys || !view)
                        throw new Error('Reload this Brief before sending feedback')
                      const submitted = text.trim()
                      if (!submitted) return
                      const submittedName = name.trim()
                      const submissionId = submissionIdFor(
                        JSON.stringify([
                          'brief',
                          id,
                          view.packet.revision,
                          submittedName,
                          submitted,
                        ]),
                      )
                      await request(
                        path + '/suggestions?access=' + encodeURIComponent(access),
                        'POST',
                        encryptSuggestion(
                          {
                            shareId: id,
                            revision: view.packet.revision,
                            name: submittedName,
                            text: submitted,
                          },
                          keys.suggestionKey,
                          submissionId,
                        ),
                      )
                      pendingSubmissionRef.current = null
                      setText((current) => (current.trim() === submitted ? '' : current))
                      setNotice('Feedback sent to the Brief owner.')
                    })
                  }}
                >
                  <label>
                    <span className="sr-only">Feedback</span>
                    <Textarea
                      aria-label="Brief feedback"
                      required
                      maxLength={12000}
                      value={text}
                      onChange={(event) => setText(event.target.value)}
                      rows={2}
                      placeholder="Leave private feedback on this Brief…"
                      aria-describedby="brief-feedback-hint"
                    />
                  </label>
                  <div className="sharing-composer-actions">
                    <label className="sharing-name">
                      <span className="sr-only">Your name (optional)</span>
                      <Input
                        aria-label="Your name (optional)"
                        placeholder="Your name (optional)"
                        value={name}
                        maxLength={100}
                        onChange={(event) => setName(event.target.value)}
                      />
                    </label>
                    <Button type="submit" disabled={busy || !text.trim()}>
                      {busy ? 'Sending…' : 'Send feedback'}
                    </Button>
                  </div>
                </form>
              </div>
            </section>
          </section>
        )}
        {content?.kind === 'thread' && (
          <>
            <Conversation className="min-h-0" aria-label="Shared thread messages" aria-live="off">
              <ConversationContent className="sharing-messages mx-auto w-full max-w-[48rem] gap-5 px-4 py-4 md:pl-16 md:pr-5">
                {threadTurns.map((messages) => (
                  <div
                    className="studio-chat-turn flex min-w-0 flex-col gap-3"
                    key={messages[0]!.id}
                  >
                    {messages.map((message) => (
                      <Message
                        from={message.role}
                        key={message.id}
                        data-message-id={message.id}
                        aria-label={message.role === 'user' ? 'User message' : 'Agent message'}
                      >
                        <div className="group/message flex min-w-0 flex-col gap-2">
                          <MessageContent>
                            <div className="studio-markdown sharing-message-text min-w-0 max-w-full">
                              <Markdown text={message.text} />
                            </div>
                          </MessageContent>
                          {message.createdAt && (
                            <time
                              dateTime={message.createdAt}
                              className="sharing-message-time text-[0.625rem] text-muted-foreground group-[.is-user]:ml-auto"
                            >
                              {new Date(message.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </time>
                          )}
                        </div>
                      </Message>
                    ))}
                  </div>
                ))}
              </ConversationContent>
              <ConversationScrollButton />
            </Conversation>
            <section className="sharing-suggestion" aria-labelledby="suggestion-heading">
              <div className="sharing-composer">
                <h2 id="suggestion-heading">Suggest a next prompt</h2>
                <p className="sharing-composer-hint" id="suggestion-hint">
                  Only the owner can read and send your suggestion to the agent.
                </p>
                <form
                  onSubmit={(event) => {
                    event.preventDefault()
                    void act(async () => {
                      if (!keys || !view)
                        throw new Error('Reload this thread before suggesting a prompt')
                      const submitted = text.trim()
                      if (!submitted) return
                      const submittedName = name.trim()
                      const submissionId = submissionIdFor(
                        JSON.stringify([
                          'thread',
                          id,
                          view.packet.revision,
                          submittedName,
                          submitted,
                        ]),
                      )
                      await request(
                        path + '/suggestions?access=' + encodeURIComponent(access),
                        'POST',
                        encryptSuggestion(
                          {
                            shareId: id,
                            revision: view.packet.revision,
                            name: submittedName,
                            text: submitted,
                          },
                          keys.suggestionKey,
                          submissionId,
                        ),
                      )
                      pendingSubmissionRef.current = null
                      setText((current) => (current.trim() === submitted ? '' : current))
                      setNotice('Suggestion sent to the owner.')
                    })
                  }}
                >
                  <label>
                    <span className="sr-only">Suggested prompt</span>
                    <Textarea
                      aria-label="Suggested prompt"
                      required
                      maxLength={12000}
                      value={text}
                      onChange={(event) => setText(event.target.value)}
                      rows={2}
                      placeholder="Suggest a next prompt…"
                      aria-describedby="suggestion-hint"
                    />
                  </label>
                  <div className="sharing-composer-actions">
                    <label className="sharing-name">
                      <span className="sr-only">Your name (optional)</span>
                      <Input
                        aria-label="Your name (optional)"
                        placeholder="Your name (optional)"
                        value={name}
                        maxLength={100}
                        onChange={(event) => setName(event.target.value)}
                      />
                    </label>
                    <Button type="submit" disabled={busy || !text.trim()}>
                      {busy ? 'Sending…' : 'Send suggestion'}
                    </Button>
                  </div>
                </form>
                {view && (
                  <p className="sharing-meta" role="status">
                    {view.paused ? 'Updates paused' : 'Automatic updates enabled'} · Last published{' '}
                    {new Date(view.updatedAt).toLocaleString()}
                  </p>
                )}
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  )
}
const root = document.getElementById('app')
if (!root) throw new Error('Page unavailable')
createRoot(root).render(<App />)
