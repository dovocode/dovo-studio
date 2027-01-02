import type { Task } from '../workspace.js'
import { compareTimestampsDescending } from '../conversation/workflow/subagents.js'
import { taskIsWorking, threadStatusTimestamp } from './task-working.js'
import {
  compareThreadWatchSources,
  type ThreadWatchSummary,
  type ThreadNativeAgent,
  type ThreadWatchEntry,
} from './thread-watches.js'
import type { TaskMetadata } from './task-summary.js'
import { approvalRequestText, questionRequestText } from './input-request-text.js'
import { taskFailureVersion, threadFailureKey, threadNativeAgents } from './subagent-failures.js'
import type { RuntimeSnapshot } from '../runtime/connection/runtime.js'
import {
  botInvocationParent,
  botProjectThread,
  invokedBotId,
  spawnedThreadWatch,
} from './thread-parent.js'

export type ThreadTreeEntry = {
  key: string
  task: TaskMetadata & Pick<Task, 'turns'>
  needsInput: boolean
  projectName: string
  source: {
    runtimeId: string | null
    name: string
    online: boolean
    snapshot: Pick<RuntimeSnapshot, 'runtimeId' | 'questions' | 'approvals' | 'secureInputs'> | null
  }
}
const taskCollectionKey = (runtimeId: string | null, threadId: string) =>
  JSON.stringify([runtimeId, threadId])

export type NestedThread = {
  statusAt?: string
  completionViewed?: boolean
  settled?: boolean
  archived?: boolean
  executedModel?: string
  requestedProvider?: string
  requestedModel?: string
  requestedEffort?: string
  reportedEffort?: string
  key: string
  runtimeId: string | null
  runtimeIdentity?: string
  threadId: string
  title: string
  projectName?: string
  repositoryId?: string
  projectIdentity?: string
  projectKind?: 'scratch' | 'project'
  /** Presentation-only native row: threadId continues to identify its owning Studio thread. */
  nativeAgentKey?: string
  nativeAgents?: readonly ThreadNativeAgent[]
  nativeAgentOverflow?: ThreadWatchEntry['nativeAgentOverflow']
  /** Linked work appears under the disclosure without changing its owning parent or root. */
  linkedThreads?: readonly NestedThread[]
  needsInput?: boolean
  approvals?: number
  questions?: number
  otherInputs?: number
  /** What this thread itself waits for: the command, file or question of its first request. */
  inputText?: string
  partial?: boolean
  failureKey?: string
  activity?: string
  computerName: string
  phase:
    | 'connecting'
    | 'draft'
    | 'running'
    | 'waiting'
    | 'needs-input'
    | 'completed'
    | 'failed'
    | 'stopped'
    | 'stopping'
    | 'review'
  online: boolean
  paused: boolean
  lastSuccessAt?: string
  children: NestedThread[]
}

type ThreadInputs = Pick<NestedThread, 'approvals' | 'questions' | 'otherInputs' | 'inputText'>

function indexThreadInputs(snapshot: ThreadTreeEntry['source']['snapshot']) {
  const inputs = new Map<string, ThreadInputs>()
  const add = (
    taskId: string,
    kind: Exclude<keyof ThreadInputs, 'inputText'>,
    inputText?: string,
  ) => {
    const current = inputs.get(taskId)
    inputs.set(taskId, {
      ...current,
      [kind]: (current?.[kind] ?? 0) + 1,
      inputText: current?.inputText ?? inputText,
    })
  }
  for (const request of snapshot?.approvals ?? [])
    add(request.taskId, 'approvals', approvalRequestText(request))
  for (const request of snapshot?.questions ?? [])
    if (request.routing !== 'parent') add(request.taskId, 'questions', questionRequestText(request))
  for (const request of snapshot?.secureInputs ?? []) add(request.taskId, 'otherInputs')
  return inputs
}

export function taskThreadInputSummary(
  snapshot: ThreadTreeEntry['source']['snapshot'],
  taskId: string,
) {
  return indexThreadInputs(snapshot).get(taskId)
}

function watchedThreadInputs(
  snapshot: ThreadWatchSummary['snapshot'],
  runtimeId: string | undefined,
  taskId: string,
): ThreadInputs {
  const approvals = new Set<string>()
  const otherInputs = new Set<string>()
  let inputText: string | undefined
  for (const request of snapshot?.humanInputs ?? []) {
    if (request.runtimeId !== runtimeId || request.taskId !== taskId) continue
    inputText ??= request.title
    const ids = request.kind === 'approval' ? approvals : otherInputs
    ids.add(request.id)
  }
  for (const request of snapshot?.secureInputs ?? []) {
    if (request.taskId !== taskId) continue
    inputText ??= request.title
    otherInputs.add(request.id)
  }
  // The watch protocol also uses the question kind for secure input.
  return {
    approvals: approvals.size || undefined,
    questions: undefined,
    otherInputs: otherInputs.size || undefined,
    inputText,
  }
}

