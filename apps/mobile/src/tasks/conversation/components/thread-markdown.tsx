import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { memo, useCallback, useEffect, useRef, useMemo, type ComponentProps } from 'react'
import { Alert } from 'react-native'
import { responseSelectionReply, responses, threadPullLink } from '@dovo/protocol'
import {
  useRuntimeSelector,
  sameRuntimeFields,
  type useRuntime,
} from '../../../runtime/connection/provider'
import { Markdown } from '../../../ui/content/markdown'
import { useLinkOrigin } from '../../../ui/content/link-origin'
import { openAppLink } from '../../../ui/content/open-link'
import { UserMessageText } from './user-message-text'
import { useConversationSelector, useAppendConversationTemplate } from '../state/provider'
import { userErrorMessage } from '../../../runtime/diagnostics/error-message'

const selectLinkActions = (value: ReturnType<typeof useRuntime>) => ({
  call: value.call,
  connected: value.connected,
})

function textHasPullLink(text: string) {
  if (!text.includes('http://') && !text.includes('https://')) return false
  for (const part of text.split(/(https?:\/\/[^\s<>"'`]+)/gi)) {
    const url = part.replace(/[.,;:!?)\]}]+$/, '')
    if (threadPullLink(url)) return true
  }
  return false
}

export const ThreadMarkdown = memo(function ThreadMarkdown({
  plainText = false,
  quoteMessageId,
  ...props
}: Omit<ComponentProps<typeof Markdown>, 'onLinkLongPress' | 'onLinkPress' | 'onQuoteSelection'> & {
  plainText?: boolean
  quoteMessageId?: string
}) {
  const uiText = useInterfaceText()

  const appendTemplate = useAppendConversationTemplate()
  const quoteSelection = useCallback(
    (text: string) => {
      if (quoteMessageId && text.trim())
        appendTemplate(responseSelectionReply(quoteMessageId, text))
    },
    [appendTemplate, quoteMessageId],
  )
  const taskId = useConversationSelector((value) => value.task.id)
  const origin = useLinkOrigin(taskId)
  const linkActions = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    linkActions.current = controller
    return () => controller.abort()
  }, [taskId, origin.runtimeId])
  const pullRequest = useConversationSelector((value) => value.task.pullRequest)
  const linkedPullRequests = useConversationSelector((value) => value.task.linkedPullRequests)
  const archived = useConversationSelector(
    (value) => !!value.task.archived || !!value.task.archivedAt,
  )
  const { call, connected } = useRuntimeSelector(selectLinkActions, sameRuntimeFields)
  const hasPullLink = useMemo(
    () => (plainText ? false : textHasPullLink(props.text)),
    [plainText, props.text],
  )
  const linkState = useRef({
    pullRequest,
    linkedPullRequests,
    origin,
    uiText,
    connected,
    archived,
    call,
    taskId,
  })
  linkState.current = {
    pullRequest,
    linkedPullRequests,
    origin,
    uiText,
    connected,
    archived,
    call,
    taskId,
  }
  const handleLink = useCallback((url: string) => {
    const { pullRequest, linkedPullRequests, origin, uiText, connected, archived, call, taskId } =
      linkState.current
    const pull = threadPullLink(url)
    if (pull) {
      const linked =
        pullRequest?.url === pull.url || linkedPullRequests?.some((item) => item.url === pull.url)
      void openAppLink(url, false, origin, [
        {
          signal: linkActions.current?.signal,
          label: linked ? uiText('Already linked to this thread') : uiText('Link to this thread'),
          disabled: !!linked || !connected || archived || (linkedPullRequests?.length ?? 0) >= 20,
          run: () =>
            call('/api/scm/pulls/link-thread', { id: taskId, pulls: [pull] }, responses.ok),
        },
      ]).catch((cause: unknown) =>
        Alert.alert(uiText('Could not open link'), userErrorMessage(cause, uiText)),
      )
      return
    }
    void openAppLink(url, false, origin).catch((cause: unknown) => {
      Alert.alert(uiText('Could not open link'), userErrorMessage(cause, uiText))
    })
  }, [])
  return (
    <>
      {plainText ? (
        <UserMessageText text={props.text} onLink={handleLink} />
      ) : (
        <Markdown
          {...props}
          taskId={taskId}
          onUseTemplate={appendTemplate}
          onQuoteSelection={quoteMessageId ? quoteSelection : undefined}
          onLinkPress={handleLink}
          onLinkLongPress={hasPullLink ? handleLink : undefined}
        />
      )}
    </>
  )
})
