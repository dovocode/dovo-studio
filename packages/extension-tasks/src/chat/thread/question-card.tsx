import { useRef, useState } from 'react'
import {
  questionAllowsAttachments,
  type PendingQuestion,
  type QuestionAttachments as AnswerFiles,
  type RuntimeConnection,
} from '@dovo/protocol'
import {
  responses,
  sameWorkspaceFields,
  useQuestionRecovery,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { QuestionForm } from '@dovo/studio-ui'
import { QuestionAttachments } from './question-attachments'

const selectQuestionCardTransport = (value: WorkspaceContextValue) => ({
  request: value.request,
  connected: value.connected,
})

/** Sends an answer straight to the computer that asked, which may not be the active one. */
export type QuestionOwner = {
  readonly connection: RuntimeConnection
  readonly request: WorkspaceContextValue['request']
  readonly connected: boolean
}

export function QuestionCard({
  pending,
  owner,
  onSettled,
  embedded = false,
}: {
  pending: PendingQuestion
  owner?: QuestionOwner
  /** The owner accepted an answer, a skip, or a decline. */
  onSettled?: () => void
  embedded?: boolean
}) {
  const uiText = useInterfaceText()
  const active = useWorkspaceSelector(selectQuestionCardTransport, sameWorkspaceFields)
  const { request, connected } = owner ?? active
  const { scope, store } = useQuestionRecovery(owner?.connection)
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
  const preparations = useRef(new Map<string, () => Promise<void>>())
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
      attachmentIdsByQuestion={ids}
      attachmentsBusy={Object.values(uploading).some(Boolean)}
      renderAttachments={(q, disabled) =>
        !pending.attachments || !questionAllowsAttachments(q) ? null : owner ? (
          <p className="text-xs text-muted-foreground">
            {uiText('Open the thread to attach files.')}
          </p>
        ) : (
          <QuestionAttachments
            onPrepare={(prepare) => {
              if (prepare) preparations.current.set(q.id, prepare)
              else preparations.current.delete(q.id)
            }}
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
        )
      }
      onAnswer={async (answers, outcomes, references) => {
        if (answers && !outcomes) {
          await Promise.all([...preparations.current.values()].map((prepare) => prepare()))
          const latest = store
            .entries(scope)
            .find(
              (entry) => entry.request.id === pending.id && entry.request.taskId === pending.taskId,
            )
          if (latest !== saved)
            throw new Error(
              'The answer changed while preparing attachments. Review it and try again.',
            )
        }
        await request(
          '/api/tasks/answer',
          {
            id: pending.id,
            answers,
            outcomes,
            secretReferencesByQuestion: references,
            ...(answers && !outcomes ? { attachmentIdsByQuestion: ids } : {}),
          },
          responses.ok,
        )
        onSettled?.()
      }}
    />
  )
}