function threadNode(entry: ThreadTreeEntry, inputs?: ThreadInputs): NestedThread {
  const { task, source } = entry
  const needsInput = !!inputs
  const turn = task.turns?.at(-1)
  return {
    needsInput,
    ...inputs,
    failureKey:
      task.status === 'failed'
        ? threadFailureKey(
            source.snapshot?.runtimeId ?? source.runtimeId,
            task.id,
            taskFailureVersion(task),
          )
        : undefined,
    key: entry.key,
    runtimeId: source.runtimeId,
    runtimeIdentity: source.snapshot?.runtimeId,
    threadId: task.id,
    title: task.title,
    statusAt: threadStatusTimestamp(task, turn),
    completionViewed:
      (task.status === 'review' || task.status === 'done') &&
      turn?.status === 'completed' &&
      turn.id === task.lastViewedTurnId
        ? true
        : undefined,
    settled: task.archived && !task.archivedAt ? true : undefined,
    archived: task.archivedAt ? true : undefined,
    computerName: source.name,
    projectName: entry.projectName,
    repositoryId: task.repositoryId,
    // Local workspaces have complete records; remote watch snapshots remain bounded.
    nativeAgents: threadNativeAgents(task, Infinity),
    phase: needsInput
      ? 'needs-input'
      : taskIsWorking(task)
        ? 'running'
        : task.status === 'failed'
          ? 'failed'
          : task.status === 'cancelled'
            ? 'stopped'
            : task.waitingForFeedback
              ? 'waiting'
              : task.status === 'draft'
                ? 'draft'
                : task.status === 'review'
                  ? 'review'
                  : 'completed',
    online: source.online,
    paused: false,
    children: [],
  }
}

