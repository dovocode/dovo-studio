import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { Schema } from 'effect'
import {
  Bot,
  Cloud,
  Cpu,
  FileText,
  Hash,
  Laptop,
  Monitor,
  Plug,
  Server,
  Settings2,
  Sparkles,
  SquareSlash,
  SquareTerminal,
} from 'lucide-react'
import {
  agentMentionSuggestions,
  insertAgentMention,
  resolveScopedAgents,
  contextMentionSuggestions,
  insertThreadMention,
  insertBotMention,
  runtimeMentionSuggestions,
  insertRuntimeMention,
  runtimeComputerName,
  insertModelMention,
  modelMentionReasoningLabel,
  modelMentionWithReasoning,
  type Agent,
  type HarnessIconProvider,
  type ModelMentionReasoningLevel,
  type RuntimeIcon,
  commandSuggestions,
  composerMention,
  expandSkillPromptBody,
  insertMention,
  insertPrompt,
  promptSuggestions,
  type SavedPrompt,
  mutableArray,
  mutableStruct,
  resourceSuggestions,
  type ResourceSettings,
} from '@dovo/protocol'
import { BotAvatar, cn } from '@dovo/studio-ui'
import { HarnessIcon } from '@dovo/studio-ui/harness-icon'
import {
  sameWorkspaceFields,
  useAppPreferences,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import {
  modelMentionSuggestions,
  modelMentionScopeKey,
  useModelMentions,
} from '@dovo/studio-core/model-mentions'
import { useNativeSkills } from '@dovo/studio-core/native-skills'
import { composerSelection, selectComposerInput } from './composer-input'
import { selectConversationConnection } from '../thread/workspace-selection'
import type { RichComposerHandle } from './rich-composer-editor'

type IdentityMention = {
  reference: string
  name: string
  detail: string
  avatar?: string
  provider?: Agent['provider']
  iconProvider?: HarnessIconProvider
  runtimeIcon?: RuntimeIcon
  muted?: boolean
}
const sameIdentityMentions = (a: IdentityMention[], b: IdentityMention[]) =>
  a.length === b.length &&
  a.every(
    (item, i) =>
      item.reference === b[i]?.reference &&
      item.name === b[i]?.name &&
      item.detail === b[i]?.detail &&
      item.avatar === b[i]?.avatar &&
      item.provider === b[i]?.provider &&
      item.iconProvider === b[i]?.iconProvider &&
      item.runtimeIcon === b[i]?.runtimeIcon &&
      item.muted === b[i]?.muted,
  )

const emptyModelMentionContext: {
  scopeKey: string
  agents: readonly Agent[]
} = {
  scopeKey: '',
  agents: [],
}
const sameModelMentionContext = (
  a: typeof emptyModelMentionContext,
  b: typeof emptyModelMentionContext,
) => a.scopeKey === b.scopeKey

const filesSchema = mutableStruct({
  files: mutableArray(Schema.String),
  // Older runtimes omit this; they also never report a partial file listing.
  truncated: Schema.optional(Schema.Boolean),
})
const documentSymbolsSchema = mutableStruct({
  symbols: mutableArray(
    mutableStruct({
      name: Schema.String,
      kind: Schema.String,
      path: Schema.String,
      line: Schema.Number,
    }),
  ),
})
type Suggestion = {
  kind:
    | 'file'
    | 'symbol'
    | 'skill'
    | 'mcp'
    | 'command'
    | 'prompt'
    | 'model'
    | 'bot'
    | 'thread'
    | 'agent'
    | 'runtime'
  avatar?: string
  provider?: Agent['provider']
  iconProvider?: HarnessIconProvider
  runtimeIcon?: RuntimeIcon
  /** Prompt suggestions: shown name, while `detail` previews the text. */
  name?: string
  value: string
  detail?: string
  muted?: boolean
  reasoningLevels?: readonly ModelMentionReasoningLevel[]
  defaultReasoning?: string
}
export type ComposerCommandId = Exclude<ReturnType<typeof commandSuggestions>[number]['id'], 'goal'>
const icons = {
  file: FileText,
  symbol: Hash,
  skill: Sparkles,
  mcp: Plug,
  command: SquareSlash,
  prompt: Hash,
  model: Sparkles,
  bot: Bot,
  agent: Bot,
  thread: FileText,
  runtime: Server,
}
const runtimeIcons = {
  desktop: Monitor,
  laptop: Laptop,
  server: Server,
  cloud: Cloud,
  cpu: Cpu,
  terminal: SquareTerminal,
} satisfies Record<RuntimeIcon, typeof Monitor>
type MentionKey = {
  key: string
  keyCode: number
  preventDefault(): void
  nativeEvent?: { isComposing: boolean }
  isComposing?: boolean
}

/** Composer mentions like other agent apps: "@" for Bots, agents, models and MCP servers, "@file:" for files, "$" for skills
 * anywhere, and "/" for skills at the start of a line. Arrow keys and Enter or Tab pick;
 * Escape dismisses. */
export function useFileMentions({
  taskId,
  draft,
  setDraft,
  input,
  rich,
  resources,
  provider,
  antigravity,
  visible,
  onCommand,
  onSideChat,
  prompts = [],
  onManagePrompts,
}: {
  taskId: string
  draft: string
  setDraft: (value: string) => void
  input: RefObject<HTMLElement | null>
  /** In rich mode, mentions use the text before the caret in the current block. */
  rich?: RefObject<RichComposerHandle | null> | null
  resources: ResourceSettings
  provider?: string
  antigravity?: boolean
  visible: boolean
  /** Runs a built-in "/" command; its text is removed from the draft. */
  onCommand?: (id: ComposerCommandId) => void
  onSideChat?: () => void
  /** The project's saved prompts, inserted with "#". */
  prompts?: readonly SavedPrompt[]
  onManagePrompts?: () => void
}) {
  const uiText = useInterfaceText()

  // Streaming and terminal updates replace the workspace; lookups need only the connection.
  const { request, connected, connection } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const nativeGoals = useWorkspaceSelector(
    (state) =>
      state.workspace.tasks.find((task) => task.id === taskId)?.nativeGoalSupported === true,
  )
  const modelMentionsSupported = useWorkspaceSelector(
    (state) => state.snapshot?.modelMentionsSupported === true,
  )
  const modelMentionReasoningSupported = useWorkspaceSelector(
    (state) => state.snapshot?.modelMentionReasoningSupported === true,
  )
  const progressiveModelMentionsSupported = useWorkspaceSelector(
    (state) => state.snapshot?.progressiveModelMentionsSupported === true,
  )
  const nativeSkillMentionsSupported = useWorkspaceSelector((state) =>
    antigravity
      ? state.snapshot?.antigravitySkillMentionsSupported === true
      : state.snapshot?.nativeSkillMentionsSupported === true,
  )
  const documentSymbolsSupported = useWorkspaceSelector(
    (state) => state.snapshot?.lspSymbolsSupported === true,
  )
  const requestEffect = useWorkspaceSelector((state) => state.requestEffect)
  const [caret, setCaret] = useState(0)
  const [richText, setRichText] = useState('')
  const source = rich ? richText : draft
  const [lookup, setLookup] = useState<{
    key: string
    files: string[]
    error: string
    truncated?: boolean
  }>()
  const [symbolLookup, setSymbolLookup] = useState<{
    key: string
    symbols: Array<{ name: string; kind: string; path: string; line: number }>
    error: string
  }>()
  const [retry, setRetry] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const pointerPos = useRef<{ x: number; y: number } | null>(null)
  const menuId = useId()
  const [activeKey, setActiveKey] = useState('')
  const [activeReasoningIndex, setActiveReasoningIndex] = useState<number | null>(null)
  const [dismissed, setDismissed] = useState<number | null>(null)
  const hoverOption = (
    event: { clientX: number; clientY: number },
    key: string,
    reasoningIndex: number | null,
  ) => {
    const previous = pointerPos.current
    if (previous && previous.x === event.clientX && previous.y === event.clientY) return
    pointerPos.current = { x: event.clientX, y: event.clientY }
    setActiveKey(key)
    setActiveReasoningIndex(reasoningIndex)
  }
  const { showSkillsInSlashMenu } = useAppPreferences()
  const mention = composerMention(source, caret)
  const trigger = mention?.trigger
  const query = mention?.query
  const threadOnly = trigger === '@' && query?.toLowerCase().startsWith('thread:') === true
  const runtimeOnly = trigger === '@' && query?.toLowerCase().startsWith('runtime:') === true
  const modelQuery =
    visible &&
    connected &&
    modelMentionsSupported &&
    trigger === '@' &&
    !threadOnly &&
    !runtimeOnly &&
    dismissed !== mention?.start &&
    query &&
    query.trim().length >= 2
      ? query
      : undefined
  const selectModelMentionContext = useCallback(
    (state: WorkspaceContextValue) => {
      if (!modelQuery) return emptyModelMentionContext
      const task = state.workspace.tasks.find((entry) => entry.id === taskId)
      const repository = task?.bot
        ? undefined
        : state.workspace.repositories?.find((repo) => repo.id === task?.repositoryId)
      const scopedAgents = resolveScopedAgents(
        state.snapshot?.defaults,
        repository,
        state.workspace.agents ?? [],
      )
      return {
        scopeKey: modelMentionScopeKey({
          activeRuntimeId: state.activeRuntimeId,
          connection: state.connection,
          snapshot: state.snapshot,
          taskId,
          repositoryId: task ? (task.bot ? '' : task.repositoryId) : undefined,
          agents: scopedAgents,
        }),
        agents: scopedAgents,
      }
    },
    [modelQuery, taskId],
  )
  const modelMentionContext = useWorkspaceSelector(
    selectModelMentionContext,
    sameModelMentionContext,
  )
  const modelMentions = useModelMentions({
    enabled: connected && modelMentionsSupported,
    progressive: progressiveModelMentionsSupported,
    scopeKey: modelMentionContext.scopeKey,
    taskId,
    query: modelQuery,
    request,
  })
  const lookUpSkills =
    visible &&
    nativeSkillMentionsSupported &&
    connected &&
    (antigravity || provider === 'opencode') &&
    dismissed !== mention?.start &&
    (trigger === '$' || (trigger === '/' && showSkillsInSlashMenu))
  const skillSource = antigravity ? 'antigravity' : 'opencode'
  const nativeSkills = useNativeSkills(
    lookUpSkills && skillSource,
    taskId,
    connection,
    requestEffect,
  )
  const selectBots = useCallback(
    (state: WorkspaceContextValue) =>
      trigger === '@' && !runtimeOnly
        ? contextMentionSuggestions(
            [
              {
                runtimeId: state.snapshot?.runtimeId ?? state.connection?.runtimeId ?? 'local',
                name:
                  (state.runtimes ?? []).find((owner) => owner.profile.id === state.activeRuntimeId)
                    ?.profile.name ?? 'This computer',
                tasks: state.workspace.tasks,
              },
              ...(state.runtimes ?? []).flatMap((owner) =>
                owner.profile.id !== state.activeRuntimeId && owner.snapshot
                  ? [
                      {
                        runtimeId:
                          owner.snapshot.runtimeId ??
                          owner.profile.connection.runtimeId ??
                          owner.profile.id,
                        name: runtimeComputerName(owner),
                        tasks: owner.snapshot.workspace.tasks,
                      },
                    ]
                  : [],
              ),
            ],
            query ?? '',
          )
        : [],
    [trigger, query, runtimeOnly],
  )
  const bots = useWorkspaceSelector(selectBots, sameIdentityMentions)
  const selectRuntimes = useCallback(
    (state: WorkspaceContextValue) => {
      if (trigger !== '@' || threadOnly) return []
      const owners = state.runtimes ?? []
      const sources = owners.length
        ? owners.map((owner) => {
            const active = owner.profile.id === state.activeRuntimeId
            const snapshot = active ? (state.snapshot ?? owner.snapshot) : owner.snapshot
            return {
              runtimeId:
                snapshot?.runtimeId ??
                (active ? state.connection?.runtimeId : undefined) ??
                owner.profile.connection.runtimeId ??
                owner.profile.id,
              name: runtimeComputerName({ profile: owner.profile, snapshot }),
              host: snapshot?.runtimeHost,
              runtimeIcon: snapshot?.runtimeIcon,
              active,
              connected: active ? state.connected : owner.connected,
              error: active ? state.syncError : owner.error,
            }
          })
        : state.snapshot || state.connection
          ? [
              {
                runtimeId:
                  state.snapshot?.runtimeId ??
                  state.connection?.runtimeId ??
                  state.activeRuntimeId ??
                  'local',
                name: runtimeComputerName({ snapshot: state.snapshot }),
                host: state.snapshot?.runtimeHost,
                runtimeIcon: state.snapshot?.runtimeIcon,
                active: true,
                connected: state.connected,
                error: state.syncError,
              },
            ]
          : []
      return runtimeMentionSuggestions(sources, query ?? '')
    },
    [trigger, query, threadOnly],
  )
  const runtimes = useWorkspaceSelector(selectRuntimes, sameIdentityMentions)
  const selectAgents = useCallback(
    (state: WorkspaceContextValue) => {
      if (trigger !== '@' || threadOnly || runtimeOnly) return []
      const task = state.workspace.tasks.find((task) => task.id === taskId)
      const repository = task?.bot
        ? undefined
        : state.workspace.repositories?.find((repo) => repo.id === task?.repositoryId)
      const agents = resolveScopedAgents(
        state.snapshot?.defaults,
        repository,
        state.workspace.agents ?? [],
      )
      return agentMentionSuggestions(
        state.snapshot?.runtimeId ?? state.connection?.runtimeId ?? 'local',
        repository?.id,
        agents,
        query ?? '',
      )
    },
    [trigger, query, taskId, threadOnly, runtimeOnly],
  )
  const agents = useWorkspaceSelector(selectAgents, sameIdentityMentions)
  const resourceItems: Suggestion[] =
    mention && !threadOnly && !runtimeOnly
      ? resourceSuggestions(resources, mention.trigger, mention.query, undefined, nativeSkills)
          .filter(
            (item) => mention.trigger !== '/' || showSkillsInSlashMenu || item.kind !== 'skill',
          )
          .map((item) => ({
            kind: item.kind,
            value: item.name,
            detail:
              item.kind === 'mcp'
                ? 'MCP server'
                : item.enabled
                  ? item.description
                  : `Not enabled · added to this message only${item.description ? ` · ${item.description}` : ''}`,
            muted: !item.enabled,
          }))
      : []
  const commandItems: Suggestion[] =
    mention?.trigger === '/'
      ? [
          ...commandSuggestions(mention.query, provider, nativeGoals).filter(
            (item) => item.id === 'goal' || onCommand,
          ),
          ...(onSideChat && 'sidechat'.startsWith(mention.query.toLowerCase())
            ? [
                {
                  id: 'sidechat',
                  description: 'Open side chats or start an agent side chat from the draft',
                },
              ]
            : []),
        ].map((command) => ({
          kind: 'command' as const,
          value: command.id,
          detail: command.description,
        }))
      : []
  const promptItems: Suggestion[] =
    mention?.trigger === '#'
      ? promptSuggestions(prompts, mention.query).map((prompt) => ({
          kind: 'prompt' as const,
          value: prompt.id,
          name: prompt.name,
          detail: prompt.text.replace(/\s+/g, ' ').slice(0, 120),
        }))
      : []
  const lookupKey = JSON.stringify([
    taskId,
    connection?.address,
    connection?.token,
    trigger,
    query,
    connected,
    retry,
  ])
  const files = lookup?.key === lookupKey ? lookup.files : []
  const symbols = symbolLookup?.key === lookupKey ? symbolLookup.symbols : []
  const lookupError =
    trigger === '@symbol:'
      ? symbolLookup?.key === lookupKey
        ? symbolLookup.error
        : ''
      : lookup?.key === lookupKey
        ? lookup.error
        : ''
  const lookupTruncated = lookup?.key === lookupKey && lookup.truncated === true
  const modelError = modelMentions.error
  const searching =
    (trigger === '@file:' && connected && lookup?.key !== lookupKey) ||
    (trigger === '@symbol:' &&
      connected &&
      documentSymbolsSupported &&
      symbolLookup?.key !== lookupKey)
  const searchingModels = modelMentions.loading && modelMentions.models.length === 0
  const modelSuggestions = modelMentionSuggestions(
    modelMentions.models,
    modelMentionContext.agents,
    {
      query: modelQuery,
      reasoningSupported: modelMentionReasoningSupported,
    },
  )
  const normalizedQuery = (modelQuery ?? '').trim().toLowerCase()
  const isExactHandle = (value: string | undefined, name?: string) => {
    if (!normalizedQuery) return false
    const cleanValue = (value ?? '').replace(/^@/, '').toLowerCase()
    const cleanName = (name ?? '').trim().toLowerCase()
    const withoutPrefix = cleanValue.replace(/^model:/, '')
    const tail = withoutPrefix.split('/').at(-1)?.split('@')[0]
    return (
      cleanValue === normalizedQuery ||
      withoutPrefix === normalizedQuery ||
      cleanName === normalizedQuery ||
      tail === normalizedQuery
    )
  }
  const agentSuggestions: Suggestion[] = agents.map((agent) => ({
    ...agent,
    value: agent.reference,
  }))
  const botSuggestions: Suggestion[] = bots.map((bot) => ({
    kind: bot.kind ?? ('bot' as const),
    value: bot.reference,
    name: bot.name,
    detail: bot.detail,
    avatar: bot.avatar,
  }))
  const runtimeSuggestions: Suggestion[] = runtimes.map((runtime) => ({
    kind: 'runtime' as const,
    value: runtime.reference,
    name: runtime.name,
    detail: runtime.detail,
    runtimeIcon: runtime.runtimeIcon,
    muted: runtime.muted,
  }))
  const entitySuggestions: Suggestion[] = [
    ...agentSuggestions,
    ...botSuggestions,
    ...runtimeSuggestions,
  ]
  const exactEntitySuggestions = normalizedQuery
    ? entitySuggestions.filter((item) => isExactHandle(item.value, item.name))
    : []
  const otherEntitySuggestions = normalizedQuery
    ? entitySuggestions.filter((item) => !isExactHandle(item.value, item.name))
    : entitySuggestions
  const exactModelSuggestions = normalizedQuery
    ? modelSuggestions.filter((item) => isExactHandle(item.value, item.name))
    : []
  const otherModelSuggestions = normalizedQuery
    ? modelSuggestions.filter((item) => !isExactHandle(item.value, item.name))
    : modelSuggestions
  const suggestions: Suggestion[] = [
    ...exactModelSuggestions,
    ...exactEntitySuggestions,
    ...otherEntitySuggestions,
    ...otherModelSuggestions,
    ...promptItems,
    ...commandItems,
    ...resourceItems,
    ...(trigger === '@file:' ? files.map((path) => ({ kind: 'file' as const, value: path })) : []),
    ...(trigger === '@symbol:'
      ? symbols.map((sym) => ({
          kind: 'symbol' as const,
          name: sym.name,
          value: `${sym.name}@${sym.path}:${sym.line}`,
          detail: `${sym.kind} · ${sym.path}:${sym.line}`,
        }))
      : []),
  ]
  const itemKey = (item: Suggestion) => `${item.kind}:${item.value}`
  const active = Math.max(
    0,
    suggestions.findIndex((item) => itemKey(item) === activeKey),
  )
  const activeItem = suggestions[active]
  const activeLevels = activeItem?.reasoningLevels
  const resolvedReasoningIndex =
    activeReasoningIndex !== null &&
    activeLevels &&
    activeReasoningIndex >= 0 &&
    activeReasoningIndex < activeLevels.length
      ? activeReasoningIndex
      : null
  const showBareFileFallback =
    trigger === '@' &&
    Boolean(query && query.trim().length >= 2) &&
    !searchingModels &&
    suggestions.length === 0 &&
    !modelError
  // A bare "#" always opens, so the saved prompts editor stays one keystroke away.
  const managing = mention?.trigger === '#' && !!onManagePrompts
  const open =
    !!mention &&
    dismissed !== mention.start &&
    (suggestions.length > 0 ||
      showBareFileFallback ||
      searching ||
      searchingModels ||
      !!lookupError ||
      lookupTruncated ||
      !!modelError ||
      (managing && !mention.query))
  useEffect(() => {
    if (trigger !== '@file:' || query === undefined || !connected) {
      setLookup(undefined)
      return
    }
    let disposed = false
    const timer = setTimeout(() => {
      void request('/api/tasks/files', { id: taskId, query }, filesSchema).then(
        (result) => {
          if (disposed) return
          setLookup({
            key: lookupKey,
            files: result.files,
            error: '',
            truncated: result.truncated,
          })
        },
        (cause: unknown) => {
          if (!disposed)
            setLookup({
              key: lookupKey,
              files: [],
              error: cause instanceof Error ? cause.message : String(cause),
            })
        },
      )
    }, 120)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [trigger, query, taskId, connected, request, lookupKey])
  useEffect(() => {
    if (trigger !== '@symbol:' || query === undefined || !connected || !documentSymbolsSupported) {
      setSymbolLookup(undefined)
      return
    }
    let disposed = false
    const timer = setTimeout(() => {
      void request(
        '/api/tasks/document-symbols',
        { id: taskId, query },
        documentSymbolsSchema,
      ).then(
        (result) => {
          if (disposed) return
          setSymbolLookup({ key: lookupKey, symbols: result.symbols, error: '' })
        },
        (cause: unknown) => {
          if (!disposed)
            setSymbolLookup({
              key: lookupKey,
              symbols: [],
              error: cause instanceof Error ? cause.message : String(cause),
            })
        },
      )
    }, 120)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [trigger, query, taskId, connected, documentSymbolsSupported, request, lookupKey])
  useEffect(() => {
    setActiveKey('')
    setActiveReasoningIndex(null)
  }, [trigger, query])
  useEffect(() => {
    if (open)
      list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, activeKey, resolvedReasoningIndex, lookup, modelMentions.models, trigger, query])
  const track = () => {
    if (rich) {
      const context = rich.current?.mentionContext()
      setRichText(context?.text ?? '')
      setCaret(context?.caret ?? 0)
    } else setCaret(composerSelection(input.current, draft.length).start)
  }
  const sourceInsertion = useRef<{ text: string; caret: number } | null>(null)
  const placeSourceCaret = useCallback(
    (position: number) => {
      input.current?.focus()
      selectComposerInput(input.current, position)
      setCaret(position)
    },
    [input],
  )
  useLayoutEffect(() => {
    const next = sourceInsertion.current
    sourceInsertion.current = null
    if (!next || rich || next.text !== draft) return
    // Set the selection as the new draft reaches the textarea, before the next edit.
    placeSourceCaret(next.caret)
  }, [draft, placeSourceCaret, rich])
  /** Replace the typed mention; rich mode inserts at the caret instead of rewriting the draft. */
  const apply = (next: { text: string; caret: number }, markdown = false) => {
    if (!mention) return
    if (rich) {
      rich.current?.replaceBeforeCaret(
        mention.start,
        caret,
        next.text.slice(mention.start, next.caret),
        markdown,
      )
      track()
      return
    }
    if (next.text === draft) {
      placeSourceCaret(next.caret)
      return
    }
    sourceInsertion.current = next
    setDraft(next.text)
  }
  const choose = (item: Suggestion | undefined, reasoning?: string) => {
    if (!mention || !item) return
    setActiveReasoningIndex(null)
    if (item.kind === 'bot' || item.kind === 'agent') {
      const insertIdentity = item.kind === 'bot' ? insertBotMention : insertAgentMention
      apply(
        insertIdentity(source, mention.start, caret, {
          name: item.name ?? item.kind,
          reference: item.value,
        }),
        true,
      )
      return
    }
    if (item.kind === 'runtime') {
      apply(
        insertRuntimeMention(source, mention.start, caret, {
          name: item.name ?? 'Runtime',
          reference: item.value,
        }),
        true,
      )
      return
    }
    if (item.kind === 'thread') {
      apply(
        insertThreadMention(source, mention.start, caret, {
          name: item.name ?? 'Thread',
          reference: item.value,
        }),
        true,
      )
      return
    }
    if (item.kind === 'model') {
      const reference = reasoning ? modelMentionWithReasoning(item.value, reasoning) : item.value
      apply(insertModelMention(source, mention.start, caret, reference), true)
      return
    }
    if (item.kind === 'prompt') {
      const prompt = prompts.find((entry) => entry.id === item.value)
      if (!prompt) return
      // Saved prompts are Markdown and keep their formatting in rich mode.
      apply(insertPrompt(source, mention.start, caret, prompt.text), true)
      return
    }
    if (item.kind === 'command') {
      setLookup(undefined)
      if (item.value === 'goal') {
        apply(insertMention(source, mention.start, caret, 'goal', '/'))
        return
      }
      apply({
        text: source.slice(0, mention.start) + source.slice(caret),
        caret: mention.start,
      })
      if (item.value === 'sidechat') onSideChat?.()
      else onCommand?.(item.value as ComposerCommandId)
      return
    }
    if (mention.trigger === ':' && item.kind === 'skill') {
      const skill = resources.skills.find((entry) => entry.name === item.value)
      if (skill) {
        const expanded = expandSkillPromptBody(skill.content)
        apply(insertPrompt(source, mention.start, caret, expanded), true)
        return
      }
    }
    setLookup(undefined)
    apply(insertMention(source, mention.start, caret, item.value, mention.trigger))
  }
  const onKeyDown = (event: MentionKey) => {
    if (!open || event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229)
      return
    if (!suggestions.length && event.key !== 'Escape') return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      if (suggestions.length) {
        setActiveKey(
          itemKey(suggestions[(active + step + suggestions.length) % suggestions.length]),
        )
        setActiveReasoningIndex(null)
      }
    } else if (event.key === 'ArrowRight' && activeLevels?.length) {
      event.preventDefault()
      setActiveReasoningIndex(
        resolvedReasoningIndex === null
          ? 0
          : Math.min(resolvedReasoningIndex + 1, activeLevels.length - 1),
      )
    } else if (event.key === 'ArrowLeft' && resolvedReasoningIndex !== null) {
      event.preventDefault()
      setActiveReasoningIndex(resolvedReasoningIndex > 0 ? resolvedReasoningIndex - 1 : null)
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      const target = suggestions[active] ?? suggestions[0]
      const level =
        resolvedReasoningIndex !== null
          ? target?.reasoningLevels?.[resolvedReasoningIndex]
          : undefined
      choose(target, level?.id)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setActiveReasoningIndex(null)
      setDismissed(mention?.start ?? null)
    }
  }
  const menu = open ? (
    <div
      ref={list}
      id={menuId}
      role="listbox"
      aria-label={
        trigger === '@'
          ? 'Bots, agents, models and MCP servers'
          : trigger === '@file:'
            ? uiText('Files')
            : trigger === '@symbol:'
              ? 'Symbols'
              : trigger === '/'
                ? 'Commands and skills'
                : trigger === '#'
                  ? 'Saved prompts'
                  : 'Skills'
      }
      className="studio-menu-surface absolute bottom-full left-2 right-2 z-20 mb-1 max-h-64 overflow-y-auto rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-popover-foreground"
    >
      {suggestions.map((item, index) => {
        const Icon = icons[item.kind]
        const slash = item.kind === 'file' ? item.value.lastIndexOf('/') : -1
        const label =
          item.kind === 'file'
            ? item.value.slice(slash + 1)
            : item.kind === 'model' ||
                item.kind === 'bot' ||
                item.kind === 'thread' ||
                item.kind === 'agent' ||
                item.kind === 'runtime' ||
                item.kind === 'symbol'
              ? item.name
              : item.kind === 'command'
                ? `/${item.value}`
                : item.kind === 'prompt'
                  ? `#${item.name}`
                  : item.value
        const detail =
          item.kind === 'file' ? (slash > 0 ? item.value.slice(0, slash) : '') : item.detail
        const levels = item.kind === 'model' ? item.reasoningLevels : undefined
        if (levels?.length) {
          const rowSelected = index === active && resolvedReasoningIndex === null
          const rowHasActiveReasoning = index === active && resolvedReasoningIndex !== null
          return (
            <div
              key={itemKey(item)}
              className={cn(
                'flex w-full min-w-0 flex-wrap items-center gap-x-1 gap-y-1 rounded-sm',
                rowHasActiveReasoning && 'bg-accent/25',
                item.muted && 'opacity-70',
              )}
            >
              <button
                id={`${menuId}-${index}`}
                type="button"
                role="option"
                aria-selected={rowSelected}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={(event) => hoverOption(event, itemKey(item), null)}
                onClick={() => choose(item)}
                className={cn(
                  'flex min-w-0 flex-1 items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs',
                  rowSelected && 'bg-accent/55',
                )}
              >
                {item.iconProvider || item.provider ? (
                  <HarnessIcon
                    provider={item.iconProvider ?? item.provider!}
                    className="size-3.5 shrink-0"
                  />
                ) : (
                  <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="shrink-0 font-medium">{label}</span>
                {detail && <span className="min-w-0 truncate text-muted-foreground">{detail}</span>}
              </button>
              <div
                role="group"
                aria-label={`${uiText('Reasoning level')}: ${label}`}
                className="flex shrink-0 flex-wrap items-center gap-0.5 pr-1"
              >
                {levels.map((level, levelIndex) => {
                  const effortLabel = modelMentionReasoningLabel(level.id, level.name)
                  const isSelected = index === active && resolvedReasoningIndex === levelIndex
                  const isDefault = level.id === item.defaultReasoning
                  return (
                    <button
                      key={level.id}
                      id={`${menuId}-${index}-reasoning-${levelIndex}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      aria-label={`${label} · ${effortLabel}`}
                      title={
                        isDefault
                          ? uiText('Default ({value0})', { value0: effortLabel })
                          : effortLabel
                      }
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseMove={(event) => hoverOption(event, itemKey(item), levelIndex)}
                      onClick={() => choose(item, level.id)}
                      className={cn(
                        'rounded-sm px-1.5 py-0.5 text-micro leading-tight transition-colors',
                        isSelected
                          ? 'bg-accent font-medium text-accent-foreground'
                          : 'text-muted-foreground hover:bg-accent/45 hover:text-foreground',
                        isDefault && !isSelected && 'text-foreground/80',
                      )}
                    >
                      {effortLabel}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        }
        return (
          <button
            key={itemKey(item)}
            id={`${menuId}-${index}`}
            type="button"
            role="option"
            aria-selected={index === active && resolvedReasoningIndex === null}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={(event) => hoverOption(event, itemKey(item), null)}
            onClick={() => choose(item)}
            className={cn(
              'flex w-full min-w-0 items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs',
              index === active && resolvedReasoningIndex === null && 'bg-accent/55',
              item.muted && 'opacity-70',
            )}
          >
            {item.kind === 'bot' ? (
              <BotAvatar
                avatar={item.avatar}
                name={item.name ?? 'Bot'}
                className="size-6 rounded-lg [&_svg]:size-3.5"
              />
            ) : item.iconProvider || item.provider ? (
              <HarnessIcon
                provider={item.iconProvider ?? item.provider!}
                className="size-3.5 shrink-0"
              />
            ) : item.kind === 'runtime' ? (
              (() => {
                const RuntimeGlyph = item.runtimeIcon ? runtimeIcons[item.runtimeIcon] : Server
                return <RuntimeGlyph className="size-3.5 shrink-0 text-muted-foreground" />
              })()
            ) : (
              <Icon className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="shrink-0 font-medium">{label}</span>
            {detail && <span className="min-w-0 truncate text-muted-foreground">{detail}</span>}
          </button>
        )
      })}
      {activeLevels?.length ? (
        <p className="border-t border-border-hairline px-2 py-1 text-micro text-muted-foreground">
          Use ← / → or click a level to pick reasoning effort
        </p>
      ) : null}
      {showBareFileFallback && query && (
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (!mention) return
            const replacement = `@file:${query}`
            apply({
              text: source.slice(0, mention.start) + replacement + source.slice(caret),
              caret: mention.start + replacement.length,
            })
          }}
          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent/55 hover:text-foreground"
        >
          <FileText className="size-3.5 shrink-0" />
          <span className="truncate">
            Search project files for{' '}
            <strong className="font-medium text-foreground">{query}</strong>
          </span>
          <span className="ml-auto shrink-0 font-mono text-micro">@file:</span>
        </button>
      )}
      {searchingModels && (
        <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
          Loading models…
        </p>
      )}
      {modelError && (
        <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
          {modelError}
        </p>
      )}
      {searching && (
        <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
          Searching files…
        </p>
      )}
      {lookupTruncated && (
        <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
          This project has more files than file search covers. Type more of the path if a file is
          missing.
        </p>
      )}
      {lookupError && (
        <div role="alert" className="px-2 py-1.5 text-xs text-destructive">
          <p>{lookupError}</p>
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setRetry((value) => value + 1)}
          >
            Retry file search
          </button>
        </div>
      )}
      {managing && (
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setDismissed(mention?.start ?? null)
            onManagePrompts?.()
          }}
          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent/55"
        >
          <Settings2 className="size-3.5" />
          {prompts.length ? 'Manage saved prompts…' : 'No saved prompts yet · Add one…'}
        </button>
      )}
    </div>
  ) : null
  return {
    menuId,
    activeId: suggestions[active]
      ? resolvedReasoningIndex !== null
        ? `${menuId}-${active}-reasoning-${resolvedReasoningIndex}`
        : `${menuId}-${active}`
      : undefined,
    onKeyDown,
    track,
    menu,
    open,
  }
}
