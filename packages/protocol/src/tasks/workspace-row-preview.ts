import { STUDIO_TERMINAL_SCOPE, type RuntimeSnapshot } from '../runtime/connection/runtime.js'
import { runtimeComputerName, type RuntimeOverview } from '../runtime/connection/runtime-fleet.js'
import { terminalStatus } from '../runtime/connection/terminal-status.js'
import {
  isPrivateBrowserProfile,
  type BrowserProfile,
} from '../runtime/previews/browser-profiles.js'
import {
  browserTabCategory,
  type BrowserTabLifecycle,
} from '../runtime/previews/browser-tab-lifecycle.js'
import {
  projectDisplayName,
  resolveTaskAgent,
  taskDisplayProject,
  type Agent,
} from '../workspace.js'
import { isSnoozed } from './task-priority.js'
import { modelDisplayName } from './model-display-name.js'
import { taskPullLinks } from './task-pull-links.js'
import { taskBackgroundTerminalCount, taskRunningSubagentCount } from './task-working.js'
import { buildThreadTree, threadChildCount, threadPhaseLabel } from './thread-tree.js'
import { formatThreadAge } from '../conversation/presentation/turn-duration.js'
import { threadStatusTimestamp } from './task-working.js'
import {
  defaultWorkspaceRowLayouts,
  isWorkspaceRowSpacer,
  workspaceRowFields,
  type WorkspaceRowField,
  type WorkspaceRowKind,
} from './workspace-row-layout.js'

type Source = {
  runtimeId: string | null
  name: string
  online: boolean
  snapshot: RuntimeSnapshot | null
  workspace?: RuntimeSnapshot['workspace']
}

export function workspaceRowPreviewSources(runtimes: readonly RuntimeOverview[]): Source[] {
  return runtimes.map((runtime) => ({
    runtimeId: runtime.profile.id,
    name: runtimeComputerName(runtime),
    online: runtime.connected,
    snapshot: runtime.snapshot,
    workspace: runtime.snapshot?.workspace,
  }))
}

export type WorkspaceRowPreviewTab = BrowserTabLifecycle & {
  id: string
  title: string
  url: string
  kind: 'web' | 'local' | 'remote'
  runtimeId?: string
  profileId: string
  previewOf?: string
  thread?: { id: string; runtimeId: string | null }
}

export type WorkspaceRowPreview = {
  key: string
  fields: Partial<Record<WorkspaceRowField, string | undefined>>
  statusTime?: string
  profileEmoji?: string
}

function sampleRows<T>(rows: Iterable<T>, computer: (item: T) => string | null): T[] {
  const samples: T[] = []
  const repeats: T[] = []
  const computers = new Set<string | null>()
  for (const row of rows) {
    const id = computer(row)
    if (computers.has(id)) {
      if (repeats.length < 2) repeats.push(row)
      continue
    }
    computers.add(id)
    samples.push(row)
    if (samples.length === 3) break
  }
  return [...samples, ...repeats.slice(0, 3 - samples.length)]
}

