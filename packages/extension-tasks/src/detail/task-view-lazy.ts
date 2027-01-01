import { lazy } from 'react'

export const BotWorkSummary = lazy(() =>
  import('../bots/bot-work-summary').then((mod) => ({ default: mod.BotWorkSummary })),
)
export const BotSettings = lazy(() =>
  import('../bots/bot-settings').then((mod) => ({ default: mod.BotSettings })),
)
export const PullDetail = lazy(() =>
  import('@dovo/extension-scm/pull-detail').then((mod) => ({ default: mod.PullDetail })),
)
export const TaskAgents = lazy(() =>
  import('./task-agents').then((mod) => ({ default: mod.TaskAgents })),
)
export const NativeAgentThread = lazy(() =>
  import('./native-agent-thread').then((mod) => ({ default: mod.NativeAgentThread })),
)
export const LinkedProjects = lazy(() =>
  import('./linked-projects').then((mod) => ({ default: mod.LinkedProjects })),
)
export const ThreadArtifacts = lazy(() =>
  import('../chat/artifacts').then((mod) => ({ default: mod.ThreadArtifacts })),
)
export const BriefPane = lazy(() =>
  import('../briefs/brief-pane').then((mod) => ({ default: mod.BriefPane })),
)
export const BrowserPane = lazy(() =>
  import('../browser/browser-pane').then((mod) => ({ default: mod.BrowserPane })),
)
export const DevicesPane = lazy(() =>
  import('../browser/browser-pane').then((mod) => ({ default: mod.DevicesPane })),
)
export const TaskProjectPanel = lazy(() =>
  import('./task-project-panel').then((mod) => ({ default: mod.TaskProjectPanel })),
)
export const TaskLinkedPullPanel = lazy(() =>
  import('./task-linked-pull-panel').then((mod) => ({ default: mod.TaskLinkedPullPanel })),
)
export const ReviewPane = lazy(() =>
  import('../review/review-pane').then((mod) => ({ default: mod.ReviewPane })),
)
export const TaskFiles = lazy(() =>
  import('./task-files').then((mod) => ({ default: mod.TaskFiles })),
)
export const SessionDesktopPane = lazy(() =>
  import('./session-desktop-pane').then((mod) => ({ default: mod.SessionDesktopPane })),
)
export const TerminalDock = lazy(() =>
  import('../terminal/terminal-dock').then((mod) => ({ default: mod.TerminalDock })),
)
export const TaskSearchDialog = lazy(() =>
  import('../dialogs/task-search-dialog').then((mod) => ({ default: mod.TaskSearchDialog })),
)
export const ModelRaceDialog = lazy(() =>
  import('../race/model-race-dialog').then((mod) => ({ default: mod.ModelRaceDialog })),
)
export const CheckpointReview = lazy(() =>
  import('./checkpoint-review').then((mod) => ({ default: mod.CheckpointReview })),
)
export const ModelRaceBar = lazy(() =>
  import('../race/model-race-bar').then((mod) => ({ default: mod.ModelRaceBar })),
)
export const FrontierLabsDialog = lazy(() =>
  import('./frontier-labs-dialog').then((mod) => ({ default: mod.FrontierLabsDialog })),
)
export const ProjectSelectionDialog = lazy(() =>
  import('../task-creation/project-selection-dialog').then((mod) => ({
    default: mod.ProjectSelectionDialog,
  })),
)
export const SideQuestion = lazy(() =>
  import('../chat/thread/side-question').then((mod) => ({ default: mod.SideQuestion })),
)
export const ReplicatedThread = lazy(() =>
  import('./replicated-thread').then((mod) => ({ default: mod.ReplicatedThread })),
)
export const ReviewSideThreadChangesButton = lazy(() =>
  import('./side-thread-changes').then((mod) => ({
    default: mod.ReviewSideThreadChangesButton,
  })),
)
