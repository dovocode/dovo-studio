import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '../../runtime/state/application-state'
import { useOpenAppLink } from '../../ui/content/open-link'
import { Pressable, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  fixChecksPrompt,
  taskPullStatusFor,
  taskPullLinks,
  pullStatusLabel,
  pullStackLabel,
  responses,
  type Task,
} from '@dovo/protocol'
import { sameRuntimeFields, useRuntimeSelector } from '../../runtime/connection/provider'
import { useAction } from '../../ui/controls/use-action'
import { PullRequestIcon } from '../../ui/content/pull-request-icon'
import { Icon } from '../../ui/controls/icon'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'

/** The task's pull request state and checks; failing checks can be handed to the agent. */
function PrimaryPullStatus({
  task,
  onOpen,
  url,
  title,
  inline = false,
}: {
  task: Task
  onOpen?: (url: string) => void
  url?: string
  title?: string
  inline?: boolean
}) {
  const uiText = useInterfaceText()

  const openLink = useOpenAppLink(task.id)
  const { colors } = useTheme()

  const { connected, callEffect } = useRuntimeSelector(
    (runtime) => ({ connected: runtime.connected, callEffect: runtime.callEffect }),
    sameRuntimeFields,
  )
  const { act, busy, error } = useAction()
  const status = url ? taskPullStatusFor(task, url) : task.pullStatus
  if (!status) return null
  const failing = status.state === 'open' && status.checks === 'failed'
  const color =
    status.state === 'merged'
      ? colors.done
      : status.state === 'closed' || failing
        ? colors.error
        : status.checks === 'passed'
          ? colors.success
          : colors.muted
  return (
    <View style={{ paddingHorizontal: inline ? 0 : 16, gap: 4, maxWidth: '100%' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36 }}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={
            title
              ? uiText('Open PR #{value0}: {value1}. {value2}', {
                  value0: status.number,
                  value1: title,
                  value2: pullStatusLabel(status),
                })
              : uiText('{value0}. Opens the pull request.', { value0: pullStatusLabel(status) })
          }
          onPress={() => (onOpen ? onOpen(status.url) : act(() => openLink(status.url)))}
          style={({ pressed }) => ({
            flex: inline ? undefined : 1,
            flexShrink: 1,
            minHeight: 44,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            borderRadius: 8,
            backgroundColor: pressed ? colors.selection : 'transparent',
          })}
        >
          <PullRequestIcon state={status.state} draft={status.draft} size={16} />
          <Text numberOfLines={1} style={{ color, fontSize: 13, flexShrink: 1 }}>
            {pullStatusLabel(status)}
            {status.stack ? ` · ${pullStackLabel(status.stack)}` : ''}
          </Text>
        </Pressable>
        {failing && task.status !== 'running' && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Ask the agent to fix the failing checks')}
            hitSlop={7}
            disabled={!connected || busy}
            onPress={() =>
              act(() =>
                callEffect(
                  '/api/tasks/message',
                  { id: task.id, messageId: randomUUID(), text: fixChecksPrompt(status) },
                  responses.ok,
                ),
              )
            }
            style={({ pressed }) => ({
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 14,
              backgroundColor: pressed ? colors.selection : colors.elevated,
              opacity: !connected || busy ? 0.55 : 1,
            })}
          >
            <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>
              <InterfaceText>{'Fix checks'}</InterfaceText>
            </Text>
          </Pressable>
        )}
      </View>
      {!!status.failedChecks?.length && failing && (
        <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 12 }}>
          <InterfaceText values={{ value0: status.failedChecks.join(', ') }}>
            {'Failing: {value0}'}
          </InterfaceText>
        </Text>
      )}
      {!!error && <Text style={{ color: colors.error, fontSize: 12 }}>{error}</Text>}
    </View>
  )
}

