import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { LauncherComparison } from './launcher-comparison'
import { investigationPrompt, suggestedAction } from './launcher-intelligence'
import { LauncherAnswer } from './launcher-answer'
import { LauncherVoice } from './launcher-voice'
import { LAUNCHER_HEADER_BAR, LAUNCHER_MODULE_CARD } from './launcher-thread-style'
import { LauncherCapture } from './launcher-capture'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUp,
  Clipboard,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from 'lucide-react'
import { Button, ChoicePicker, Textarea } from '@dovo/studio-ui'
import { copyTextToClipboard, readTextFromClipboard } from '@dovo/studio-ui/clipboard'
import {
  createRuntimeClient,
  quickAiAnswerSchema,
  quickAiCommands as aiCommands,
  quickAiOptionsSchema,
  quickAiTextLimit,
  randomUUID,
  resolveRuntimeTarget,
  snapshotSchema,
  type QuickAiModel,
  type LauncherContext,
  type QuickAiRequest,
  type RuntimeProfile,
  type RuntimeRegistry,
  type TaskLauncherBridge,
} from '@dovo/protocol'
import {
  QUICK_AI_RECENT_HEADING,
  asThreadDraft,
  extractFencedCodeBlocks,
  nextStep,
  recentTurns,
  regenerate,
  switchReply,
  type AiChat,
  type AiSeed,
} from './quick-ai-session'
import { orderRuntimeProfiles, usePinnedRuntimeOverrides } from './runtime-pins'