/** Build a forest from explicit spawn relationships, never from titles or matching thread IDs. */
export function buildThreadTree<Entry extends ThreadTreeEntry>(
  entries: readonly Entry[],
  previous?: ReadonlyMap<string, NestedThread>,
  include?: (entry: Entry) => boolean,
  options: {
    includeSnapshot?: (thread: NestedThread) => boolean
    runtimeIds?: ReadonlyMap<string, string | null>
  } = {},
) {
  const inputsBySnapshot = new Map<
    ThreadTreeEntry['source']['snapshot'],
    ReturnType<typeof indexThreadInputs>
  >()
  const nodes = new Map(
    entries.map((entry) => {
      const snapshot = entry.source.snapshot
      let inputs = inputsBySnapshot.get(snapshot)
      if (!inputs) {
        inputs = indexThreadInputs(snapshot)
        inputsBySnapshot.set(snapshot, inputs)
      }
      return [entry.key, threadNode(entry, inputs.get(entry.task.id))]
    }),
  )
  const parents = new Map<string, string>()
  const identities = new Map(
    entries.flatMap((entry) =>
      entry.source.snapshot?.runtimeId
        ? [[entry.source.snapshot.runtimeId, entry.source.runtimeId] as const]
        : [],
    ),
  )
  for (const [identity, id] of options.runtimeIds ?? []) identities.set(identity, id)
  const identityByRuntime = new Map([...identities].map(([identity, id]) => [id, identity]))
  const resolveIdentity = (identity: string) =>
    identities.has(identity) ? identities.get(identity)! : identity
  // Parent links use logical identities. The selected copies may live on different computers.
  const copies = new Map<string, string>()
  const logicalCopies = new Map<string, string>()
  const entryByKey = new Map(entries.map((entry) => [entry.key, entry]))
  const knownIdentity = (entry: Entry) =>
    entry.task.replica?.ownerRuntimeId ??
    entry.source.snapshot?.runtimeId ??
    identityByRuntime.get(entry.source.runtimeId)
  for (const entry of entries) {
    const portable = knownIdentity(entry)
    const identity = portable ?? entry.source.runtimeId
    const threadId = entry.task.replica?.threadId ?? entry.task.id
    if (portable) logicalCopies.set(taskCollectionKey(portable, threadId), entry.key)
    copies.set(taskCollectionKey(identity, threadId), entry.key)
    copies.set(
      taskCollectionKey(identity === null ? null : resolveIdentity(identity), threadId),
      entry.key,
    )
  }
  const resolveThreadKey = (identity: string | null, threadId: string) =>
    copies.get(taskCollectionKey(identity, threadId)) ??
    taskCollectionKey(identity === null ? null : resolveIdentity(identity), threadId)
  const resolvePortableKey = (identity: string, threadId: string) => {
    const exact = logicalCopies.get(taskCollectionKey(identity, threadId))
    if (exact) return exact
    const fallback = resolveThreadKey(identity, threadId)
    const entry = entryByKey.get(fallback)
    const known = entry && knownIdentity(entry)
    return known && known !== identity ? JSON.stringify([identity, threadId, 'portable']) : fallback
  }
  const snapshotSources = new Map<string, ThreadWatchSummary>()
  const acceptSnapshot = (
    key: string,
    watch: ThreadWatchSummary,
    identity: string,
    threadId: string,
  ) => {
    if (entryByKey.get(key)?.source.online) return false
    const previous = snapshotSources.get(key)
    if (
      previous &&
      compareThreadWatchSources(watch, previous, { runtimeId: identity, threadId }, '') <= 0
    )
      return false
    snapshotSources.set(key, watch)
    return true
  }
  const hiddenRoots = new Set<string>()
  const attach = (parentKey: string, childKey: string) => {
    if (parents.has(childKey)) return
    // A linked peer can report a cycle or self-reference. Keep every thread navigable.
    let ancestor: string | undefined = parentKey
    while (ancestor) {
      if (ancestor === childKey) return
      ancestor = parents.get(ancestor)
    }
    const parent = nodes.get(parentKey)
    const child = nodes.get(childKey)
    if (!parent || !child) return
    parents.set(childKey, parentKey)
    parent.children.push(child)
  }
  const contradictsSpawnParent = (parentKey: string, childKey: string) => {
    const saved = entryByKey.get(childKey)?.task.spawnParent
    return saved && resolvePortableKey(saved.runtimeId, saved.threadId) !== parentKey
  }
  // Local delegation is authoritative when a remote monitor also refers to the same child.
  for (const entry of entries) {
    const ownerIdentity = knownIdentity(entry)
    const identity = ownerIdentity ?? entry.source.runtimeId
    const invocation = botInvocationParent(entry.task, ownerIdentity)
    if (invocation) {
      const botId = invokedBotId(entry.task, ownerIdentity)
      if (botId && ownerIdentity) {
        const botKey = resolvePortableKey(ownerIdentity, botId)
        if (botKey !== entry.key && entryByKey.get(botKey)?.task.bot) {
          attach(botKey, entry.key)
          continue
        }
      }
      const caller = invocation.runtimeIdentity
        ? resolvePortableKey(invocation.runtimeIdentity, invocation.threadId)
        : resolveThreadKey(identity, invocation.threadId)
      if (caller !== entry.key && nodes.has(caller)) {
        if (invocation.subthread) attach(caller, entry.key)
        else hiddenRoots.add(entry.key)
      }
      continue
    }
    const botId = entry.task.botConversation?.botId ?? entry.task.botJob?.botId
    if (botId) {
      const botKey = resolveThreadKey(identity, botId)
      const parentEntry = entryByKey.get(botKey)
      if (!parentEntry || parentEntry.task.bot) {
        hiddenRoots.add(entry.key)
        if (parentEntry) attach(botKey, entry.key)
        continue
      }
    }
    const parentTaskId = entry.task.sideThread?.parentTaskId ?? entry.task.delegation?.parentTaskId
    if (parentTaskId) {
      const parentKey = resolveThreadKey(identity, parentTaskId)
      const record = entryByKey
        .get(parentKey)
        ?.task.subagents?.find(
          (agent) => agent.source === 'dovo' && (agent.taskId ?? agent.id) === entry.task.id,
        )
      nodes.get(entry.key)!.activity = record?.activity
      attach(parentKey, entry.key)
    }
  }
  // Explicit user/MCP subthread links nest normal threads under a parent thread without altering delegation semantics.
  for (const entry of entries) {
    const grouped = entry.task.groupedParent
    if (!grouped) continue
    const ownerIdentity = knownIdentity(entry)
    const identity = ownerIdentity ?? entry.source.runtimeId
    const parentKey = grouped.runtimeId
      ? resolvePortableKey(grouped.runtimeId, grouped.threadId)
      : resolveThreadKey(identity, grouped.threadId)
    if (grouped.label && !nodes.get(entry.key)?.activity) {
      nodes.get(entry.key)!.activity = grouped.label
    }
    attach(parentKey, entry.key)
  }
  for (const entry of entries) {
    const parent = entry.task.spawnParent
    if (!parent || parent.steering) continue
    const parentKey = resolvePortableKey(parent.runtimeId, parent.threadId)
    if (!botProjectThread(!!entryByKey.get(parentKey)?.task.bot, entry.task.repositoryId))
      attach(parentKey, entry.key)
  }
  for (const entry of entries) {
    for (const watch of entry.task.threadWatches ?? []) {
      if (!spawnedThreadWatch(entry.task, watch)) continue
      const fallback = watch.runtimeId === 'local' ? entry.source.runtimeId : watch.runtimeId
      const runtimeId = watch.snapshot?.runtimeId
        ? resolveIdentity(watch.snapshot.runtimeId)
        : fallback
      const key = watch.snapshot?.runtimeId
        ? resolvePortableKey(watch.snapshot.runtimeId, watch.threadId)
        : resolveThreadKey(fallback, watch.threadId)
      const child = entryByKey.get(key)?.task
      if (child?.spawnParent?.steering || botProjectThread(!!entry.task.bot, child?.repositoryId))
        continue
      if (contradictsSpawnParent(entry.key, key)) continue
      // Archiving stops observation, but known children still belong behind the parent icon.
      if (entry.task.archivedAt) {
        attach(entry.key, key)
        continue
      }
      const candidate = {
        ...watch,
        snapshot: watch.snapshot
          ? { ...watch.snapshot, runtimeId: watch.snapshot.runtimeId ?? fallback ?? undefined }
          : undefined,
        offline: !entry.source.online || watch.offline,
      }
      if (
        acceptSnapshot(key, candidate, watch.snapshot?.runtimeId ?? fallback ?? '', watch.threadId)
      ) {
        const node = nodes.get(key)
        const next = watchedNode(entry, watch, runtimeId, key)
        next.partial ||= !!watch.snapshot && !(watch.snapshot.threads ?? watch.snapshot.entries)
        if (node)
          Object.assign(node, next, {
            // Monitor facts can refresh an offline copy, but navigation still opens that copy.
            ...(entryByKey.get(key)?.task.replica
              ? {
                  runtimeId: node.runtimeId,
                  runtimeIdentity: node.runtimeIdentity,
                  threadId: node.threadId,
                }
              : {}),
            children: node.children,
          })
        else nodes.set(key, next)
      }
      // Monitoring state belongs to the direct relationship even with a live UI snapshot.
      if (
        (!parents.has(key) || parents.get(key) === entry.key) &&
        entryByKey.get(key)?.source.online
      ) {
        nodes.get(key)!.paused = watch.status === 'stopped' || !!watch.paused
      }
      const facts = watch.snapshot?.threads ?? watch.snapshot?.entries ?? []
      const factByKey = new Map(
        facts.map((fact) => [taskCollectionKey(fact.runtimeId, fact.threadId), fact]),
      )
      const snapshotRoot = taskCollectionKey(
        watch.snapshot?.runtimeId ?? watch.runtimeId,
        watch.threadId,
      )
      const factKey = resolvePortableKey
      const admitted = new Set<string>()
      for (const fact of facts) {
        if (fact.threadId === watch.threadId && fact.runtimeId === watch.snapshot?.runtimeId)
          continue
        if (fact.title === undefined || !fact.parent) {
          if (fact.title === undefined) nodes.get(key)!.partial = true
          continue
        }
        let ancestor = taskCollectionKey(fact.parent.runtimeId, fact.parent.threadId)
        const seen = new Set<string>([taskCollectionKey(fact.runtimeId, fact.threadId)])
        while (ancestor !== snapshotRoot && !seen.has(ancestor)) {
          seen.add(ancestor)
          const next = factByKey.get(ancestor)?.parent
          if (!next) break
          ancestor = taskCollectionKey(next.runtimeId, next.threadId)
        }
        if (ancestor !== snapshotRoot) continue
        const childKey = factKey(fact.runtimeId, fact.threadId)
        admitted.add(childKey)
        const existing = nodes.get(childKey)
        if (acceptSnapshot(childKey, candidate, fact.runtimeId, fact.threadId)) {
          const next: NestedThread = {
            key: childKey,
            runtimeId: resolveIdentity(fact.runtimeId),
            runtimeIdentity: fact.runtimeId,
            threadId: fact.threadId,
            title: fact.title || 'Untitled thread',
            executedModel: fact.executedModel,
            statusAt: fact.statusAt,
            projectName: fact.projectName,
            repositoryId: fact.repositoryId,
            projectIdentity: fact.projectIdentity,
            projectKind: fact.projectKind,
            nativeAgents: fact.nativeAgents,
            nativeAgentOverflow: fact.nativeAgentOverflow,
            computerName: fact.computerName ?? watch.computerName,
            phase:
              fact.status === 'failed'
                ? 'failed'
                : fact.status === 'cancelled'
                  ? 'stopped'
                  : fact.phase,
            needsInput: fact.attention.length > 0,
            ...watchedThreadInputs(watch.snapshot, fact.runtimeId, fact.threadId),
            failureKey:
              fact.status === 'failed'
                ? threadFailureKey(
                    fact.runtimeId,
                    fact.threadId,
                    fact.failureVersion ?? fact.revision,
                  )
                : undefined,
            online: entry.source.online && !watch.offline && !fact.offline,
            paused: !!fact.paused,
            lastSuccessAt: watch.lastSuccessAt,
            children: existing?.children ?? [],
          }
          if (existing)
            Object.assign(existing, next, {
              ...(entryByKey.get(childKey)?.task.replica
                ? {
                    runtimeId: existing.runtimeId,
                    runtimeIdentity: existing.runtimeIdentity,
                    threadId: existing.threadId,
                  }
                : {}),
            })
          else nodes.set(childKey, next)
        }
      }
      for (const fact of facts)
        if (fact.parent) {
          const childKey = factKey(fact.runtimeId, fact.threadId)
          const parentKey = factKey(fact.parent.runtimeId, fact.parent.threadId)
          if (admitted.has(childKey) && !contradictsSpawnParent(parentKey, childKey))
            attach(parentKey, childKey)
        }
      attach(entry.key, key)
      if (watch.stopRequested && watch.status === 'watching' && parents.get(key) === entry.key)
        nodes.get(key)!.phase = 'stopping'
    }
  }
  for (const entry of entries) {
    const parent = nodes.get(entry.key)!
    const linked = new Map<string, NestedThread>()
    for (const watch of entry.task.threadWatches ?? []) {
      if (watch.relation !== 'linked') continue
      const fallback = watch.runtimeId === 'local' ? entry.source.runtimeId : watch.runtimeId
      const identity = watch.snapshot?.runtimeId ?? fallback
      const key = resolveThreadKey(identity, watch.threadId)
      if (key === entry.key || parent.children.some((child) => child.key === key)) continue
      const existing = nodes.get(key)
      linked.set(key, {
        ...(existing?.online
          ? existing
          : watchedNode(entry, watch, identity === null ? null : resolveIdentity(identity), key)),
        paused: watch.status === 'stopped' || !!watch.paused,
        // A reference must not recursively expand the target's own links or reparent its work.
        children: [],
        linkedThreads: undefined,
      })
    }
    if (linked.size) parent.linkedThreads = [...linked.values()]
  }
  const rootKeys = new Map<string, string>()
  for (const key of nodes.keys()) {
    let root = key
    while (parents.has(root)) root = parents.get(root)!
    rootKeys.set(key, root)
  }
  const nodeSortTime = (node: NestedThread) =>
    entryByKey.get(node.key)?.task.createdAt || node.statusAt || node.lastSuccessAt
  const sortDescending = (list: readonly NestedThread[]): NestedThread[] =>
    list
      .map((item, index) => ({ item, index }))
      .sort(
        (a, b) =>
          compareTimestampsDescending(nodeSortTime(a.item), nodeSortTime(b.item)) ||
          b.index - a.index,
      )
      .map(({ item }) => item)
  // Streaming one conversation should not re-render every other thread tree.
  const retain = (node: NestedThread, paused = false): NestedThread => {
    node.paused ||= paused
    node.children = sortDescending(node.children.map((child) => retain(child, node.paused)))
    if (node.linkedThreads?.length) node.linkedThreads = sortDescending(node.linkedThreads)
    const old = previous?.get(node.key)
    if (
      old &&
      old.children.length === node.children.length &&
      old.children.every((child, i) => child === node.children[i])
    ) {
      node.children = old.children
      if (JSON.stringify(node.nativeAgentOverflow) === JSON.stringify(old.nativeAgentOverflow))
        node.nativeAgentOverflow = old.nativeAgentOverflow
      if (JSON.stringify(node.nativeAgents) === JSON.stringify(old.nativeAgents))
        node.nativeAgents = old.nativeAgents
      if (JSON.stringify(node.linkedThreads) === JSON.stringify(old.linkedThreads))
        node.linkedThreads = old.linkedThreads
      if (
        (Object.keys(node) as (keyof NestedThread)[]).every((key) => Object.is(old[key], node[key]))
      ) {
        nodes.set(node.key, old)
        return old
      }
    }
    return node
  }
  for (const node of nodes.values()) if (!parents.has(node.key)) retain(node)
  const contextKeys = new Set<string>()
  if (include || options.includeSnapshot)
    for (const entry of entries) {
      if (parents.has(entry.key) || hiddenRoots.has(entry.key) || include?.(entry)) continue
      if (
        threadDescendants(nodes.get(entry.key)?.children ?? []).some((node) => {
          const child = entryByKey.get(node.key)
          return child ? include?.(child) : options.includeSnapshot?.(node)
        })
      )
        contextKeys.add(entry.key)
    }
  return {
    contextKeys,
    roots: entries
      .filter((entry) => !hiddenRoots.has(entry.key) && !parents.has(entry.key))
      .map((entry) => {
        const node = nodes.get(entry.key)
        const rolledNeedsInput =
          !entry.needsInput &&
          (node?.needsInput ||
            threadDescendants(node?.children ?? []).some(
              (child) => child.online && !child.paused && threadNeedsInput(child),
            ))
        return rolledNeedsInput ? { ...entry, needsInput: true } : entry
      }),
    nodes,
    rootKeys,
  }
}

