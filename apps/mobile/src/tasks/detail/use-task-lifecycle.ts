import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { taskSnoozeMenuChoices } from '@dovo/protocol'
import { readMobilePreferences } from '../../runtime/preferences/app-preferences'
import { mobileWorkflow } from '../../runtime/state/native-effect'
import { workspacePatchResultSchema } from '@dovo/protocol'
import { Alert, Platform } from 'react-native'
import { Schema, Effect } from 'effect'
import {
  directorAttachedRefs,
  directorClaimResultSchema,
  directorResultSchema,
  directorsSupported,
  isDirector,
  latestCompletedTaskTurn,
  hasUnviewedTaskCompletion,
  responses,
  type Task,
} from '@dovo/protocol'
import { useMemo } from 'react'
import {
  sameRuntimeFields,
  useRuntimeSelector,
  type Runtime,
} from '../../runtime/connection/provider'
import { useAction } from '../../ui/controls/use-action'
export function chooseSnoozeDuration(title: string, apply: (until: string) => void) {
  const preferences = readMobilePreferences()
  const options = taskSnoozeMenuChoices(
    preferences.taskSnoozeMinutes,
    preferences.taskSnoozeSchedule,
  )
  const show = (offset: number) => {
    const page = Platform.OS === 'android' ? options.slice(offset, offset + 2) : options
    const more = offset + page.length < options.length
    Alert.alert(
      title,
      'The thread returns to Active at the chosen time. Calendar shortcuts use this device’s local time.',
      [
        ...page.map(({ until, label }) => ({ text: label, onPress: () => apply(until()) })),
        ...(more
          ? [{ text: 'More options…', onPress: () => show(offset + page.length) }]
          : [{ text: 'Cancel', style: 'cancel' as const }]),
      ],
      { cancelable: true },
    )
  }
  // Android Alert supports at most three buttons, including navigation/cancel.
  show(0)
}
type LifecycleChanges = Partial<{
  [Key in 'pinned' | 'archived' | 'snoozedUntil']: {
    before: Task[Key] | null
    after: Task[Key] | null
  }
}>
// Select owner facts instead of its overview, so a streaming snapshot leaves each row alone.
const lifecycleRuntime =
  (runtimeId: string | undefined) =>
  ({
    previewTaskEffect,
    connected,
    activeId,
    overviews,
    readRuntimeEffect,
    refreshRuntimeEffect,
    callEffect,
  }: Runtime) => {
    const owner = overviews.find((entry) => entry.profile.id === (runtimeId ?? activeId))
    return {
      previewTaskEffect,
      connected,
      activeId,
      ownerProfile: owner?.profile,
      ownerConnected: !!owner?.connected,
      captainsSupported: directorsSupported(owner?.snapshot),
      directorsSupported: directorsSupported(owner?.snapshot),
      readRuntimeEffect,
      refreshRuntimeEffect,
      callEffect,
    }
  }
