import {
  MAX_ATTACHMENTS,
  workspaceDraftHash,
  taskDraftIdentity,
  draftSyncState,
  type MessageDraft,
  nextQueuedMessage,
  queuedMessageVersion,
  sameTurnSettings,
  turnSettingsKey,
  applyTurnSettings,
  permissionPolicyIssue,
  planModeIssue,
  supportsAccess,
  resolveTaskAgent,
  turnSettingsMatchHarness,
  type TurnSettings,
  type Task,
  type Attachment,
  type MessageSource,
  queuedAccess,
  queuedAccessIncreased,
  queuedTurnAgent,
} from '@dovo/protocol'
import type { QuestionResponseReceipt, WorkspaceStore } from '../../storage/workspace.js'
import type { Activity } from '../../storage/activity.js'
import { HttpError } from '../../errors.js'
import { createHash, randomUUID } from 'node:crypto'
export const submissionFingerprint = (
  text: string,
  attachments: Attachment[],
  turnSettings?: TurnSettings,
  plan?: boolean,
) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        text,
        ...(plan ? { plan: true } : {}),
        ...(turnSettings
          ? {
              turnSettings: {
                provider: turnSettings.provider,
                acpInstallationId: turnSettings.acpInstallationId,
                model: turnSettings.model,
                reasoning: turnSettings.reasoning,
                ...(turnSettings.harness
                  ? {
                      harness: turnSettingsKey(turnSettings),
                    }
                  : {}),
              },
            }
          : {}),
        attachments: attachments.map(({ id, name, mime, size }) => ({ id, name, mime, size })),
      }),
    )
    .digest('hex')
const fingerprint = submissionFingerprint

/**
 * Compute the exact draft-clearing patch for a human submission. Shared by `TaskQueue.add()`,
 * routed Main Thread sends, and routed Main Thread steers so draft state never drifts.
 */
export function consumedDraftPatch<
  T extends Pick<
    Task,
    'draft' | 'draftAttachments' | 'draftTurnSettings' | 'draftPlan' | 'draftConsumption'
  >,
>(
  task: T,
  messageId: string,
  text: string,
  attachments: Attachment[],
  options: {
    draftIdentity?: string
    turnSettings?: TurnSettings
    plan?: boolean
    humanSubmission?: boolean
  } = {},
): Partial<
  Pick<Task, 'draft' | 'draftConsumption' | 'draftTurnSettings' | 'draftPlan' | 'draftAttachments'>
> {
  if (options.humanSubmission === false) return {}
  const consumesDraft =
    options.draftIdentity === undefined ||
    options.draftIdentity ===
      taskDraftIdentity(
        task.draft,
        (task.draftAttachments ?? []).map(({ id }) => id),
        task.draftTurnSettings,
        task.draftPlan,
      )
  if (!consumesDraft) return {}
  const sameText = !task.draft.trim() || task.draft.trim() === text.trim()
  return {
    draft: task.draft.trim() === text.trim() ? '' : task.draft,
    draftConsumption: sameText
      ? { messageId, textHash: workspaceDraftHash(text) }
      : task.draftConsumption,
    draftTurnSettings:
      sameText && sameTurnSettings(task.draftTurnSettings, options.turnSettings)
        ? null
        : task.draftTurnSettings,
    // Only a sent plan consumes the toggle; normal sends leave it for the next draft.
    draftPlan: options.plan && sameText ? undefined : task.draftPlan,
    draftAttachments: task.draftAttachments?.filter(
      (file) => !attachments.some((sent) => sent.id === file.id),
    ),
  }
}
export type DirectMessage = { id: string; expectedVersion?: string }

export function matchesDirectMessage(
  direct: DirectMessage,
  message?: NonNullable<Task['queue']>[number],
) {
  if (!message || message.steering || direct.id !== message.id) return false
  return direct.expectedVersion
    ? queuedMessageVersion(message) === direct.expectedVersion
    : !message.paused
}

