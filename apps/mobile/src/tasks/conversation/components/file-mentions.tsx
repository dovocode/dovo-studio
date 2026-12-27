import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  modelMentionSuggestions,
  modelMentionScopeKey,
  useModelMentions,
} from '@dovo/studio-core/model-mentions'
import { useNativeSkills } from '@dovo/studio-core/native-skills'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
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
  modelMentionReasoningLabel,
  modelMentionWithReasoning,
  type Agent,
  type HarnessBrandTarget,
  type HarnessIconProvider,
  type ModelMentionReasoningLevel,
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
} from '@dovo/protocol'
import * as runtimeProvider from '../../../runtime/connection/provider'
import { useRuntimeLiveRef, useSelectedRuntime } from '../../../runtime/connection/selector'
import { Text } from '../../../ui/content/text'
import { useTheme } from '../../../ui/theme'
import { BotAvatar } from '../../../bots/bot-avatar'
import { HarnessIcon } from '../../../agents/harness-icon'
import { Icon } from '../../../ui/controls/icon'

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
  reasoningLevels?: readonly ModelMentionReasoningLevel[]
  defaultReasoning?: string
}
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
  const [reasoningTarget, setReasoningTarget] = useState<{
    reference: string
    label: string
    iconProvider?: HarnessIconProvider
    levels: readonly ModelMentionReasoningLevel[]
    defaultReasoning?: string
  } | null>(null)
  useEffect(() => {
    setReasoningTarget(null)
  }, [taskId, activeId, trigger, mention?.start, query, modelMentionReasoningSupported])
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
    ...modelMentionSuggestions(modelMentions.models, agents, {
      query: activeModelQuery,
      reasoningSupported: modelMentionReasoningSupported,
    }),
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
  if (reasoningTarget) {
    const defaultLevel = reasoningTarget.levels.find(
      (level) => level.id === reasoningTarget.defaultReasoning,
    )
    const defaultLevelLabel = defaultLevel
      ? modelMentionReasoningLabel(defaultLevel.id, defaultLevel.name)
      : undefined
    return (
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        accessibilityLabel={`${uiText('Reasoning level')}: ${reasoningTarget.label}`}
        contentContainerStyle={{ gap: 6, paddingHorizontal: 10, paddingVertical: 6 }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Back')}
          onPress={() => setReasoningTarget(null)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 14,
            backgroundColor: pressed ? colors.selection : colors.elevated,
          })}
        >
          <Icon name="back" size={14} color={colors.muted} />
          <Text numberOfLines={1} style={{ color: colors.text, fontSize: 13 }}>
            {uiText('Back')}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Mention {value0} {value1}', {
            value0: 'model',
            value1: reasoningTarget.label,
          })}
          onPress={() => {
            onChange(insertModelMention(text, mention.start, caret, reasoningTarget.reference).text)
            setReasoningTarget(null)
            setLookup(undefined)
          }}
          style={({ pressed }) => ({
            maxWidth: 240,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 14,
            backgroundColor: pressed ? colors.selection : colors.elevated,
          })}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {reasoningTarget.iconProvider && (
              <HarnessIcon provider={reasoningTarget.iconProvider} size={14} />
            )}
            <Text numberOfLines={1} style={{ color: colors.text, fontSize: 13, flexShrink: 1 }}>
              {reasoningTarget.label}
            </Text>
          </View>
          <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>
            {defaultLevelLabel
              ? uiText('Default ({value0})', { value0: defaultLevelLabel })
              : uiText('Provider default')}
          </Text>
        </Pressable>
        {reasoningTarget.levels.map((level) => {
          const effortLabel = modelMentionReasoningLabel(level.id, level.name)
          const isDefault = level.id === reasoningTarget.defaultReasoning
          return (
            <Pressable
              key={level.id}
              accessibilityRole="button"
              accessibilityLabel={uiText('Mention {value0} {value1}', {
                value0: 'model',
                value1: `${reasoningTarget.label} · ${effortLabel}`,
              })}
              onPress={() => {
                onChange(
                  insertModelMention(
                    text,
                    mention.start,
                    caret,
                    modelMentionWithReasoning(reasoningTarget.reference, level.id),
                  ).text,
                )
                setReasoningTarget(null)
                setLookup(undefined)
              }}
              style={({ pressed }) => ({
                justifyContent: 'center',
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 14,
                backgroundColor: pressed ? colors.selection : colors.elevated,
              })}
            >
              <Text numberOfLines={1} style={{ color: colors.text, fontSize: 13 }}>
                {effortLabel}
              </Text>
              {isDefault && (
                <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11 }}>
                  {uiText('Default')}
                </Text>
              )}
            </Pressable>
          )
        })}
      </ScrollView>
    )
  }
  if (!suggestions.length && !modelError && !loadingModels && !truncatedNotice) return null
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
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
        if (item.kind === 'model' && item.reasoningLevels?.length) {
          const levels = item.reasoningLevels
          return (
            <View
              key={`${item.kind}:${item.value}`}
              style={{
                flexDirection: 'row',
                alignItems: 'stretch',
                borderRadius: 14,
                backgroundColor: colors.elevated,
                overflow: 'hidden',
                opacity: item.muted ? 0.75 : 1,
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={uiText('Mention {value0} {value1}', {
                  value0: 'model',
                  value1: label,
                })}
                onPress={() => {
                  onChange(insertModelMention(text, mention.start, caret, item.value).text)
                  setLookup(undefined)
                }}
                style={({ pressed }) => ({
                  maxWidth: 210,
                  paddingLeft: 10,
                  paddingRight: 8,
                  paddingVertical: 6,
                  backgroundColor: pressed ? colors.selection : 'transparent',
                })}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {(item.iconProvider || item.provider) && (
                    <HarnessIcon provider={item.iconProvider ?? item.provider!} size={14} />
                  )}
                  <Text
                    numberOfLines={1}
                    style={{ color: colors.text, fontSize: 13, flexShrink: 1 }}
                  >
                    {label}
                  </Text>
                </View>
                {!!item.detail && (
                  <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>
                    {item.detail}
                  </Text>
                )}
              </Pressable>
              <View
                style={{
                  width: 1,
                  alignSelf: 'stretch',
                  marginVertical: 6,
                  backgroundColor: colors.border,
                }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${uiText('Reasoning level')}: ${label}`}
                onPress={() =>
                  setReasoningTarget({
                    reference: item.value,
                    label,
                    iconProvider: item.iconProvider ?? item.provider,
                    levels,
                    defaultReasoning: item.defaultReasoning,
                  })
                }
                style={({ pressed }) => ({
                  justifyContent: 'center',
                  alignItems: 'center',
                  paddingHorizontal: 10,
                  backgroundColor: pressed ? colors.selection : 'transparent',
                })}
              >
                <Icon name="tune" size={14} color={colors.muted} />
              </Pressable>
            </View>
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
                            value1:
                              item.kind === 'model' || item.kind === 'runtime' ? label : item.value,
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
              } else if (item.kind === 'model')
                onChange(insertModelMention(text, mention.start, caret, item.value).text)
              else if (item.kind === 'prompt') {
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
              <BotAvatar avatar={item.avatar} name={item.name ?? 'Bot'} size={24} />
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
}
