import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRef, useState } from 'react'
import { View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import { router } from 'expo-router'
import { Schema } from 'effect'
import {
  mutableStruct,
  bringBackSideThreadResultSchema,
  promoteSubthreadResultSchema,
  sideThreadRequest,
  type SideThreadRequest,
  sideThreadAttentionTarget,
  responses,
  threadChildren,
  sideThreadPeers,
  type Task,
} from '@dovo/protocol'
import * as runtimeProvider from '../../../runtime/connection/provider'
import type { Runtime } from '../../../runtime/connection/context'
import { sameArrayBy, useSelectedRuntime } from '../../../runtime/connection/selector'
import { taskHref, type OpenThreadInInspector } from '../../../shell/task-route'
import { ChildThreadName } from '../../detail/child-thread-name'
import { Action } from '../../../ui/controls/action'
import { useAction } from '../../../ui/controls/use-action'
import { Text } from '../../../ui/content/text'
import { Sheet, type SheetHandle } from '../../../ui/layout/sheet'
import { useTheme } from '../../../ui/theme'
import {
  appendRuntimeDraft,
  prepareRuntimeSideThread,
  finishRuntimeSideThread,
} from '../../draft/runtime-drafts'
import { useOperationGuard } from '../../../runtime/state/use-operation-guard'

const resultSchema = mutableStruct({ id: Schema.String })

type ChildWithRequest = {
  row: ReturnType<typeof threadChildren<Task>>[number]
  local: boolean
  target: SideThreadRequest | undefined
}
type AgentSideChatsSlice = {
  runtimeId: string | undefined
  profile: Runtime['profile']
  connected: boolean
  call: Runtime['call']
  legacyDraftRuntimeId: Runtime['legacyDraftRuntimeId']
  canCreate: boolean
  children: ChildWithRequest[]
}

const sameChildWithRequest = (a: ChildWithRequest, b: ChildWithRequest) =>
  a.local === b.local &&
  a.row.task === b.row.task &&
  a.row.runtimeId === b.row.runtimeId &&
  a.row.runtimeIdentity === b.row.runtimeIdentity &&
  a.row.mention === b.row.mention &&
  a.row.mentionSourceTitle === b.row.mentionSourceTitle &&
  a.target?.kind === b.target?.kind &&
  a.target?.requestId === b.target?.requestId

const sameAgentSideChatsSlice = (a: AgentSideChatsSlice, b: AgentSideChatsSlice) =>
  a.runtimeId === b.runtimeId &&
  a.profile === b.profile &&
  a.connected === b.connected &&
  a.call === b.call &&
  a.legacyDraftRuntimeId === b.legacyDraftRuntimeId &&
  a.canCreate === b.canCreate &&
  sameArrayBy(a.children, b.children, sameChildWithRequest)

export function AgentSideChats({
  task,
  inline,
  onClose,
  onReadOnly,
  onOpenChild,
}: {
  task: Task
  inline?: boolean
  onClose: () => void
  onReadOnly: () => void
  onOpenChild?: OpenThreadInInspector
}) {
  const uiText = useInterfaceText()

  const {
    runtimeId: activeRuntimeIdentity,
    profile,
    connected,
    call,
    legacyDraftRuntimeId,
    canCreate,
    children,
  } = useSelectedRuntime(
    runtimeProvider,
    (runtime: Runtime): AgentSideChatsSlice => {
      const snap = runtime.snapshot
      const repository = snap?.workspace.repositories.find((item) => item.id === task.repositoryId)
      const list = threadChildren(
        [
          {
            runtimeId: runtime.profile?.id ?? null,
            runtimeIdentity: snap?.runtimeId,
            tasks: snap?.workspace.tasks ?? [],
          },
          ...sideThreadPeers(runtime.overviews ?? [], snap?.runtimeId).flatMap((source) =>
            source.profile.id !== runtime.profile?.id && source.snapshot
              ? [
                  {
                    runtimeId: source.profile.id,
                    runtimeIdentity: source.snapshot.runtimeId,
                    tasks: source.snapshot.workspace.tasks,
                  },
                ]
              : [],
          ),
        ],
        { id: task.id, runtimeId: runtime.profile?.id ?? null, runtimeIdentity: snap?.runtimeId },
      )
      return {
        runtimeId: snap?.runtimeId,
        profile: runtime.profile,
        connected: runtime.connected,
        call: runtime.call,
        legacyDraftRuntimeId: runtime.legacyDraftRuntimeId,
        canCreate: !!repository && (!repository.kind || repository.kind === 'scratch'),
        children: list.map((row) => {
          const local =
            row.runtimeId === runtime.profile?.id && row.runtimeIdentity === snap?.runtimeId
          const source = local
            ? snap
            : runtime.overviews?.find((entry) => entry.profile.id === row.runtimeId)?.snapshot
          return {
            row,
            local,
            target: sideThreadRequest(source, row.task.id),
          }
        }),
      }
    },
    sameAgentSideChatsSlice,
  )
  const current = useOperationGuard(
    JSON.stringify([profile?.id, profile?.connection.address, activeRuntimeIdentity, task.id]),
  )
  const { styles } = useTheme()
  const action = useAction()
  const sheet = useRef<SheetHandle>(null)
  const childId = useRef(randomUUID())
  const open = (
    id: string,
    runtimeId: string | null | undefined,
    runtimeIdentity?: string,
    target?: SideThreadRequest,
  ) => {
    if (!runtimeId || !current()) return
    const href = taskHref(
      runtimeId,
      id,
      target?.kind === 'input' ? target.requestId : undefined,
      undefined,
      runtimeIdentity,
      undefined,
      target?.kind === 'approval' ? target.requestId : undefined,
    )
    if (onOpenChild?.(href)) return
    sheet.current?.dismiss(() => {
      if (current()) router.push(href)
    })
  }
  return (
    <Sheet
      ref={sheet}
      presentation={inline ? 'inline' : 'sheet'}
      title={uiText(task.bot ? 'Side threads' : 'Side chats')}
      onClose={onClose}
      busy={action.busy}
    >
      {!children.length && (
        <Text style={styles.muted}>
          <InterfaceText>
            {
              'Work with an agent in its own conversation and checkout. Bring completed results back when you choose.'
            }
          </InterfaceText>
        </Text>
      )}
      <Action
        label={uiText('New side chat')}
        disabled={
          !connected ||
          !profile ||
          action.busy ||
          !!task.archivedAt ||
          !!task.sideThread ||
          !canCreate
        }
        onPress={() =>
          action.act(async () => {
            if (!profile) return
            const id = await prepareRuntimeSideThread(
              profile.id,
              task.id,
              childId.current,
              '',
              task.draft ?? '',
              legacyDraftRuntimeId,
            )
            if (!current()) return
            const result = await call(
              '/api/tasks/side-thread/create',
              { id: task.id, childId: id },
              resultSchema,
            )
            await finishRuntimeSideThread(profile.id, task.id, id)
            open(result.id, profile.id, activeRuntimeIdentity)
          })
        }
      />
      <Action secondary label={uiText('Read-only chat')} onPress={onReadOnly} />
      {!!task.sideThread && (
        <Text style={styles.muted}>
          <InterfaceText>{'Start another side chat from the main thread.'}</InterfaceText>
        </Text>
      )}
      {!canCreate && (
        <Text style={styles.muted}>
          <InterfaceText>
            {'Agent side chats need a Git project or General workspace.'}
          </InterfaceText>
        </Text>
      )}
      {!children.length && (
        <Text style={styles.muted}>
          <InterfaceText>{'Your agent side chats will appear here.'}</InterfaceText>
        </Text>
      )}
      {children.map(({ row, local, target }) => {
        const { task: child, runtimeId, runtimeIdentity, mention, mentionSourceTitle } = row
        const attention = target?.kind
        const label =
          attention === 'approval'
            ? 'Needs approval'
            : attention === 'input'
              ? 'Needs answer'
              : child.archivedAt
                ? 'Archived'
                : child.archived
                  ? 'Settled'
                  : child.status
        const unused =
          local &&
          !!child.sideThread &&
          child.status === 'draft' &&
          !child.turns?.length &&
          !child.activeRunId &&
          !child.queue?.length &&
          !attention
        return (
          <View key={JSON.stringify([runtimeId, child.id])} style={{ gap: 2 }}>
            <Action
              secondary
              label={`${child.title} · ${label}`}
              disabled={!profile || action.busy}
              onPress={() => open(child.id, runtimeId, runtimeIdentity, target)}
            />
            <ChildThreadName
              key={JSON.stringify([runtimeId, child.id])}
              child={child}
              runtimeId={runtimeId}
              runtimeIdentity={runtimeIdentity}
            />
            {child.botConversation && (
              <Text style={styles.muted}>{uiText('Saved Bot conversation')}</Text>
            )}
            {mention && !mention.sourceRuntimeId && (
              <Text style={styles.muted}>
                {mentionSourceTitle
                  ? uiText('Saved from {value0}', { value0: mentionSourceTitle })
                  : uiText('Bot mention copy')}
              </Text>
            )}
            {unused && !child.archivedAt && (
              <Action
                destructive
                secondary
                label={uiText('Discard {value0}', { value0: child.title })}
                disabled={!connected || action.busy}
                onPress={() =>
                  action.act(() =>
                    call('/api/tasks/side-thread/discard', { id: child.id }, responses.ok),
                  )
                }
              />
            )}
          </View>
        )
      })}
      {!!action.error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {action.error}
        </Text>
      )}
    </Sheet>
  )
}