export class TaskQueue {
  constructor(
    private store: WorkspaceStore,
    private activity?: Pick<Activity, 'add'>,
  ) {}
  validateSettings(id: string, settings?: TurnSettings | null) {
    if (!settings) return
    const agent = resolveTaskAgent(this.store.taskSummary(id), this.store.get().agents)
    if (!agent || !turnSettingsMatchHarness(settings, agent))
      throw new HttpError(409, 'Choose settings within this thread’s current harness')
    if (settings.harness) {
      const selected = applyTurnSettings(agent, settings)
      const issue = permissionPolicyIssue(selected)
      if (issue) throw new HttpError(400, issue)
      if (!supportsAccess(selected.provider, selected.permission))
        throw new HttpError(400, 'This access mode is unavailable for this harness.')
    }
  }
  validatePlan(id: string, settings?: TurnSettings | null, review = false) {
    if (review) throw new HttpError(400, 'Request a review without plan mode')
    const agent = resolveTaskAgent(this.store.taskSummary(id), this.store.get().agents)
    const issue = planModeIssue(agent && applyTurnSettings(agent, settings ?? undefined))
    if (issue) throw new HttpError(400, issue)
  }
  requireDraftVersion(id: string, version: string) {
    if (draftSyncState(this.store.taskSummary(id)).version !== version)
      throw new HttpError(
        409,
        'The shared draft changed before sending. Review both drafts and try again.',
        { mutationRejected: true },
      )
  }
  accepted(
    id: string,
    messageId: string,
    text: string,
    attachments: Attachment[] = [],
    turnSettings?: TurnSettings,
    plan = false,
  ) {
    const task = this.store.taskSummary(id)
    const receipt = this.store.taskSubmission(id, messageId)
    if (receipt) {
      if (receipt !== fingerprint(text, attachments, turnSettings, plan))
        throw new HttpError(
          409,
          'This message id already has different text or attachments or model settings',
        )
      return true
    }
    const existing =
      this.store.taskMessage(id, messageId) ??
      task.queue?.find((message) => message.id === messageId)
    if (existing) {
      if (
        fingerprint(
          existing.text,
          existing.attachments ?? [],
          existing.turnSettings,
          existing.plan,
        ) !== fingerprint(text, attachments, turnSettings, plan)
      )
        throw new HttpError(409, 'This message id already has different text')
      return true
    }
    return false
  }
  add(
    id: string,
    messageId: string,
    text: string,
    attachments: Attachment[] = [],
    response?: QuestionResponseReceipt,
    review = false,
    resumePaused = false,
    subagentResultId?: string,
    options: MessageDraft & {
      turnSettings?: TurnSettings
      initialTitle?: { before: string; after: string }
      queueOnly?: boolean
      steering?: boolean
      reopenSettled?: boolean
      unsnooze?: boolean
      clearCompletedTodos?: boolean
      source?: MessageSource
      /** Optional visibility lane override (e.g. runtime-generated agent handoffs). */
      audience?: 'user' | 'agent'
      /** One read-only planning turn; it cannot steer a run with broader access. */
      plan?: boolean
    } = {},
  ) {
    if (this.accepted(id, messageId, text, attachments, options.turnSettings, options.plan))
      return false
    this.validateSettings(id, options.turnSettings)
    if (options.plan) {
      if (options.steering)
        throw new HttpError(409, 'Queue this message to plan before the agent changes anything')
      this.validatePlan(id, options.turnSettings, review)
    }
    const task = this.store.taskSummary(id)
    // Repeat the preflight inside admission, after receipt lookup and asynchronous preparation.
    if (options.draftSyncVersion) this.requireDraftVersion(id, options.draftSyncVersion)
    if (task.machineHandoff)
      throw new HttpError(
        409,
        'This thread is continuing on another computer. Its source cannot accept new input.',
      )
    if (task.archivedAt || (task.archived && !task.autoSettled && !options.reopenSettled))
      throw new HttpError(409, 'Restore this task before sending a message')
    if ((task.queue?.length ?? 0) >= 50)
      throw new HttpError(409, 'Queue is full (50 messages). Remove a message or let it run.')
    // Runtime-origin input can coincide with an unsent human draft. Only a user submission
    // consumes composer state; form answers, review actions and child input leave it intact.
    const humanSubmission =
      (!options.source || options.source.kind === 'user') &&
      options.audience !== 'agent' &&
      !response &&
      !review &&
      !subagentResultId
    const createdAt = new Date().toISOString()
    const accessAtQueue = humanSubmission
      ? this.accessFor(id, {
          id: messageId,
          turnSettings: options.turnSettings,
          plan: options.plan,
        })
      : undefined
    this.store.updateTask(
      id,
      (t) => ({
        ...t,
        ...(options.clearCompletedTodos &&
        t.nativeTodos?.length &&
        t.nativeTodos.every((todo) => todo.status === 'completed')
          ? { nativeTodos: undefined }
          : {}),
        // A Bot's name changes only through an explicit rename.
        ...(options.initialTitle &&
        !t.bot &&
        t.title === options.initialTitle.before &&
        !t.history.messages &&
        !t.queue?.length &&
        !t.history.turns
          ? { title: options.initialTitle.after }
          : {}),
        checkoutLocked: true,
        ...(options.unsnooze ? { snoozedUntil: null } : {}),
        ...(t.archived && options.reopenSettled
          ? { archived: false, autoSettled: undefined, snoozedUntil: null }
          : {}),
        ...(!response && !review && !subagentResultId && text.trim() !== '/compact'
          ? { lastPromptAt: createdAt }
          : {}),
        ...consumedDraftPatch(t, messageId, text, attachments, {
          draftIdentity: options.draftIdentity,
          turnSettings: options.turnSettings,
          plan: options.plan,
          humanSubmission,
        }),
        ...(options.queueOnly
          ? { queuePaused: true }
          : resumePaused
            ? { queuePaused: false, restartRecovery: undefined }
            : {}),
        queue: [
          ...(t.queue ?? []),
          {
            id: messageId,
            role: 'user',
            source: options.source ?? { kind: 'user' },
            ...(options.audience ? { audience: options.audience } : {}),
            ...(options.turnSettings ? { turnSettings: options.turnSettings } : {}),
            text,
            ...(attachments.length ? { attachments } : {}),
            ...(review ? { review: true } : {}),
            ...(options.plan ? { plan: true } : {}),
            ...(subagentResultId ? { subagentResultId } : {}),
            createdAt,
            ...(options.steering ? { steering: true } : {}),
            ...(options.queueOnly ? { explicitQueue: true } : {}),
            ...(accessAtQueue ? { accessAtQueue } : {}),
          },
        ],
      }),
      {
        id: messageId,
        fingerprint: fingerprint(text, attachments, options.turnSettings, options.plan),
        response,
      },
    )
    this.activity?.add(
      'message',
      id,
      'Follow-up queued',
      {
        id: messageId,
        text,
        attachments,
        ...(options.turnSettings ? { turnSettings: options.turnSettings } : {}),
      },
      `queued:${id}:${messageId}`,
    )
    return true
  }
  /** Child output is internal input, never an editable user prompt or draft mutation. */
  addSubagentResult(id: string, messageId: string, text: string, childId: string) {
    const task = this.store.taskSummary(id)
    const saved = task.subagentInbox?.find((message) => message.id === messageId)
    if (saved) {
      if (saved.text !== text || saved.subagentResultId !== childId)
        throw new HttpError(409, 'This subagent notification id is already in use')
      return false
    }
    const receipt = fingerprint(`${childId}\n${text}`, [])
    const accepted = this.store.taskSubmission(id, messageId)
    if (accepted) {
      if (accepted !== receipt)
        throw new HttpError(409, 'This subagent notification id is already in use')
      return false
    }
    if ((task.subagentInbox?.length ?? 0) >= 100)
      throw new HttpError(409, 'Subagent inbox is full; read results before collecting more')
    this.store.updateTask(
      id,
      (current) => ({
        ...current,
        subagentInbox: [
          ...(current.subagentInbox ?? []),
          {
            id: messageId,
            role: 'user',
            text,
            subagentResultId: childId,
            createdAt: new Date().toISOString(),
          },
        ],
      }),
      { id: messageId, fingerprint: receipt },
    )
    return true
  }
  duplicate(id: string, messageId: string, duplicateMessageId: string) {
    const task = this.store.taskSummary(id)
    const receipt = createHash('sha256')
      .update(JSON.stringify({ action: 'duplicate', messageId }))
      .digest('hex')
    const accepted = this.store.taskSubmission(id, duplicateMessageId)
    if (accepted) {
      if (accepted !== receipt)
        throw new HttpError(409, 'This message id is already in use', { mutationRejected: true })
      return
    }
    if (task.archived || task.archivedAt)
      throw new HttpError(409, 'Restore this task before changing its queue', {
        mutationRejected: true,
      })
    if (
      [...this.store.task(id).messages, ...(task.queue ?? [])].some(
        (item) => item.id === duplicateMessageId,
      )
    )
      throw new HttpError(409, 'This message id is already in use', { mutationRejected: true })
    const index = task.queue?.findIndex((item) => item.id === messageId) ?? -1
    const message = task.queue?.[index]
    if (!message)
      throw new HttpError(409, 'This message already started or was removed', {
        mutationRejected: true,
      })
    if (message.steering)
      throw new HttpError(409, 'This message is being delivered to the agent', {
        mutationRejected: true,
      })
    if ((task.queue?.length ?? 0) >= 50)
      throw new HttpError(409, 'Queue is full (50 messages). Remove a message or let it run.', {
        mutationRejected: true,
      })
    try {
      this.validateSettings(id, message.turnSettings)
      if (message.plan) this.validatePlan(id, message.turnSettings, message.review)
    } catch (error) {
      if (error instanceof HttpError)
        throw new HttpError(error.status, error.message, { mutationRejected: true })
      throw error
    }
    const createdAt = new Date().toISOString()
    this.store.updateTask(
      id,
      (current) => ({
        ...current,
        checkoutLocked: true,
        ...(!message.review ? { lastPromptAt: createdAt } : {}),
        queue: [
          ...(current.queue ?? []).slice(0, index + 1),
          {
            id: duplicateMessageId,
            role: 'user',
            source: { kind: 'user' },
            text: message.text,
            ...(message.review ? { review: true } : {}),
            attachments: message.attachments,
            turnSettings: message.turnSettings,
            ...(message.plan ? { plan: true } : {}),
            paused: message.paused,
            ...(message.accessAtQueue ? { accessAtQueue: message.accessAtQueue } : {}),
            ...(message.accessReview ? { accessReview: true as const } : {}),
            createdAt,
          },
          ...(current.queue ?? []).slice(index + 1),
        ],
      }),
      { id: duplicateMessageId, fingerprint: receipt },
    )
    this.activity?.add('queue', id, 'Queued message duplicated', { messageId, duplicateMessageId })
  }
  edit(
    id: string,
    messageId: string,
    text: string,
    expectedText: string,
    turnSettings?: TurnSettings | null,
    expectedTurnSettings?: TurnSettings | null,
    attachments?: Attachment[],
    expectedAttachmentIds?: string[],
    plan?: boolean,
    expectedPlan?: boolean,
  ) {
    const task = this.store.taskSummary(id)
    const message = task.queue?.find((item) => item.id === messageId)
    if (!message)
      throw new HttpError(409, 'This message already started or was removed', {
        mutationRejected: true,
      })
    if (message.steering) throw new HttpError(409, 'This message is being delivered to the agent')
    if (
      message.text !== expectedText ||
      (turnSettings !== undefined &&
        (expectedTurnSettings === undefined ||
          !sameTurnSettings(message.turnSettings, expectedTurnSettings)))
    )
      throw new HttpError(409, 'This queued message changed. Reopen it before editing.')
    if (plan !== undefined && (expectedPlan === undefined || !!message.plan !== expectedPlan))
      throw new HttpError(409, 'This queued message changed. Reopen it before editing.')
    if (
      attachments &&
      (!expectedAttachmentIds ||
        JSON.stringify(message.attachments?.map((file) => file.id) ?? []) !==
          JSON.stringify(expectedAttachmentIds))
    )
      throw new HttpError(409, 'This queued message changed. Reopen it before editing.')
    if (attachments && attachments.length > MAX_ATTACHMENTS)
      throw new HttpError(400, 'Attach up to 5 files per message')
    if (!text.trim() && !(attachments ?? message.attachments)?.length)
      throw new HttpError(400, 'A message needs text or attachments')
    this.validateSettings(id, turnSettings)
    if (plan ?? message.plan)
      this.validatePlan(
        id,
        turnSettings === undefined ? message.turnSettings : turnSettings,
        message.review,
      )
    // New settings or Plan Mode changes are a new choice of access. A text edit keeps the earlier limit.
    const accessAtQueue =
      turnSettings === undefined && plan === undefined
        ? undefined
        : this.accessFor(id, {
            id: messageId,
            turnSettings:
              turnSettings === undefined ? message.turnSettings : (turnSettings ?? undefined),
            plan: plan === undefined ? message.plan : plan || undefined,
          })
    this.store.updateTask(id, (current) => ({
      ...current,
      queue: current.queue?.map((item) =>
        item.id === messageId
          ? {
              ...item,
              text,
              source: { kind: 'user' },
              ...(turnSettings !== undefined ? { turnSettings: turnSettings ?? undefined } : {}),
              ...(accessAtQueue ? { accessAtQueue, accessReview: undefined } : {}),
              ...(attachments ? { attachments } : {}),
              ...(plan !== undefined ? { plan: plan || undefined } : {}),
            }
          : item,
      ),
    }))
    this.activity?.add('queue', id, 'Queued message edited', { messageId })
  }
  private accessFor(
    id: string,
    message: Pick<NonNullable<Task['queue']>[number], 'id' | 'turnSettings' | 'plan'>,
  ) {
    const task = this.store.taskSummary(id)
    const agent = resolveTaskAgent(task, this.store.get().agents)
    return agent && queuedAccess(queuedTurnAgent(agent, message, task.queue))
  }
  /** Pause a message whose turn would start with more access than its author saw.
   * Send now on a message that already shows this notice counts as the review. */
  holdForAccessReview(id: string, messageId: string | undefined, reviewed = false) {
    const task = this.store.taskSummary(id)
    const message = task.queue?.find((item) => item.id === messageId)
    const agent = message && resolveTaskAgent(task, this.store.get().agents)
    if (
      !agent ||
      !queuedAccessIncreased(message, queuedTurnAgent(agent, message, task.queue)) ||
      (reviewed && message.accessReview)
    )
      return false
    this.store.updateTask(id, (current) => ({
      ...current,
      queue: current.queue?.map((item) =>
        item.id === messageId ? { ...item, paused: true, accessReview: true as const } : item,
      ),
    }))
    this.activity?.add('queue', id, 'Queued message waits for an access review', { messageId })
    return true
  }
  take(id: string, runId: string = randomUUID(), attemptId?: string, direct?: DirectMessage) {
    this.store.updateTaskHistory(
      id,
      (t) => {
        const queued = direct
          ? t.queue?.find((item) => item.id === direct.id)
          : nextQueuedMessage(t)
        // A selected message can still change while its worker waits for capacity.
        if (direct && !matchesDirectMessage(direct, queued))
          throw new HttpError(409, 'The queued message changed before it could be sent.')
        const message = queued && {
          ...queued,
          paused: undefined,
          accessAtQueue: undefined,
          accessReview: undefined,
        }
        const pendingSubagentInputs = [
          ...new Map(
            [
              ...(!t.runAttempt?.promptAccepted ? (t.runAttempt?.subagentInputs ?? []) : []),
              ...(t.subagentInbox ?? []),
            ].map((input) => [input.id, input]),
          ).values(),
        ]
        const pendingMidTurn = [
          ...new Map(
            [
              ...(!t.runAttempt?.promptAccepted ? (t.runAttempt?.midTurnUserContext ?? []) : []),
              ...(t.pendingMidTurnContext ?? []),
            ].map((entry) => [entry.id, entry]),
          ).values(),
        ]
        // Compaction accepts no normal prompt; keep results for the following agent turn.
        const isCompact = message?.text.trim() === '/compact'
        const subagentInputs = isCompact ? [] : pendingSubagentInputs
        const midTurnUserContext = isCompact ? [] : pendingMidTurn
        if (t.queue?.length && !message && !subagentInputs.length)
          throw new HttpError(409, 'Resume the first queued message to continue')
        const queue = t.queue?.filter((item) => item.id !== message?.id) ?? []
        const settings = message?.turnSettings
        const agent = settings && resolveTaskAgent(t, this.store.get().agents)
        const selected =
          settings && agent && turnSettingsMatchHarness(settings, agent)
            ? applyTurnSettings(agent, settings)
            : undefined
        return {
          ...t,
          // Adopt model choices at the queue boundary: earlier turns keep their model,
          // later turns inherit it, and removal/reordering never changes defaults early.
          // Permissions and other full-harness overrides remain scoped to this message.
          ...(selected
            ? {
                agentOverrides: {
                  ...t.agentOverrides,
                  model: selected.model,
                  reasoning: selected.reasoning ?? '',
                  serviceTier: selected.serviceTier ?? null,
                  cyberAccessProgram: selected.cyberAccessProgram ?? null,
                },
                harnessCustomized: true,
                modelSelection: undefined,
              }
            : {}),
          subagentInbox: subagentInputs.length ? [] : pendingSubagentInputs,
          pendingMidTurnContext: midTurnUserContext.length ? [] : pendingMidTurn,
          status: 'running',
          runPhase: 'preparing',
          ...(attemptId ? { activeRunId: attemptId } : {}),
          runAttempt: {
            runId,
            inputMessageIds: message ? [message.id] : [],
            ...(subagentInputs.length ? { subagentInputs } : {}),
            ...(midTurnUserContext.length ? { midTurnUserContext } : {}),
            promptAccepted: false,
            ...(message?.turnSettings ? { turnSettings: message.turnSettings } : {}),
          },
          ...(message ? { queue, messages: [...t.messages, message] } : {}),
        }
      },
      undefined,
      attemptId
        ? { id: `start:${attemptId}`, taskId: id, attemptId, kind: 'start', state: 'pending' }
        : undefined,
    )
  }
  setPaused(id: string, messageId: string, paused: boolean) {
    const task = this.store.taskSummary(id)
    if (task.archived || task.archivedAt)
      throw new HttpError(400, 'Restore this task before changing its queue')
    const message = task.queue?.find((item) => item.id === messageId)
    if (!message)
      throw new HttpError(409, 'This message already started or was removed', {
        mutationRejected: true,
      })
    if (message.steering) throw new HttpError(409, 'This message is being delivered to the agent')
    if (!!message.paused === paused) return
    if (!paused) {
      this.validateSettings(id, message.turnSettings)
      if (message.plan) this.validatePlan(id, message.turnSettings, message.review)
    }
    // Resuming a message that waits for review accepts the access that its turn has now.
    const reviewed = !paused && message.accessReview ? this.accessFor(id, message) : undefined
    this.store.updateTask(id, (task) => ({
      ...task,
      queue: task.queue?.map((item) =>
        item.id === messageId
          ? {
              ...item,
              paused: paused || undefined,
              ...(reviewed ? { accessAtQueue: reviewed, accessReview: undefined } : {}),
            }
          : item,
      ),
    }))
    this.activity?.add('queue', id, paused ? 'Queued message paused' : 'Queued message resumed', {
      messageId,
    })
  }
  move(
    id: string,
    messageId: string,
    beforeMessageId: string | null,
    expectedMessageIds?: string[],
  ) {
    const task = this.store.taskSummary(id)
    if (task.archived || task.archivedAt)
      throw new HttpError(409, 'Restore this task before changing its queue', {
        mutationRejected: true,
      })
    const queue = [...(task.queue ?? [])]
    if (
      expectedMessageIds &&
      (expectedMessageIds.length !== queue.length ||
        queue.some((message, index) => message.id !== expectedMessageIds[index]))
    )
      throw new HttpError(
        409,
        'The queue changed. Check its order before moving this message again.',
        { mutationRejected: true },
      )
    if (queue.some((message) => message.steering))
      throw new HttpError(409, 'Wait until the current message is delivered before reordering', {
        mutationRejected: true,
      })
    const index = queue.findIndex((message) => message.id === messageId)
    if (index < 0)
      throw new HttpError(409, 'This message already started or was removed', {
        mutationRejected: true,
      })
    if (beforeMessageId !== null && !queue.some((message) => message.id === beforeMessageId))
      throw new HttpError(409, 'The queue changed while dragging. Try again.', {
        mutationRejected: true,
      })
    if (messageId === beforeMessageId) return
    const [message] = queue.splice(index, 1)
    const target =
      beforeMessageId === null
        ? queue.length
        : queue.findIndex((item) => item.id === beforeMessageId)
    if (target === index) return
    queue.splice(target, 0, message)
    this.store.updateTask(id, (task) => ({ ...task, queue, checkoutLocked: true }))
    this.activity?.add('queue', id, 'Queue reordered', { messageId, beforeMessageId })
  }
  stageTemplate(
    id: string,
    requestId: string,
    templateId: string,
    readSteps: () => readonly string[],
  ) {
    return this.store.applyQueueRequest(id, `template:${requestId}`, templateId, () => {
      const task = this.store.taskSummary(id)
      if (task.machineHandoff || task.archived || task.archivedAt)
        throw new HttpError(409, 'Open an active thread to add a queue template.')
      if (task.queue?.some((message) => message.steering))
        throw new HttpError(
          409,
          'Wait until the steering message is delivered before applying a template.',
        )
      const steps = readSteps()
      const current = task.queue ?? []
      if (current.length + steps.length > 50)
        throw new HttpError(409, 'This template would exceed the 50-message queue limit.')
      const createdAt = new Date().toISOString()
      this.store.updateTask(id, (thread) => ({
        ...thread,
        checkoutLocked: true,
        queuePaused: true,
        queue: [
          ...current,
          ...steps.map((text) => ({
            id: randomUUID(),
            role: 'user' as const,
            source: { kind: 'user' as const },
            text,
            createdAt,
            explicitQueue: true,
          })),
        ],
      }))
    })
  }
  restore(
    id: string,
    input: {
      requestId: string
      messageId: string
      expectedText: string
      expectedTurnSettings: TurnSettings | null
      expectedDraftTurnSettings: TurnSettings | null
      expectedAttachmentIds: string[]
      /** Plan values the client saw. Older clients omit both. */
      expectedPlan?: boolean
      expectedDraftPlan?: boolean
    },
  ) {
    const receipt = createHash('sha256').update(JSON.stringify(input)).digest('hex')
    return this.store.applyQueueRequest(id, input.requestId, receipt, () => {
      const task = this.store.taskSummary(id)
      if (!sameTurnSettings(task.draftTurnSettings, input.expectedDraftTurnSettings))
        throw new HttpError(
          409,
          'The draft model settings changed. Check the composer before restoring',
        )
      const message = task.queue?.find((item) => item.id === input.messageId)
      if (!message)
        throw new HttpError(409, 'This message already started or was removed', {
          mutationRejected: true,
        })
      if (
        message.text !== input.expectedText ||
        !sameTurnSettings(message.turnSettings, input.expectedTurnSettings) ||
        JSON.stringify(message.attachments?.map((file) => file.id) ?? []) !==
          JSON.stringify(input.expectedAttachmentIds)
      )
        throw new HttpError(409, 'The queued message changed. Refresh it before restoring')
      this.change(id, 'restore', input.messageId, undefined, {
        plan: input.expectedPlan,
        draftPlan: input.expectedDraftPlan,
      })
    })
  }
  change(
    id: string,
    action: 'remove' | 'restore' | 'up' | 'down' | 'pause',
    messageId?: string,
    expectedMessageIds?: string[],
    /** Plan values the client saw when it chose to restore. Older clients omit them. */
    expectedRestorePlan?: { plan?: boolean; draftPlan?: boolean },
  ) {
    const task = this.store.taskSummary(id)
    if (action === 'pause') {
      this.store.updateTask(id, (t) => ({
        ...t,
        queuePaused: true,
        restartRecovery: t.restartRecovery ? { ...t.restartRecovery, automatic: false } : undefined,
      }))
      return
    }
    if (action === 'up' || action === 'down') {
      const queue = task.queue ?? []
      const index = queue.findIndex((message) => message.id === messageId)
      if (index < 0) throw new HttpError(409, 'This message already started or was removed')
      const before =
        action === 'up'
          ? (queue[Math.max(0, index - 1)]?.id ?? null)
          : (queue[index + 2]?.id ?? null)
      this.move(id, queue[index].id, before, expectedMessageIds)
      return
    }
    const queue = [...(task.queue ?? [])],
      index = queue.findIndex((m) => m.id === messageId)
    if (index < 0)
      throw new HttpError(409, 'This message already started or was removed', {
        mutationRejected: true,
      })
    if ((action === 'remove' || action === 'restore') && queue[index].steering)
      throw new HttpError(409, 'This message is being delivered to the agent')
    if (action === 'restore') {
      const plan = !!queue[index].plan
      const draftPlan = !!task.draftPlan
      const expected = expectedRestorePlan ?? {}
      if (expected.draftPlan !== undefined && draftPlan !== expected.draftPlan)
        throw new HttpError(409, 'Plan mode changed in the composer. Check it before restoring')
      if (expected.plan !== undefined && plan !== expected.plan)
        throw new HttpError(409, 'The queued message changed. Refresh it before restoring')
      // A client that did not report Plan cannot have seen it, so its restore must not change it.
      if ((expected.plan === undefined || expected.draftPlan === undefined) && plan !== draftPlan)
        throw new HttpError(
          409,
          'Plan mode differs between the composer and this queued message. Update Dovo on this device, or match Plan in the composer, then restore again',
        )
      if (
        (task.draft.trim() || task.draftAttachments?.length) &&
        !sameTurnSettings(queue[index].turnSettings, task.draftTurnSettings)
      )
        throw new HttpError(
          409,
          'Clear the composer before restoring a message with different model settings',
        )
      if (
        (task.draft.trim() || task.draftAttachments?.length) &&
        !!queue[index].plan !== !!task.draftPlan
      )
        throw new HttpError(
          409,
          'Clear the composer before restoring a message with a different plan mode',
        )
      const ids = new Set(
        [...(task.draftAttachments ?? []), ...(queue[index].attachments ?? [])].map(
          (file) => file.id,
        ),
      )
      if (ids.size > MAX_ATTACHMENTS)
        throw new HttpError(
          409,
          'Restoring this message would exceed the five-file draft limit. Remove draft attachments first; the queued message is unchanged.',
        )
    }
    const removed = action === 'remove' || action === 'restore' ? queue[index] : undefined
    if (removed) queue.splice(index, 1)
    this.store.updateTask(
      id,
      (t) => ({
        ...t,
        queue,
        ...(action === 'restore' && removed
          ? {
              draft: [t.draft, removed.text].filter(Boolean).join('\n\n'),
              draftTurnSettings: removed.turnSettings ?? null,
              draftPlan: removed.plan || undefined,
              draftAttachments: [
                ...(t.draftAttachments ?? []),
                ...(removed.attachments ?? []).filter(
                  (file) => !t.draftAttachments?.some((draft) => draft.id === file.id),
                ),
              ],
            }
          : {}),
        checkoutLocked: true,
        restartRecovery:
          !queue.length && t.restartRecovery?.kind === 'queue' ? undefined : t.restartRecovery,
      }),
      removed && !this.store.taskSubmission(id, removed.id)
        ? {
            id: removed.id,
            fingerprint: fingerprint(
              removed.text,
              removed.attachments ?? [],
              removed.turnSettings,
              removed.plan,
            ),
          }
        : undefined,
    )
    this.activity?.add('queue', id, `Queued message ${action}`, { messageId })
  }
}
