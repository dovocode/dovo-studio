import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useLocalSearchParams } from 'expo-router'
import { WorkbenchDetailRoute } from '../../../../../shell/workbench'
import { RuntimeRoute } from '../../../../../shell/runtime-route'
import { backToCollection } from '../../../../../shell/source-route'
import { projectSourceKey } from '../../../../../runtime/state/collection-sources'
import { WorkScreen } from '../../../../../scm/work/work'

export default function PipelineRunsRoute() {
  const uiText = useInterfaceText()

  const { runtimeId, repositoryId, sha, pull } = useLocalSearchParams<{
    runtimeId: string
    repositoryId: string
    sha: string
    pull: string
  }>()
  return (
    <WorkbenchDetailRoute tab="pulls" bottomInset="scroll">
      <RuntimeRoute
        runtimeId={runtimeId}
        repositoryId={repositoryId}
        title={uiText('PR runs')}
        backTo="/pulls"
      >
        <WorkScreen
          mode="pipelines"
          repositoryId={projectSourceKey(runtimeId, repositoryId)}
          commitSha={sha ?? ''}
          pullNumber={pull}
          onBack={() => backToCollection('/pulls')}
        />
      </RuntimeRoute>
    </WorkbenchDetailRoute>
  )
}
