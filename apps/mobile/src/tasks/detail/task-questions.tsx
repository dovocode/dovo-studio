import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useQuestionRecovery } from '../composer/question-recovery'
import { useContext, useState } from 'react'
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
import { taskInputOwner, taskInputVisible, taskRemoteHumanInputs } from '@dovo/protocol'
import { remoteNotificationInputId } from '../../notifications/target'
import { runtimeComputerName } from '@dovo/protocol'
import { mobileWorkflow } from '../../runtime/state/native-effect'
import { runClientEffect } from '@dovo/client-runtime'
import { router } from 'expo-router'
import { taskHref } from '../../shell/task-route'
import { Action } from '../../ui/controls/action'
import { View } from 'react-native'
import { responses } from '@dovo/protocol'
import { useRuntime } from '../../runtime/connection/provider'
import { MobileVerifiedElicitationBadge } from '../round3-4-mobile-ui'
import { MobileOpenFormCard } from '../competitive-mobile-ui'
import { Text } from '../../ui/content/text'
import { useTheme } from '../../ui/theme'
import { QuestionForm } from '../composer/question-form'
import { useConversationSelector } from '../conversation/state/provider'
export function TaskQuestions({
  taskId,
  questionId: routeQuestionId,
}: {
  taskId: string
  questionId?: string
}) {
  const uiText = useInterfaceText()

  const { styles, colors } = useTheme()

  const { snapshot, profile, connected, callEffect } = useRuntime()
  const inline = useContext(InlineThreadInputContext)
  const questionId = inline ? inline.questionId : routeQuestionId
  const visible = useConversationSelector((conversation) => conversation.visible)
  const questions =
    snapshot?.questions.filter((q) => taskInputVisible(snapshot.workspace.tasks, taskId, q)) ?? []
  const pending = questionId
    ? questions.find((q) => q.id === questionId)
    : (questions.find((q) => q.prompt.blocking !== false) ?? questions[0])
  const task = snapshot?.workspace.tasks.find((task) => task.id === taskId)
  const project = snapshot?.workspace.repositories.find(
    (repo) => repo.id === task?.repositoryId,
  )?.name
  const recovery = <RecoveredAnswers taskId={taskId} pendingIds={questions.map((q) => q.id)} />
  if (questionId && snapshot?.secureInputs?.some((input) => input.id === questionId))
    return recovery
  // A delegated child's request belongs to another computer; its review card opens the owner.
  if (
    questionId &&
    !pending &&
    task &&
    taskRemoteHumanInputs(task).some((input) => remoteNotificationInputId(input) === questionId)
  )
    return recovery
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
      style={{
        paddingHorizontal: 16,
        paddingBottom: 8,
      }}
    >
      <Text style={styles.muted}>
        {[task?.title, runtimeComputerName({ profile, snapshot }), project]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      {pending.taskId !== taskId && (
        <Text style={styles.muted}>
          <InterfaceText
            values={{
              value0:
                snapshot?.workspace.tasks.find((child) => child.id === pending.taskId)?.title ??
                pending.taskId,
            }}
          >
            {'For child thread · {value0}'}
          </InterfaceText>
        </Text>
      )}
      {recovery}
      {snapshot?.verifiedElicitationRequesterSupported && (
        <MobileVerifiedElicitationBadge
          supported
          fallbackInput={{
            isBuiltin: true,
            requesterSuppliedName:
              snapshot.workspace.tasks.find((item) => item.id === pending.taskId)?.title ?? 'Agent',
          }}
          colors={{
            text: colors.text,
            muted: colors.muted,
            border: colors.border,
            surface: colors.surface,
          }}
        />
      )}
      <QuestionCard
        key={JSON.stringify([
          profile?.id,
          profile?.connection.address,
          profile?.connection.token,
          pending.taskId,
          pending.id,
        ])}
        pending={pending}
        notificationAccessible={visible}
      />
      {questions.slice(1).map((extra) => (
        <MobileOpenFormCard
          key={extra.id}
          prompt={extra.prompt.title || extra.prompt.questions[0]?.question || uiText('Needs you')}
          context={extra.prompt.questions[0]?.header}
          choices={extra.prompt.questions[0]?.options?.map((opt) => ({
            id: opt.label,
            label: opt.label,
          }))}
          onSubmit={(answerText) => {
            const firstKey = extra.prompt.questions[0]?.id ?? 'answer'
            void runClientEffect(
              mobileWorkflow(function* () {
                yield* callEffect(
                  '/api/tasks/answer',
                  {
                    id: extra.id,
                    answers: { [firstKey]: [answerText] },
                  },
                  responses.ok,
                  undefined,
                  { defer: false },
                )
              }),
            )
          }}
        />
      ))}
    </View>
  )
}

function QuestionCard({
  pending,
  notificationAccessible,
}: {
  pending: PendingQuestion
  notificationAccessible: boolean
}) {
  const {
    connected,
    profile,
    snapshot,
    callEffect,
    readEffect,
    finishAttachmentEffect,
    reviewAttachments,
  } = useRuntime()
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
      notificationTaskId={
        snapshot ? taskInputOwner(snapshot.workspace.tasks, pending.taskId) : undefined
      }
      notificationRuntimeIdentity={snapshot?.runtimeId}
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
            if (
              answers &&
              !outcomes &&
              count &&
              snapshot?.attachmentPreparationSupported === true
            ) {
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
  const { styles, colors } = useTheme()
  const { profile, connected, snapshot, callEffect, legacyDraftRuntimeId } = useRuntime()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const saved = store
    .entries(scope)
    .filter(
      (entry) =>
        !pendingIds.includes(entry.request.id) &&
        (Object.values(entry.drafts).some((draft) => draft.text || draft.selected.length) ||
          Object.values(entry.files).some((files) => files.length)),
    )
  const entries = saved.filter((entry) => entry.request.taskId === taskId)
  // An answer typed on the parent's card for a child's question belongs to the child. The parent
  // links to it, and reuse stays in the child so its draft and files go to the original thread.
  const childEntries = snapshot
    ? saved.filter(
        (entry) =>
          entry.request.taskId !== taskId &&
          taskInputVisible(snapshot.workspace.tasks, taskId, entry.request),
      )
    : []
  const parentTitle = snapshot?.workspace.tasks.find((task) => task.id === taskId)?.title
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
