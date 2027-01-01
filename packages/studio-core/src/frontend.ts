import type { ComponentType } from 'react'
import type { Extension, ExtensionManifest } from '@dovo/client-runtime'

export type StudioIcon =
  | 'tasks'
  | 'inbox'
  | 'browser'
  | 'terminal'
  | 'workspace'
  | 'dashboards'
  | 'artifacts'
  | 'issues'
  | 'jira'
  | 'scm'
  | 'pulls'
  | 'pipelines'
  | 'agents'
  | 'jobs'
  | 'runtime'
export interface StudioThreadReference {
  runtimeId: string | null
  runtimeIdentity?: string
  threadId: string
  title: string
  messageId?: string
  threadRequest?: import('@dovo/protocol').SideThreadRequest
  /** Read-only provider agent inside this owning Studio thread. */
  nativeAgentKey?: string
}
export interface StudioBrowserTarget {
  runtimeId: string
  browserId: string
  title?: string
}
export interface StudioNavigation {
  viewId: string
  entityId?: string
  /** Show Threads for this `[runtimeId, repositoryId]` project. */
  projectKey?: string
  browserTarget?: StudioBrowserTarget
  /** Pass `null` to open the pull request list without restoring a retained PR selection. */
  pullTarget?: StudioPullTarget | null
  automationTarget?: StudioAutomationTarget
  /** Scroll this message of the `entityId` thread into view after opening it. */
  messageId?: string
  threadRequest?: import('@dovo/protocol').SideThreadRequest
  nativeAgentKey?: string
  /** Show this tool of the `entityId` thread after opening it. */
  threadSurface?: 'chat' | 'changes' | 'agents'
  threadParent?: StudioThreadReference
  threadConnection?: StudioThreadReference & { parent?: StudioThreadReference }
}
/** An automation link keeps the computer that owns its configuration and run history. */
export interface StudioAutomationTarget {
  runtimeId: string
  automationId: string
  runId?: string
}
/** The entity's origin survives transport handoff and shell history. */
export interface StudioPullTarget {
  runtimeId: string
  repositoryId?: string
  number: number
  url?: string
  tab?: 'overview' | 'changes' | 'checks' | 'artifacts'
  artifactNumber?: number
  fragment?: string
  connectionId?: string
}
export interface StudioViewProps {
  /** Render a linked item inside a dialog without changing shell navigation. */
  preview?: boolean
  onClose?: () => void
  threadRequest?: import('@dovo/protocol').SideThreadRequest
  nativeAgentKey?: string
  threadParent?: StudioThreadReference
  threadConnection?: StudioThreadReference & { parent?: StudioThreadReference }
  entityId?: string
  projectKey?: string
  browserTarget?: StudioBrowserTarget
  /** Pass `null` to open the pull request list without restoring a retained PR selection. */
  pullTarget?: StudioPullTarget | null
  automationTarget?: StudioAutomationTarget
  messageId?: string
  /** Changes for explicit navigation, including reopening the same destination. */
  navigationKey?: number
}
/** Settings sidebar headings shared across desktop, web and mobile. */
export type SettingsSection = import('@dovo/protocol').SettingsGroupId
export type SettingsStorage = 'device' | 'computer' | 'inherited'
export interface StudioView {
  navigationGroup?: 'settings' | 'hidden'
  /** Searchable control labels; used without loading a settings page. */
  settingsFields?: readonly string[]
  /** Requirements for controls that only appear in some targets or editors. */
  settingsFieldRequirements?: Readonly<Record<string, string>>
  /** Heading a settings page is listed under. */
  settingsSection?: SettingsSection
  /** Where a settings page stores values: this device, one computer, or the inherited
   * Global → Computer → Project → Project on computer levels. */
  settingsScope?: SettingsStorage
  /** Extra words settings search matches, e.g. the controls a page contains. */
  keywords?: string
  id: string
  title: string
  icon: StudioIcon
  order: number
  load: () => Promise<{ default: ComponentType<StudioViewProps> }>
}
export interface StudioCommand {
  id: string
  title: string
  /** Entity kind for scoped palette filters (`>`, `#`, `@`, `$`, `pr:`, `issue:`, `artifact:`, `auto:`, `setting:`). Defaults to `command`. */
  readonly kind?:
    | 'command'
    | 'thread'
    | 'project'
    | 'terminal'
    | 'pr'
    | 'issue'
    | 'artifact'
    | 'automation'
    | 'setting'
  /** Structured status metadata used for exact `status:` filtering in the command palette. */
  readonly status?: 'running' | 'review' | 'done' | 'failed' | 'needs-me' | 'waiting' | 'archived'
  /** Optional muted secondary label (e.g. project, branch, status, or path). */
  readonly subtitle?: string
  /** Optional grouping label displayed subtly in the command palette. */
  readonly category?: string
  /** Optional keyboard shortcut hint displayed right-aligned in the command palette. */
  readonly shortcut?: string
  /** Deliberate search terms; title matches stay ahead of alias-only results. */
  readonly aliases?: readonly string[]
  run: () => void
  /** Optional secondary action triggered via Cmd/Ctrl+Enter (for example, open in split pane). */
  runSecondary?: () => void
  readonly secondaryHint?: string
  /** Optional settle action triggered via Cmd/Ctrl+E in the command palette. */
  runSettle?: () => void
}
export interface StudioHostApi {
  accountStorage?: import('@dovo/protocol').AccountStorage
  appInfo?: {
    version: string
    channel: 'stable' | 'nightly' | 'dev'
    /** The local desktop viewer, independent of the connected runtime. */
    viewer?: {
      platform: string
      architecture: string
      processArchitecture: string
    }
  }
  updates?: import('@dovo/protocol').DesktopUpdateBridge
  popOutThread?: import('@dovo/protocol').ThreadWindowBridge
  threadWindow?: boolean
  settingsWindow?: boolean
  openSettingsWindow?: (target?: import('@dovo/protocol').SettingsWindowTarget) => Promise<void>
  taskLauncher?: import('@dovo/protocol').TaskLauncherBridge
  browserWindowId?: string
  browserPageOnly?: boolean
  openBrowserWindow?: () => Promise<void>
  /** Refresh native sharing prompts and source discovery without waiting for a poll. */
  onBrowserMediaChange?: (listener: () => void) => () => void
  /** Wake tab adoption immediately after a native browser-window handoff. */
  onBrowserWorkspaceFocus?: (listener: () => void) => () => void
  onBrowserPreviewInput?: import('@dovo/protocol').BrowserPreviewInputBridge
  defaultBrowser?: import('@dovo/protocol').DefaultBrowserBridge
  browser?: import('@dovo/protocol').BrowserBridge
  browserFrames?: import('@dovo/protocol').BrowserFrameBridge
  onBrowserContextAction?: (
    listener: (action: import('@dovo/protocol').BrowserContextAction) => void,
  ) => () => void
  onBrowserWebMcpTools?: (
    listener: (event: {
      key: string
      origin: string
      tools: Array<
        import('@dovo/protocol').WebMcpTool & { requiresApproval: boolean; risk: string }
      >
    }) => void,
  ) => () => void
  browserExtensions?: import('@dovo/protocol').BrowserExtensionBridge
  browserStorage?: import('@dovo/protocol').BrowserStorageBridge
  browserFolderSync?: import('@dovo/protocol').BrowserFolderSyncBridge
  /** Opens a recognized forge PR in native details; false leaves normal link handling. */
  openPullLink?: (url: string, origin?: { runtimeId?: string; repositoryId?: string }) => boolean
  /** A handoff is valid only while its initiating view and navigation are still current. */
  taskNavigationGuard?: () => () => boolean
  openLink?: (url: string, options?: import('./links').LinkOptions) => void
  getLinkActions?: (
    url: string,
    options?: import('./links').LinkOptions,
  ) => import('./links').LinkAction[]
  openBrowserLink?: (url: string) => Promise<void>
  openPipelineLink?: (
    url: string,
    origin?: { runtimeId?: string; repositoryId?: string },
  ) => boolean
  openExternalLink?: (url: string) => Promise<void>
  fileDrag?: import('@dovo/protocol').FileDragBridge
  repositoryOpener?: import('@dovo/protocol').RepositoryOpenerBridge
  pickDirectory?: (runtimeAddress: string) => Promise<string | null>
  openThread?: (
    target: StudioThreadReference & { parent?: StudioThreadReference },
  ) => void | Promise<boolean>
  /** False means there is no history. A canceled Back request is handled. */
  goBack?: () => Promise<boolean>
  /** False means there is no forward history. */
  goForward?: () => Promise<boolean>
  /** Record a closed pane or view so Cmd/Ctrl+Shift+T can restore it. */
  recordClosedView?: (entry: StudioNavigation, runtimeId?: string | null) => void
  /** Reopen the most recently closed view or pane. */
  reopenClosedView?: () => Promise<boolean>
  navigate: (target: StudioNavigation, options?: { replace?: boolean }) => void
  registerCommand: (command: StudioCommand) => () => void
}
export interface StudioExtension {
  manifest: ExtensionManifest
  views: readonly StudioView[]
  createRuntime: (api: StudioHostApi) => Extension
}
export function defineStudioExtension(
  manifest: ExtensionManifest,
  views: readonly StudioView[],
): StudioExtension {
  const contributionManifest: ExtensionManifest = {
    ...manifest,
    activationEvents: [
      ...new Set([
        ...(manifest.activationEvents ?? []),
        ...views.map((view) => `onView:${view.id}` as const),
      ]),
    ],
    contributes: {
      ...manifest.contributes,
      views: {
        ...manifest.contributes?.views,
        workbench: views.map((view) => ({ id: view.id, name: view.title })),
      },
      commands: [
        ...(manifest.contributes?.commands ?? []),
        ...views
          .filter((view) => view.navigationGroup !== 'hidden')
          .map((view) => ({
            command: `${manifest.id}.open.${view.id}`,
            title: `Open ${view.title}`,
          })),
      ],
    },
  }
  return {
    manifest: contributionManifest,
    views,
    createRuntime: (api) => ({
      manifest: contributionManifest,
      // The host palette builds its own Open entries with the sidebar's availability and
      // navigation rules. These commands serve only the extension host's command registry.
      activate(context) {
        for (const view of views) {
          if (view.navigationGroup === 'hidden') continue
          context.commands.registerCommand(`${manifest.id}.open.${view.id}`, () =>
            api.navigate({ viewId: view.id }),
          )
        }
      },
    }),
  }
}

export { useTaskWaiting } from './use-task-waiting'