/** Uses the ordinary task screen for models, tools, approvals and cancellation. */
export function SideThreadActions({
  task,
  onReview,
  onBringBack,
}: {
  task: Task
  onReview?: () => void
  onBringBack?: (id: string) => boolean
}) {
  const uiText = useInterfaceText()

  const {
    runtimeId,
    profile,
    connected,
    call,
    legacyDraftRuntimeId,
    parent,
    subthreadPromotionSupported,
  } = useSelectedRuntime(runtimeProvider, (runtime: Runtime) => ({
    runtimeId: runtime.snapshot?.runtimeId,
    profile: runtime.profile,
    connected: runtime.connected,
    call: runtime.call,
    legacyDraftRuntimeId: runtime.legacyDraftRuntimeId,
    parent: runtime.snapshot?.workspace.tasks.find(
      (item) => item.id === task.sideThread?.parentTaskId,
    ),
    subthreadPromotionSupported: runtime.snapshot?.subthreadPromotionSupported === true,
  }))
  const { styles } = useTheme()
  const action = useAction()
  const promoteAction = useAction()
  const [delivered, setDelivered] = useState('')
  const current = useOperationGuard(
    JSON.stringify([profile?.id, profile?.connection.address, runtimeId, task.id]),
  )
  if (!task.sideThread) return null
  const latest = task.turns?.at(-1)
  const hasResult =
    latest?.status === 'completed' &&
    task.messages.findIndex((message) => message.id === latest.assistantId) >=
      task.sideThread.contextMessageCount
  const reason =
    !connected || !profile
      ? 'Connect to bring results back.'
      : !parent
        ? 'The parent thread is unavailable.'
        : parent.archivedAt || task.archivedAt
          ? 'Restore the archived thread before bringing results back.'
          : parent.status === 'running' || parent.queue?.length || parent.subagentInbox?.length
            ? 'Available when the parent is idle with an empty queue.'
            : task.status === 'running' || task.queue?.length || task.subagentInbox?.length
              ? 'Wait for this side chat to finish.'
              : !hasResult
                ? 'Available after a finished reply.'
                : ''
  const disabled = !!reason || action.busy
  const alreadyBroughtBack = !!latest && task.sideThread.broughtBackThrough === latest.id
  return (
    <>
      {task.sideThread.source === 'head' && (
        <Text style={[styles.muted, { paddingHorizontal: 12 }]}>
          <InterfaceText>
            {'Committed files only · parent’s in-progress edits were excluded.'}
          </InterfaceText>
        </Text>
      )}
      {task.sideThread.source === 'scratch' && (
        <Text style={[styles.muted, { paddingHorizontal: 12 }]}>
          <InterfaceText>{'General side chat · starts with an empty directory.'}</InterfaceText>
        </Text>
      )}
      <Action
        secondary
        label={
          action.busy
            ? uiText('Bringing back…')
            : alreadyBroughtBack
              ? uiText('Retry delivery to parent')
              : uiText('Bring back')
        }
        disabled={disabled}
        onPress={() =>
          action.act(async () => {
            const result = await call(
              '/api/tasks/side-thread/bring-back',
              { id: task.id, expectedDraft: parent?.draft },
              bringBackSideThreadResultSchema,
            )
            if (profile && current()) {
              await appendRuntimeDraft(
                profile.id,
                result.id,
                result.text,
                parent?.draft,
                result.receiptId,
                legacyDraftRuntimeId,
              )
              if (current()) {
                setDelivered(result.receiptId)
                if (!onBringBack?.(result.id)) router.replace(taskHref(profile.id, result.id))
              }
            }
          })
        }
      />
      {!!reason && <Text style={[styles.muted, { paddingHorizontal: 12 }]}>{reason}</Text>}
      {!!delivered && (
        <Text accessibilityRole="status" style={styles.muted}>
          <InterfaceText>{'Brought back to the parent draft.'}</InterfaceText>
        </Text>
      )}
      {!!onReview && task.sideThread.source !== 'scratch' && (
        <Action secondary label={uiText('Review side-chat changes')} onPress={onReview} />
      )}
      {subthreadPromotionSupported && (
        <Action
          secondary
          label={promoteAction.busy ? uiText('Promoting…') : uiText('Promote to normal thread')}
          disabled={!connected || promoteAction.busy || task.status === 'running'}
          onPress={() =>
            promoteAction.act(async () => {
              await call(
                '/api/tasks/promote-subthread',
                { taskIds: [task.id] },
                promoteSubthreadResultSchema,
              )
            })
          }
        />
      )}
      {(action.error || promoteAction.error) && (
        <Text accessibilityRole="alert" style={styles.error}>
          {action.error || promoteAction.error}
        </Text>
      )}
    </>
  )
}