function watchedNode(
  parent: ThreadTreeEntry,
  watch: ThreadWatchSummary,
  runtimeId: string | null,
  key: string,
): NestedThread {
  const own = (watch.snapshot?.threads ?? watch.snapshot?.entries)?.find(
    (fact) => fact.threadId === watch.threadId && fact.runtimeId === watch.snapshot?.runtimeId,
  )
  return {
    ...watchedThreadInputs(watch.snapshot, watch.snapshot?.runtimeId, watch.threadId),
    needsInput: own ? own.attention.length > 0 : watch.snapshot?.phase === 'needs-input',
    partial: watch.snapshot?.partial,
    failureKey:
      watch.snapshot?.status === 'failed'
        ? threadFailureKey(
            watch.snapshot.runtimeId ?? runtimeId,
            watch.threadId,
            watch.snapshot.failureVersion ?? watch.snapshot.revision,
          )
        : undefined,
    key,
    runtimeId,
    runtimeIdentity: watch.snapshot?.runtimeId,
    threadId: watch.threadId,
    title: watch.snapshot?.title ?? 'Connected thread',
    statusAt: own?.statusAt ?? watch.snapshot?.statusAt,
    executedModel: own?.executedModel ?? watch.snapshot?.executedModel,
    computerName: watch.computerName,
    projectName: watch.snapshot?.projectName,
    repositoryId: watch.snapshot?.repositoryId,
    projectIdentity: watch.snapshot?.projectIdentity,
    projectKind: watch.snapshot?.projectKind,
    nativeAgents: own?.nativeAgents ?? watch.snapshot?.nativeAgents,
    nativeAgentOverflow: own?.nativeAgentOverflow ?? watch.snapshot?.nativeAgentOverflow,
    phase:
      watch.stopRequested && watch.status === 'watching'
        ? 'stopping'
        : watch.snapshot?.status === 'failed'
          ? 'failed'
          : watch.snapshot?.status === 'cancelled'
            ? 'stopped'
            : (own?.phase ?? watch.snapshot?.phase ?? 'connecting'),
    online: parent.source.online && !watch.offline,
    paused: watch.status === 'stopped' || !!watch.paused,
    lastSuccessAt: watch.lastSuccessAt,
    children: [],
  }
}

