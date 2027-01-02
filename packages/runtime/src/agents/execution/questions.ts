import type { SecretReferences } from '../configuration/secret-references.js'
import { decode } from '@dovo/protocol'
import { randomUUID, createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  questionPromptSchema,
  questionSecretReferencesSchema,
  questionReferenceAnswers,
  questionReferenceError,
  type QuestionSecretReferences,
  questionAnswersSchema,
  questionOutcomesSchema,
  type QuestionOutcomes,
  questionAnswerError,
  questionAllowsAttachments,
  questionAttachmentIdsSchema,
  type QuestionAttachmentIds,
  type QuestionPrompt,
  type QuestionAnswers,
  type PendingQuestion,
  notificationQuestion,
  type NotificationAnswer,
} from '@dovo/protocol'
import type { Activity } from '../../storage/activity.js'
import type { Attachments } from '../../storage/attachments.js'
import type { QuestionResponseReceipt } from '../../storage/workspace.js'
import { HttpError } from '../../errors.js'
type ResponseReceipt = QuestionResponseReceipt
/** Key-order independent JSON, so the same prompt always gives the same identity. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, canonical(item)]),
  )
}
/** Identity of the exact question in its thread. A reused key must match it. */
function promptIdentity(taskId: string, prompt: QuestionPrompt) {
  return createHash('sha256')
    .update(JSON.stringify(canonical([taskId, prompt])))
    .digest('hex')
}
type Pending = {
  signal: AbortSignal
  runId?: string
  info: PendingQuestion
  finish: (
    answers: QuestionAnswers | null,
    status: string,
    receipt?: ResponseReceipt,
    outcomes?: QuestionOutcomes,
  ) => void
  validate?: (answers: QuestionAnswers) => void
}
function answerFingerprint(
  answers: QuestionAnswers | null,
  attachments: QuestionAttachmentIds = {},
  outcomes?: QuestionOutcomes,
  references: QuestionSecretReferences = {},
) {
  const files = Object.entries(attachments)
    .filter(([, ids]) => ids.length)
    .sort(([a], [b]) => a.localeCompare(b))
  const sorted = answers && Object.entries(answers).sort(([a], [b]) => a.localeCompare(b))
  return createHash('sha256')
    .update(
      JSON.stringify(
        Object.keys(references).length
          ? {
              answers: sorted,
              attachments: files,
              outcomes: outcomes && Object.entries(outcomes).sort(([a], [b]) => a.localeCompare(b)),
              references: Object.entries(references).sort(([a], [b]) => a.localeCompare(b)),
            }
          : outcomes && Object.keys(outcomes).length
            ? {
                answers: sorted,
                attachments: files,
                outcomes: Object.entries(outcomes).sort(([a], [b]) => a.localeCompare(b)),
              }
            : files.length
              ? { answers: sorted, attachments: files }
              : sorted,
      ),
    )
    .digest('hex')
}
export class Questions {
  /** Recent answers with the identity of the prompt they answered. */
  private answered = new Map<
    string,
    { fingerprint: string; prompt: string; directorChild?: string }
  >()
  private _revision = 0
  get revision() {
    return this._revision
  }
  private requests = new Map<string, Pending>()
  private responding = new Map<string, { fingerprint: string; promise: Promise<void> }>()
  constructor(
    private activity: Pick<Activity, 'add'>,
    private receipts?: {
      questionResponse: (id: string) => string | undefined
      /** Undefined without a receipt; null for a receipt written before prompt identity. */
      questionPrompt?: (id: string) => string | null | undefined
    },
    private onRequested?: (taskId: string, requestId: string) => void,
  ) {}
  private secrets?: Pick<SecretReferences, 'value' | 'invalidate'>
  setSecretReferences(secrets: Pick<SecretReferences, 'value' | 'invalidate'>) {
    this.secrets = secrets
  }
  private attachments?: Pick<Attachments, 'metadata' | 'materialize'>
  setAttachments(attachments: Pick<Attachments, 'metadata' | 'materialize'>) {
    this.attachments = attachments
  }
  private route?: (taskId: string) => boolean | 'director' | 'human'
  private readonly grace = new Map<string, ReturnType<typeof setTimeout>>()
  private endGrace(id: string) {
    clearTimeout(this.grace.get(id))
    this.grace.delete(id)
  }
  alreadyAnswered(id: string, taskId?: string) {
    const child =
      this.answered.get(id)?.directorChild ??
      (this.responding.has(id) && this.grace.has(id)
        ? this.requests.get(id)?.info.taskId
        : undefined)
    return Boolean(child && (!taskId || child === taskId))
  }
  private notificationOwner?: (taskId: string) => string
  private routed?: (question: PendingQuestion) => void
  setRouting(
    route: (taskId: string) => boolean | 'director' | 'human',
    routed: (question: PendingQuestion) => void,
    notificationOwner?: (taskId: string) => string,
  ) {
    this.notificationOwner = notificationOwner
    this.route = route
    this.routed = routed
  }
  /** Only ordinary questions may be answered by a coordinating agent. */
  answerByParent(taskId: string, id: string, answers?: QuestionAnswers) {
    if ((answers || !this.requests.has(id)) && this.alreadyAnswered(id, taskId))
      return 'already-answered'
    const request = this.requests.get(id)
    if (!request && answers) {
      this.respond(id, answers)
      return
    }
    if (!request || request.info.taskId !== taskId)
      throw new HttpError(409, 'This child question is no longer pending')
    if (!answers && request.info.routing === 'human') return
    if (request.info.routing !== 'parent' || request.info.prompt.questions.some((q) => q.secret))
      throw new HttpError(403, 'This question requires a human response')
    if (answers) this.respond(id, answers)
    else {
      this.endGrace(id)
      request.info = {
        ...request.info,
        routing: 'human',
        directorAnswering: undefined,
        graceEndsAt: undefined,
      }
      this._revision++
      this.activity.add(
        'question',
        taskId,
        request.info.prompt.title,
        { ...request.info, status: 'requested' },
        `question:${id}`,
      )
      this.onRequested?.(taskId, id)
    }
  }
  list() {
    return [...this.requests.values()].map((r) => r.info)
  }
  status(id: string) {
    return this.requests.has(id)
      ? 'pending'
      : this.answered.has(id) || this.receipts?.questionResponse(id)
        ? 'answered'
        : undefined
  }
  request(
    taskId: string,
    value: QuestionPrompt,
    signal: AbortSignal,
    validate?: (answers: QuestionAnswers) => void,
    onResponse?: (answers: QuestionAnswers | null, receipt: ResponseReceipt) => void,
    requestId?: string,
    onUnanswered?: (outcomes: QuestionOutcomes) => void,
    runId?: string,
  ) {
    if (signal.aborted) return Promise.resolve(null)
    const prompt = decode(questionPromptSchema, value),
      id = requestId ?? randomUUID(),
      identity = promptIdentity(taskId, prompt)
    // Stable IDs are used by fire-and-forget task-tool forms. Retrying registration
    // never opens a second card or delivers a second follow-up.
    if (requestId) {
      const existing = this.requests.get(id)
      if (existing) {
        if (existing.info.taskId !== taskId || !isDeepStrictEqual(existing.info.prompt, prompt))
          throw new HttpError(409, 'This question key is already in use. Use a new key.')
        return Promise.resolve(null)
      }
      if (this.status(id) === 'answered') {
        // The durable receipt covers eviction and restart. Older receipts have no identity.
        const answered = this.answered.get(id)?.prompt ?? this.receipts?.questionPrompt?.(id)
        if (!answered)
          throw new HttpError(
            409,
            'This question key was already answered, and this runtime cannot confirm it was the same question. Use a new key.',
          )
        if (answered !== identity)
          throw new HttpError(
            409,
            'This question key was already answered for a different question. Use a new key.',
          )
        return Promise.resolve(null)
      }
    }
    const route = this.route?.(taskId)
    const human = route === 'human' || prompt.questions.some((q) => q.secret)
    const now = Date.now()
    const info: PendingQuestion = {
      id,
      taskId,
      prompt,
      createdAt: new Date(now).toISOString(),
      ...(this.secrets && prompt.questions.some((q) => q.secret && q.custom)
        ? { secretReferences: true }
        : {}),
      ...(this.attachments && prompt.questions.some(questionAllowsAttachments)
        ? { attachments: true }
        : {}),
      ...(route === 'director' && !human
        ? { directorAnswering: true, graceEndsAt: new Date(now + 30_000).toISOString() }
        : {}),
      ...(route
        ? {
            routing: human ? ('human' as const) : ('parent' as const),
          }
        : {}),
    }
    this.activity.add(
      'question',
      taskId,
      prompt.title,
      {
        ...info,
        status: 'requested',
      },
      `question:${id}`,
    )
    if (info.routing !== 'parent') this.onRequested?.(taskId, id)
    return new Promise<QuestionAnswers | null>((resolve) => {
      const finish = (
        answers: QuestionAnswers | null,
        status: string,
        receipt?: ResponseReceipt,
        outcomes?: QuestionOutcomes,
      ) => {
        if (!this.requests.has(id)) return
        // Admission must succeed before resolving or remembering the response.
        const accepted = {
          ...(receipt ?? { id, fingerprint: answerFingerprint(answers, {}, outcomes) }),
          prompt: identity,
        }
        if (status !== 'cancelled') onResponse?.(answers, accepted)
        const unanswered: QuestionOutcomes =
          status !== 'cancelled' && prompt.unanswered
            ? Object.fromEntries(
                prompt.questions.flatMap((q) =>
                  answers?.[q.id]?.length
                    ? []
                    : [[q.id, outcomes?.[q.id] ?? (answers ? 'skipped' : 'dismissed')]],
                ),
              )
            : {}
        const logged =
          answers &&
          Object.fromEntries(
            prompt.questions.map((q) => [q.id, q.secret ? ['[redacted]'] : (answers[q.id] ?? [])]),
          )
        // The agent waits on this promise: a failed audit write must not leave it waiting.
        try {
          this.activity.add(
            'question',
            taskId,
            prompt.title,
            {
              ...info,
              answers: logged,
              ...(status !== 'cancelled' && prompt.unanswered ? { outcomes: unanswered } : {}),
              status,
              resolvedAt: new Date().toISOString(),
            },
            `question:${id}`,
          )
        } catch (error) {
          console.error('Could not record question response', error)
        }
        if (status !== 'cancelled') {
          this.answered.set(id, {
            fingerprint: accepted.fingerprint,
            prompt: identity,
            directorChild: info.directorAnswering ? taskId : undefined,
          })
          if (this.answered.size > 256) this.answered.delete(this.answered.keys().next().value!)
        }
        if (status !== 'cancelled') onUnanswered?.(unanswered)
        this.endGrace(id)
        this.requests.delete(id)
        this._revision++
        signal.removeEventListener('abort', abort)
        resolve(answers)
      }
      // Abort listeners have no caller to report to; a throw there is fatal.
      const abort = () => {
        try {
          finish(null, 'cancelled')
        } catch (error) {
          console.error('Question cleanup failed', error)
        }
      }
      this.requests.set(id, {
        signal,
        runId,
        info,
        finish,
        validate,
      })
      this._revision++
      signal.addEventListener('abort', abort, {
        once: true,
      })
      if (signal.aborted) abort()
      else if (info.routing === 'parent') {
        try {
          if (info.directorAnswering) {
            const timer = setTimeout(() => {
              if (this.requests.get(id)?.info === info) this.answerByParent(taskId, id)
            }, 30_000)
            timer.unref?.()
            this.grace.set(id, timer)
          }
          this.routed?.(info)
        } catch (error) {
          // A full/stopped coordinator must never strand a question hidden from the human.
          this.answerByParent(taskId, id)
          console.error('Could not route child question to parent', error)
        }
      }
    })
  }
  respond(id: string, value: QuestionAnswers | null, outcomes?: QuestionOutcomes) {
    if (this.alreadyAnswered(id)) return
    if (this.responding.has(id)) throw new HttpError(409, 'This question is already being answered')
    const request = this.requests.get(id)
    const answers = value === null ? null : decode(questionAnswersSchema, value)
    const receipt = this.receipts?.questionResponse(id)
    if (receipt) {
      if (receipt !== answerFingerprint(answers, {}, outcomes))
        throw new HttpError(409, 'This question was already answered differently')
      if (request) request.finish(answers, answers ? 'answered' : 'declined', undefined, outcomes)
      return
    }
    if (!request) {
      if (this.answered.get(id)?.fingerprint === answerFingerprint(answers, {}, outcomes)) return
      throw new HttpError(409, 'This question was already answered or cancelled')
    }
    this.validateOutcomes(request.info, answers, outcomes)
    if (answers) {
      const error = questionAnswerError(request.info.prompt.questions, answers)
      if (error) throw new HttpError(400, error)
      request.validate?.(answers)
    }
    request.finish(answers, answers ? 'answered' : 'declined', undefined, outcomes)
  }
  async respondWithAttachments(
    id: string,
    value: QuestionAnswers | null,
    files: QuestionAttachmentIds = {},
    rawOutcomes?: QuestionOutcomes,
    rawReferences: QuestionSecretReferences = {},
  ) {
    if (this.alreadyAnswered(id)) return
    const outcomes = rawOutcomes && decode(questionOutcomesSchema, rawOutcomes)
    const references = decode(questionSecretReferencesSchema, rawReferences)
    const ids = decode(questionAttachmentIdsSchema, files)
    if (!Object.values(ids).some((values) => values.length) && !Object.keys(references).length)
      return this.respond(id, value, outcomes)
    if (value === null)
      throw new HttpError(400, 'Declined answers cannot contain files or secret references')
    const answers = decode(questionAnswersSchema, value)
    const fingerprint = answerFingerprint(answers, ids, outcomes, references)
    const previous = this.responding.get(id)
    if (previous) {
      if (previous.fingerprint !== fingerprint)
        throw new HttpError(409, 'This question is already being answered differently')
      return previous.promise
    }
    const promise = this.respondFiles(id, answers, ids, fingerprint, outcomes, references)
    this.responding.set(id, { fingerprint, promise })
    try {
      await promise
    } finally {
      if (this.responding.get(id)?.promise === promise) this.responding.delete(id)
    }
  }
  private async respondFiles(
    id: string,
    answers: QuestionAnswers,
    ids: QuestionAttachmentIds,
    fingerprint: string,
    outcomes?: QuestionOutcomes,
    references: QuestionSecretReferences = {},
  ) {
    const replay = () => {
      const previous = this.receipts?.questionResponse(id) ?? this.answered.get(id)?.fingerprint
      if (!previous) return false
      if (previous !== fingerprint)
        throw new HttpError(409, 'This question was already answered differently')
      return true
    }
    const accepted = replay()
    const request = this.requests.get(id)
    if (!request) {
      if (accepted) return
      throw new HttpError(409, 'This question was already answered or cancelled')
    }
    const refError = questionReferenceError(request.info.prompt.questions, answers, references)
    if (refError) throw new HttpError(400, refError)
    const validation = questionReferenceAnswers(answers, references)
    this.validateOutcomes(request.info, validation, outcomes, ids)
    const invalid = questionAnswerError(request.info.prompt.questions, validation, ids)
    if (invalid) throw new HttpError(400, invalid)
    const storage = this.attachments
    if (!storage && Object.values(ids).some((files) => files.length))
      throw new HttpError(409, 'Question attachments are not supported')
    const attached = Object.entries(ids).flatMap(([questionId, fileIds]) => {
      if (!fileIds.length) return []
      if (!storage) throw new HttpError(409, 'Question attachments are not supported')
      return [{ questionId, files: storage.metadata(request.info.taskId, fileIds) }]
    })
    const result = new Map(Object.entries(answers))
    for (const [questionId, reference] of Object.entries(references)) {
      if (!this.secrets) throw new HttpError(409, 'Secret references are not supported')
      // Retry only this reference after a login or vault change. Never expose the value to clients.
      this.secrets.invalidate(reference)
      const secret = await this.secrets.value(reference, request.signal)
      if (!secret.trim() || secret.length > 10000)
        throw new HttpError(400, 'The secret must contain 1 to 10000 characters')
      result.set(questionId, [secret])
    }
    // Resolve paths on the owning runtime; callers never supply filesystem paths.
    for (const group of attached) {
      if (!storage) throw new HttpError(409, 'Question attachments are not supported')
      const references: string[] = []
      for (const file of group.files) {
        const materialized = await storage.materialize(request.info.taskId, file)
        references.push(
          `Attached file ${JSON.stringify(file.name)}: ${JSON.stringify(materialized.path)}`,
        )
      }
      if (references.length) {
        const values = Object.hasOwn(answers, group.questionId) ? answers[group.questionId] : []
        const question = request.info.prompt.questions.find((q) => q.id === group.questionId)!
        result.set(
          group.questionId,
          question.multiple
            ? [...values, references.join('\n')]
            : [[...values, ...references].join('\n')],
        )
      }
    }
    if (replay() && this.requests.get(id) !== request) return
    if (this.requests.get(id) !== request)
      throw new HttpError(409, 'This question was already answered or cancelled')
    const resolved = Object.fromEntries(result)
    request.validate?.(resolved)
    request.finish(
      resolved,
      'answered',
      {
        id,
        fingerprint,
        attachments: attached.flatMap((group) => group.files),
      },
      outcomes,
    )
  }
  private validateOutcomes(
    info: PendingQuestion,
    answers: QuestionAnswers | null,
    outcomes?: QuestionOutcomes,
    files: QuestionAttachmentIds = {},
  ) {
    if (!outcomes || !Object.keys(outcomes).length) return
    if (!info.prompt.unanswered)
      throw new HttpError(400, 'This question does not support unanswered outcomes')
    for (const [id, outcome] of Object.entries(decode(questionOutcomesSchema, outcomes))) {
      if (
        !info.prompt.questions.some((q) => q.id === id) ||
        answers?.[id]?.length ||
        files[id]?.length ||
        (outcome === 'dismissed' && answers !== null)
      )
        throw new HttpError(400, 'Invalid unanswered question outcome')
    }
  }
  respondNotification(input: NotificationAnswer) {
    const request = this.requests.get(input.id)
    if (request) {
      const question = notificationQuestion(request.info.prompt)
      if (
        (request.info.taskId !== input.taskId &&
          this.notificationOwner?.(request.info.taskId) !== input.taskId) ||
        !question ||
        question.fieldId !== input.fieldId
      )
        throw new HttpError(409, 'Open this question in Dovo to answer')
      if (question.mode === 'choice' && !question.choices.some((o) => o.value === input.value))
        throw new HttpError(400, 'Choose an available option')
    }
    // The existing fingerprint receipt also makes a repeated native submission safe.
    this.respond(input.id, { [input.fieldId]: [input.value] })
  }
  cancelTask(taskId: string, runIds?: ReadonlySet<string>) {
    for (const request of this.requests.values())
      if (
        request.info.taskId === taskId &&
        (!runIds || (request.runId && runIds.has(request.runId)))
      )
        request.finish(null, 'cancelled')
  }
  dispose() {
    for (const request of this.requests.values()) request.finish(null, 'cancelled')
  }
}