export function useSideChatNeedsAttention(taskId: string) {
  return useSelectedRuntime(
    runtimeProvider,
    (runtime) =>
      !!runtime.profile && !!sideThreadAttentionTarget(runtime.snapshot, taskId, runtime.overviews),
  )
}

export function SideChatAttention({
  task,
  onOpenChild,
}: {
  task: Task
  onOpenChild?: OpenThreadInInspector
}) {
  const uiText = useInterfaceText()

  const {
    profileId,
    runtimeIdentity,
    kind,
    targetId,
    requestId,
    ownerRuntimeId,
    ownerRuntimeIdentity,
  } = useSelectedRuntime(runtimeProvider, (runtime) => {
    const target = sideThreadAttentionTarget(runtime.snapshot, task.id, runtime.overviews)
    return {
      profileId: runtime.profile?.id,
      runtimeIdentity: runtime.snapshot?.runtimeId,
      kind: target?.kind,
      targetId: target?.id,
      requestId: target?.requestId,
      ownerRuntimeId: target?.owner?.runtimeId,
      ownerRuntimeIdentity: target?.owner?.runtimeIdentity,
    }
  })
  const { styles } = useTheme()
  if (!kind || !targetId || !profileId) return null
  return (
    <View
      style={{
        paddingHorizontal: 12,
        gap: 4,
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
      }}
    >
      <Text accessibilityRole="status" style={styles.muted}>
        <InterfaceText
          values={{ value0: kind === 'approval' ? uiText('approval') : uiText('an answer') }}
        >
          {'Side chat needs {value0}.'}
        </InterfaceText>
      </Text>
      <Action
        secondary
        label={kind === 'approval' ? uiText('Open approval') : uiText('Open question')}
        onPress={() => {
          const href = taskHref(
            ownerRuntimeId ?? profileId,
            targetId,
            kind === 'input' ? requestId : undefined,
            undefined,
            ownerRuntimeIdentity ?? runtimeIdentity,
            undefined,
            kind === 'approval' ? requestId : undefined,
          )
          if (!onOpenChild?.(href)) router.push(href)
        }}
      />
    </View>
  )
}