export function threadDescendants(children: readonly NestedThread[]): NestedThread[] {
  return children.flatMap((child) => [child, ...threadDescendants(child.children)])
}

/** The first request in a thread or its spawned work, for the row that represents them all. */
export function threadInputText(root: NestedThread): string | undefined {
  return [root, ...threadDescendants(root.children)].find(
    (node) => node.online && !node.paused && !node.nativeAgentKey && node.inputText,
  )?.inputText
}

/** Report only individual requests that the snapshot can attribute to an owning thread. */
export function threadInputSummary(root: NestedThread, includeChildren = true) {
  let approvals = 0
  let questions = 0
  let otherInputs = 0
  let uncounted = false
  for (const node of includeChildren ? [root, ...threadDescendants(root.children)] : [root]) {
    if (!node.online || node.paused || node.nativeAgentKey || !threadNeedsInput(node)) continue
    approvals += node.approvals ?? 0
    questions += node.questions ?? 0
    otherInputs += node.otherInputs ?? 0
    uncounted ||= !node.approvals && !node.questions && !node.otherInputs
  }
  return { approvals, questions, otherInputs, uncounted }
}

/** Summarize child work; provider PR/check watches keep their own presentation. */
export function threadTreeSummary(
  children: readonly NestedThread[],
  acknowledged: readonly string[] = [],
) {
  const descendants = threadDescendants(children)
  const count = (phase: NestedThread['phase']) =>
    descendants.filter((child) => child.online && !child.paused && child.phase === phase).length
  return {
    total: descendants.length,
    running: count('running'),
    attention: descendants.filter(
      (child) => child.online && !child.paused && threadNeedsInput(child),
    ).length,
    waiting: count('waiting'),
    failed:
      descendants.filter(
        (child) =>
          child.phase === 'failed' &&
          (!child.failureKey || !acknowledged.includes(child.failureKey)),
      ).length +
      descendants.reduce(
        (sum, child) =>
          sum +
          nativeOverflowFailures(child, acknowledged) +
          (child.nativeAgents ?? []).filter(
            (agent) => agent.status === 'failed' && !acknowledged.includes(agent.key),
          ).length,
        0,
      ),
    offline: descendants.filter((child) => !child.online).length,
  }
}
export const threadPhaseLabels: Record<NestedThread['phase'], string> = {
  connecting: 'Connecting',
  draft: 'Draft',
  running: 'Running',
  waiting: 'Waiting',
  'needs-input': 'Needs input',
  completed: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  stopping: 'Stopping…',
  review: 'Done',
}

