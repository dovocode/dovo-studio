import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useQuestionRecovery } from '../composer/question-recovery'
import { useContext, useMemo, useState } from 'react'
import { InlineThreadInputContext } from './inline-thread-input'
import { Effect, Schema } from 'effect'
import { mutableStruct, questionRecoveryDraft } from '@dovo/protocol'
import { appendRuntimeDraft } from '../draft/runtime-drafts'
import { QuestionAttachments } from '../composer/question-attachments'
import {
  questionAllowsAttachments,
  attachmentPreparedSchema,
  type PendingQuestion,
  type QuestionAttachments as AnswerFiles,
} from '@dovo/protocol'
import { taskInputOwner, taskRemoteHumanInputs } from '@dovo/protocol'
import { isComposerActivityInputVisible } from '../directors/director-api'
import { remoteNotificationInputId } from '../../notifications/target'
import { runtimeComputerName } from '@dovo/protocol'
import { mobileWorkflow } from '../../runtime/state/native-effect'
import { runClientEffect } from '@dovo/client-runtime'
import { router } from 'expo-router'
import { taskHref } from '../../shell/task-route'
import { Action } from '../../ui/controls/action'
import { View } from 'react-native'
import { responses } from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import { useRuntimeLiveRef, useSelectedRuntime } from '../../runtime/connection/selector'
import { MobileVerifiedElicitationBadge } from '../round3-4-mobile-ui'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import { QuestionForm } from '../composer/question-form'
import { useConversationSelector } from '../conversation/state/provider'
export function TaskQuestions({
  taskId,
  questionId: routeQuestionId,
  embedded = false,
}: {
  taskId: string
  questionId?: string
  embedded?: boolean
}) {
  const uiText = useInterfaceText()

  const { styles, colors } = useTheme()

  const inline = useContext(InlineThreadInputContext)
  const questionId = inline ? inline.questionId : routeQuestionId
  const {
    connected,
    profile,
    pending,
    pendingIdsKey,
    isSecureInputQuestion,
    isRemoteInputQuestion,
    headerLabel,
    childTitle,
    verifiedElicitationRequesterSupported,
    requesterSuppliedName,
  } = useSelectedRuntime(runtimeProvider, (runtime) => {
    const snap = runtime.snapshot
    const tasks = snap?.workspace.tasks ?? []
    const foundTask = tasks.find((item) => item.id === taskId)
    const visibleQuestions = snap?.questions.length
      ? snap.questions.filter((q) => isComposerActivityInputVisible(snap, foundTask, q, taskId))
      : []
    const foundPending = questionId
      ? visibleQuestions.find((q) => q.id === questionId)
      : (visibleQuestions.find((q) => q.prompt.blocking !== false) ?? visibleQuestions[0])
    const project = foundPending
      ? snap?.workspace.repositories.find((repo) => repo.id === foundTask?.repositoryId)?.name
      : undefined
    return {
      connected: runtime.connected,
      profile: runtime.profile,
      pending: foundPending,
      pendingIdsKey: visibleQuestions.length ? visibleQuestions.map((q) => q.id).join('\0') : '',
      isSecureInputQuestion:
        !!questionId && !!snap?.secureInputs?.some((input) => input.id === questionId),
      isRemoteInputQuestion:
        !!questionId &&
        !foundPending &&
        !!foundTask &&
        taskRemoteHumanInputs(foundTask).some(
          (input) => remoteNotificationInputId(input) === questionId,
        ),
      headerLabel: foundPending
        ? [
            foundTask?.title,
            runtimeComputerName({ profile: runtime.profile, snapshot: snap }),
            project,
          ]
            .filter(Boolean)
            .join(' · ')
        : '',
      childTitle:
        foundPending && foundPending.taskId !== taskId
          ? (tasks.find((child) => child.id === foundPending.taskId)?.title ?? foundPending.taskId)
          : '',
      verifiedElicitationRequesterSupported:
        !!foundPending && !!snap?.verifiedElicitationRequesterSupported,
      requesterSuppliedName: foundPending
        ? (tasks.find((item) => item.id === foundPending.taskId)?.title ?? 'Agent')
        : '',
    }
  })
  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const visible = useConversationSelector((conversation) => conversation.visible)
  const pendingIds = useMemo(
    () => (pendingIdsKey ? pendingIdsKey.split('\0') : []),
    [pendingIdsKey],
  )
  const shownId = pending?.id
  const extraQuestions = useMemo(() => {
    if (pendingIds.length <= 1) return []
    const all = runtimeRef.current.snapshot?.questions ?? []
    return pendingIds
      .filter((id) => id !== shownId)
      .map((id) => all.find((q) => q.id === id))
      .filter((q): q is PendingQuestion => q !== undefined)
  }, [pendingIds, shownId, runtimeRef])
  const recovery = <RecoveredAnswers taskId={taskId} pendingIds={pendingIds} />
  if (isSecureInputQuestion) return recovery
  // A delegated child's request belongs to another computer; its review card opens the owner.
  if (isRemoteInputQuestion) return recovery
  if (questionId && !pending)
    return (
      <View style={{ padding: 16, gap: 8 }}>
        {recovery}
        <Text accessibilityRole="alert" style={styles.muted}>
          {connected
            ? uiText('This question has already been answered or is no longer pending.')
            : uiText('Reconnect to check this question.')}
        </Text>
        <Action
          label={uiText('Show pending questions')}
          secondary
          onPress={inline?.clearQuestion ?? (() => router.setParams({ questionId: undefined }))}
        />
      </View>
    )
  if (!pending) return recovery
  return (
    <View
      style={
        embedded
          ? {
              flexShrink: 1,
              minHeight: 0,
              gap: 6,
            }
          : {
              paddingHorizontal: 16,
              paddingBottom: 8,
              gap: 8,
            }
      }
    >
      {!embedded && <Text style={styles.muted}>{headerLabel}</Text>}
      {recovery}
      {verifiedElicitationRequesterSupported && (
        <View style={embedded ? { paddingHorizontal: 12, paddingTop: 8 } : undefined}>
          <MobileVerifiedElicitationBadge
            supported
            fallbackInput={{
              isBuiltin: true,
              requesterSuppliedName,
            }}
            colors={{
              text: colors.text,
              muted: colors.muted,
              border: colors.border,
              surface: colors.surface,
            }}
          />
        </View>
      )}
      {[pending, ...extraQuestions].map((question) => (
        <View
          key={JSON.stringify([
            profile?.id,
            profile?.connection.address,
            profile?.connection.token,
            question.taskId,
            question.id,
          ])}
          style={{ gap: 4, flexShrink: 1, minHeight: 0 }}
        >
          {question.taskId !== taskId && (
            <Text
              style={[styles.muted, embedded ? { paddingHorizontal: 12, paddingTop: 6 } : null]}
            >
              <InterfaceText
                values={{
                  value0:
                    question === pending
                      ? childTitle
                      : (runtimeRef.current.snapshot?.workspace.tasks.find(
                          (child) => child.id === question.taskId,
                        )?.title ?? question.taskId),
                }}
              >
                {'For child thread · {value0}'}
              </InterfaceText>
            </Text>
          )}
          <QuestionCard pending={question} notificationAccessible={visible} embedded={embedded} />
        </View>
      ))}
    </View>
  )
}

