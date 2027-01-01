import { useApplicationState } from '@dovo/studio-core/state'
import { ChoicePicker } from '@dovo/studio-ui'
import { useWorkspace, type Repository } from '@dovo/studio-core'
import { FormField } from '@dovo/studio-ui'
import { RepositoryActions } from './repository-actions'
import { formatWorktreeCheckoutLabel } from '../work/work-refinements'
export function RepositoryCheckouts({ repo }: { repo: Repository }) {
  const { workspace } = useWorkspace()
  const [taskId, setTaskId] = useApplicationState('')
  return (
    <div className="mt-4 space-y-3">
      <FormField label="Working directory">
        <ChoicePicker
          aria-label="Working directory"
          value={taskId}
          onValueChange={(selection) => setTaskId(selection)}
        >
          <option value="">Project checkout</option>
          {workspace.tasks
            .filter((t) => t.repositoryId === repo.id && t.execution === 'worktree')
            .map((task) => (
              <option key={task.id} value={task.id}>
                {formatWorktreeCheckoutLabel(task)}
              </option>
            ))}
        </ChoicePicker>
      </FormField>
      <RepositoryActions key={taskId} repo={repo} taskId={taskId || undefined} />
    </div>
  )
}
