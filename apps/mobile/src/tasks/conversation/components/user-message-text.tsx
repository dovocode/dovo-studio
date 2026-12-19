import { memo, useMemo } from 'react'
import { View } from 'react-native'
import {
  composerBotAvatarSignature,
  composerReferenceBots,
  composerReferenceStudioItems,
  composerStudioItemsSignature,
  messageReferences,
  parseBotAvatarSignature,
  parseStudioItemsSignature,
  parseStudioLink,
  parseUserMessageQuotes,
  resolveScopedAgents,
  runtimeComputerName,
  taskResources,
  threadPullLink,
} from '@dovo/protocol'
import {
  useRuntimeSelector,
  sameRuntimeFields,
  type useRuntime,
} from '../../../runtime/connection/provider'
import { Text } from '../../../ui/content/text'
import { Icon } from '../../../ui/controls/icon'
import { useTheme } from '../../../ui/theme'
import { useConversationSelector } from '../state/provider'
import { threadLocalPreviewOrigin } from '../../preview/thread-local-browser-preview'
import {
  NativeReferenceMessage,
  nativeReferenceMessagesAvailable,
} from '../../composer/native-composer-input'

const selectResources = (value: ReturnType<typeof useRuntime>) => ({
  agents: value.snapshot?.workspace.agents,
  repositories: value.snapshot?.workspace.repositories,
  defaults: value.snapshot?.defaults,
})

const referenceSigil = /[@$`]|(?:studio|runtime):/

function appendLinkParts(value: string, parts: { text: string; url?: string }[]) {
  if (!value.includes('http://') && !value.includes('https://')) {
    parts.push({ text: value })
    return
  }
  for (const part of value.split(/(https?:\/\/[^\s<>"'`]+)/gi)) {
    const url = part.replace(/[.,;:!?)\]}]+$/, '')
    if (threadPullLink(url) || threadLocalPreviewOrigin(url))
      parts.push({ text: url, url }, { text: part.slice(url.length) })
    else parts.push({ text: part })
  }
}

const PlainUserMessageText = memo(function PlainUserMessageText({
  text,
  onLink,
}: {
  text: string
  onLink: (url: string) => void
}) {
  const { styles, colors } = useTheme()
  const parts = useMemo(() => {
    if (!text.includes('http://') && !text.includes('https://')) return null
    const next: { text: string; url?: string }[] = []
    appendLinkParts(text, next)
    return next.some((part) => !!part.url) ? next : null
  }, [text])
  if (!parts)
    return (
      <Text selectable style={styles.chatText}>
        {text}
      </Text>
    )
  return (
    <Text selectable style={styles.chatText}>
      {parts.map((part, index) => {
        const url = part.url
        return url ? (
          <Text
            key={index}
            accessibilityRole="link"
            style={{ color: colors.accent }}
            onPress={() => onLink(url)}
            onLongPress={() => onLink(url)}
          >
            {part.text}
          </Text>
        ) : (
          part.text
        )
      })}
    </Text>
  )
})

