import {
  createRuntimeClient,
  hasUnviewedTaskCompletion,
  responses,
  runtimeComputerName,
  taskInputOwner,
  taskNotificationEvents,
  taskNotificationStates,
  enqueueTaskNotices,
  taskSectionIndicators,
  taskNoticeInput,
  taskNoticeStillWaiting,
  type TaskNotice,
  type TaskState,
  type NotificationTarget,
} from '@dovo/protocol'
import type { InputPreviewBridge, InputPreviewItem } from '@dovo/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  isNotificationMuted,
  readAppPreferences,
  useAppPreferences,
  type RuntimeOverview,
  type Task,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { playSkinSoundLazy } from '@dovo/studio-core/skin-audio-defaults'
import { systemNotificationAllowed } from './notification-filter'
import { useSelectedWorkspace } from './workspace-selector'
export {
  taskNotificationEvents,
  taskNotificationStates,
  enqueueTaskNotices,
  taskSectionIndicators,
  type TaskNotice,
  type TaskState,
  type NotificationTarget,
} from '@dovo/protocol'

const selectRuntimes = (store: WorkspaceContextValue) => store.runtimes

// Notification triggers and section indicators never depend on streamed assistant message text.
const notificationTaskKeys = new WeakMap<Task, string>()
function notificationTaskKey(task: Task): string {
  let key = notificationTaskKeys.get(task)
  if (key === undefined) {
    key = JSON.stringify([
      task.id,
      task.title,
      task.status,
      task.archived,
      task.archivedAt,
      task.example,
      hasUnviewedTaskCompletion(task),
      task.delegation?.parentTaskId,
      task.spawnParent?.threadId,
      task.sideThread?.parentTaskId,
      task.bot?.role,
      task.botJob?.runId,
      task.botJob?.botId,
      task.pullStatus?.state,
      task.pullStatus?.checks,
      task.pullStatus?.number,
      task.threadWatches?.map((watch) => [
        watch.runtimeId,
        watch.threadId,
        watch.delegated,
        watch.status,
        watch.offline,
        watch.paused,
        watch.snapshot?.phase,
        watch.snapshot?.humanInputs?.map((input) => `${input.kind}:${input.id}`),
        watch.snapshot?.questions?.length,
      ]),
    ])
    notificationTaskKeys.set(task, key)
  }
  return key
}
function sameIdList(
  a: readonly { id: string; taskId?: string; status?: string; reviewedAt?: string }[] | undefined,
  b: readonly { id: string; taskId?: string; status?: string; reviewedAt?: string }[] | undefined,
): boolean {
  if (a === b) return true
  const left = a ?? []
  const right = b ?? []
  return (
    left.length === right.length &&
    left.every(
      (item, i) =>
        item.id === right[i]?.id &&
        item.taskId === right[i]?.taskId &&
        item.status === right[i]?.status &&
        item.reviewedAt === right[i]?.reviewedAt,
    )
  )
}
function sameNotificationRuntimes(
  a: readonly RuntimeOverview[],
  b: readonly RuntimeOverview[],
): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const left = a[i]!
    const right = b[i]!
    if (left === right) continue
    if (left.profile !== right.profile || left.connected !== right.connected) return false
    const ls = left.snapshot
    const rs = right.snapshot
    if (ls === rs) continue
    if (!ls || !rs) return false
    if (
      ls.runtimeHost !== rs.runtimeHost ||
      !sameIdList(ls.approvals, rs.approvals) ||
      !sameIdList(ls.questions, rs.questions) ||
      !sameIdList(ls.secureInputs, rs.secureInputs) ||
      !sameIdList(ls.runs, rs.runs)
    )
      return false
    const lt = ls.workspace.tasks
    const rt = rs.workspace.tasks
    if (lt !== rt) {
      if (lt.length !== rt.length) return false
      for (let j = 0; j < lt.length; j++) {
        const lTask = lt[j]!
        const rTask = rt[j]!
        if (lTask !== rTask && notificationTaskKey(lTask) !== notificationTaskKey(rTask))
          return false
      }
    }
  }
  return true
}

