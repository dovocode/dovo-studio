import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { modelMentionScopeKey, useModelMentions } from '@dovo/studio-core/model-mentions'
import { useNativeSkills } from '@dovo/studio-core/native-skills'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { AppScrollView as ScrollView } from '../../../ui/layout/scroll'
import { Schema } from 'effect'
import {
  agentMentionSuggestions,
  contextMentionSuggestions,
  insertAgentMention,
  insertThreadMention,
  insertBotMention,
  runtimeMentionSuggestions,
  insertRuntimeMention,
  runtimeComputerName,
  insertModelMention,
  modelMentionReasoningCapabilitiesNote,
  type Agent,
  type HarnessBrandTarget,
  type HarnessIconProvider,
  type RuntimeIcon,
  commandSuggestions,
  composerMention,
  insertMention,
  insertPrompt,
  promptSuggestions,
  type SavedPrompt,
  mutableArray,
  mutableStruct,
  resourceSuggestions,
  type ResourceSettings,
  parseStudioReference,
} from '@dovo/protocol'
import * as runtimeProvider from '../../../runtime/connection/provider'
import { useRuntimeLiveRef, useSelectedRuntime } from '../../../runtime/connection/selector'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { BotAvatar } from '../../../bots/bot-avatar'
import { HarnessIcon } from '../../../agents/harness-icon'
import { Icon } from '../../../ui/controls/icon'
import type { MenuAction, MenuAnchor } from '../../../ui/controls/action-menu'
import {
  choiceReference,
  effortWords,
  modelChoices,
  withStickyReasoning,
  type ModelChoice,
} from './model-effort'
import { EffortStrip, ModelPill } from './model-effort-tray'

const filesSchema = mutableStruct({
  files: mutableArray(Schema.String),
  // Older runtimes omit this; they also never report a partial file listing.
  truncated: Schema.optional(Schema.Boolean),
})
type Suggestion = {
  kind:
    | 'file'
    | 'skill'
    | 'mcp'
    | 'command'
    | 'prompt'
    | 'model'
    | 'agent'
    | 'bot'
    | 'thread'
    | 'runtime'
  avatar?: string
  provider?: Agent['provider']
  iconProvider?: HarnessIconProvider
  runtimeIcon?: RuntimeIcon
  value: string
  name?: string
  detail: string
  muted?: boolean
  model?: ModelChoice
}
export type EffortMenu = { label: string; anchor: MenuAnchor; actions: MenuAction[] }
export type ComposerCommandId = Exclude<ReturnType<typeof commandSuggestions>[number]['id'], 'goal'>

