import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  taskParentReference,
  resolveThreadRuntime,
  runtimeReachability,
  watchRuntimeTask,
  runtimeSyncOnline,
} from '@dovo/protocol'
import { Redirect, router, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { randomUUID } from 'expo-crypto'
import { ActivityIndicator, View } from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { dismissComposerKeyboard } from '../composer/native-composer-input'
import * as runtimeProvider from '../../runtime/connection/provider'
import { RuntimeScope } from '../../runtime/connection/provider'
import { isAwaitingWorkspace } from '../../runtime/connection/runtime-support'
import { useSelectedRuntime } from '../../runtime/connection/selector'
import { PairComputer } from '../../runtime/connection/pair-computer'
import { StartupThread } from '../creation/startup-thread'
import { requestMessageReveal } from '../conversation/message-reveal'
import { useNavigation } from '../../shell/navigation'
import { taskHref } from '../../shell/task-route'
import { useRouteComputer } from '../../shell/use-route-computer'
import { Action } from '../../ui/controls/action'
import { HeaderBackButton, ScreenHeader } from '../../ui/layout/screen-header'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import { useAction } from '../../ui/controls/use-action'
import { TaskDetail } from './task-detail'
import { ReplicatedThread } from './replicated-thread'
import { LinkedThreadPreview } from './linked-thread-preview'

function backToTasks() {
  dismissComposerKeyboard()
  if (router.canGoBack()) router.back()
  else router.replace('/')
}

type ThreadRouteParams = {
  runtimeId: string
  taskId: string
  runtimeIdentity?: string
  parentRuntimeIdentity?: string
  parentRuntimeId?: string
  parentTaskId?: string
  parentTitle?: string
  nativeAgentKey?: string
  questionId?: string
  messageId?: string
  draft?: string
  initialProject?: string
  initialDraft?: string
}

export function TaskRouteScreen() {
  const uiText = useInterfaceText()

  const { styles } = useTheme()
  const params = useLocalSearchParams<ThreadRouteParams>()
  // Keep creation mounted when committing clears the draft flag in the URL.
  const [startup] = useState(() => params.draft === 'true')
  const { owner, activeId, refreshRuntime, recovering } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      owner: resolveThreadRuntime(params, runtime.profiles, runtime.overviews),
      activeId: runtime.activeId,
      refreshRuntime: runtime.refreshRuntime,
      recovering: runtime.recovering,
    }),
  )
  const { focused } = useNavigation()
  // Remember the selected computer in the background. The route can use its cached
  // workspace and owner-bound requests before secure storage finishes.
  const switching = useRouteComputer(owner?.id ?? '')
  const revealed = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!focused || !owner || startup || !params.messageId) return
    const key = JSON.stringify([owner.id, params.taskId, params.messageId])
    if (revealed.current === key) return
    revealed.current = key
    requestMessageReveal(owner.connection, params.taskId, params.messageId)
  }, [focused, owner?.id, owner?.connection, startup, params.taskId, params.messageId])
  useEffect(() => {
    if (!owner || !focused || startup) return
    const stop = watchRuntimeTask(owner.connection, params.taskId)
    // An inactive computer has no selected live stream yet. Load this thread now,
    // including its history, while the selected-computer save is still in progress.
    if (!recovering && owner.id !== activeId && !runtimeSyncOnline(owner.connection))
      // The provider publishes request failures on the owning computer's overview.
      void refreshRuntime(owner).catch(() => undefined)
    return stop
  }, [owner?.connection, focused, startup, params.taskId, activeId, refreshRuntime, recovering])
  const content = <TaskRouteContent startup={startup} />
  return (
    <>
      {!!switching.error && (
        <View style={styles.content}>
          <Text accessibilityRole="alert" style={styles.error}>
            <InterfaceText values={{ value0: switching.error }}>
              {'Could not save the selected computer. {value0}'}
            </InterfaceText>
          </Text>
          <Action
            label={uiText('Retry saving computer')}
            disabled={!focused}
            onPress={switching.retry}
          />
        </View>
      )}
      {owner && !startup ? <RuntimeScope runtimeId={owner.id}>{content}</RuntimeScope> : content}
    </>
  )
}