function fresh(profile: RuntimeProfile, seed?: AiSeed): AiChat {
  return {
    id: randomUUID(),
    profile,
    turns: [],
    context: seed?.context ?? '',
    question: seed?.question ?? '',
    model: seed?.model ?? seed?.workflow?.preferred?.model ?? '',
    workflow: seed?.workflow,
  }
}
export function QuickAi({
  registry,
  bridge,
  seed,
  appContext,
  recent,
  remember,
  clear,
  back,
  prompt,
}: {
  registry: RuntimeRegistry
  bridge: TaskLauncherBridge
  seed: AiSeed
  appContext?: LauncherContext
  recent: AiChat[]
  remember: (chat: AiChat) => void
  clear: () => void
  back: () => void
  prompt: (text: string, runtimeId?: string) => void
}) {
  const uiText = useInterfaceText()
  const pinOverrides = usePinnedRuntimeOverrides()
  const orderedProfiles = orderRuntimeProfiles(registry.profiles, pinOverrides)

  const initialComputer = seed.runtimeId ?? seed.workflow?.preferred?.runtimeId
  const first = initialComputer
    ? registry.profiles.find((p) => p.id === initialComputer)
    : (registry.profiles.find((p) => p.id === registry.activeId) ?? registry.profiles[0])
  const [chat, setChat] = useState(() => (first ? fresh(first, seed) : undefined))
  const [models, setModels] = useState<QuickAiModel[]>([])
  const [refresh, reload] = useState(0)
  const [problem, warn] = useState('')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState('')
  const [capture, setCapture] = useState<'screen' | 'clipboard'>()
  const [ocr, setOcr] = useState(false)
  const [compare, setCompare] = useState(false)
  const [original, setOriginal] = useState('')
  const streaming = useRef(false)
  const [reading, setReading] = useState(false)
  const clipboardRead = useRef(0)
  const [copied, mark] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)
  const [editing, setEditing] = useState(!!seed.context)
  const input = useRef<HTMLTextAreaElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const request = useRef<AbortController | null>(null)
  const automatic = useRef(!!seed.submit)
  const profile = chat?.profile
  const model = models.find((m) => m.id === chat?.model) ?? (!chat?.model ? models[0] : undefined)
  const step = chat && nextStep(chat)
  const last = chat?.turns.at(-1)
  const lastCodeBlocks = last ? extractFencedCodeBlocks(last.answer) : []
  const tooLong =
    !!chat && (chat.question.length > quickAiTextLimit || chat.context.length > quickAiTextLimit)
  const full = !!chat && chat.turns.length >= 20
  useEffect(() => {
    input.current?.focus()
    return () => {
      clipboardRead.current++
      request.current?.abort()
    }
  }, [])
  useEffect(() => {
    if (!profile) return
    const controller = new AbortController()
    const { signal } = controller
    const client = createRuntimeClient(profile.connection)
    async function load() {
      const snapshot = await client.request(
        '/api/snapshot?scope=overview',
        undefined,
        snapshotSchema,
        { method: 'GET', signal },
      )
      if (signal.aborted) return
      streaming.current = !!snapshot.quickAiStreamSupported
      setOcr(!!snapshot.launcherOcrSupported)
      if (!snapshot.quickAiSupported)
        throw new Error('Update this computer to use Quick AI, or continue in a thread.')
      const result = await client.request(
        '/api/desktop/quick-ai',
        undefined,
        quickAiOptionsSchema,
        { method: 'GET', signal },
      )
      if (!result.models.length)
        throw new Error('Choose a model in Settings → Titles & dictation on this computer.')
      if (!signal.aborted) setModels(result.models)
    }
    load().catch((cause: unknown) => {
      if (signal.aborted) return
      automatic.current = false
      warn(cause instanceof Error ? cause.message : 'Could not connect to this computer.')
    })
    return () => controller.abort()
  }, [profile, refresh])
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [last, busy, preview])
  function update(next: AiChat) {
    automatic.current = false
    setChat(next)
    if (
      next.turns.length &&
      next.question.length <= quickAiTextLimit &&
      next.context.length <= quickAiTextLimit
    )
      remember(next)
    mark(false)
    setCopiedCode(false)
  }
  function select(next: AiChat) {
    if (request.current) return
    clipboardRead.current++
    setReading(false)
    if (next.id !== chat?.id) setOriginal('')
    if (next.profile !== profile) {
      setOcr(false)
      setModels([])
      warn('')
    }
    setEditing(!!next.context)
    fail('')
    update(next)
    input.current?.focus()
  }
  function stop() {
    request.current?.abort()
    request.current = null
    setPreview('')
    setBusy(false)
    input.current?.focus()
  }
  async function ask(retry = false) {
    if (!chat || !model || reading || request.current || (retry ? !last : tooLong || full)) return
    const source = retry && last ? last : chat
    const question = source.question.trim()
    const context = source.context?.trim()
    if (!question) return
    const turns = retry ? chat.turns.slice(0, -1) : chat.turns
    const body: QuickAiRequest = {
      model: model.id,
      question,
      ...(context ? { context } : {}),
      history: recentTurns(turns),
    }
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    setBusy(true)
    fail('')
    mark(false)
    setCopiedCode(false)
    try {
      const latest = await bridge.current()
      if (!resolveRuntimeTarget(latest.profiles, chat.profile))
        throw new Error('This computer connection changed. Reopen Quick AI.')
      signal.throwIfAborted()
      const { answer } = await createRuntimeClient(chat.profile.connection).request(
        streaming.current ? '/api/desktop/quick-ai?stream=1' : '/api/desktop/quick-ai',
        body,
        quickAiAnswerSchema,
        {
          signal,
          timeoutMs: 100000,
          onAnswerPreview: (text) => {
            if (!signal.aborted) setPreview(text)
          },
        },
      )
      if (signal.aborted) return
      update({
        ...chat,
        model: model.id,
        turns: [
          ...turns,
          retry && last
            ? regenerate(last, { answer, modelName: model.name })
            : { question, context, answer, modelName: model.name },
        ],
        question: retry ? chat.question : '',
        context: retry ? chat.context : '',
      })
      if (!retry) setEditing(false)
    } catch (cause) {
      if (!signal.aborted) fail(cause instanceof Error ? cause.message : 'Could not get an answer.')
    } finally {
      if (request.current === controller) stop()
    }
  }
  useEffect(() => {
    if (automatic.current && model) {
      automatic.current = false
      void ask()
    }
  }, [model])
  useEffect(() => {
    if (seed.selection) void attach(true)
  }, [])
  async function attach(selection = false) {
    if (!chat || reading || request.current) return
    automatic.current = false
    const generation = ++clipboardRead.current
    setReading(true)
    fail('')
    try {
      const context =
        selection && bridge.studio ? await bridge.studio.selection() : await readTextFromClipboard()
      if (clipboardRead.current !== generation) return
      if (!context.trim()) throw new Error('Copy some text first.')
      if (context.length > quickAiTextLimit)
        throw new Error('Select up to 16,000 characters to attach.')
      setOriginal(selection ? context : '')
      update({ ...chat, context })
      setEditing(true)
      input.current?.focus()
    } catch (cause) {
      if (clipboardRead.current === generation)
        fail(cause instanceof Error ? cause.message : 'Paste the text into the question instead.')
    } finally {
      if (clipboardRead.current === generation) setReading(false)
    }
  }
  const suggested = suggestedAction(appContext, chat?.context || chat?.question || '')
  const actions = suggested ? [suggested, ...aiCommands] : aiCommands
  if (compare && profile && chat)
    return (
      <LauncherComparison
        registry={registry}
        bridge={bridge}
        initialId={profile.id}
        initial={investigationPrompt(asThreadDraft(chat))}
        back={() => {
          setCompare(false)
          requestAnimationFrame(() => input.current?.focus())
        }}
      />
    )
  if (capture && profile && chat)
    return (
      <LauncherCapture
        source={capture}
        bridge={bridge}
        profile={profile}
        close={() => setCapture(undefined)}
        attach={(text) => {
          update({ ...chat, context: text })
          setCapture(undefined)
          setEditing(true)
          setOriginal('')
        }}
      />
    )
  const shortcuts =
    typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl+'
  return (
    <section
      className="flex h-full flex-col"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node))
          return
        if (event.key === 'Escape') {
          event.preventDefault()
          if (busy) stop()
          else back()
          return
        }
        if (!event.metaKey && !event.ctrlKey) return
        if (event.key.toLowerCase() === 'n' && profile) {
          event.preventDefault()
          select(fresh(profile))
        }
        if (event.key.toLowerCase() === 'r') {
          event.preventDefault()
          if (last) void ask(true)
        }
        if (
          event.shiftKey &&
          event.key.toLowerCase() === 'm' &&
          chat &&
          !busy &&
          !reading &&
          models.length > 1
        ) {
          event.preventDefault()
          const currentIndex = models.findIndex((m) => m.id === (model?.id ?? chat.model))
          const nextModel = models[(currentIndex + 1 + models.length) % models.length]
          if (nextModel) update({ ...chat, model: nextModel.id })
        }
      }}
    >
      <header className={LAUNCHER_HEADER_BAR}>
        <Button size="icon-sm" variant="ghost" aria-label={uiText('Back')} onClick={back}>
          <ArrowLeft size={15} />
        </Button>
        <span className="flex size-6 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-ink-accent/30 bg-surface-selection text-ink-accent">
          <Sparkles size={13} />
        </span>
        <h2 className="flex-1 text-control font-semibold tracking-[-0.01em] text-ink-primary">
          {uiText('Quick AI')}
        </h2>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy || !profile}
          title={shortcuts + 'N'}
          onClick={() => profile && select(fresh(profile))}
        >
          <Plus size={14} />
          {uiText('New chat')}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Close palette"
          onClick={() => void bridge.dismiss()}
        >
          <X size={15} />
        </Button>
      </header>
      {chat && profile ? (
        <>
          <div className="flex items-center gap-2 border-b border-border-hairline bg-surface-l1/60 px-3.5 py-2 text-xs">
            <div className="min-w-0 flex-1">
              <ChoicePicker
                aria-label="AI computer"
                value={profile.id}
                disabled={busy || reading}
                onValueChange={(id) => {
                  const next = registry.profiles.find((p) => p.id === id)
                  if (next) select(fresh(next, { question: chat.question, context: chat.context }))
                }}
              >
                {orderedProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </ChoicePicker>
            </div>
            <div className="min-w-0 flex-[1.4]" title={`Switch model (${shortcuts}Shift+M)`}>
              <ChoicePicker
                aria-label="AI model"
                value={model?.id ?? ''}
                disabled={busy || reading || !models.length}
                onValueChange={(id) => update({ ...chat, model: id })}
              >
                {!model && (
                  <option value="">
                    {models.length
                      ? uiText('Choose a model')
                      : problem
                        ? uiText('Unavailable')
                        : uiText('Connecting…')}
                  </option>
                )}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </ChoicePicker>
            </div>
          </div>
          {chat.model && !model && models.length > 0 && (
            <p role="status" className="px-4 text-xs">
              Saved model unavailable. Choose a model before sending.
            </p>
          )}
          <div
            ref={scroll}
            className="min-h-0 flex-1 overflow-y-auto bg-surface-l0/35 px-5 py-4 text-sm"
          >
            {!chat.turns.length && (
              <div className="space-y-4">
                <p className="text-xs leading-relaxed text-ink-secondary">
                  Ask {profile.name} without starting a thread. Your question, attached text and
                  recent turns go to the selected model. Tools are off.
                </p>
                <div className="flex flex-wrap gap-2">
                  {actions.map(([name, instruction]) => (
                    <Button
                      variant="outline"
                      size="sm"
                      key={name}
                      disabled={busy || reading}
                      onClick={() => {
                        const move =
                          !chat.context &&
                          chat.question &&
                          !actions.some(([, v]) => v === chat.question)
                        update({
                          ...chat,
                          question: instruction,
                          context: move ? chat.question : chat.context,
                        })
                        setEditing(true)
                        input.current?.focus()
                      }}
                    >
                      {name}
                    </Button>
                  ))}
                </div>
                {!!recent.length && (
                  <div className="border-t border-border-hairline pt-2.5">
                    <div className="flex items-center justify-between text-xs text-ink-secondary">
                      {QUICK_AI_RECENT_HEADING}
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || reading}
                        onClick={() => {
                          clear()
                          select(fresh(profile))
                        }}
                      >
                        {uiText('Clear chats')}
                      </Button>
                    </div>
                    {recent.map((item) => (
                      <Button
                        variant="ghost"
                        className="w-full justify-start"
                        disabled={busy || reading}
                        key={item.id}
                        onClick={() => select(item)}
                      >
                        <span className="flex-1 truncate text-left">
                          {item.turns[0]?.question || item.question || 'Attached text'}
                        </span>
                        <span className="text-xs text-ink-tertiary">{item.profile.name}</span>
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {chat.turns.map((turn, i) => (
              <div key={i} className="mb-4 space-y-3">
                <p
                  className={`ml-auto w-fit max-w-[90%] whitespace-pre-wrap break-words px-3 py-2 text-ink-primary ${LAUNCHER_MODULE_CARD}`}
                >
                  {turn.question}
                </p>
                {turn.context && (
                  <details className="rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1/60 px-2.5 py-1.5 text-xs text-ink-secondary">
                    <summary className="cursor-pointer font-medium text-ink-secondary">
                      {uiText('Attached text')}
                    </summary>
                    <p className="mt-1.5 whitespace-pre-wrap break-words text-ink-tertiary">
                      {turn.context}
                    </p>
                  </details>
                )}
                <p className="flex items-center gap-2 text-xs text-ink-tertiary">
                  <Sparkles size={13} className="text-ink-accent" />
                  <span className="font-medium text-ink-secondary">{turn.modelName}</span>
                  {turn === last && (!!turn.previous?.length || !!turn.next?.length) && (
                    <span className="ml-auto flex shrink-0 items-center gap-1">
                      {(['previous', 'next'] as const).map((direction) => (
                        <Button
                          key={direction}
                          size="sm"
                          variant="ghost"
                          aria-label={direction === 'previous' ? 'Previous answer' : 'Next answer'}
                          disabled={busy || reading || !turn[direction]?.length}
                          onClick={() =>
                            update({
                              ...chat,
                              turns: [...chat.turns.slice(0, -1), switchReply(turn, direction)],
                            })
                          }
                        >
                          {direction === 'previous' ? (
                            <ChevronLeft size={14} className="rtl:rotate-180" />
                          ) : (
                            <ChevronRight size={14} className="rtl:rotate-180" />
                          )}
                        </Button>
                      ))}
                      {(turn.previous?.length ?? 0) + 1} /{' '}
                      {(turn.previous?.length ?? 0) + 1 + (turn.next?.length ?? 0)}
                    </span>
                  )}
                </p>
                <LauncherAnswer text={turn.answer} />
              </div>
            ))}
            {last && (
              <div className="flex flex-wrap gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void copyTextToClipboard(last.answer).then(
                      () => mark(true),
                      () => fail('Copy failed. Select the answer to copy it.'),
                    )
                  }
                >
                  <Copy size={13} />
                  {copied ? uiText('Copied') : 'Copy answer'}
                </Button>
                {lastCodeBlocks.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void copyTextToClipboard(lastCodeBlocks.join('\n\n')).then(
                        () => {
                          setCopiedCode(true)
                          setTimeout(() => setCopiedCode(false), 1800)
                        },
                        () => fail('Copy failed. Select the code block to copy it.'),
                      )
                    }
                  >
                    <Code2 size={13} />
                    {copiedCode
                      ? 'Code copied'
                      : lastCodeBlocks.length === 1
                        ? 'Copy code'
                        : `Copy code (${lastCodeBlocks.length})`}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  title={shortcuts + 'R'}
                  disabled={busy || reading || !model}
                  onClick={() => void ask(true)}
                >
                  <RotateCcw size={13} />
                  {uiText('Regenerate')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy || reading}
                  onClick={() => select(fresh(profile, { question: '', context: last.answer }))}
                >
                  {uiText('Use as input')}
                </Button>
                {step && (
                  <Button
                    size="sm"
                    disabled={busy || reading}
                    onClick={() => select(fresh(profile, step))}
                  >
                    Review follow-up
                  </Button>
                )}
                {original && bridge.studio && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || reading}
                    onClick={() => {
                      void bridge.studio
                        ?.replace(original, last.answer)
                        .catch((e) => fail(String(e)))
                    }}
                  >
                    Replace selection
                  </Button>
                )}
              </div>
            )}
            {busy && (
              <p role="status" className="py-3 text-xs text-ink-secondary">
                {preview ? (
                  <span className="block whitespace-pre-wrap break-words text-sm text-ink-primary">
                    {preview}
                  </span>
                ) : (
                  <>Waiting for {model?.name}…</>
                )}
              </p>
            )}
          </div>
          <div className="space-y-2 border-t border-border-hairline bg-surface-l1/90 p-3">
            {(problem || error) && (
              <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
                <span className="flex-1">{problem || error}</span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    warn('')
                    fail('')
                    setModels([])
                    reload((n) => n + 1)
                  }}
                >
                  {uiText('Refresh')}
                </Button>
              </div>
            )}
            {bridge.studio && !chat.context && !busy && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={reading}
                  onClick={() => void attach(true)}
                >
                  Use selection
                </Button>
                {appContext && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={reading}
                    className="max-w-36 truncate"
                    onClick={() => {
                      const context = [
                        appContext.app,
                        appContext.title,
                        appContext.url,
                        appContext.file,
                      ]
                        .filter(Boolean)
                        .join('\n')
                      setOriginal('')
                      update({ ...chat, context })
                      setEditing(true)
                    }}
                  >
                    {uiText('Use')} {appContext.app}
                  </Button>
                )}
                {ocr &&
                  (['clipboard', 'screen'] as const).map((source) => (
                    <Button
                      size="sm"
                      variant="outline"
                      key={source}
                      disabled={reading}
                      onClick={() => {
                        automatic.current = false
                        setCapture(source)
                      }}
                    >
                      {source === 'screen' ? 'Screenshot' : 'Clipboard image'}
                    </Button>
                  ))}
                <LauncherVoice
                  key={chat.id}
                  disabled={reading}
                  onDictationToggle={bridge.studio?.onDictationToggle}
                  disarm={() => {
                    automatic.current = false
                  }}
                  onText={(text) =>
                    update({ ...chat, question: [chat.question, text].filter(Boolean).join(' ') })
                  }
                />
              </div>
            )}
            {editing && (
              <div className="flex items-start gap-1">
                <Textarea
                  disabled={busy || reading}
                  className="h-20 min-w-0 flex-1 resize-none text-xs"
                  aria-label={uiText('Attached text')}
                  placeholder="Paste or type the text to work on…"
                  value={chat.context}
                  onChange={(e) => update({ ...chat, context: e.target.value })}
                />
                <Button
                  variant="ghost"
                  aria-label="Remove context"
                  disabled={busy || reading}
                  onClick={() => {
                    setEditing(false)
                    setOriginal('')
                    update({ ...chat, context: '' })
                  }}
                >
                  <X size={14} />
                </Button>
              </div>
            )}
            <Textarea
              className="h-16 resize-none text-sm"
              ref={input}
              aria-label={uiText('Ask Quick AI')}
              placeholder={last ? uiText('Ask a follow-up…') : 'Ask anything…'}
              readOnly={busy || reading}
              value={chat.question}
              onChange={(e) => update({ ...chat, question: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void ask()
                }
              }}
            />
            {full && (
              <p role="status" className="text-xs text-ink-secondary">
                {uiText('20 questions reached. Continue in a thread or start a new chat.')}
              </p>
            )}
            {tooLong && (
              <p role="alert" className="text-xs text-destructive">
                {uiText('Use up to 16,000 characters in each field.')}
              </p>
            )}
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                disabled={busy || reading || !!chat.context}
                onClick={() => void attach()}
              >
                <Clipboard size={14} />
                {uiText('Attach clipboard')}
              </Button>
              <div className="flex-1" />
              {(last || chat.context.trim() || chat.question.trim()) && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || reading}
                  onClick={() => setCompare(true)}
                >
                  Compare fixes
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={busy || reading || (!last && !chat.question.trim() && !chat.context)}
                onClick={() => prompt(asThreadDraft(chat), profile.id)}
              >
                {uiText('Continue in thread')}
              </Button>
              {busy ? (
                <Button size="sm" variant="outline" onClick={stop}>
                  <Square size={13} />
                  {uiText('Stop')}
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={!model || reading || full || !chat.question.trim() || tooLong}
                  onClick={() => void ask()}
                >
                  {uiText('Ask')} <ArrowUp size={14} />
                </Button>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="p-6 text-sm">
          <p>
            {initialComputer
              ? 'This saved computer is unavailable. Edit the command or reconnect it.'
              : 'Connect a computer in Dovo to use Quick AI.'}
          </p>
          <Button
            variant="outline"
            onClick={() =>
              prompt(
                asThreadDraft({ turns: [], question: seed.question, context: seed.context ?? '' }),
              )
            }
          >
            {uiText('Continue in thread')}
          </Button>
        </div>
      )}
    </section>
  )
}