function QuestionCard({
  pending,
  notificationAccessible,
  embedded = false,
}: {
  pending: PendingQuestion
  notificationAccessible: boolean
  embedded?: boolean
}) {
  const {
    connected,
    profile,
    notificationTaskId,
    notificationRuntimeIdentity,
    attachmentPreparationSupported,
    callEffect,
    readEffect,
    finishAttachmentEffect,
    reviewAttachments,
  } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    connected: runtime.connected,
    profile: runtime.profile,
    notificationTaskId: runtime.snapshot
      ? taskInputOwner(runtime.snapshot.workspace.tasks, pending.taskId)
      : undefined,
    notificationRuntimeIdentity: runtime.snapshot?.runtimeId,
    attachmentPreparationSupported: runtime.snapshot?.attachmentPreparationSupported === true,
    callEffect: runtime.callEffect,
    readEffect: runtime.readEffect,
    finishAttachmentEffect: runtime.finishAttachmentEffect,
    reviewAttachments: runtime.reviewAttachments,
  }))
  const { scope, store } = useQuestionRecovery()
  const saved = store
    .entries(scope)
    .find((entry) => entry.request.id === pending.id && entry.request.taskId === pending.taskId)
  const files = saved?.files ?? {}
  const setFiles = (update: (files: AnswerFiles) => AnswerFiles) =>
    store.update(
      scope,
      pending,
      undefined,
      update(
        store
          .entries(scope)
          .find(
            (entry) => entry.request.id === pending.id && entry.request.taskId === pending.taskId,
          )?.files ?? {},
      ),
    )
  const [uploading, setUploading] = useState<Record<string, boolean>>({})
  const ids = Object.fromEntries(
    Object.entries(files).map(([id, files]) => [id, files.map((file) => file.id)]),
  )
  const count = Object.values(files).flat().length
  return (
    <QuestionForm
      request={pending}
      embedded={embedded}
      savedDrafts={saved?.drafts}
      onDraftsChange={(drafts) => store.update(scope, pending, drafts)}
      onAnswered={() => {
        if (
          store
            .entries(scope)
            .find(
              (entry) => entry.request.id === pending.id && entry.request.taskId === pending.taskId,
            ) === saved
        )
          store.remove(scope, pending.taskId, pending.id, saved ?? null)
      }}
      connected={connected}
      runtimeId={profile?.id}
      notificationAccessible={notificationAccessible}
      notificationTaskId={notificationTaskId}
      notificationRuntimeIdentity={notificationRuntimeIdentity}
      attachmentIdsByQuestion={ids}
      attachmentsBusy={Object.values(uploading).some(Boolean)}
      renderAttachments={(q, disabled) =>
        pending.attachments && questionAllowsAttachments(q) ? (
          <QuestionAttachments
            taskId={pending.taskId}
            questionId={`${pending.id}:${q.id}`}
            files={Object.hasOwn(files, q.id) ? files[q.id] : []}
            count={count}
            disabled={disabled}
            onAdd={(file) => {
              setFiles((current) => ({
                ...current,
                [q.id]: [...(Object.hasOwn(current, q.id) ? current[q.id] : []), file],
              }))
              return true
            }}
            onRemove={(id) =>
              setFiles((current) => ({
                ...current,
                [q.id]: (Object.hasOwn(current, q.id) ? current[q.id] : []).filter(
                  (file) => file.id !== id,
                ),
              }))
            }
            onBusy={(busy) =>
              setUploading((current) =>
                current[q.id] === busy ? current : { ...current, [q.id]: busy },
              )
            }
          />
        ) : null
      }
      onAnswer={(answers, outcomes, references) =>
        runClientEffect(
          mobileWorkflow(function* () {
            if (answers && !outcomes && count && attachmentPreparationSupported) {
              const result = yield* readEffect(
                '/api/attachments/prepare',
                { taskId: pending.taskId, ids: Object.values(ids).flat() },
                attachmentPreparedSchema,
              )
              if (result.missing.length)
                throw new Error(
                  'This attachment is unavailable. Recover it in connection status or choose the file again. Your answers are unchanged.',
                )
              const latest = store
                .entries(scope)
                .find(
                  (entry) =>
                    entry.request.id === pending.id && entry.request.taskId === pending.taskId,
                )
              if (latest !== saved)
                throw new Error(
                  'The answer changed while preparing attachments. Review it and try again.',
                )
            }
            yield* callEffect(
              '/api/tasks/answer',
              {
                id: pending.id,
                answers,
                outcomes,
                secretReferencesByQuestion: references,
                ...(answers && !outcomes ? { attachmentIdsByQuestion: ids } : {}),
              },
              responses.ok,
              undefined,
              { defer: false },
            )
            if (answers && !outcomes && profile)
              for (const file of Object.values(files).flat()) {
                yield* finishAttachmentEffect(profile, file.id).pipe(
                  Effect.catch(() => Effect.sync(() => reviewAttachments(profile))),
                )
              }
          }),
        )
      }
    />
  )
}