function TaskRouteContent({ startup }: { startup: boolean }) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const params = useLocalSearchParams<ThreadRouteParams>()
  const {
    ready,
    owner,
    task,
    hasSnapshot,
    snapshotRuntimeId,
    refresh,
    connected,
    reachability,
    parentRuntimeId,
    parentRuntimeIdentity,
    parentTaskId,
    parentTitle,
    parentOwnerId,
    profilesForFallback,
  } = useSelectedRuntime(runtimeProvider, (runtime) => {
    const resolvedOwner = resolveThreadRuntime(params, runtime.profiles, runtime.overviews)
    const snap = runtime.snapshot
    const resolvedTask =
      resolvedOwner &&
      runtime.activeId === params.runtimeId &&
      resolvedOwner.id === params.runtimeId
        ? snap?.workspace.tasks.find((item) => item.id === params.taskId)
        : undefined
    const hasExplicitParent = !!(params.parentRuntimeId && params.parentTaskId)
    const savedParent =
      !hasExplicitParent && resolvedTask
        ? taskParentReference(
            resolvedTask,
            params.runtimeId,
            snap?.workspace.tasks ?? [],
            snap?.runtimeId,
            runtime.overviews.map((source) => ({
              runtimeId: source.profile.id,
              runtimeIdentity: source.snapshot?.runtimeId,
              tasks: source.snapshot?.workspace.tasks ?? [],
            })),
          )
        : undefined
    const resolvedParentRuntime = savedParent?.runtimeIdentity
      ? (runtime.profiles.find(
          (profile) => profile.connection.runtimeId === savedParent.runtimeIdentity,
        )?.id ??
        runtime.overviews.find(
          (source) => source.snapshot?.runtimeId === savedParent.runtimeIdentity,
        )?.profile.id ??
        (snap?.runtimeId === savedParent.runtimeIdentity
          ? params.runtimeId
          : savedParent.runtimeId))
      : savedParent?.runtimeId
    const pRuntimeId = hasExplicitParent
      ? params.parentRuntimeId
      : savedParent && resolvedParentRuntime
        ? resolvedParentRuntime
        : undefined
    const pRuntimeIdentity = hasExplicitParent
      ? params.parentRuntimeIdentity
      : savedParent?.runtimeIdentity
    const pTaskId = hasExplicitParent ? params.parentTaskId : savedParent?.threadId
    const pTitle = hasExplicitParent ? params.parentTitle : savedParent?.title
    const resolvedParentOwner =
      !resolvedOwner && pRuntimeId && pTaskId
        ? resolveThreadRuntime(
            { runtimeId: pRuntimeId, runtimeIdentity: pRuntimeIdentity },
            runtime.profiles,
            runtime.overviews,
          )
        : undefined
    return {
      ready: runtime.ready,
      owner: resolvedOwner,
      task: resolvedTask,
      hasSnapshot: !!snap,
      snapshotRuntimeId: snap?.runtimeId,
      refresh: runtime.refresh,
      connected: runtime.connected,
      reachability: runtimeReachability(runtime),
      parentRuntimeId: pRuntimeId,
      parentRuntimeIdentity: pRuntimeIdentity,
      parentTaskId: pTaskId,
      parentTitle: pTitle,
      parentOwnerId: resolvedParentOwner?.id,
      profilesForFallback: !resolvedOwner && !params.runtimeIdentity ? runtime.profiles : undefined,
    }
  })
  const { focused } = useNavigation()
  const { busy, error, act } = useAction()
  const [pairing, setPairing] = useState(false)
  // A saved workspace can predate the thread. Only a live one shows that it is gone.
  const removed = connected && hasSnapshot
  useEffect(() => {
    if (ready && focused && owner && owner.id !== params.runtimeId)
      router.setParams({ runtimeId: owner.id })
  }, [ready, focused, owner?.id, params.runtimeId])
  if (startup)
    return (
      <StartupThread
        taskId={params.taskId}
        runtimeId={params.runtimeId}
        initialProject={params.initialProject}
        initialDraft={params.initialDraft}
        onBrowse={backToTasks}
        onNewThread={() => router.push('/new', { withAnchor: true })}
        onDraft={(runtimeId, taskId) => router.setParams({ runtimeId, taskId, draft: 'true' })}
        onCommit={(runtimeId, taskId) =>
          router.setParams({
            runtimeId,
            taskId,
            draft: undefined,
            initialProject: undefined,
            initialDraft: undefined,
          })
        }
      />
    )
  const parent =
    parentRuntimeId && parentTaskId
      ? {
          runtimeId: parentRuntimeId,
          runtimeIdentity: parentRuntimeIdentity,
          taskId: parentTaskId,
          title: parentTitle ?? uiText('Parent thread'),
        }
      : undefined
  const parentButton = parent ? (
    <Action
      label={uiText('Back to parent · {value0}', { value0: parent.title })}
      secondary
      onPress={() =>
        router.replace(
          taskHref(parent.runtimeId, parent.taskId, undefined, undefined, parent.runtimeIdentity),
        )
      }
    />
  ) : null
  const previewTarget =
    !owner && parent && parentOwnerId && params.runtimeIdentity
      ? {
          parentTaskId: parent.taskId,
          runtimeIdentity: params.runtimeIdentity,
          threadId: params.taskId,
        }
      : undefined
  // Forks have no parent; their source opens as a separate thread on the same computer.
  const forkSource = task?.forkedFrom
  const onOpenForkSource =
    forkSource && !parent
      ? () => {
          if (owner && forkSource.messageId)
            requestMessageReveal(owner.connection, forkSource.taskId, forkSource.messageId)
          router.push(
            taskHref(
              params.runtimeId,
              forkSource.taskId,
              undefined,
              undefined,
              snapshotRuntimeId ?? params.runtimeIdentity,
            ),
          )
        }
      : undefined
  if (task?.replica)
    return (
      <ReplicatedThread key={`${params.runtimeId}:${task.id}`} task={task} onBack={backToTasks} />
    )
  if (task)
    return (
      <TaskDetail
        key={`${params.runtimeId}:${task.id}:${params.questionId ?? ''}:${params.nativeAgentKey ?? ''}`}
        task={task}
        nativeAgentKey={params.nativeAgentKey}
        questionId={params.questionId}
        onBack={
          parent
            ? () =>
                router.replace(
                  taskHref(
                    parent.runtimeId,
                    parent.taskId,
                    undefined,
                    undefined,
                    parent.runtimeIdentity,
                  ),
                )
            : backToTasks
        }
        parentNavigation={parentButton}
        onOpenForkSource={onOpenForkSource}
      />
    )
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={uiText('Task')}
        subtitle={owner?.name}
        scrollUnder={!parentButton}
        leading={<HeaderBackButton onPress={backToTasks} />}
      />
      {parentButton}
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
        {!ready ? (
          <ActivityIndicator color={colors.accent} />
        ) : !owner ? (
          <>
            {previewTarget && parentOwnerId && (
              <RuntimeScope runtimeId={parentOwnerId}>
                <LinkedThreadPreview key={JSON.stringify(previewTarget)} target={previewTarget} />
              </RuntimeScope>
            )}
            <Text style={styles.title}>
              {uiText(
                previewTarget
                  ? 'Pair computer to interact with this thread'
                  : 'Pair computer to open this thread',
              )}
            </Text>
            <Text style={styles.muted}>
              <InterfaceText>
                {
                  'Pair the computer running this thread. Your selected thread and parent will be preserved; another computer will not open it automatically.'
                }
              </InterfaceText>
            </Text>
            {!pairing ? (
              <Action label={uiText('Pair thread computer')} onPress={() => setPairing(true)} />
            ) : (
              <PairComputer />
            )}
            {!params.runtimeIdentity && (
              <>
                <Text style={styles.muted}>
                  <InterfaceText>
                    {
                      'This older link has no computer identity. Choose its owning computer after pairing.'
                    }
                  </InterfaceText>
                </Text>
                {(profilesForFallback ?? []).map((profile) => (
                  <Action
                    key={profile.id}
                    label={uiText('Open on {value0}', { value0: profile.name })}
                    onPress={() => router.setParams({ runtimeId: profile.id })}
                  />
                ))}
              </>
            )}
          </>
        ) : (
          <>
            <Text style={styles.title}>
              {removed
                ? uiText('Task unavailable')
                : reachability === 'offline'
                  ? uiText('Computer offline')
                  : uiText('Loading task…')}
            </Text>
            <Text style={styles.muted}>
              {removed
                ? uiText('It may have been removed. Return to Threads or refresh this computer.')
                : uiText(
                    'Waiting for this computer’s workspace. Cached tasks remain available offline.',
                  )}
            </Text>
            <Action
              label={connected ? uiText('Refresh task') : uiText('Reconnect')}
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
      </ScrollView>
    </View>
  )
}