export function workspaceRowPreviews(
  kind: WorkspaceRowKind,
  sources: readonly Source[],
  options: {
    tabs?: readonly WorkspaceRowPreviewTab[]
    activeTabId?: string
    localComputer: string
    profile?: (tab: WorkspaceRowPreviewTab) => Pick<BrowserProfile, 'name' | 'emoji'> | undefined
    providerName?: (provider: Agent['provider']) => string
    formatTime?: (timestamp: number) => string
    now: number
  },
): WorkspaceRowPreview[] {
  if (kind === 'website') {
    const tabs = sampleRows(
      (options.tabs ?? []).filter(
        (tab) => tab.url && !tab.previewOf && !isPrivateBrowserProfile(tab.profileId),
      ),
      (tab) => (tab.kind === 'remote' ? (tab.runtimeId ?? '') : null),
    )
    return tabs.map((tab) => {
      const owner =
        tab.kind === 'remote' && sources.find((source) => source.runtimeId === tab.runtimeId)
      const linked = tab.thread
      const workspace =
        linked && sources.find((source) => source.runtimeId === linked.runtimeId)?.workspace
      const thread = linked && workspace?.tasks.find((task) => task.id === linked.id)
      const project = thread && taskDisplayProject(thread, workspace?.repositories ?? [])
      const category = browserTabCategory(tab, options.now)
      const profile = options.profile?.(tab)
      return {
        key: tab.id,
        profileEmoji: profile?.emoji,
        fields: {
          icon: '',
          title: tab.title || tab.url,
          status:
            tab.kind === 'remote' && (!owner || !owner.online)
              ? 'Offline'
              : category === 'settled'
                ? 'Settled'
                : category === 'snoozed'
                  ? 'Snoozed'
                  : tab.id === options.activeTabId
                    ? 'Active'
                    : 'Open',
          site: websiteSite(tab.url),
          url: tab.url,
          profile: profile?.name ?? (tab.profileId === 'default' ? 'Default' : undefined),
          computer: owner ? owner.name : tab.kind === 'remote' ? undefined : options.localComputer,
          project: project?.kind === 'scratch' ? undefined : project?.name,
          thread: thread?.title,
        },
      }
    })
  }

  if (kind === 'terminal') {
    function* terminals() {
      for (const source of sources)
        for (const terminal of source.snapshot?.terminals ?? [])
          if (terminal.taskId === STUDIO_TERMINAL_SCOPE) yield { source, terminal }
    }
    return sampleRows(terminals(), ({ source }) => source.runtimeId).map(({ source, terminal }) => {
      const repository = source.workspace?.repositories.find(
        (item) => item.id === terminal.repositoryId,
      )
      const status = terminalStatus(terminal, source.online, source.snapshot?.terminals)
      return {
        key: JSON.stringify([source.runtimeId, terminal.id]),
        fields: {
          icon: '',
          title: terminal.title,
          status: !source.online
            ? status.label
            : terminal.settledAt
              ? 'Settled'
              : terminal.snoozedUntil && Date.parse(terminal.snoozedUntil) > options.now
                ? 'Snoozed'
                : status.label,
          project: repository?.name,
          branch: terminal.checkoutBranch,
          computer: source.name,
          directory: terminal.directory,
          activity: status.detail,
          children: status.childAttention,
        },
      }
    })
  }

  const entries = sources.flatMap((source) =>
    (source.workspace?.tasks ?? [])
      .filter((task) => !task.example && !task.archivedAt)
      .map((task) => ({
        key: JSON.stringify([source.runtimeId, task.id]),
        task,
        source,
        needsInput: false,
        projectName: '',
      })),
  )
  const samples = sampleRows(
    entries.filter(({ task }) => !task.sideThread && !task.delegation),
    ({ source }) => source.runtimeId,
  )
  if (!samples.length) return []
  const { nodes } = buildThreadTree(entries)
  return samples.map(({ key, task, source }) => {
    const node = nodes.get(key)
    const repositories = source.workspace?.repositories ?? []
    const repository = repositories.find((item) => item.id === task.repositoryId)
    const project = taskDisplayProject(task, repositories)
    const agent = resolveTaskAgent(task, source.workspace?.agents ?? [])
    const turn = task.turns?.at(-1)
    const provider =
      task.status === 'running'
        ? (turn?.provider ?? agent?.provider)
        : (agent?.provider ?? turn?.provider)
    const model = turn?.model || agent?.model
    const pulls = taskPullLinks(task)
    const terminals =
      (source.snapshot?.terminals ?? []).filter(
        (terminal) => terminal.taskId === task.id && !terminal.exited,
      ).length + taskBackgroundTerminalCount(task)
    const updated = Date.parse(task.updatedAt ?? '')
    return {
      key,
      statusTime: formatThreadAge(
        options.now - Date.parse(threadStatusTimestamp(task, turn) ?? ''),
      ),
      fields: {
        icon: '',
        title: task.title,
        status:
          !source.online && source.runtimeId
            ? 'Offline'
            : isSnoozed(task, options.now)
              ? 'Snoozed'
              : (node && threadPhaseLabel(node)) || 'Ready',
        project: task.bot?.role ?? (project && projectDisplayName(project)),
        branch:
          repository?.kind === 'scratch'
            ? undefined
            : (task.checkoutBranch ??
              (task.execution === 'worktree' ? turn?.branch : repository?.branch)),
        computer: source.name,
        provider: provider && (options.providerName?.(provider) ?? provider),
        model: model && modelDisplayName(model),
        terminals: countText(terminals),
        subagents: countText(taskRunningSubagentCount(task)),
        subthreads: countText(node ? threadChildCount(node) : 0),
        pulls: pulls.length === 1 ? `#${pulls[0]!.number}` : countText(pulls.length),
        issues: task.workItem?.kind === 'issue' ? task.workItem.id : undefined,
        time: Number.isFinite(updated) ? options.formatTime?.(updated) : undefined,
      },
    }
  })
}

function websiteSite(url: string) {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return undefined
  }
}

function countText(count: number) {
  return count ? String(count) : undefined
}

const exampleTitles = {
  thread: ['Review the new onboarding flow', 'Fix the deployment check'],
  website: ['Studio documentation', 'Release notes'],
  terminal: ['Development server', 'Shell'],
} as const

export function workspaceRowExamples(kind: WorkspaceRowKind): WorkspaceRowPreview[] {
  const fields: WorkspaceRowPreview['fields'] = {}
  for (const item of Object.values(defaultWorkspaceRowLayouts[kind].lines).flat())
    if (!isWorkspaceRowSpacer(item)) fields[item] = workspaceRowFields[item].example
  return [
    {
      key: 'full',
      fields: { ...fields, title: exampleTitles[kind][0] },
      statusTime: kind === 'thread' ? '4m' : undefined,
    },
    { key: 'sparse', fields: { icon: '', title: exampleTitles[kind][1], status: 'Ready' } },
  ]
}
