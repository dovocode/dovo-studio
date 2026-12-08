import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { TaskDefaultSettings } from '../../runtime/preferences/task-default-settings'
import { useApplicationState } from '../../runtime/state/application-state'
import { View } from 'react-native'
import type { Repository } from '@dovo/protocol'
import { useRuntime } from '../../runtime/connection/provider'
import { Choice } from '../../ui/controls/choice'
import { RepositoryCard } from './repository-card'
import { CreateGithub } from './create-github'
import { ImportCodexSession } from './import-codex-session'
import { ImportPiSession } from './import-pi-session'
import { ProjectTransferSettings } from './project-transfer'
export function RepositoryCheckouts({ repository }: { repository: Repository }) {
  const uiText = useInterfaceText()

  const { snapshot } = useRuntime()
  const [taskId, setTaskId] = useApplicationState('')
  return (
    <View
      style={{
        gap: 8,
      }}
    >
      {!repository.kind && (
        <Choice
          label={uiText('{value0} working directory', { value0: repository.name })}
          value={taskId}
          onChange={setTaskId}
          items={[
            {
              id: '',
              name: uiText('Project checkout'),
            },
            ...(snapshot?.workspace.tasks ?? [])
              .filter((t) => t.repositoryId === repository.id && t.execution === 'worktree')
              .map((t) => ({
                id: t.id,
                name: `${t.title} · worktree`,
              })),
          ]}
        />
      )}
      {repository.kind !== 'scratch' && (
        <CreateGithub
          key={`create-github-${repository.id}`}
          path={repository.path}
          defaultName={repository.name}
        />
      )}
      {repository.kind !== 'scratch' && <TaskDefaultSettings repository={repository} />}
      {repository.kind !== 'scratch' && (
        <ProjectTransferSettings key={repository.id} repository={repository} />
      )}
      {repository.kind !== 'scratch' && <ImportCodexSession repositoryId={repository.id} />}
      {repository.kind !== 'scratch' && <ImportPiSession repositoryId={repository.id} />}
      {!repository.kind && (
        <RepositoryCard key={taskId} repository={repository} taskId={taskId || undefined} />
      )}
    </View>
  )
}
