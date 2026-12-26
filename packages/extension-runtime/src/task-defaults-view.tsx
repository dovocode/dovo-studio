import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect } from 'react'
import { useSettingsTarget } from '@dovo/studio-core'
import { TaskDefaultSettings, SettingsScopePage } from '@dovo/studio-ui'

export default function TaskDefaultsView({ entityId }: { entityId?: string }) {
  const uiText = useInterfaceText()

  const { setTarget } = useSettingsTarget()
  useEffect(() => {
    if (entityId) void setTarget({ environmentId: entityId, projectId: '' })
  }, [entityId, setTarget])
  return (
    <SettingsScopePage
      title={uiText('Thread defaults')}
      description="Choose the agent, access and workspace for new threads."
      saveInfo="Edits apply after saving."
      offlineRecovery
    >
      {({ scope, repository }) => (
        <TaskDefaultSettings inline repository={repository} scope={scope} />
      )}
    </SettingsScopePage>
  )
}