function RecoveredAnswers({ taskId, pendingIds }: { taskId: string; pendingIds: string[] }) {
  const uiText = useInterfaceText()

  const { scope, store } = useQuestionRecovery()
  const { styles } = useTheme()
  const saved = store
    .entries(scope)
    .filter(
      (entry) =>
        !pendingIds.includes(entry.request.id) &&
        (Object.values(entry.drafts).some((draft) => draft.text || draft.selected.length) ||
          Object.values(entry.files).some((files) => files.length)),
    )
  const hasSaved = saved.length > 0
  const { profile, connected, callEffect, legacyDraftRuntimeId, parentTitle, childEntriesKey } =
    useSelectedRuntime(runtimeProvider, (runtime) => {
      const snap = runtime.snapshot
      const tasks = snap?.workspace.tasks ?? []
      const ownerTask = hasSaved ? tasks.find((task) => task.id === taskId) : undefined
      return {
        profile: runtime.profile,
        connected: runtime.connected,
        callEffect: runtime.callEffect,
        legacyDraftRuntimeId: runtime.legacyDraftRuntimeId,
        parentTitle: ownerTask?.title,
        childEntriesKey:
          hasSaved && snap
            ? saved
                .filter(
                  (entry) =>
                    entry.request.taskId !== taskId &&
                    isComposerActivityInputVisible(snap, ownerTask, entry.request, taskId),
                )
                .map((entry) => entry.request.id)
                .join('\0')
            : '',
      }
    })
  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const entries = saved.filter((entry) => entry.request.taskId === taskId)
  // An answer typed on the parent's card for a child's question belongs to the child. The parent
  // links to it, and reuse stays in the child so its draft and files go to the original thread.
  const childIds = useMemo(
    () => (childEntriesKey ? new Set(childEntriesKey.split('\0')) : undefined),
    [childEntriesKey],
  )
  const childEntries = childIds ? saved.filter((entry) => childIds.has(entry.request.id)) : []
  const snapshot = runtimeRef.current.snapshot
  return (
    <View style={{ gap: 8 }}>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {!!store.error(scope) && (
        <View style={{ gap: 8 }}>
          <Text accessibilityRole="alert" style={styles.error}>
            {store.error(scope)}
          </Text>
          <Action
            label={uiText('Retry saved answers')}
            secondary
            onPress={() => void store.retry(scope)}
          />
        </View>
      )}
      {childEntries.map((entry) => (
        <View
          key={JSON.stringify([entry.request.taskId, entry.request.id])}
          style={[styles.card, { padding: 12, gap: 8 }]}
        >
          <Text style={styles.text}>
            <InterfaceText
              values={{
                value0: entry.request.prompt.title,
                value1:
                  snapshot?.workspace.tasks.find((task) => task.id === entry.request.taskId)
                    ?.title ?? entry.request.taskId,
              }}
            >
              {'Saved answers · {value0} · For child thread: {value1}'}
            </InterfaceText>
          </Text>
          <Text style={styles.muted}>
            <InterfaceText>
              {
                'This request is no longer pending. Open the child thread to copy or reuse these answers.'
              }
            </InterfaceText>
          </Text>
          <Action
            label={uiText('Open saved answers')}
            secondary
            disabled={!profile}
            onPress={() => {
              if (!profile) return
              router.push(
                taskHref(
                  profile.id,
                  entry.request.taskId,
                  undefined,
                  {
                    runtimeId: profile.id,
                    runtimeIdentity: snapshot?.runtimeId,
                    taskId,
                    title: parentTitle ?? uiText('Thread'),
                  },
                  snapshot?.runtimeId,
                ),
              )
            }}
          />
        </View>
      ))}
      {entries.map((entry) => (
        <View key={entry.request.id} style={[styles.card, { padding: 12, gap: 8 }]}>
          <Text style={styles.text}>
            <InterfaceText values={{ value0: entry.request.prompt.title }}>
              {'Saved answers · {value0}'}
            </InterfaceText>
          </Text>
          <Text style={styles.muted}>
            <InterfaceText>
              {'This request is no longer pending. Select and copy the answers you want to keep.'}
            </InterfaceText>
          </Text>
          {entry.request.prompt.questions
            .filter((q) => !q.secret)
            .map((q) => (
              <View key={q.id}>
                <Text style={styles.muted}>{q.question}</Text>
                <Text selectable style={styles.text}>
                  {[...(entry.drafts[q.id]?.selected ?? []), entry.drafts[q.id]?.text ?? '']
                    .filter(Boolean)
                    .join('\n')}
                </Text>
                {(entry.files[q.id] ?? []).map((file) => (
                  <Text key={file.id} selectable style={styles.muted}>
                    <InterfaceText values={{ value0: file.name, value1: file.id }}>
                      {'Attachment: {value0} ({value1})'}
                    </InterfaceText>
                  </Text>
                ))}
              </View>
            ))}
          <Action
            label={uiText('Use in draft')}
            secondary
            disabled={
              busy ||
              !connected ||
              !profile ||
              (!!questionRecoveryDraft(entry).ids.length && !snapshot?.questionDraftReuseSupported)
            }
            onPress={async () => {
              if (!profile) return
              setBusy(true)
              setError('')
              try {
                const { text, ids } = questionRecoveryDraft(entry)
                if (ids.length) {
                  const { guard } = await runClientEffect(
                    callEffect(
                      '/api/attachments/draft-guard',
                      { taskId },
                      mutableStruct({ guard: Schema.String }),
                      undefined,
                      { defer: false },
                    ),
                  )
                  await runClientEffect(
                    callEffect(
                      '/api/attachments/reuse-draft',
                      { taskId, ids, guard },
                      responses.ok,
                      undefined,
                      { defer: false },
                    ),
                  )
                }
                if (!store.entries(scope).includes(entry))
                  throw new Error('Saved answers changed. Review them and try again.')
                await appendRuntimeDraft(
                  profile.id,
                  taskId,
                  text,
                  snapshot?.workspace.tasks.find((task) => task.id === taskId)?.draft ?? '',
                  `question:${entry.request.id}:${store.revision(entry)}`,
                  legacyDraftRuntimeId,
                )
                store.remove(scope, taskId, entry.request.id, entry)
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : String(cause))
              } finally {
                setBusy(false)
              }
            }}
          />
          {!!questionRecoveryDraft(entry).ids.length && !snapshot?.questionDraftReuseSupported && (
            <Text style={styles.muted}>{uiText('Update this computer to reuse saved files.')}</Text>
          )}
          <Action
            destructive
            label={uiText('Discard saved answers')}
            secondary
            onPress={() => store.remove(scope, taskId, entry.request.id)}
          />
        </View>
      ))}
    </View>
  )
}
