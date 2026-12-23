import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { parseStudioLink, threadReferenceLink } from '@dovo/protocol'
import { Redirect, router, useLocalSearchParams } from 'expo-router'
import { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { useRuntime } from '../../../runtime/connection/provider'
import { saveRuntimeDraft } from '../../../tasks/draft/use-draft'
import { EmptyState } from '../../../ui/content/empty-state'
import { studioThreadHref } from '../../../ui/content/app-link-target'
import { Action } from '../../../ui/controls/action'
import { useTheme } from '../../../ui/theme'

export default function OpenThreadRoute() {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const { ready, overviews, activeId } = useRuntime()
  const { runtimeId, threadId, draft } = useLocalSearchParams()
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
  useEffect(() => {
    if (!ready || !href || !draftText || !resolvedRuntimeId || !resolvedThreadId) return
    void saveRuntimeDraft(resolvedRuntimeId, resolvedThreadId, draftText).catch(() => {})
  }, [ready, href, draftText, resolvedRuntimeId, resolvedThreadId])
  if (ready && href) return <Redirect href={href} />

  return (
    <View style={styles.screen}>
      {!ready ? (
        <ActivityIndicator accessibilityLabel={uiText('Opening thread…')} />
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
