import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { LinkOriginProvider } from '../ui/content/link-origin'
import { jiraDestination } from '../scm/source-key'
import { Fragment, type ReactNode } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { runtimeReachability } from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import { RuntimeScope } from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { Action } from '../ui/controls/action'
import { HeaderBackButton, ScreenHeader } from '../ui/layout/screen-header'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { useAction } from '../ui/controls/use-action'
import { useNavigation } from './navigation'
import { backToCollection } from './source-route'

/** A route never mounts requests or mutations against a different computer's matching IDs. */
type RuntimeRouteProps = {
  runtimeId: string
  repositoryId?: string
  jiraSourceId?: string
  title: string
  backTo: '/issues' | '/pulls' | '/settings/automations'
  children: ReactNode
  onBack?: () => void
}
export function RuntimeRoute(props: RuntimeRouteProps) {
  const hasOwner = useSelectedRuntime(runtimeProvider, (runtime) =>
    runtime.overviews.some((entry) => entry.profile.id === props.runtimeId),
  )
  return hasOwner ? (
    <RuntimeScope runtimeId={props.runtimeId}>
      <RuntimeRouteContent {...props} />
    </RuntimeScope>
  ) : (
    <RuntimeRouteContent {...props} />
  )
}
function RuntimeRouteContent({
  runtimeId,
  repositoryId,
  jiraSourceId,
  title,
  backTo,
  children,
  onBack,
}: RuntimeRouteProps) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()

  const {
    ready,
    activeId,
    owner,
    hasSnapshot,
    project,
    jiraSource,
    refresh,
    refreshRuntime,
    connected,
    reachability,
  } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    ready: runtime.ready,
    activeId: runtime.activeId,
    owner: runtime.profiles.find((profile) => profile.id === runtimeId),
    hasSnapshot: !!runtime.snapshot,
    project:
      repositoryId === undefined
        ? undefined
        : runtime.snapshot?.workspace.repositories.find(
            (repository) => repository.id === repositoryId,
          ),
    jiraSource:
      jiraSourceId === undefined
        ? undefined
        : runtime.snapshot?.workspace.jiraSources?.find((source) => source.id === jiraSourceId),
    refresh: runtime.refresh,
    refreshRuntime: runtime.refreshRuntime,
    connected: runtime.connected,
    reachability: runtimeReachability(runtime),
  }))
  const { focused, navigate } = useNavigation()
  const { busy, error, act } = useAction()
  // A saved workspace can predate the source. Only a live one shows that it is gone.
  const removed = connected && hasSnapshot
  const projectExists =
    (repositoryId === undefined || !!project) && (jiraSourceId === undefined || !!jiraSource)
  if (ready && owner && activeId === runtimeId && hasSnapshot && projectExists)
    return (
      <Fragment
        key={JSON.stringify([
          runtimeId,
          project?.id,
          project?.path,
          project?.forge,
          project?.jira,
          jiraDestination(jiraSource),
        ])}
      >
        <LinkOriginProvider origin={{ runtimeId, repositoryId, jiraSourceId }}>
          {children}
        </LinkOriginProvider>
      </Fragment>
    )

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={title}
        subtitle={owner?.name}
        leading={
          <HeaderBackButton
            label={uiText('Back')}
            onPress={onBack ?? (() => backToCollection(backTo))}
          />
        }
      />
      <View style={styles.content}>
        {!ready ? (
          <ActivityIndicator color={colors.accent} />
        ) : !owner ? (
          <>
            <Text style={styles.title}>
              <InterfaceText>{'Computer unavailable'}</InterfaceText>
            </Text>
            <Text style={styles.muted}>
              <InterfaceText>
                {'This link belongs to a computer that is no longer saved on this device.'}
              </InterfaceText>
            </Text>
            <Action label={uiText('Open computer settings')} onPress={() => navigate('settings')} />
          </>
        ) : activeId !== runtimeId ? (
          <>
            <Text style={styles.title}>
              <InterfaceText>{'Loading saved connection…'}</InterfaceText>
            </Text>
            <Action
              label={uiText('Refresh connection')}
              disabled={busy || !focused}
              onPress={() => act(() => refreshRuntime(owner))}
            />
          </>
        ) : (
          <>
            <Text style={styles.title}>
              {removed
                ? jiraSourceId
                  ? uiText('Jira source unavailable')
                  : uiText('Project unavailable')
                : reachability === 'offline'
                  ? uiText('Computer offline')
                  : uiText('Loading workspace…')}
            </Text>
            <Text style={styles.muted}>
              {removed
                ? uiText(
                    'This source may have been removed. Return to the list or refresh this computer.',
                  )
                : uiText(
                    'Waiting for this computer’s workspace. Saved details remain available offline.',
                  )}
            </Text>
            <Action
              label={connected ? uiText('Refresh workspace') : uiText('Reconnect')}
              disabled={busy || !focused}
              onPress={() => act(refresh)}
            />
          </>
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
      </View>
    </View>
  )
}
