import type { Task } from './workspace.js'
import { taskPullLinks } from './tasks/task-pull-links.js'
import type {
  LauncherTarget,
  LauncherContext,
  LauncherRate,
  PaletteRequest,
  PaletteState,
  PaletteTarget,
} from './desktop-palette.js'
export const taskLauncherShortcuts = [
  'CommandOrControl+Shift+Space',
  'CommandOrControl+Alt+N',
  '',
] as const
export type TaskLauncherShortcut = (typeof taskLauncherShortcuts)[number]
export type LauncherEntryTone = 'neutral' | 'active' | 'attention' | 'success' | 'danger'
export type LauncherEntry = {
  id: string
  title: string
  detail: string
  category: string
  priority?: number
  runtimeId?: string
  taskId?: string
  runId?: string
  reason?: string
  status?: string
  tone?: LauncherEntryTone
  projectName?: string
  branch?: string
  computerName?: string
  agentName?: string
  updatedAt?: string
  changedFiles?: number
  offline?: boolean
  queueCount?: number
  queuePaused?: boolean
  canStop?: boolean
  approvalId?: string
  approvalTitle?: string
  approvalCanApprove?: boolean
  pendingQuestions?: number
}
export type LauncherQuery = {
  mode: 'search' | 'agents' | 'hide' | 'messages' | 'related'
  text: string
  key: string
}
export type LauncherWindowAction = 'left' | 'right' | 'maximize' | 'restore' | 'next-display'
export type LauncherFile = { id: string; name: string; path: string }
export type LayoutRequest =
  | { action: 'list' }
  | { action: 'save'; name: string }
  | { action: 'restore' | 'delete'; id: string }
export type LayoutResult = {
  layouts: { id: string; name: string; titles: string[] }[]
  temporary: boolean
  notice?: string
}
export type LauncherStudio = {
  layouts: (request: LayoutRequest) => Promise<LayoutResult>
  files: (query: string) => Promise<LauncherFile[]>
  file: (id: string, action: 'preview' | 'open' | 'reveal') => Promise<string>
  system: (action: 'volume-up' | 'volume-down' | 'mute' | 'display-settings') => Promise<void>
  clips: (
    request: import('./desktop-palette.js').LauncherClipRequest,
  ) => Promise<import('./desktop-palette.js').LauncherClips>
  thread: (target: import('./thread-window.js').ThreadWindowTarget) => Promise<void>
  onQuery: (receive: (query: LauncherQuery) => void) => () => void
  onRun: (receive: (id: string) => void) => () => void
  publish: (key: string, entries: LauncherEntry[]) => Promise<void>
  browse: (query: LauncherQuery) => Promise<void>
  onEntries: (receive: (payload: { key: string; entries: LauncherEntry[] }) => void) => () => void
  run: (id: string) => Promise<void>
  context: () => Promise<LauncherContext | undefined>
  currency: (from: string, to: string) => Promise<LauncherRate>
  selection: () => Promise<string>
  replace: (expected: string, text: string) => Promise<void>
  pasteText?: (text: string) => Promise<import('./launcher-safety.js').PasteDeliveryResult | void>
  setWindowPreset?: (preset: import('./launcher-safety.js').LauncherWindowPreset) => Promise<void>
  setBlurPolicy?: (policy: import('./launcher-safety.js').LauncherBlurPolicy) => Promise<void>
  onDictationToggle?: (receive: () => void) => () => void
  window: (action: LauncherWindowAction) => Promise<void>
  capture: (source: 'screen' | 'clipboard') => Promise<string>
  openSettings?: (target?: import('./settings-window.js').SettingsWindowTarget) => Promise<void>
}
export type TaskLauncherBridge = {
  studio?: LauncherStudio
  palette: (request: PaletteRequest) => Promise<PaletteState>
  paletteSettings?: (request: PaletteRequest) => Promise<PaletteState>
  showPalette: (target: PaletteTarget) => Promise<void>
  paletteTarget: () => Promise<LauncherTarget>
  syncTargets: (machines: { id: string; runtimeId: string; autoSync?: boolean }[]) => Promise<void>
  configure: (
    shortcut: TaskLauncherShortcut,
  ) => Promise<{ registered: boolean; error: string | null }>
  sync: (registry: import('./runtime/connection/runtime-fleet.js').RuntimeRegistry) => Promise<void>
  current: () => Promise<import('./runtime/connection/runtime-fleet.js').RuntimeRegistry>
  open: () => Promise<void>
  dismiss: () => Promise<void>
  subscribe: (listener: () => void) => () => void
}

export function launcherWorkLinks(task: Task) {
  const links = taskPullLinks(task).map((item) => ({
    category: 'Pull request',
    title: '#' + item.number + ' ' + item.title,
    key: item.url,
  }))
  const work = task.workItem
  if (work)
    links.push({
      category: work.kind === 'pipeline' ? 'Pipeline' : work.provider === 'jira' ? 'Jira' : 'Issue',
      title: [work.provider, work.id, work.kind === 'pipeline' ? work.ref : '', work.title]
        .filter(Boolean)
        .join(' '),
      key: work.url,
    })
  return links
}
