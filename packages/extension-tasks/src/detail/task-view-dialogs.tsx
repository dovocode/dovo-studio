import { Suspense } from 'react'
import { MruThreadSwitcherOverlay } from '../chat/daily-ergonomics-ui'
import type { TaskSearchMode } from '../dialogs/task-search-dialog'
import type { TaskEntry, TaskSource } from '../list/task-collection'
import { MiniPlayerHost } from './mini-player'
import { DialogLoadingFallback } from './pane-skeleton'
import { ThreadRenameHost } from './rename-thread'
import {
  FrontierLabsDialog,
  ModelRaceDialog,
  ProjectSelectionDialog,
  TaskSearchDialog,
} from './task-view-lazy'

export type TaskViewDialogsProps = {
  searching: TaskSearchMode | null
  allEntries: readonly TaskEntry[]
  switcherLocalDrafts: readonly TaskEntry[]
  onSearchModeChange: (mode: TaskSearchMode) => void
  onCloseSearch: () => void
  onSelectSearchEntry: (entry: TaskEntry, messageId?: string) => void
  raceOpen: boolean
  raceSeed: { prompt?: string; repositoryId?: string }
  onRaceOpenChange: (open: boolean) => void
  onSelectRaceTask: (taskId: string) => void
  labsOpen: boolean
  labsTab: 'experiment' | 'bisect' | 'scorecard'
  activeTaskId: string | undefined
  onLabsOpenChange: (open: boolean) => void
  choosingProject: boolean
  sources: TaskSource[]
  busy: boolean
  error: string
  projectQuery: string
  onProjectQueryChange: (query: string) => void
  suggestedProject: string
  onProjectOpenChange: (open: boolean) => void
  onSelectProject: (projectKey: string) => void
  miniPlayerShownInThread: boolean
  mruOpen: boolean
  mruItems: ReadonlyArray<{ id: string; title: string; status: string; project?: string }>
  mruSelectedId: string | undefined
  onSelectMruId: (id: string) => void
  onCloseMru: () => void
  onPickMru: (key: string) => void
}

/**
 * Lazy-loaded modal dialogs and global overlay hosts for `TasksView`, extracted out of the
 * main thread workspace orchestrator with accessible loading fallbacks.
 */
export function TaskViewDialogs({
  searching,
  allEntries,
  switcherLocalDrafts,
  onSearchModeChange,
  onCloseSearch,
  onSelectSearchEntry,
  raceOpen,
  raceSeed,
  onRaceOpenChange,
  onSelectRaceTask,
  labsOpen,
  labsTab,
  activeTaskId,
  onLabsOpenChange,
  choosingProject,
  sources,
  busy,
  error,
  projectQuery,
  onProjectQueryChange,
  suggestedProject,
  onProjectOpenChange,
  onSelectProject,
  miniPlayerShownInThread,
  mruOpen,
  mruItems,
  mruSelectedId,
  onSelectMruId,
  onCloseMru,
  onPickMru,
}: TaskViewDialogsProps) {
  return (
    <>
      {searching !== null && (
        <Suspense fallback={<DialogLoadingFallback label="Loading thread search" />}>
          <TaskSearchDialog
            mode={searching}
            entries={allEntries}
            localDrafts={switcherLocalDrafts}
            onModeChange={onSearchModeChange}
            onClose={onCloseSearch}
            onSelect={onSelectSearchEntry}
          />
        </Suspense>
      )}
      {raceOpen && (
        <Suspense fallback={<DialogLoadingFallback label="Loading model race" />}>
          <ModelRaceDialog
            open={raceOpen}
            onOpenChange={onRaceOpenChange}
            initialPrompt={raceSeed.prompt}
            initialRepositoryId={raceSeed.repositoryId}
            onSelectTask={onSelectRaceTask}
          />
        </Suspense>
      )}
      {labsOpen && (
        <Suspense fallback={<DialogLoadingFallback label="Loading frontier labs" />}>
          <FrontierLabsDialog
            open={labsOpen}
            onOpenChange={onLabsOpenChange}
            activeTaskId={activeTaskId}
            initialTab={labsTab}
          />
        </Suspense>
      )}
      {choosingProject && (
        <Suspense fallback={<DialogLoadingFallback label="Loading project picker" />}>
          <ProjectSelectionDialog
            open={choosingProject}
            onOpenChange={onProjectOpenChange}
            sources={sources}
            noProject={false}
            busy={busy}
            error={error}
            projectQuery={projectQuery}
            onProjectQueryChange={onProjectQueryChange}
            suggestedProject={suggestedProject}
            onSelect={onSelectProject}
          />
        </Suspense>
      )}
      <ThreadRenameHost />
      <MiniPlayerHost shownInThread={miniPlayerShownInThread} />
      <MruThreadSwitcherOverlay
        open={mruOpen}
        items={mruItems}
        selectedId={mruSelectedId}
        onSelectId={onSelectMruId}
        onClose={onCloseMru}
        onSelect={onPickMru}
      />
    </>
  )
}
