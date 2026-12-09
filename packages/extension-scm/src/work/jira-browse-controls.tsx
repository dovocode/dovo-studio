import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import type { JiraIssueFilters } from '@dovo/protocol'
import { Button, ChoicePicker } from '@dovo/studio-ui'
import type { WorkSource } from './work-sources'
import { useJiraBrowse } from './use-jira-browse'

export function JiraBrowseControls({
  source,
  filters,
  onFilters,
  enabled,
}: {
  source?: WorkSource
  filters: JiraIssueFilters
  onFilters: (value: JiraIssueFilters) => void
  enabled: boolean
}) {
  const uiText = useInterfaceText()

  const [closed, setClosed] = useState(false)
  const { boards, sprints } = useJiraBrowse(source, filters.board, closed, enabled)
  return (
    <section
      aria-label="Boards and sprints"
      className="space-y-2.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/65 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary">
          Board & sprint
        </h4>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[11px] text-ink-secondary hover:text-ink-primary"
          disabled={!source?.connected || boards.busy || sprints.busy}
          onClick={() => {
            boards.retry()
            if (filters.board) sprints.retry()
          }}
        >
          Refresh board choices
        </Button>
      </div>
      {!source && (
        <p className="text-[11px] leading-relaxed text-ink-tertiary">
          Choose one source to browse its saved boards.
        </p>
      )}
      <div className="grid gap-2">
        <ChoicePicker
          aria-label="Saved Jira board"
          className="h-8 bg-surface-l3 text-xs"
          value={filters.board ?? ''}
          disabled={!source}
          onValueChange={(board) => {
            setClosed(false)
            onFilters({ ...filters, board: board || undefined, sprint: undefined })
          }}
        >
          <option value="">All project issues</option>
          {filters.board && !boards.value?.boards.some((board) => board.id === filters.board) && (
            <option value={filters.board}>Board {filters.board}</option>
          )}
          {boards.value?.boards.map((board) => (
            <option key={board.id} value={board.id}>
              {board.name} · {board.type}
            </option>
          ))}
        </ChoicePicker>
        <ChoicePicker
          aria-label="Jira sprint"
          className="h-8 bg-surface-l3 text-xs"
          value={filters.sprint ?? ''}
          onValueChange={(sprint) => onFilters({ ...filters, sprint: sprint || undefined })}
        >
          <option value="">All sprints</option>
          {!filters.board && (
            <>
              <option value="active">Active sprints</option>
              <option value="future">Future sprints</option>
              <option value="none">No sprint</option>
            </>
          )}
          {filters.sprint &&
            !['active', 'future', 'none'].includes(filters.sprint) &&
            !sprints.value?.sprints.some((sprint) => sprint.id === filters.sprint) && (
              <option value={filters.sprint}>Sprint {filters.sprint}</option>
            )}
          {sprints.value?.sprints.map((sprint) => (
            <option key={sprint.id} value={sprint.id}>
              {sprint.name} · {sprint.state}
            </option>
          ))}
        </ChoicePicker>
      </div>
      {!!filters.board && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
          onClick={() => setClosed((value) => !value)}
        >
          {closed ? 'Show active & future sprints' : 'Show closed sprints'}
        </Button>
      )}
      {(boards.busy || sprints.busy) && (
        <p role="status" className="text-[11px] text-ink-tertiary">
          Loading boards & sprints…
        </p>
      )}
      {[boards, sprints].map((resource, index) =>
        resource.error ? (
          <div
            key={index}
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-status-error/30 bg-status-error/10 px-2.5 py-1.5 text-xs text-status-error"
          >
            <span className="min-w-0 break-words">{resource.error}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              disabled={!source?.connected || resource.busy}
              onClick={resource.retry}
            >
              {uiText('Retry')} {index ? 'sprints' : 'boards'}
            </Button>
          </div>
        ) : null,
      )}
      {(boards.value?.stale || sprints.value?.stale) && (
        <p className="text-[11px] text-ink-tertiary">Saved board and sprint choices.</p>
      )}
      {(boards.value?.truncated || sprints.value?.truncated) && (
        <p className="text-[11px] text-ink-tertiary">
          Some choices are omitted. Open Jira for the full list.
        </p>
      )}
      <p className="text-[11px] leading-relaxed text-ink-tertiary">
        Boards select available sprints. Choose a sprint to narrow issues to that board. Results
        always stay within this source’s project.
      </p>
    </section>
  )
}