export function threadPhaseLabel(thread: NestedThread): string {
  if (thread.settled) return 'Settled'
  if (thread.completionViewed && (thread.phase === 'completed' || thread.phase === 'review'))
    return ''
  return threadPhaseLabels[thread.phase]
}

/** Count the child rows without projecting them, including native agents omitted from snapshots. */
export function threadChildCount(thread: NestedThread): number {
  return (
    (thread.nativeAgents?.length ?? 0) +
    (thread.nativeAgentOverflow?.total ?? 0) +
    (thread.linkedThreads?.length ?? 0) +
    thread.children.reduce((total, child) => total + 1 + threadChildCount(child), 0)
  )
}

export const OVERVIEW_ACTIVE_SUBAGENTS_MAX_VISIBLE = 4

export type ActiveNestedSubagentRow = {
  thread: NestedThread
  /** Immediate owning parent for navigation provenance when opening the nested subagent. */
  parent: Pick<NestedThread, 'runtimeId' | 'runtimeIdentity' | 'threadId' | 'title'>
  /** Visual nesting depth within the active subagent list (0 = direct active child or promoted descendant). */
  depth: number
}

const inactiveNestedSubagentPhases = new Set<NestedThread['phase']>([
  'completed',
  'review',
  'failed',
  'stopped',
  'draft',
])