const ReferencedUserMessageText = memo(function ReferencedUserMessageText({
  text,
  onLink,
}: {
  text: string
  onLink: (url: string) => void
}) {
  const { styles, colors } = useTheme()
  const id = useConversationSelector((value) => value.task.id)
  const bot = useConversationSelector((value) => value.task.bot)
  const botMention = useConversationSelector((value) => value.task.botMention)
  const repositoryId = useConversationSelector((value) =>
    value.task.bot ? '' : value.task.repositoryId,
  )
  const agentId = useConversationSelector((value) => value.task.agentId)
  const agentOverrides = useConversationSelector((value) => value.task.agentOverrides)
  const harness = useConversationSelector((value) => value.task.harness)
  const hasStudioReference = text.includes('studio:') || text.includes('runtime:')
  const { agents, repositories, defaults, invocation, resourceBot, botAvatarSig, studioItemsSig } =
    useRuntimeSelector((value) => {
      const invocation = value.snapshot?.botInvocationResourcesSupported ? botMention : undefined
      const activeOwner = (value.overviews ?? []).find(
        (owner) => owner.profile.id === value.activeId,
      )
      const taskSources = [
        ...(value.snapshot
          ? [
              {
                runtimeId: value.snapshot.runtimeId ?? value.activeId ?? 'local',
                name:
                  activeOwner || value.snapshot.runtimeHost
                    ? runtimeComputerName({
                        profile: activeOwner?.profile,
                        snapshot: value.snapshot ?? activeOwner?.snapshot,
                      })
                    : undefined,
                runtimeIcon: (value.snapshot ?? activeOwner?.snapshot)?.runtimeIcon,
                tasks: value.snapshot.workspace.tasks,
              },
            ]
          : []),
        ...(value.overviews ?? []).map((owner) => ({
          runtimeId:
            owner.snapshot?.runtimeId ?? owner.profile.connection.runtimeId ?? owner.profile.id,
          name: runtimeComputerName(owner),
          runtimeIcon: owner.snapshot?.runtimeIcon,
          tasks: owner.snapshot?.workspace.tasks,
        })),
      ]
      return {
        ...selectResources(value),
        invocation,
        resourceBot: invocation?.sourceRuntimeId
          ? value.snapshot?.workspace.tasks.find((task) => task.id === invocation.botId)
          : undefined,
        botAvatarSig: composerBotAvatarSignature(composerReferenceBots(taskSources)),
        studioItemsSig: hasStudioReference
          ? composerStudioItemsSignature(composerReferenceStudioItems(taskSources))
          : '',
      }
    }, sameRuntimeFields)
  const resources = useMemo(
    () => ({
      ...taskResources(
        { id, repositoryId, agentId, agentOverrides, harness, bot, botMention: invocation },
        {
          agents: agents ?? [],
          repositories: repositories ?? [],
          tasks: resourceBot ? [resourceBot] : [],
        },
        defaults,
      ),
      agents: resolveScopedAgents(
        defaults,
        repositories?.find((repository) => repository.id === repositoryId),
        agents ?? [],
      ),
      bots: parseBotAvatarSignature(botAvatarSig),
      studioItems: parseStudioItemsSignature(studioItemsSig),
    }),
    [
      id,
      repositoryId,
      agentId,
      agentOverrides,
      harness,
      bot,
      invocation,
      agents,
      repositories,
      defaults,
      resourceBot,
      botAvatarSig,
      studioItemsSig,
    ],
  )
  const references = useMemo(() => messageReferences(text, resources), [text, resources])
  const parts = useMemo(() => {
    const parts: { text: string; url?: string }[] = []
    let offset = 0
    for (const reference of references) {
      appendLinkParts(text.slice(offset, reference.start), parts)
      const studioUrl =
        reference.reference && parseStudioLink(reference.reference)
          ? reference.reference
          : undefined
      parts.push({
        text: text.slice(reference.start, reference.end),
        ...(studioUrl ? { url: studioUrl } : {}),
      })
      offset = reference.end
    }
    appendLinkParts(text.slice(offset), parts)
    return parts
  }, [text, references])
  const links = useMemo(() => {
    let offset = 0
    return parts.flatMap((part) => {
      const start = offset
      offset += part.text.length
      return part.url ? [{ start, end: offset, url: part.url }] : []
    })
  }, [parts])
  if (nativeReferenceMessagesAvailable && references.length)
    return (
      <NativeReferenceMessage text={text} references={references} links={links} onLink={onLink} />
    )
  return (
    <Text selectable style={styles.chatText}>
      {parts.map((part, index) => {
        const url = part.url
        return url ? (
          <Text
            key={index}
            accessibilityRole="link"
            style={{ color: colors.accent }}
            onPress={() => onLink(url)}
            onLongPress={() => onLink(url)}
          >
            {part.text}
          </Text>
        ) : (
          part.text
        )
      })}
    </Text>
  )
})

const UserMessageSegmentText = memo(function UserMessageSegmentText({
  text,
  onLink,
}: {
  text: string
  onLink: (url: string) => void
}) {
  if (!referenceSigil.test(text)) return <PlainUserMessageText text={text} onLink={onLink} />
  return <ReferencedUserMessageText text={text} onLink={onLink} />
})

const UserMessageQuoteBlock = memo(function UserMessageQuoteBlock({
  quote,
  label,
}: {
  quote: string
  label?: string
}) {
  const { colors, mode, styles } = useTheme()
  const backdrop = mode === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.045)'
  return (
    <View
      accessible
      accessibilityLabel={label ? `${label}: ${quote}` : quote}
      style={{
        borderRadius: 10,
        borderLeftWidth: 3,
        borderLeftColor: colors.accent,
        backgroundColor: backdrop,
        paddingVertical: 8,
        paddingHorizontal: 10,
        gap: 4,
      }}
    >
      {!!label && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Icon name="quote" size={11} color={colors.accent} />
          <Text
            numberOfLines={1}
            style={[
              styles.muted,
              {
                fontSize: 11.5,
                fontWeight: '600',
                letterSpacing: 0.1,
                color: colors.muted,
              },
            ]}
          >
            {label}
          </Text>
        </View>
      )}
      <Text
        selectable
        style={[
          styles.chatText,
          {
            fontSize: 13.5,
            lineHeight: 19,
            opacity: 0.86,
          },
        ]}
      >
        {quote}
      </Text>
    </View>
  )
})

export const UserMessageText = memo(function UserMessageText({
  text,
  onLink,
}: {
  text: string
  onLink: (url: string) => void
}) {
  const segments = useMemo(() => parseUserMessageQuotes(text), [text])
  const hasQuote = segments.some((segment) => segment.kind === 'quote')
  if (!hasQuote) return <UserMessageSegmentText text={text} onLink={onLink} />
  return (
    <View style={{ gap: 8 }}>
      {segments.map((segment, index) =>
        segment.kind === 'quote' ? (
          <UserMessageQuoteBlock
            key={`quote-${index}`}
            quote={segment.quote}
            label={segment.label}
          />
        ) : (
          <UserMessageSegmentText key={`text-${index}`} text={segment.text} onLink={onLink} />
        ),
      )}
    </View>
  )
})
