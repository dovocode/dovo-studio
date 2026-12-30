import { Redirect } from 'expo-router'
import { useMobilePreferences } from '../../../runtime/preferences/app-preferences'
import { WorkbenchDetailRoute } from '../../../shell/workbench'
import { WorkspaceStarter } from '../../../workspace/workspace-starter'

/** While Unified is off, a /workspace/new link opens New thread. */
export default function NewWorkspaceItemRoute() {
  const { ready, unifiedWorkspaceEnabled } = useMobilePreferences()
  if (!ready) return null
  if (!unifiedWorkspaceEnabled) return <Redirect href="/new" />
  return (
    <WorkbenchDetailRoute tab="workspace" bottomInset="fixed">
      <WorkspaceStarter initialMode="thread" />
    </WorkbenchDetailRoute>
  )
}