function nativeAgentRow(
  thread: Pick<NestedThread, 'runtimeId' | 'threadId' | 'title'> & Partial<NestedThread>,
  agent: ThreadNativeAgent,
): NestedThread {
  return {
    key: JSON.stringify([thread.runtimeId, thread.threadId, agent.threadKey ?? agent.key]),
    runtimeId: thread.runtimeId,
    runtimeIdentity: thread.runtimeIdentity,
    threadId: thread.threadId,
    nativeAgentKey: agent.threadKey ?? agent.key,
    title: agent.name,
    statusAt: agent.statusAt,
    computerName: thread.computerName ?? 'This computer',
    projectName: thread.projectName,
    phase:
      agent.finished && (agent.status === 'working' || agent.status === 'unknown')
        ? 'completed'
        : agent.status === 'unknown'
          ? 'connecting'
          : agent.status === 'working'
            ? 'running'
            : agent.status,
    activity:
      agent.finished && agent.status === 'working'
        ? 'Finished'
        : agent.status === 'unknown'
          ? 'Status unavailable'
          : agent.status === 'working' && !agent.working
            ? 'Last seen working'
            : undefined,
    failureKey: agent.status === 'failed' ? agent.key : undefined,
    online: thread.online ?? true,
    paused: !!thread.paused || (agent.status === 'working' && !agent.working),
    lastSuccessAt: thread.lastSuccessAt,
    children: [],
  }
}

/** Present provider-owned agents in the same tree without creating writable Studio tasks. */
export function threadChildRows(
  thread: Pick<NestedThread, 'children' | 'runtimeId' | 'threadId' | 'title'> &
    Partial<NestedThread>,
): NestedThread[] {
  return [
    ...thread.children.map((child) => {
      const children = threadChildRows(child)
      return {
        ...child,
        nativeAgents: undefined,
        linkedThreads: undefined,
        children,
      }
    }),
    ...(thread.linkedThreads ?? []),
    ...(thread.nativeAgents ?? []).map((agent) => nativeAgentRow(thread, agent)),
  ]
}

/** True when a nested subagent is currently active (not failed, done, stopped, draft, or archived). */
export function isActiveNestedSubagent(
  node: NestedThread,
  owner?: Pick<NestedThread, 'paused'>,
): boolean {
  if (node.settled || node.archived || node.phase === 'failed') return false
  if (!node.nativeAgentKey && node.online && !node.paused && threadNeedsInput(node)) return true
  if (inactiveNestedSubagentPhases.has(node.phase)) return false
  if (node.nativeAgentKey) return !node.paused && !owner?.paused
  return true
}