export function NewTaskScreen() {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const { project, draft } = useLocalSearchParams<{ project?: string; draft?: string }>()

  const [id] = useState(randomUUID)
  const { ready, ownerProfileId, connecting } = useSelectedRuntime(runtimeProvider, (runtime) => {
    const matchingProject = project
      ? runtime.overviews.find((entry) =>
          entry.snapshot?.workspace.repositories.some(
            (repo) =>
              repo.id === project ||
              repo.name.toLowerCase() === project.toLowerCase() ||
              repo.path === project,
          ),
        )
      : undefined
    const found =
      matchingProject ??
      runtime.overviews.find((entry) => entry.snapshot && entry.profile.id === runtime.activeId) ??
      runtime.overviews.find((entry) => entry.connected && entry.snapshot) ??
      runtime.overviews.find((entry) => entry.snapshot)
    return {
      ready: runtime.ready,
      ownerProfileId: found?.profile.id,
      connecting: runtime.overviews.some(isAwaitingWorkspace),
    }
  })
  const { navigate } = useNavigation()
  if (!ready)
    return (
      <>
        <ScreenHeader title={uiText('New thread')} />
        <ActivityIndicator style={{ flex: 1 }} color={colors.accent} />
      </>
    )
  if (!ownerProfileId)
    return (
      <View style={styles.content}>
        <ScreenHeader title={uiText('New thread')} />
        <Text style={styles.title}>
          {connecting ? uiText('Connecting to your computers.') : uiText('Connect a computer')}
        </Text>
        <Text style={styles.muted}>
          <InterfaceText>
            {
              'Connect once to load a computer’s projects and settings. You can then draft and save messages offline.'
            }
          </InterfaceText>
        </Text>
        <Action label={uiText('Open computer settings')} onPress={() => navigate('settings')} />
        <Action label={uiText('Back')} secondary onPress={backToTasks} />
      </View>
    )
  const href = taskHref(ownerProfileId, id)
  return (
    <Redirect
      href={{
        ...href,
        params: {
          ...href.params,
          draft: 'true',
          ...(typeof project === 'string' && project ? { initialProject: project } : {}),
          ...(typeof draft === 'string' && draft ? { initialDraft: draft } : {}),
        },
      }}
    />
  )
}