/** Show reference and command suggestions above the composer. Tap one to insert it. */
export function FileMentions({
  taskId,
  repositoryId,
  text,
  caret,
  resources,
  agents,
  provider,
  antigravity,
  onChange,
  onCommand,
  onSideChat,
  prompts = [],
  stickyReasoning = {},
  onStickyReasoning,
  onEffortMenu,
}: {
  taskId: string
  repositoryId?: string
  text: string
  caret: number
  resources: ResourceSettings
  agents: readonly (Pick<Agent, 'id' | 'name'> & HarnessBrandTarget)[]
  provider?: string
  antigravity?: boolean
  onChange: (text: string) => void
  /** Runs a built-in "/" command; its text is removed from the draft. */
  onCommand?: (id: ComposerCommandId) => void
  onSideChat?: (text: string) => void
  /** The project's saved prompts, inserted with "#" (edited on the desktop). */
  prompts?: readonly SavedPrompt[]
  /** The last effort chosen for each model on this phone. */
  stickyReasoning?: Readonly<Record<string, string>>
  onStickyReasoning?: (sticky: Record<string, string>) => void
  /** Opens the described effort levels. The composer owns the menu, so it survives a lost focus. */
  onEffortMenu?: (menu: EffortMenu) => void
}) {
  const uiText = useInterfaceText()

  const { colors } = useTheme()

  const mention = composerMention(text, caret)
  const trigger = mention?.trigger
  const query = mention?.query
  const threadOnly = trigger === '@' && query?.toLowerCase().startsWith('thread:') === true
  const runtimeOnly = trigger === '@' && query?.toLowerCase().startsWith('runtime:') === true
  const modelQuery = trigger === '@' && !threadOnly && !runtimeOnly ? query : undefined
  const {
    call,
    readEffect,
    connected,
    activeId,
    connection,
    runtimeId,
    antigravitySkillMentionsSupported,
    nativeSkillMentionsSupported,
    modelMentionsSupported,
    modelMentionReasoningSupported,
    progressiveModelMentionsSupported,
    nativeGoalSupported,
    mentionOverviews,
    modelScopeSnapshot,
  } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    call: runtime.call,
    readEffect: runtime.readEffect,
    connected: runtime.connected,
    activeId: runtime.activeId,
    connection: runtime.connection,
    runtimeId: runtime.snapshot?.runtimeId ?? runtime.connection?.runtimeId ?? runtime.activeId,
    antigravitySkillMentionsSupported: runtime.snapshot?.antigravitySkillMentionsSupported === true,
    nativeSkillMentionsSupported: runtime.snapshot?.nativeSkillMentionsSupported === true,
    modelMentionsSupported: runtime.snapshot?.modelMentionsSupported === true,
    modelMentionReasoningSupported: runtime.snapshot?.modelMentionReasoningSupported === true,
    progressiveModelMentionsSupported: runtime.snapshot?.progressiveModelMentionsSupported === true,
    nativeGoalSupported:
      trigger === '/' &&
      runtime.snapshot?.workspace.tasks.find((task) => task.id === taskId)?.nativeGoalSupported ===
        true,
    mentionOverviews: trigger === '@' ? runtime.overviews : undefined,
    modelScopeSnapshot:
      runtime.connected &&
      runtime.snapshot?.modelMentionsSupported === true &&
      modelQuery &&
      modelQuery.trim().length >= 2
        ? runtime.snapshot
        : undefined,
  }))
  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const [lookup, setLookup] = useState<{
    key: string
    call: typeof call
    files: string[]
    truncated?: boolean
  }>()
  const lookUpSkills =
    (antigravity ? antigravitySkillMentionsSupported : nativeSkillMentionsSupported) &&
    connected &&
    (antigravity || provider === 'opencode') &&
    (trigger === '$' || trigger === '/')
  const skillSource = antigravity ? 'antigravity' : 'opencode'
  const nativeSkills = useNativeSkills(lookUpSkills && skillSource, taskId, connection, readEffect)
  const key = JSON.stringify([
    taskId,
    activeId,
    connection?.address,
    connection?.token,
    trigger,
    query,
    connected,
  ])
  const current = lookup?.key === key && lookup.call === call ? lookup : undefined
  const files = current?.files ?? []
  const filesTruncated = current?.truncated === true
  useEffect(() => {
    if (trigger !== '@file:' || query === undefined || !connected) {
      setLookup(undefined)
      return
    }
    setLookup(undefined)
    let disposed = false
    const timer = setTimeout(() => {
      void call('/api/tasks/files', { id: taskId, query }, filesSchema).then(
        (result) => {
          if (!disposed) setLookup({ key, call, files: result.files, truncated: result.truncated })
        },
        () => {
          if (!disposed) setLookup({ key, call, files: [] })
        },
      )
    }, 150)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [trigger, query, taskId, connected, call, key])
  const activeModelQuery =
    connected && modelMentionsSupported && modelQuery && modelQuery.trim().length >= 2
      ? modelQuery
      : undefined
  const modelScopeKey = useMemo(
    () =>
      activeModelQuery
        ? modelMentionScopeKey({
            activeRuntimeId: activeId,
            connection,
            snapshot: modelScopeSnapshot ?? runtimeRef.current.snapshot,
            taskId,
            repositoryId,
            agents,
          })
        : '',
    [
      activeId,
      activeModelQuery,
      agents,
      connection,
      modelScopeSnapshot,
      repositoryId,
      runtimeRef,
      taskId,
    ],
  )
  const modelMentions = useModelMentions({
    enabled: !!activeModelQuery,
    progressive: progressiveModelMentionsSupported,
    scopeKey: modelScopeKey,
    taskId,
    query: activeModelQuery,
    request: call,
  })
  const [effortReference, setEffortReference] = useState<string>()
  if (!mention) return null
  const overviews = mentionOverviews ?? runtimeRef.current.overviews
  const suggestedResources =
    threadOnly || runtimeOnly
      ? []
      : resourceSuggestions(resources, mention.trigger, mention.query, undefined, nativeSkills)
  const runtimeSuggestions: Suggestion[] =
    mention.trigger === '@' && !threadOnly
      ? runtimeMentionSuggestions(
          overviews.map((owner) => {
            const active = owner.profile.id === activeId
            return {
              runtimeId:
                owner.snapshot?.runtimeId ?? owner.profile.connection.runtimeId ?? owner.profile.id,
              name: runtimeComputerName(owner),
              host: owner.snapshot?.runtimeHost,
              runtimeIcon: owner.snapshot?.runtimeIcon,
              active,
              connected: active ? connected : owner.connected,
              error: owner.error,
            }
          }),
          mention.query,
        ).map((runtime) => ({
          kind: 'runtime' as const,
          value: runtime.reference,
          name: runtime.name,
          detail: runtime.detail,
          runtimeIcon: runtime.runtimeIcon,
          muted: runtime.muted,
        }))
      : []
  const choices = modelChoices(modelMentions.models, agents, {
    query: activeModelQuery,
    reasoningSupported: modelMentionReasoningSupported,
    sticky: stickyReasoning,
  })
  const adjustable = choices.filter((choice) => choice.levels.length)
  const activeChoice =
    adjustable.find((choice) => choice.reference === effortReference) ?? adjustable[0]
  const reasoningNote =
    choices.length > 0 && modelMentionReasoningCapabilitiesNote(modelMentionReasoningSupported)
  const insertModel = (reference: string) => {
    onChange(insertModelMention(text, mention.start, caret, reference).text)
    setLookup(undefined)
  }
  const chooseEffort = (choice: ModelChoice, reasoning: string | undefined) => {
    onStickyReasoning?.(withStickyReasoning(stickyReasoning, choice.reference, reasoning))
    insertModel(choiceReference({ ...choice, reasoning }))
  }
  const effortActions = (choice: ModelChoice): MenuAction[] => [
    {
      title: uiText('Provider default'),
      label: uiText('Provider default'),
      icon: choice.reasoning ? 'tune' : 'check',
      disabled: false,
      onPress: () => chooseEffort(choice, undefined),
    },
    ...choice.levels.map((level): MenuAction => {
      const { label, description } = effortWords(level)
      const title = `${label} · ${uiText(description)}`
      return {
        title,
        label: title,
        icon: level.id === choice.reasoning ? 'check' : 'tune',
        disabled: false,
        onPress: () => chooseEffort(choice, level.id),
      }
    }),
  ]
  const suggestions: Suggestion[] = [
    ...(mention.trigger === '@' && !threadOnly && !runtimeOnly && runtimeId
      ? agentMentionSuggestions(runtimeId, repositoryId, agents, mention.query).map((agent) => ({
          ...agent,
          value: agent.reference,
        }))
      : []),
    ...(mention.trigger === '@' && !runtimeOnly
      ? contextMentionSuggestions(
          overviews.map((owner) => ({
            runtimeId:
              owner.snapshot?.runtimeId ?? owner.profile.connection.runtimeId ?? owner.profile.id,
            name: runtimeComputerName(owner),
            tasks: owner.snapshot?.workspace.tasks ?? [],
          })),
          mention.query,
        ).map((bot) => ({
          kind: bot.kind ?? ('bot' as const),
          value: bot.reference,
          name: bot.name,
          detail: bot.detail,
          avatar: bot.avatar,
        }))
      : []),
    ...runtimeSuggestions,
    ...choices.map((model) => ({
      kind: 'model' as const,
      value: model.reference,
      name: model.name,
      detail: model.detail,
      model,
    })),
    ...(mention.trigger === '#'
      ? promptSuggestions(prompts, mention.query).map((prompt) => ({
          kind: 'prompt' as const,
          value: prompt.id,
          name: prompt.name,
          detail: prompt.text.replace(/\s+/g, ' ').slice(0, 60),
        }))
      : []),
    ...(mention.trigger === '/' && onSideChat && 'sidechat'.startsWith(mention.query.toLowerCase())
      ? [{ kind: 'command' as const, value: 'sidechat', detail: 'Start an agent side chat' }]
      : []),
    ...(mention.trigger === '/'
      ? commandSuggestions(mention.query, provider, nativeGoalSupported)
          .filter((item) => item.id === 'goal' || onCommand)
          .map((command) => ({
            kind: 'command' as const,
            value: command.id,
            detail: command.description,
          }))
      : []),
    ...suggestedResources.map((item) => ({
      kind: item.kind,
      value: item.name,
      detail:
        item.kind === 'mcp'
          ? 'MCP server'
          : `${item.enabled ? 'Skill' : 'Skill · this message only'}${item.description ? ` · ${item.description}` : ''}`,
      muted: !item.enabled,
    })),
    ...(mention.trigger === '@file:'
      ? files.map((path) => {
          const slash = path.lastIndexOf('/')
          return {
            kind: 'file' as const,
            value: path,
            detail: slash > 0 ? path.slice(0, slash) : '',
          }
        })
      : []),
  ]
  const modelError = modelMentions.error
  const loadingModels = modelMentions.loading && modelMentions.models.length === 0
  const truncatedNotice = mention.trigger === '@file:' && filesTruncated
  if (!suggestions.length && !modelError && !loadingModels && !truncatedNotice) return null
  const strip = (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="always"
      persistentScrollbar={false}
      accessibilityLabel={
        mention.trigger === '@file:'
          ? uiText('File suggestions')
          : mention.trigger === '@'
            ? threadOnly
              ? uiText('Thread suggestions')
              : uiText('Agent, Bot, model and MCP server suggestions')
            : uiText('Skill suggestions')
      }
      contentContainerStyle={{ gap: 6, paddingHorizontal: 10, paddingVertical: 6 }}
    >
      {loadingModels && (
        <Text accessibilityRole="text" style={{ color: colors.muted, fontSize: 12, maxWidth: 240 }}>
          {uiText('Loading models…')}
        </Text>
      )}
      {!!modelError && (
        <Text
          accessibilityRole="alert"
          style={{ color: colors.muted, fontSize: 12, maxWidth: 240 }}
        >
          {modelError}
        </Text>
      )}
      {truncatedNotice && (
        <Text accessibilityRole="text" style={{ color: colors.muted, fontSize: 12, maxWidth: 240 }}>
          {uiText(
            'This project has more files than file search covers. Type more of the path if a file is missing.',
          )}
        </Text>
      )}
      {suggestions.map((item) => {
        const name = item.name ?? item.value
        const label =
          item.kind === 'file'
            ? item.value.slice(item.value.lastIndexOf('/') + 1)
            : item.kind === 'command'
              ? `/${name}`
              : item.kind === 'prompt'
                ? `#${name}`
                : name
        if (item.model) {
          const choice = item.model
          return (
            <ModelPill
              key={`${item.kind}:${item.value}`}
              choice={choice}
              active={adjustable.length > 1 && choice === activeChoice}
              onInsert={() => insertModel(choiceReference(choice))}
              onShowEffort={() => setEffortReference(choice.reference)}
              onLongPress={(anchor) =>
                onEffortMenu?.({
                  label: `${uiText('Reasoning level')}: ${choice.name}`,
                  anchor,
                  actions: effortActions(choice),
                })
              }
            />
          )
        }
        return (
          <Pressable
            key={`${item.kind}:${item.value}`}
            accessibilityRole="button"
            accessibilityLabel={
              item.kind === 'command'
                ? uiText('Command {value0}: {value1}', { value0: item.value, value1: item.detail })
                : item.kind === 'prompt'
                  ? uiText('Insert saved prompt {value0}', { value0: item.name })
                  : item.kind === 'bot'
                    ? uiText('Mention Bot {value0}: {value1}', {
                        value0: name,
                        value1: item.detail,
                      })
                    : item.kind === 'agent'
                      ? uiText('Mention agent {value0}', { value0: name })
                      : item.kind === 'thread'
                        ? uiText('Mention thread {value0}: {value1}', {
                            value0: name,
                            value1: item.detail,
                          })
                        : uiText('Mention {value0} {value1}', {
                            value0: item.kind === 'mcp' ? 'MCP server' : item.kind,
                            value1: item.kind === 'runtime' ? label : item.value,
                          })
            }
            onPress={() => {
              if (item.kind === 'runtime') {
                onChange(
                  insertRuntimeMention(text, mention.start, caret, {
                    name,
                    reference: item.value,
                  }).text,
                )
                return
              }
              if (item.kind === 'thread') {
                onChange(
                  insertThreadMention(text, mention.start, caret, {
                    name,
                    reference: item.value,
                  }).text,
                )
                return
              }
              if (item.kind === 'bot' || item.kind === 'agent') {
                const insert = item.kind === 'bot' ? insertBotMention : insertAgentMention
                onChange(
                  insert(text, mention.start, caret, {
                    name,
                    reference: item.value,
                  }).text,
                )
              } else if (item.kind === 'prompt') {
                const prompt = prompts.find((entry) => entry.id === item.value)
                if (prompt) onChange(insertPrompt(text, mention.start, caret, prompt.text).text)
              } else if (item.kind === 'command') {
                if (item.value === 'goal') {
                  onChange(insertMention(text, mention.start, caret, 'goal', '/').text)
                  setLookup(undefined)
                  return
                }
                const remaining = text.slice(0, mention.start) + text.slice(caret)
                onChange(remaining)
                if (item.value === 'sidechat') onSideChat?.(remaining)
                else onCommand?.(item.value as ComposerCommandId)
              } else
                onChange(
                  insertMention(text, mention.start, caret, item.value, mention.trigger).text,
                )
              setLookup(undefined)
            }}
            style={({ pressed }) => ({
              maxWidth: 240,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 14,
              backgroundColor: pressed ? colors.selection : colors.elevated,
              opacity: item.muted ? 0.75 : 1,
            })}
          >
            {item.kind === 'bot' && (
              <BotAvatar
                botId={parseStudioReference(item.value)?.id}
                avatar={item.avatar}
                name={item.name ?? 'Bot'}
                size={24}
              />
            )}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {item.kind === 'runtime' ? (
                <Icon
                  name={item.runtimeIcon === 'desktop' ? 'device' : (item.runtimeIcon ?? 'server')}
                  size={14}
                  color={colors.muted}
                />
              ) : (
                (item.iconProvider || item.provider) && (
                  <HarnessIcon provider={item.iconProvider ?? item.provider!} size={14} />
                )
              )}
              <Text numberOfLines={1} style={{ color: colors.text, fontSize: 13, flexShrink: 1 }}>
                {label}
              </Text>
            </View>
            {!!item.detail && (
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>
                {item.detail}
              </Text>
            )}
          </Pressable>
        )
      })}
    </ScrollView>
  )
  if (!activeChoice && !reasoningNote) return strip
  return (
    <View>
      {strip}
      {!!reasoningNote && (
        <Text
          accessibilityRole="text"
          style={{ color: colors.muted, fontSize: 12, paddingHorizontal: 12, paddingBottom: 6 }}
        >
          {uiText(reasoningNote)}
        </Text>
      )}
      {activeChoice && (
        <EffortStrip
          choice={activeChoice}
          showName={adjustable.length > 1}
          onChoose={(reasoning) => chooseEffort(activeChoice, reasoning)}
        />
      )}
    </View>
  )
}