function isActiveNativeAgent(
  agent: ThreadNativeAgent,
  owner: Pick<NestedThread, 'paused'>,
): boolean {
  return (
    !owner.paused &&
    agent.working &&
    !agent.finished &&
    agent.status !== 'completed' &&
    agent.status !== 'failed' &&
    agent.status !== 'stopped'
  )
}

/**
 * Collect active nested subagents (spawned Dovo subthreads and live native agents) beneath a root
 * thread in tree order, excluding failed, done, stopped, archived, and external linked threads.
 * Active descendants under finished or failed intermediates stay visible without leaking inactive rows.
 */
export function activeNestedSubagents(root: NestedThread | undefined): ActiveNestedSubagentRow[] {
  if (!root) return []
  const rows: ActiveNestedSubagentRow[] = []
  const visited = new Set<string>([root.key])
  const visit = (owner: NestedThread, depth: number) => {
    const parentRef = {
      runtimeId: owner.runtimeId,
      ...(owner.runtimeIdentity ? { runtimeIdentity: owner.runtimeIdentity } : {}),
      threadId: owner.threadId,
      title: owner.title,
    }
    for (const child of owner.children) {
      if (visited.has(child.key)) continue
      visited.add(child.key)
      if (isActiveNestedSubagent(child, owner)) {
        rows.push({ thread: child, parent: parentRef, depth })
        visit(child, depth + 1)
      } else {
        visit(child, depth)
      }
    }
    for (const agent of owner.nativeAgents ?? []) {
      if (!isActiveNativeAgent(agent, owner)) continue
      const row = nativeAgentRow(owner, agent)
      if (visited.has(row.key)) continue
      visited.add(row.key)
      rows.push({ thread: row, parent: parentRef, depth })
    }
  }
  visit(root, 0)
  return rows
}

/** Finished branches can be hidden without losing a live or failed descendant. */
export function visibleThreadChildren(
  children: readonly NestedThread[],
  hideFinished: boolean,
  acknowledged: readonly string[] = [],
): NestedThread[] {
  if (!hideFinished) return [...children]
  return children.flatMap((child) => {
    const children = visibleThreadChildren(child.children, true, acknowledged)
    return (child.phase !== 'completed' &&
      child.phase !== 'stopped' &&
      child.phase !== 'review' &&
      !(child.phase === 'failed' && child.failureKey && acknowledged.includes(child.failureKey))) ||
      threadNeedsInput(child) ||
      !!child.nativeAgentOverflow?.working ||
      nativeOverflowFailures(child, acknowledged) > 0 ||
      child.nativeAgents?.some(
        (agent) =>
          agent.working || (agent.status === 'failed' && !acknowledged.includes(agent.key)),
      ) ||
      children.length
      ? [{ ...child, children }]
      : []
  })
}

/** Show watched children absent from the local agents index, keeping their immediate owner. */
export function unlistedThreadBranches(
  thread: NestedThread,
  listed: ReadonlySet<string>,
): NestedThread[] {
  const children = thread.children.filter((child) => !listed.has(child.key))
  return [
    ...(children.length ? [{ ...thread, children }] : []),
    ...thread.children
      .filter((child) => listed.has(child.key))
      .flatMap((child) => unlistedThreadBranches(child, listed)),
  ]
}

export function threadNeedsInput(thread: NestedThread) {
  return thread.needsInput ?? thread.phase === 'needs-input'
}

export function nativeOverflowFailures(
  thread: Pick<NestedThread, 'nativeAgentOverflow'>,
  acknowledged: readonly string[] = [],
) {
  const overflow = thread.nativeAgentOverflow
  return overflow && (!overflow.failureKey || !acknowledged.includes(overflow.failureKey))
    ? overflow.failed
    : 0
}

/** Keep matching children and the ancestors needed to reach them. */
export function matchingThreadChildren(
  children: readonly NestedThread[],
  search: ThreadSearchFilter,
): NestedThread[] {
  return children.flatMap((child) => {
    const nested = matchingThreadChildren(child.children, search)
    const matches =
      search.keys.has(child.key) ||
      [child.title, child.computerName, child.projectName ?? ''].some((text) =>
        text.toLowerCase().includes(search.query.trim().toLowerCase()),
      )
    return matches || nested.length
      ? [{ ...child, children: nested, nativeAgents: undefined, nativeAgentOverflow: undefined }]
      : []
  })
}

export type ThreadSearchFilter = { query: string; keys: ReadonlySet<string> }
