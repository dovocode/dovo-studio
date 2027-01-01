import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { parseStudioLink, threadReferenceLink } from '@dovo/protocol'
import { Redirect, router, useLocalSearchParams } from 'expo-router'
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto'
import { useEffect, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { useRuntime } from '../../../runtime/connection/provider'
import { appendRuntimeDraft } from '../../../tasks/draft/runtime-drafts'
import { EmptyState } from '../../../ui/content/empty-state'
import { studioThreadHref } from '../../../ui/content/app-link-target'
import { Action } from '../../../ui/controls/action'
import { useTheme } from '../../../ui/theme'

export default function OpenThreadRoute() {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const { ready, overviews, activeId, legacyDraftRuntimeId } = useRuntime()
  const { runtimeId, threadId, draft, receipt } = useLocalSearchParams()
  const resolvedThreadId = typeof threadId === 'string' && threadId ? threadId : undefined
  const resolvedRuntimeId =
    typeof runtimeId === 'string' && runtimeId
      ? runtimeId
      : resolvedThreadId
        ? (() => {
            const matches = overviews.filter((entry) =>
              entry.snapshot?.workspace.tasks.some((task) => task.id === resolvedThreadId),
            )
            return matches.length === 1 ? matches[0]?.profile.id : undefined
          })()
        : undefined
  const target =
    resolvedRuntimeId && resolvedThreadId
      ? parseStudioLink(threadReferenceLink(resolvedRuntimeId, resolvedThreadId))
      : undefined
  const href = target?.kind === 'thread' ? studioThreadHref(target, overviews, activeId) : undefined
  const draftText = typeof draft === 'string' && draft.trim() ? draft : undefined
  const profileId = href?.params.runtimeId
  const initialDraft = overviews
    .find((entry) => entry.profile.id === profileId)
    ?.snapshot?.workspace.tasks.find((task) => task.id === resolvedThreadId)?.draft
  const receiptId = typeof receipt === 'string' && receipt ? receipt : undefined
  const key = JSON.stringify([profileId, resolvedThreadId, receiptId, draftText])
  const [delivery, setDelivery] = useState<{ key: string; error?: string }>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!ready || !profileId || !resolvedThreadId || !draftText) return
    let active = true
    const append = async () => {
      // Older shortcuts have no receipt. Keep the replay key independent of the route mount.
      const id = receiptId ?? (await digestStringAsync(CryptoDigestAlgorithm.SHA256, draftText))
      await appendRuntimeDraft(
        profileId,
        resolvedThreadId,
        draftText,
        initialDraft,
        'open-thread:' + id,
        legacyDraftRuntimeId,
      )
    }
    void append().then(
      () => {
        if (active) setDelivery({ key })
      },
      (cause: unknown) => {
        if (active) setDelivery({ key, error: String(cause) })
      },
    )
    return () => {
      active = false
    }
  }, [
    ready,
    profileId,
    resolvedThreadId,
    draftText,
    initialDraft,
    receiptId,
    legacyDraftRuntimeId,
    key,
    retry,
  ])
  const result = delivery?.key === key ? delivery : undefined
  if (ready && href && (!draftText || (result && !result.error))) return <Redirect href={href} />

  return (
    <View style={styles.screen}>
      {!ready || (href && draftText && !result) ? (
        <ActivityIndicator accessibilityLabel={uiText('Opening thread…')} />
      ) : result?.error ? (
        <EmptyState
          icon="error"
          title={uiText('Could not open link')}
          description={uiText(
            'Could not save the thread draft. Your text is still here. {value0}',
            { value0: result.error },
          )}
          action={
            <Action
              label={uiText('Retry')}
              onPress={() => {
                setDelivery(undefined)
                setRetry((count) => count + 1)
              }}
            />
          }
        />
      ) : (
        <EmptyState
          icon="error"
          title={uiText('Could not open link')}
          description={
            target
              ? uiText('This thread’s computer is no longer paired.')
              : uiText('This thread link is invalid.')
          }
          action={<Action label={uiText('Go to threads')} onPress={() => router.replace('/')} />}
        />
      )}
    </View>
  )
}