export function PullStatus({
  task,
  onOpen,
  showLinked = true,
  inline = false,
}: {
  task: Task
  onOpen?: (url: string) => void
  showLinked?: boolean
  inline?: boolean
}) {
  const uiText = useInterfaceText()

  const openLink = useOpenAppLink(task.id)
  const { colors } = useTheme()

  const [expanded, setExpanded] = useApplicationState(false)
  const [linkError, setLinkError] = useApplicationState('')
  const links = (showLinked ? (task.linkedPullRequests ?? []) : []).filter(
    (pull) => pull.url !== task.pullStatus?.url && pull.url !== task.pullRequest?.url,
  )
  if (inline) {
    const pulls: { number: number; url: string; title: string }[] = taskPullLinks(task)
    if (task.pullStatus && !pulls.some((pull) => pull.url === task.pullStatus?.url))
      pulls.unshift({ ...task.pullStatus, title: task.pullStatus.title || task.title })
    if (!pulls.length) return null
    return (
      <View
        accessibilityLabel={uiText('Linked pull requests')}
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          columnGap: 16,
          rowGap: 4,
        }}
      >
        {pulls.map((pull) =>
          taskPullStatusFor(task, pull.url) ? (
            <PrimaryPullStatus
              key={pull.url}
              task={task}
              url={pull.url}
              title={pull.title}
              inline
              onOpen={onOpen}
            />
          ) : (
            <Pressable
              key={pull.url}
              accessibilityRole="link"
              accessibilityLabel={uiText('Open PR #{value0}: {value1}', {
                value0: pull.number,
                value1: pull.title,
              })}
              onPress={() => {
                if (onOpen) return onOpen(pull.url)
                setLinkError('')
                void openLink(pull.url).catch((error) => setLinkError(String(error)))
              }}
              style={({ pressed }) => ({
                minHeight: 44,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                borderRadius: 8,
                backgroundColor: pressed ? colors.selection : 'transparent',
              })}
            >
              <PullRequestIcon size={16} />
              <Text style={{ color: colors.text, fontSize: 13 }}>
                <InterfaceText values={{ value0: pull.number }}>{'PR #{value0}'}</InterfaceText>
              </Text>
            </Pressable>
          ),
        )}
        {!!linkError && (
          <Text accessibilityRole="alert" style={{ color: colors.error, fontSize: 12 }}>
            {linkError}
          </Text>
        )}
      </View>
    )
  }
  if (!task.pullStatus && !links.length) return null
  return (
    <View style={{ gap: 4 }}>
      <PrimaryPullStatus task={task} onOpen={onOpen} />
      {!!links.length && (
        <View style={{ paddingHorizontal: 16, gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(!expanded)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}
          >
            <Icon name="pulls" size={14} color={colors.muted} />
            <Text style={{ color: colors.muted, fontSize: 13 }}>
              <InterfaceText values={{ value0: links.length }}>
                {'Linked PRs ({value0})'}
              </InterfaceText>
            </Text>
          </Pressable>
          {expanded &&
            links.map((pull) => (
              <Pressable
                key={pull.url}
                accessibilityRole="link"
                accessibilityLabel={uiText('Open PR #{value0}: {value1}', {
                  value0: pull.number,
                  value1: pull.title,
                })}
                onPress={() => {
                  if (onOpen) {
                    onOpen(pull.url)
                    return
                  }
                  setLinkError('')
                  void openLink(pull.url).catch((error) => setLinkError(String(error)))
                }}
                style={{ minHeight: 36, justifyContent: 'center' }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <PullRequestIcon
                    state={taskPullStatusFor(task, pull.url)?.state}
                    draft={taskPullStatusFor(task, pull.url)?.draft}
                    size={14}
                  />
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ color: colors.text, fontSize: 13 }}>
                      #{pull.number} · {pull.title}
                    </Text>
                    {!!taskPullStatusFor(task, pull.url) && (
                      <Text style={{ color: colors.muted, fontSize: 12 }}>
                        {pullStatusLabel(taskPullStatusFor(task, pull.url)!)}
                      </Text>
                    )}
                  </View>
                </View>
              </Pressable>
            ))}
          {!!linkError && <Text style={{ color: colors.error, fontSize: 12 }}>{linkError}</Text>}
        </View>
      )}
    </View>
  )
}