/** Settings → General → Notifications: tell the user while Dovo is in the background. */
export function useTaskNotifications(
  onOpen: (target: NotificationTarget) => void,
  preview?: InputPreviewBridge,
  activeTarget?: NotificationTarget,
  enabled = true,
  browserMode = false,
) {
  const [notices, setNotices] = useState<TaskNotice[]>([])
  const notice = notices[0]
  const runtimes = useSelectedWorkspace(selectRuntimes, sameNotificationRuntimes)
  const preferences = useAppPreferences()
  const lastPreviewSignature = useRef('')
  useEffect(() => {
    if (!enabled || !preview) {
      lastPreviewSignature.current = ''
      return
    }
    const items: InputPreviewItem[] = []
    for (const entry of runtimes) {
      const snapshot = entry.snapshot
      if (!snapshot) continue
      for (const request of [
        ...snapshot.questions
          .filter((question) => question.routing !== 'parent')
          .map((value) => ({ kind: 'question' as const, value })),
        ...snapshot.approvals.map((value) => ({ kind: 'approval' as const, value })),
      ])
        items.push({
          runtimeId: entry.profile.id,
          runtimeName: runtimeComputerName(entry),
          parentTaskId: taskInputOwner(snapshot.workspace.tasks, request.value.taskId),
          taskTitle:
            (taskInputOwner(snapshot.workspace.tasks, request.value.taskId) !== request.value.taskId
              ? 'Child thread · '
              : '') +
            (snapshot.workspace.tasks.find((task) => task.id === request.value.taskId)?.title ??
              'Task'),
          connection: entry.profile.connection,
          connected: entry.connected,
          request,
        })
    }
    const signature = JSON.stringify([preferences.inputPreview, browserMode, items])
    if (signature === lastPreviewSignature.current) return
    lastPreviewSignature.current = signature
    void preview
      .sync({ enabled: preferences.inputPreview, showWhileFocused: browserMode, items })
      .catch((error: unknown) => {
        lastPreviewSignature.current = ''
        console.error('Could not update input preview', error)
      })
  }, [runtimes, preview, preferences.inputPreview, enabled, browserMode])
  useEffect(
    () => preview?.onOpenThread((target) => onOpen({ ...target, viewId: 'tasks' })),
    [preview, onOpen],
  )
  // #16: Keep macOS Dock badge, Windows taskbar overlay, and OS badge count in sync with waiting agents.
  const waitingAttentionCount = useMemo(() => {
    if (!enabled) return 0
    let count = 0
    for (const entry of runtimes) {
      const snap = entry.snapshot
      if (!snap) continue
      count += snap.approvals.length
      count += snap.questions.filter((q) => q.routing !== 'parent').length
      count += snap.secureInputs?.length ?? 0
    }
    return count
  }, [enabled, runtimes])
  useEffect(() => {
    const dovo = (window as { dovo?: { setAttentionBadge?: (count: number) => Promise<void> } })
      .dovo
    if (!dovo?.setAttentionBadge) return
    void dovo.setAttentionBadge(waitingAttentionCount).catch(() => {})
    return () => {
      void dovo.setAttentionBadge?.(0).catch(() => {})
    }
  }, [waitingAttentionCount])
  // #17: Handle native Electron OS notification Allow once / Deny buttons & click-to-open.
  const runtimesRef = useRef(runtimes)
  runtimesRef.current = runtimes
  useEffect(() => {
    if (!enabled) return
    const dovo = (
      window as {
        dovo?: {
          onApprovalAction?: (
            cb: (action: {
              runtimeId: string | null
              approvalId: string
              taskId: string
              decision: 'approve' | 'deny'
            }) => void,
          ) => () => void
          onNotificationOpen?: (
            cb: (target: { runtimeId: string | null; taskId: string; approvalId?: string }) => void,
          ) => () => void
        }
      }
    ).dovo
    const offAction = dovo?.onApprovalAction?.((action) => {
      const entry = runtimesRef.current.find((item) => item.profile.id === action.runtimeId)
      if (!entry?.connected) return
      void createRuntimeClient(entry.profile.connection)
        .request(
          '/api/approvals',
          {
            id: action.approvalId,
            allow: action.decision === 'approve',
            decision: action.decision,
          },
          responses.ok,
        )
        .catch((error: unknown) => console.error('Could not submit notification approval', error))
    })
    const offOpen = dovo?.onNotificationOpen?.((target) => {
      if (!target.runtimeId) return
      onOpen({
        runtimeId: target.runtimeId,
        viewId: 'tasks',
        entityId: target.taskId,
        ...(target.approvalId
          ? { threadRequest: { id: target.taskId, kind: 'approval', requestId: target.approvalId } }
          : {}),
      })
    })
    return () => {
      offAction?.()
      offOpen?.()
    }
  }, [enabled, onOpen])
  const previous = useRef<Map<string, TaskState> | null>(null)
  const background = useRef(
    new Map<string, { notification: Notification; input: NonNullable<TaskNotice['input']> }>(),
  )
  useEffect(
    () => () => {
      for (const { notification } of background.current.values()) notification.close()
      background.current.clear()
    },
    [],
  )
  useEffect(() => {
    if (!enabled) {
      previous.current = null
      setNotices([])
      for (const { notification } of background.current.values()) notification.close()
      background.current.clear()
      return
    }
    const current = taskNotificationStates(runtimes)
    const before = previous.current
    previous.current = current
    for (const [key, { notification, input }] of background.current) {
      if (taskNoticeStillWaiting(current, input)) continue
      background.current.delete(key)
      notification.close()
    }
    const focused = !document.hidden && document.hasFocus()
    const events = before ? taskNotificationEvents(before, current) : []
    const appPreferences = readAppPreferences()
    if (
      events.length &&
      appPreferences.skinAudio &&
      (appPreferences.skinAudioVolume ?? 0.5) > 0 &&
      !isNotificationMuted(appPreferences)
    ) {
      const cue = events.some((event) => event.kind === 'input')
        ? 'input'
        : events.some((event) => event.kind === 'failed' || event.kind === 'checks-failed')
          ? 'error'
          : 'done'
      playSkinSoundLazy(cue, {
        skin: appPreferences.skin ?? 'none',
        customSkins: appPreferences.customSkins ?? [],
        volume: appPreferences.skinAudioVolume ?? 0.5,
      })
    }
    setNotices((pending) => {
      if (!appPreferences.inAppNotifications) return pending.length ? [] : pending
      const next = enqueueTaskNotices(pending, focused ? events : [], activeTarget, current)
      return next.length === pending.length && next.every((item, index) => item === pending[index])
        ? pending
        : next
    })
    if (!before || focused) return
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const { notifySound } = appPreferences
    for (const event of events) {
      if (!systemNotificationAllowed(event, appPreferences)) continue
      const subject = event.automation ? 'Automation' : 'Task'
      const input = taskNoticeInput(event)
      const dovo = (
        window as {
          dovo?: {
            notifyApproval?: (payload: {
              title: string
              body: string
              runtimeId: string | null
              approvalId: string
              taskId: string
              silent?: boolean
            }) => Promise<boolean>
          }
        }
      ).dovo
      if (
        event.kind === 'input' &&
        event.target.threadRequest?.kind === 'approval' &&
        event.target.threadRequest.requestId &&
        dovo?.notifyApproval
      ) {
        void dovo
          .notifyApproval({
            title: event.automation ? 'Automation needs approval' : 'Needs your approval',
            body: event.title,
            runtimeId: event.target.runtimeId,
            approvalId: event.target.threadRequest.requestId,
            taskId: event.target.entityId ?? '',
            silent: !notifySound,
          })
          .catch(() => {})
        continue
      }
      const notification = new Notification(
        event.kind === 'checks-passed'
          ? 'Pull request checks passed'
          : event.kind === 'checks-failed'
            ? 'Pull request checks failed'
            : event.kind === 'input'
              ? event.automation
                ? 'Automation needs review'
                : 'Needs your input'
              : event.kind === 'failed'
                ? `${subject} failed`
                : `${subject} finished`,
        { body: event.title, tag: event.key, silent: !notifySound },
      )
      if (input) background.current.set(event.key, { notification, input })
      notification.onclose = () => {
        if (background.current.get(event.key)?.notification === notification)
          background.current.delete(event.key)
      }
      notification.onclick = () => {
        const current = previous.current
        if (input && (!current || !taskNoticeStillWaiting(current, input))) return
        window.focus()
        notification.close()
        onOpen(event.target)
      }
    }
  }, [
    runtimes,
    onOpen,
    activeTarget?.runtimeId,
    activeTarget?.viewId,
    activeTarget?.entityId,
    enabled,
    preferences.inAppNotifications,
  ])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotices((pending) => pending.slice(1)), 8000)
    return () => clearTimeout(timer)
  }, [notice])
  const sectionIndicators = useMemo(
    () => taskSectionIndicators(runtimes, notices),
    [runtimes, notices],
  )
  return {
    notice,
    pendingCount: notices.length,
    sectionIndicators,
    dismiss: () => setNotices((pending) => pending.slice(1)),
  }
}