export function useTaskLifecycle(task: Task, runtimeId?: string, onDeleted?: () => void) {
  const uiText = useInterfaceText()
  const select = useMemo(() => lifecycleRuntime(runtimeId), [runtimeId])
  const {
    previewTaskEffect,
    connected,
    activeId,
    ownerProfile,
    ownerConnected,
    captainsSupported,
    directorsSupported: hasDirectorsSupport,
    readRuntimeEffect,
    refreshRuntimeEffect,
    callEffect,
  } = useRuntimeSelector(select, sameRuntimeFields)
  const { act, busy, error } = useAction()
  const onCurrentRuntime = runtimeId === undefined || runtimeId === activeId
  const owner = ownerProfile ? { profile: ownerProfile, connected: ownerConnected } : undefined
  const enabled = !task.replica && (onCurrentRuntime ? connected && !!owner : !!owner?.connected)
  const ownerCall = <T extends Schema.Codec<unknown, unknown>>(
    path: string,
    input: unknown,
    schema: T,
    method?: string,
  ) => {
    if (!owner) return Effect.fail(new Error('This computer is no longer saved.'))
    return onCurrentRuntime
      ? callEffect(path, input, schema, method)
      : readRuntimeEffect(owner.profile, path, input, schema, method).pipe(
          Effect.tap(() =>
            refreshRuntimeEffect(owner.profile).pipe(Effect.catch(() => Effect.void)),
          ),
        )
  }
  const completed = latestCompletedTaskTurn(task)
  const unread = hasUnviewedTaskCompletion(task)
  const readStateEnabled =
    !task.replica && !!owner?.connected && !!completed && !task.archived && !task.example
  const patch = (changes: LifecycleChanges) => {
    if (!enabled) throw new Error('Reconnect to this task’s device before changing it.')
    if (!owner) throw new Error('This computer is no longer saved.')
    return previewTaskEffect(
      owner.profile,
      task.id,
      {
        ...(changes.pinned ? { pinned: changes.pinned.after ?? false } : {}),
        ...(changes.archived ? { archived: changes.archived.after ?? false } : {}),
        ...(changes.snoozedUntil ? { snoozedUntil: changes.snoozedUntil.after ?? undefined } : {}),
      },
      ownerCall(
        '/api/workspace',
        {
          collection: 'tasks',
          id: task.id,
          changes,
        },
        workspacePatchResultSchema,
        'PATCH',
      ),
    ).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          // Settling or snoozing can unmount the row that owns useAction's inline error.
          if (changes.archived?.after || changes.snoozedUntil?.after)
            Alert.alert(uiText('Could not update thread'), error.message)
        }),
      ),
    )
  }
  return {
    busy,
    error,
    enabled,
    captainsSupported,
    directorsSupported: hasDirectorsSupport,
    onCurrentRuntime,
    readStateEnabled,
    unread,
    toggleCaptain: () => {
      const nextEnabled = !isDirector(task)
      // Turning Director mode off releases managed threads, so Undo re-claims them.
      const managed = nextEnabled
        ? []
        : directorAttachedRefs(task).filter((ref) => ref.mode === 'managed')
      return act(() =>
        ownerCall(
          '/api/tasks/captain',
          {
            taskId: task.id,
            enabled: nextEnabled,
            expectedRevision: task.captain?.revision,
          },
          directorResultSchema,
        ).pipe(
          Effect.tap((updated) =>
            Effect.sync(() => {
              Alert.alert(
                nextEnabled
                  ? uiText('Thread is now a Director')
                  : uiText('Director mode turned off'),
                nextEnabled
                  ? uiText('Rules and watched threads are ready in the Crew tab.')
                  : uiText('Rules and watched threads stay saved if you turn it back on.'),
                [
                  {
                    text: uiText('Undo'),
                    onPress: () =>
                      act(() =>
                        ownerCall(
                          '/api/tasks/captain',
                          {
                            taskId: task.id,
                            enabled: !nextEnabled,
                            expectedRevision: updated.revision,
                          },
                          directorResultSchema,
                        ).pipe(
                          Effect.flatMap((restored) => {
                            if (!managed.length) return Effect.succeed(restored)
                            return ownerCall(
                              '/api/tasks/director/claim',
                              {
                                taskId: task.id,
                                targets: managed.map(({ runtimeId, threadId }) => ({
                                  runtimeId,
                                  threadId,
                                })),
                                forceTransfer: false,
                                expectedRevision: restored.revision,
                              },
                              directorClaimResultSchema,
                            ).pipe(
                              Effect.flatMap((claimed) => {
                                const failed = claimed.results.find((item) => !item.ok)
                                return failed && !failed.ok
                                  ? Effect.fail(new Error(failed.reason))
                                  : Effect.succeed(claimed)
                              }),
                            )
                          }),
                        ),
                      ),
                  },
                  { text: uiText('OK') },
                ],
              )
            }),
          ),
        ),
      )
    },
    toggleRead: () =>
      act(() =>
        mobileWorkflow(function* () {
          if (!readStateEnabled || !owner || !completed)
            return yield* Effect.fail(
              new Error('Reconnect to this task’s device before changing its read status.'),
            )
          yield* readRuntimeEffect(
            owner.profile,
            '/api/tasks/viewed',
            {
              id: task.id,
              turnId: completed.id,
              viewed: unread,
              expectedRevision: task.viewedRevision ?? 0,
            },
            responses.ok,
          )
          yield* refreshRuntimeEffect(owner.profile)
        }),
      ),
    toggleArchived: () => {
      const run = () =>
        act(() =>
          ownerCall(
            '/api/tasks/lifecycle',
            {
              id: task.id,
              action: task.archivedAt ? 'restore' : 'archive',
            },
            responses.ok,
          ),
        )
      // Settings → General → Confirm before archiving a task.
      if (task.archivedAt || !readMobilePreferences().confirmArchive) return run()
      Alert.alert(
        `Archive “${task.title}”?`,
        'You can restore it from Settings → Archived threads.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Archive', onPress: run },
        ],
      )
    },
    deleteThread: () =>
      Alert.alert(
        'Delete thread?',
        `“${task.title}” and its conversation will be permanently deleted. Dovo-created worktrees follow the computer’s cleanup setting. Branches and uncommitted changes are kept.`,
        [
          {
            text: 'Cancel',
            style: 'cancel',
          },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () =>
              act(() =>
                mobileWorkflow(function* () {
                  yield* ownerCall(
                    '/api/tasks/lifecycle',
                    {
                      id: task.id,
                      action: 'delete',
                    },
                    responses.ok,
                  )
                  onDeleted?.()
                }),
              ),
          },
        ],
      ),
    togglePinned: () =>
      act(() =>
        patch({
          pinned: {
            before: task.pinned ?? null,
            after: !task.pinned,
          },
        }),
      ),
    toggleSettled: () =>
      act(() => {
        if (task.status === 'running') throw new Error('Stop the task before settling it.')
        return patch({
          archived: {
            before: task.archived ?? null,
            after: !task.archived,
          },
          snoozedUntil: {
            before: task.snoozedUntil ?? null,
            after: null,
          },
        })
      }),
    snooze: (until: string | null) =>
      act(() =>
        patch({
          snoozedUntil: {
            before: task.snoozedUntil ?? null,
            after: until,
          },
        }),
      ),
  }
}
export type TaskLifecycle = ReturnType<typeof useTaskLifecycle>
